// ====================================
// TERRAIN ELEVATION — decoded Terrarium DEM tiles shared by the 2D and 3D views
// ====================================
// Heights come from AWS Terrain Tiles (Terrarium encoding, zoom 12 ≈ 30–38 m pixels).
// Tiles are obtained through the offline route-map manager, so saved routes work
// offline once downloaded; network access stays inside js/modules/net/.

import { latToTileY, lngToTileX } from './routeTiles.js';

export const DEM_ZOOM = 12;
export const DEM_TILE_SIZE = 256;
const DEFAULT_CAPACITY = 48;
const RETRY_MS = 30_000;
const EMPTY_TILE = Object.freeze({ empty: true });

// Terrarium: height = R·256 + G + B/256 − 32768. Bathymetry is clamped to sea level so the
// sea reads the same as the Open-Meteo/Copernicus fallback and the 3D ocean plane.
export function terrariumHeight(r, g, b) {
	return r * 256 + g + b / 256 - 32768;
}

export function decodeTerrariumPixels(rgba, width = DEM_TILE_SIZE, height = DEM_TILE_SIZE) {
	if (!rgba || rgba.length < width * height * 4) throw new Error('Terrarium pixel data is incomplete');
	const heights = new Float32Array(width * height);
	for (let i = 0, p = 0; i < heights.length; i++, p += 4) {
		const value = terrariumHeight(rgba[p], rgba[p + 1], rgba[p + 2]);
		heights[i] = value > 0 ? value : 0;
	}
	return { width, height, heights };
}

export async function decodeTerrariumPng(bytes) {
	if (typeof createImageBitmap !== 'function') throw new Error('PNG decoding is unavailable');
	const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
		colorSpaceConversion: 'none', premultiplyAlpha: 'none'
	});
	try {
		const { width, height } = bitmap;
		const canvas = typeof OffscreenCanvas === 'function'
			? new OffscreenCanvas(width, height)
			: Object.assign(document.createElement('canvas'), { width, height });
		const context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
		context.drawImage(bitmap, 0, 0);
		return decodeTerrariumPixels(context.getImageData(0, 0, width, height).data, width, height);
	} finally {
		bitmap.close?.();
	}
}

async function defaultLoadTile(z, x, y) {
	const { getRouteDownloadManager } = await import('./routeDownloads.js');
	const manager = getRouteDownloadManager();
	if (manager) return manager.requestTile('terrarium', z, x, y, { priority: 'urgent' });
	if (globalThis.navigator?.onLine === false) return null;
	const { terrariumProvider } = await import('./net/terrainTiles.js');
	return terrariumProvider.fetchTile(z, x, y);
}

/**
 * A bounded cache of decoded DEM tiles. `heightAt` is synchronous and returns null until
 * the tile covering the point has been loaded with one of the `ensure*` methods.
 */
export function createDemSource({ zoom = DEM_ZOOM, loadTile = defaultLoadTile, decode = decodeTerrariumPng,
	capacity = DEFAULT_CAPACITY, now = () => Date.now() } = {}) {
	const n = 2 ** zoom;
	const tiles = new Map();
	const pending = new Map();
	const failed = new Map();
	const listeners = new Set();
	let clock = 0;
	let revision = 0;
	let notifyQueued = false;

	const tileKey = (x, y) => y * n + x;
	const wrapX = x => ((x % n) + n) % n;

	function notify() {
		if (notifyQueued) return;
		notifyQueued = true;
		queueMicrotask(() => {
			notifyQueued = false;
			for (const listener of listeners) {
				try { listener(revision); } catch (error) { console.warn('Elevation listener failed', error); }
			}
		});
	}

	function store(key, tile) {
		tile.used = ++clock;
		tiles.set(key, tile);
		while (tiles.size > capacity) {
			let oldest = null, oldestUse = Infinity;
			for (const [candidate, value] of tiles) {
				if (value.used < oldestUse) { oldest = candidate; oldestUse = value.used; }
			}
			tiles.delete(oldest);
		}
		revision++;
		notify();
	}

	function pixel(px, py) {
		const size = DEM_TILE_SIZE;
		py = Math.max(0, Math.min(n * size - 1, py));
		const ty = Math.floor(py / size);
		const tx = Math.floor(px / size);
		const tile = tiles.get(tileKey(wrapX(tx), ty));
		if (!tile) return null;
		if (tile.used !== clock) tile.used = ++clock;
		if (tile.empty) return 0;
		return tile.heights[(py - ty * size) * tile.width + (px - tx * size)];
	}

	function heightAt(lat, lng) {
		if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
		const gx = lngToTileX(lng, zoom) * DEM_TILE_SIZE - 0.5;
		const gy = latToTileY(lat, zoom) * DEM_TILE_SIZE - 0.5;
		const x0 = Math.floor(gx), y0 = Math.floor(gy);
		const u = gx - x0, v = gy - y0;
		const values = [pixel(x0, y0), pixel(x0 + 1, y0), pixel(x0, y0 + 1), pixel(x0 + 1, y0 + 1)];
		const weights = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
		let total = 0, weight = 0;
		for (let i = 0; i < 4; i++) {
			if (values[i] === null) continue;
			total += values[i] * weights[i];
			weight += weights[i];
		}
		return weight > 1e-9 ? total / weight : null;
	}

	function tileFor(lat, lng) {
		return {
			x: wrapX(Math.floor(lngToTileX(lng, zoom))),
			y: Math.max(0, Math.min(n - 1, Math.floor(latToTileY(lat, zoom))))
		};
	}

	async function ensureTile(x, y) {
		x = wrapX(x);
		if (!Number.isInteger(x) || !Number.isInteger(y) || y < 0 || y >= n) return false;
		const key = tileKey(x, y);
		if (tiles.has(key)) return true;
		if (pending.has(key)) return pending.get(key);
		if ((failed.get(key) || 0) > now()) return false;
		const task = (async () => {
			try {
				const record = await loadTile(zoom, x, y);
				if (!record) throw new Error('Elevation tile unavailable');
				if (record.status === 'valid-empty' || !record.bytes) {
					if (record.status !== 'valid-empty') throw new Error('Elevation tile has no data');
					store(key, { ...EMPTY_TILE });
					return true;
				}
				const decoded = await decode(record.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record.bytes));
				store(key, { width: decoded.width, heights: decoded.heights });
				failed.delete(key);
				return true;
			} catch {
				failed.set(key, now() + RETRY_MS);
				return false;
			} finally {
				pending.delete(key);
			}
		})();
		pending.set(key, task);
		return task;
	}

	function tilesNear(lat, lng) {
		const gx = lngToTileX(lng, zoom) * DEM_TILE_SIZE;
		const gy = latToTileY(lat, zoom) * DEM_TILE_SIZE;
		const list = [tileFor(lat, lng)];
		const { x, y } = list[0];
		const fx = gx - x * DEM_TILE_SIZE, fy = gy - y * DEM_TILE_SIZE;
		const dx = fx < 1 ? -1 : fx > DEM_TILE_SIZE - 1 ? 1 : 0;
		const dy = fy < 1 ? -1 : fy > DEM_TILE_SIZE - 1 ? 1 : 0;
		if (dx) list.push({ x: x + dx, y });
		if (dy) list.push({ x, y: y + dy });
		if (dx && dy) list.push({ x: x + dx, y: y + dy });
		return list;
	}

	async function ensureAlong(points, { concurrency = 3, signal } = {}) {
		const queue = [];
		const seen = new Set();
		for (const point of points || []) {
			if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lng)) continue;
			for (const tile of tilesNear(point.lat, point.lng)) {
				const key = tileKey(wrapX(tile.x), tile.y);
				if (seen.has(key)) continue;
				seen.add(key);
				queue.push(tile);
			}
		}
		let loaded = 0;
		const worker = async () => {
			while (queue.length && !signal?.aborted) {
				const tile = queue.shift();
				if (await ensureTile(tile.x, tile.y)) loaded++;
			}
		};
		await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
		return { requested: seen.size, loaded };
	}

	return {
		zoom,
		heightAt,
		hasDataAt: (lat, lng) => {
			const { x, y } = tileFor(lat, lng);
			return tiles.has(tileKey(x, y));
		},
		ensureTile,
		ensurePoint: (lat, lng) => Promise.all(tilesNear(lat, lng).map(tile => ensureTile(tile.x, tile.y)))
			.then(results => results[0]),
		ensureAlong,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		get revision() { return revision; },
		get size() { return tiles.size; },
		clear() {
			tiles.clear();
			failed.clear();
			revision++;
			notify();
		}
	};
}

let sharedSource = null;

export function getDemSource() {
	sharedSource ||= createDemSource();
	return sharedSource;
}
