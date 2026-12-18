// ====================================
// TERRAIN TILES — AWS Terrain Tiles (Terrarium PNG) fetcher for offline route maps
// ====================================
// Public AWS Open Data dataset (CORS *), so automatic saved-route prefetch is permitted.
// Requests contain only z/x/y tile coordinates. Decoding happens elsewhere; this module
// only downloads bounded, validated PNG bytes.

import { monitoredFetch } from '../cache.js';
import { createGate } from './gate.js';
import { tilesAlongRoute } from '../routeTiles.js';
import { TileFetchError, networkError, readBoundedBytes, responseError, timeoutSignal } from './tileHttp.js';

export const TERRARIUM_ZOOM = 12;
export const TERRARIUM_PROVIDER_ID = 'terrarium';
export const TERRARIUM_CORRIDOR_METRES = 2500;
export const TERRARIUM_MAX_BYTES = 512 * 1024;
export const TERRARIUM_ATTRIBUTION = 'Terrain Tiles: Mapzen/Tilezen terrain on AWS Open Data — SRTM, GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 NOAA';

const LABEL = 'AWS Terrain Tiles';
const TIMEOUT_MS = 20_000;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const gate = createGate({ minIntervalMs: 50 });

export function terrariumTileUrl(z, x, y) {
	return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
}

function validTile(z, x, y) {
	const n = 2 ** z;
	return [z, x, y].every(Number.isInteger) && z >= 0 && z <= 15 && x >= 0 && x < n && y >= 0 && y < n;
}

// A complete PNG starts with the signature and ends with the IEND chunk; anything else is
// an error page or a truncated transfer and must never be stored as complete.
function isCompletePng(bytes) {
	if (bytes.byteLength < PNG_SIGNATURE.length + 12) return false;
	if (!PNG_SIGNATURE.every((value, i) => bytes[i] === value)) return false;
	const end = bytes.byteLength;
	return bytes[end - 8] === 0x49 && bytes[end - 7] === 0x45 && bytes[end - 6] === 0x4e && bytes[end - 5] === 0x44;
}

/**
 * Downloads one Terrarium tile. Resolves `{ status: 'complete', bytes }`.
 * Throws TileFetchError: 'rate-limited' (429/503, with retryAfterMs), 'no-data' (404, open
 * ocean), 'server', 'http', 'network', 'timeout', 'aborted', 'oversize' or 'invalid'.
 */
export async function fetchTerrariumTile(z, x, y, { signal } = {}) {
	if (!validTile(z, x, y)) throw new TileFetchError('invalid', 'Invalid terrain tile coordinates');
	const result = await gate.run(`${z}/${x}/${y}`, async () => {
		const timeout = timeoutSignal(signal, TIMEOUT_MS);
		try {
			const response = await monitoredFetch(terrariumTileUrl(z, x, y), {
				signal: timeout.signal, credentials: 'omit', mode: 'cors'
			});
			if (!response.ok) throw responseError(response, LABEL);
			const bytes = await readBoundedBytes(response, TERRARIUM_MAX_BYTES, LABEL);
			if (!isCompletePng(bytes)) throw new TileFetchError('invalid', `${LABEL} returned an incomplete or non-PNG tile`);
			return { status: 'complete', bytes };
		} catch (error) {
			throw networkError(error, LABEL, timeout.timedOut());
		} finally {
			timeout.dispose();
		}
	});
	if (!result) throw new TileFetchError('aborted', `${LABEL} request was skipped`);
	return result;
}

export const terrariumProvider = Object.freeze({
	id: TERRARIUM_PROVIDER_ID,
	label: 'Elevation: AWS Terrain Tiles',
	attribution: TERRARIUM_ATTRIBUTION,
	version: 1,
	zoom: TERRARIUM_ZOOM,
	bufferMetres: TERRARIUM_CORRIDOR_METRES,
	estimatedTileBytes: 25_000,
	status() {
		return { available: true, reason: 'Automatic: public AWS Open Data terrain tiles' };
	},
	tilesForRoute(points) {
		return tilesAlongRoute(points, { zoom: TERRARIUM_ZOOM, bufferMetres: TERRARIUM_CORRIDOR_METRES });
	},
	async fetchTile(z, x, y, { signal } = {}) {
		try {
			const { bytes } = await fetchTerrariumTile(z, x, y, { signal });
			return { status: 'complete', bytes, size: bytes.byteLength };
		} catch (error) {
			if (error?.kind === 'no-data') return { status: 'valid-empty', bytes: null, size: 0 };
			throw error;
		}
	}
});
