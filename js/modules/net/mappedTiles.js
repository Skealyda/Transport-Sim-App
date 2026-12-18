// ====================================
// MAPPED TILES — custom OpenMapTiles-schema vector tiles for offline route maps
// ====================================
// No public provider permits automated browser prefetch of mapped features, so this source
// is enabled only when the user configures their own OpenMapTiles-schema XYZ vector tile URL
// AND confirms that it permits automated prefetch and offline retention. Requests contain
// only z/x/y tile coordinates; the configured URL is never logged.

import MVT from 'ol/format/MVT.js';
import Feature from 'ol/Feature.js';
import { getClientConfig } from './config.js';
import { createGate } from './gate.js';
import { tilesAlongRoute } from '../routeTiles.js';
import { TileFetchError, networkError, readBoundedBytes, responseError, timeoutSignal } from './tileHttp.js';

export const MAPPED_ZOOM = 14;
export const MAPPED_PROVIDER_ID = 'mapped';
export const MAPPED_CORRIDOR_METRES = 350;
export const MAPPED_MAX_BYTES = 2 * 1024 * 1024;
export const MAPPED_MAX_FEATURES = 20_000;
export const MAPPED_NORMALIZER_VERSION = 1;

const LABEL = 'Custom mapped tile source';
const TIMEOUT_MS = 25_000;
const LAYERS = ['landcover', 'landuse', 'water', 'waterway', 'building', 'transportation'];
const HALF_WORLD = 20037508.342789244;
const EARTH_RADIUS = 6378137;
const URBAN = new Set(['residential', 'commercial', 'industrial', 'retail']);
const WATERWAYS = new Set(['river', 'stream', 'canal', 'drain', 'ditch']);
const HIGHWAYS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path']);
const LINKABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const PATH_TYPES = new Set(['footway', 'cycleway', 'bridleway', 'steps', 'path', 'pedestrian']);
const gate = createGate({ minIntervalMs: 200 });

export const BLOCKED_MAPPED_SOURCES = Object.freeze([
	Object.freeze({
		id: 'openfreemap',
		label: 'OpenFreeMap',
		available: false,
		reason: 'OpenFreeMap only permits user-started offline downloads (up to 3,000 tiles / 50 MB, 4 parallel requests, unique app User-Agent), and its CORS rules reject the custom headers a browser would need, so automatic prefetch is not permitted.'
	}),
	Object.freeze({
		id: 'osmf',
		label: 'OpenStreetMap Foundation tiles',
		available: false,
		reason: 'The OSMF tile usage policy prohibits bulk and offline downloading of tile.openstreetmap.org and its vector tiles.'
	})
]);

const BLOCKED_HOSTS = [
	{ id: 'openfreemap', pattern: /(^|\.)openfreemap\.org$/i },
	{ id: 'osmf', pattern: /(^|\.)openstreetmap\.org$/i }
];

function hashText(text) {
	let hash = 2166136261;
	for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
	return (hash >>> 0).toString(36);
}

function parseTemplate(raw) {
	const text = typeof raw === 'string' ? raw.trim() : '';
	if (!text) return { ok: false, empty: true };
	const invalid = 'The custom source must be an https:// URL template containing {z}, {x} and {y}.';
	if (!text.includes('{z}') || !text.includes('{x}') || !/\{-?y\}/.test(text)) return { ok: false, reason: invalid };
	let url;
	try {
		url = new URL(text.replace(/\{-?[zxy]\}/g, '0'));
	} catch {
		return { ok: false, reason: invalid };
	}
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return { ok: false, reason: invalid };
	const blocked = BLOCKED_HOSTS.find(entry => entry.pattern.test(url.hostname));
	if (blocked) {
		const source = BLOCKED_MAPPED_SOURCES.find(entry => entry.id === blocked.id);
		return { ok: false, reason: `Unavailable: ${source.reason}` };
	}
	return { ok: true, template: text };
}

/** Whether automatic mapped-feature downloads may run, and why not when they cannot. */
export function mappedProviderStatus(config = getClientConfig()) {
	const blockedSources = BLOCKED_MAPPED_SOURCES.map(source => ({ ...source }));
	const parsed = parseTemplate(config?.mappedTilesUrl);
	if (parsed.empty) {
		return {
			available: false,
			source: 'none',
			reason: 'No custom OpenMapTiles vector tile source is configured. Public OpenFreeMap and OpenStreetMap tiles do not permit automatic prefetch.',
			blockedSources
		};
	}
	if (!parsed.ok) return { available: false, source: 'custom', reason: parsed.reason, blockedSources };
	if (config?.mappedTilesPrefetchAllowed !== true) {
		return {
			available: false,
			source: 'custom',
			reason: 'Confirm that your custom source permits automated prefetch and offline storage.',
			blockedSources
		};
	}
	return {
		available: true,
		source: 'custom',
		reason: 'Custom OpenMapTiles source (automated prefetch permitted, confirmed on this device)',
		blockedSources
	};
}

function tileUrl(template, z, x, y) {
	return template
		.replace('{z}', String(z))
		.replace('{x}', String(x))
		.replace('{-y}', String(2 ** z - 1 - y))
		.replace('{y}', String(y));
}

async function gunzipBounded(bytes) {
	if (typeof DecompressionStream !== 'function') throw new TileFetchError('invalid', 'Compressed mapped tiles cannot be decoded in this browser');
	try {
		const body = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
		return await readBoundedBytes({ body, headers: null }, MAPPED_MAX_BYTES, LABEL);
	} catch (error) {
		if (error instanceof TileFetchError) throw error;
		throw new TileFetchError('invalid', 'Mapped tile could not be decompressed');
	}
}

/**
 * Downloads one z14 vector tile from the configured custom source.
 * Resolves `{ status: 'complete', bytes }`; throws TileFetchError (see terrainTiles.js),
 * including 'no-data' for 204/404 and 'unavailable' when the source is not permitted.
 */
export async function fetchMappedTile(z, x, y, { signal, config = getClientConfig() } = {}) {
	const status = mappedProviderStatus(config);
	if (!status.available) throw new TileFetchError('unavailable', status.reason);
	const n = 2 ** z;
	if (![z, x, y].every(Number.isInteger) || z < 0 || z > 16 || x < 0 || x >= n || y < 0 || y >= n) {
		throw new TileFetchError('invalid', 'Invalid mapped tile coordinates');
	}
	const template = parseTemplate(config.mappedTilesUrl).template;
	const result = await gate.run(`${z}/${x}/${y}`, async () => {
		const timeout = timeoutSignal(signal, TIMEOUT_MS);
		try {
			const response = await fetch(tileUrl(template, z, x, y), { signal: timeout.signal, credentials: 'omit', mode: 'cors' });
			if (!response.ok || response.status === 204) throw responseError(response, LABEL);
			let bytes = await readBoundedBytes(response, MAPPED_MAX_BYTES, LABEL);
			if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzipBounded(bytes);
			if (!bytes.byteLength) throw new TileFetchError('no-data', `${LABEL} returned an empty tile`);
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

function text(value) {
	return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function positive(value) {
	const number = typeof value === 'string' ? Number(value.trim()) : value;
	return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : null;
}

function truthy(value) {
	return value === true || value === 1 || value === '1' || text(value) === 'true';
}

function leafType(properties, subclass) {
	const explicit = text(properties.leaf_type);
	if (explicit) return explicit;
	if (/needle|conifer/.test(subclass)) return 'needleleaved';
	if (/broad|decidu/.test(subclass)) return 'broadleaved';
	return null;
}

function bridgeTunnel(tags, properties) {
	const brunnel = text(properties.brunnel);
	if (brunnel === 'tunnel') tags.tunnel = 'yes';
	if (brunnel === 'bridge') tags.bridge = 'yes';
	return tags;
}

// OpenMapTiles layer/class → OSM-style tags understood by three-d/geoScenery.js.
function tagsFor(layer, properties) {
	const cls = text(properties.class);
	const subclass = text(properties.subclass);
	if (layer === 'landcover') {
		if (cls === 'wood' || cls === 'forest') {
			const tags = cls === 'forest' || subclass === 'forest' ? { landuse: 'forest' } : { natural: 'wood' };
			const leaf = leafType(properties, subclass);
			if (leaf) tags.leaf_type = leaf;
			return tags;
		}
		if (cls === 'grass' || cls === 'meadow') return subclass === 'heath' ? { natural: 'heath' } : { landuse: 'grass' };
		if (cls === 'sand') return { natural: 'sand' };
		if (cls === 'wetland') return { natural: 'wetland' };
		if (cls === 'farmland') return { landuse: ['orchard', 'vineyard'].includes(subclass) ? subclass : 'farmland' };
		return null;
	}
	if (layer === 'landuse') return URBAN.has(cls) ? { landuse: cls } : null;
	if (layer === 'water') return text(properties.brunnel) === 'tunnel' ? null : { natural: 'water' };
	if (layer === 'waterway') return WATERWAYS.has(cls) ? bridgeTunnel({ waterway: cls }, properties) : null;
	if (layer === 'building') {
		if (truthy(properties.hide_3d)) return null;
		const tags = { building: 'yes' };
		const height = positive(properties.height) ?? positive(properties.render_height);
		if (height) tags.height = height;
		const levels = positive(properties['building:levels'] ?? properties.levels);
		if (levels) tags['building:levels'] = levels;
		return tags;
	}
	if (layer === 'transportation') {
		if (!HIGHWAYS.has(cls)) return null;
		let highway = cls === 'minor' ? 'unclassified' : cls;
		if (cls === 'path') highway = PATH_TYPES.has(subclass) ? subclass : 'path';
		else if (LINKABLE.has(cls) && truthy(properties.ramp)) highway = `${cls}_link`;
		return bridgeTunnel({ highway }, properties);
	}
	return null;
}

function toLngLat([mx, my]) {
	let lng = mx / HALF_WORLD * 180;
	if (lng < -180 || lng > 180) lng = ((lng + 180) % 360 + 360) % 360 - 180;
	const lat = (2 * Math.atan(Math.exp(my / EARTH_RADIUS)) - Math.PI / 2) * 180 / Math.PI;
	return [lng, lat];
}

function validRing(ring) {
	if (ring.length < 4) return false;
	const first = ring[0];
	const last = ring[ring.length - 1];
	if (first[0] !== last[0] || first[1] !== last[1]) return false;
	let area = 0;
	for (let i = 1; i < ring.length; i++) {
		area += (ring[i - 1][0] - first[0]) * (ring[i][1] - first[1]) - (ring[i][0] - first[0]) * (ring[i - 1][1] - first[1]);
	}
	return Math.abs(area) >= 1e-16;
}

function polygonCoordinates(rings) {
	const converted = rings.map(ring => ring.map(toLngLat));
	if (!converted.length || !validRing(converted[0])) return null;
	return [converted[0], ...converted.slice(1).filter(validRing)];
}

function geoJsonGeometry(geometry, layer) {
	const type = geometry?.getType?.();
	const wantsLines = layer === 'transportation' || layer === 'waterway';
	if (wantsLines) {
		if (type === 'LineString') {
			const line = geometry.getCoordinates().map(toLngLat);
			return line.length >= 2 ? { type, coordinates: line } : null;
		}
		if (type === 'MultiLineString') {
			const lines = geometry.getCoordinates().map(line => line.map(toLngLat)).filter(line => line.length >= 2);
			return lines.length ? { type, coordinates: lines } : null;
		}
		return null;
	}
	if (type === 'Polygon') {
		const coordinates = polygonCoordinates(geometry.getCoordinates());
		return coordinates ? { type, coordinates } : null;
	}
	if (type === 'MultiPolygon') {
		const polygons = geometry.getCoordinates().map(polygonCoordinates).filter(Boolean);
		return polygons.length ? { type, coordinates: polygons } : null;
	}
	return null;
}

function tileExtent(z, x, y) {
	const size = 2 * HALF_WORLD / 2 ** z;
	return [-HALF_WORLD + x * size, HALF_WORLD - (y + 1) * size, -HALF_WORLD + (x + 1) * size, HALF_WORLD - y * size];
}

/**
 * Decodes an OpenMapTiles-schema MVT tile into a GeoJSON FeatureCollection (lon/lat) whose
 * properties are OSM-style tags for createGeoScenery. Positions are converted exactly from
 * tile pixels (no simplification). Status: 'complete' (features present), 'valid-empty'
 * (decoded, nothing relevant) or 'partial' (feature cap hit — never complete).
 */
export function normalizeMvtTile(bytes, z, x, y, { maxFeatures = MAPPED_MAX_FEATURES } = {}) {
	const format = new MVT({ featureClass: Feature, layers: LAYERS });
	let decoded;
	try {
		decoded = format.readFeatures(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), {
			extent: tileExtent(z, x, y),
			featureProjection: 'EPSG:3857'
		});
	} catch {
		throw new TileFetchError('invalid', 'Mapped tile could not be decoded');
	}
	const features = [];
	let truncated = false;
	for (const feature of decoded) {
		const properties = feature.getProperties();
		const layer = properties.layer;
		const tags = tagsFor(layer, properties);
		if (!tags) continue;
		const geometry = geoJsonGeometry(feature.getGeometry(), layer);
		if (!geometry) continue;
		if (features.length >= maxFeatures) {
			truncated = true;
			break;
		}
		const id = feature.getId();
		const output = { type: 'Feature', geometry, properties: tags };
		if (typeof id === 'number' && Number.isFinite(id)) output.id = id;
		else if (typeof id === 'string' && id) output.id = id;
		features.push(output);
	}
	const status = truncated ? 'partial' : features.length ? 'complete' : 'valid-empty';
	return { status, collection: { type: 'FeatureCollection', features } };
}

export const mappedProvider = Object.freeze({
	id: MAPPED_PROVIDER_ID,
	label: 'Mapped features: custom OpenMapTiles source',
	attribution: 'Mapped features © OpenStreetMap contributors (ODbL) via your configured OpenMapTiles-schema source',
	get version() {
		const parsed = parseTemplate(getClientConfig()?.mappedTilesUrl);
		return `mvt-${MAPPED_NORMALIZER_VERSION}-${parsed.ok ? hashText(parsed.template) : 'none'}`;
	},
	zoom: MAPPED_ZOOM,
	bufferMetres: MAPPED_CORRIDOR_METRES,
	estimatedTileBytes: 80_000,
	status() {
		const { available, reason, source } = mappedProviderStatus();
		return { available, reason, source };
	},
	tilesForRoute(points) {
		return tilesAlongRoute(points, { zoom: MAPPED_ZOOM, bufferMetres: MAPPED_CORRIDOR_METRES });
	},
	async fetchTile(z, x, y, { signal } = {}) {
		try {
			const { bytes } = await fetchMappedTile(z, x, y, { signal });
			const { status, collection } = normalizeMvtTile(bytes, z, x, y);
			return { status, data: collection, size: JSON.stringify(collection).length };
		} catch (error) {
			if (error?.kind === 'no-data') {
				const collection = { type: 'FeatureCollection', features: [] };
				return { status: 'valid-empty', data: collection, size: JSON.stringify(collection).length };
			}
			throw error;
		}
	}
});
