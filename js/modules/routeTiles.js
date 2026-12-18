// ====================================
// ROUTE TILES — Web Mercator XYZ tile math for saved-route corridors
// ====================================
// Pure geometry (no network). Corridors are derived from the actual route polyline:
// long or sparse segments are densified so a corridor never has gaps between distant
// points, and each densified piece is tested as a capsule so bends are covered too.

const MAX_LATITUDE = 85.0511287798;
const EARTH_CIRCUMFERENCE_METRES = 40075016.686;
const EARTH_RADIUS_METRES = 6371008.8;
const MAX_PIECE_METRES = 1000;
const MIN_PIECE_METRES = 25;
export const ROUTE_TILE_ALGORITHM_VERSION = 1;

function clampLatitude(lat) {
	return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
}

export function lngToTileX(lng, z) {
	return (lng + 180) / 360 * 2 ** z;
}

export function latToTileY(lat, z) {
	const radians = clampLatitude(lat) * Math.PI / 180;
	return (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * 2 ** z;
}

export function tileXToLng(x, z) {
	return x / 2 ** z * 360 - 180;
}

export function tileYToLat(y, z) {
	const n = Math.PI - 2 * Math.PI * y / 2 ** z;
	return Math.atan(Math.sinh(n)) * 180 / Math.PI;
}

export function tileBounds(z, x, y) {
	return { west: tileXToLng(x, z), east: tileXToLng(x + 1, z), north: tileYToLat(y, z), south: tileYToLat(y + 1, z) };
}

export function tileForPoint(lat, lng, z) {
	const n = 2 ** z;
	const x = Math.floor(lngToTileX(lng, z));
	const y = Math.floor(latToTileY(lat, z));
	return { z, x: ((x % n) + n) % n, y: Math.max(0, Math.min(n - 1, y)) };
}

export function distanceMetres(a, b) {
	const radians = Math.PI / 180;
	const dLat = (b.lat - a.lat) * radians;
	const dLng = (b.lng - a.lng) * radians;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(dLng / 2) ** 2;
	return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function pointRectDistance(px, py, minX, minY, maxX, maxY) {
	const dx = Math.max(minX - px, 0, px - maxX);
	const dy = Math.max(minY - py, 0, py - maxY);
	return Math.hypot(dx, dy);
}

function pointSegmentDistance(px, py, ax, ay, bx, by) {
	const dx = bx - ax;
	const dy = by - ay;
	const lengthSquared = dx * dx + dy * dy;
	const t = lengthSquared ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared)) : 0;
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function segmentIntersectsRect(ax, ay, bx, by, minX, minY, maxX, maxY) {
	// Liang–Barsky clipping.
	let t0 = 0;
	let t1 = 1;
	const dx = bx - ax;
	const dy = by - ay;
	const edges = [[-dx, ax - minX], [dx, maxX - ax], [-dy, ay - minY], [dy, maxY - ay]];
	for (const [p, q] of edges) {
		if (p === 0) {
			if (q < 0) return false;
			continue;
		}
		const r = q / p;
		if (p < 0) {
			if (r > t1) return false;
			if (r > t0) t0 = r;
		} else {
			if (r < t0) return false;
			if (r < t1) t1 = r;
		}
	}
	return true;
}

function segmentRectDistance(ax, ay, bx, by, minX, minY, maxX, maxY) {
	if (segmentIntersectsRect(ax, ay, bx, by, minX, minY, maxX, maxY)) return 0;
	return Math.min(
		pointRectDistance(ax, ay, minX, minY, maxX, maxY),
		pointRectDistance(bx, by, minX, minY, maxX, maxY),
		pointSegmentDistance(minX, minY, ax, ay, bx, by),
		pointSegmentDistance(maxX, minY, ax, ay, bx, by),
		pointSegmentDistance(minX, maxY, ax, ay, bx, by),
		pointSegmentDistance(maxX, maxY, ax, ay, bx, by)
	);
}

function routeCoordinates(points) {
	const result = [];
	let previousLng = null;
	for (const point of points || []) {
		const lat = Number(point?.lat ?? point?.latlng?.lat ?? (Array.isArray(point?.latlng) ? point.latlng[0] : NaN));
		let lng = Number(point?.lng ?? point?.latlng?.lng ?? (Array.isArray(point?.latlng) ? point.latlng[1] : NaN));
		if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
		// Unwrap longitude so a segment crossing the antimeridian takes the short way round.
		if (previousLng !== null) lng = previousLng + ((lng - previousLng + 540) % 360) - 180;
		previousLng = lng;
		result.push({ lat: clampLatitude(lat), lng });
	}
	return result;
}

/**
 * All XYZ tiles at `zoom` within `bufferMetres` of the route polyline, deduplicated and in
 * route order. Points are `{ lat, lng }`. Segments are interpolated in latitude/longitude and
 * densified into pieces no longer than min(buffer, 1 km), so sparse routes have no gaps.
 */
export function tilesAlongRoute(points, { zoom, bufferMetres = 0, maxTiles = 200_000 } = {}) {
	const coordinates = routeCoordinates(points);
	if (!coordinates.length || !Number.isInteger(zoom) || zoom < 0) return [];
	const n = 2 ** zoom;
	const buffer = Math.max(0, Number(bufferMetres) || 0);
	const pieceMetres = Math.max(MIN_PIECE_METRES, Math.min(MAX_PIECE_METRES, buffer || MAX_PIECE_METRES));
	const seen = new Set();
	const tiles = [];
	const add = (x, y) => {
		if (y < 0 || y >= n || tiles.length >= maxTiles) return;
		const wrappedX = ((x % n) + n) % n;
		const key = `${wrappedX}/${y}`;
		if (seen.has(key)) return;
		seen.add(key);
		tiles.push({ z: zoom, x: wrappedX, y });
	};
	const cover = (a, b) => {
		const ax = lngToTileX(a.lng, zoom);
		const ay = latToTileY(a.lat, zoom);
		const bx = lngToTileX(b.lng, zoom);
		const by = latToTileY(b.lat, zoom);
		// Use the poleward latitude so the tile-unit radius is never underestimated.
		const latitude = Math.max(Math.abs(a.lat), Math.abs(b.lat)) * Math.PI / 180;
		const metresPerTile = EARTH_CIRCUMFERENCE_METRES * Math.cos(latitude) / n;
		const radius = buffer / Math.max(metresPerTile, 1e-6);
		const minX = Math.floor(Math.min(ax, bx) - radius);
		const maxX = Math.floor(Math.max(ax, bx) + radius);
		const minY = Math.max(0, Math.floor(Math.min(ay, by) - radius));
		const maxY = Math.min(n - 1, Math.floor(Math.max(ay, by) + radius));
		for (let x = minX; x <= maxX; x++) {
			for (let y = minY; y <= maxY; y++) {
				if (segmentRectDistance(ax, ay, bx, by, x, y, x + 1, y + 1) <= radius) add(x, y);
			}
		}
	};
	if (coordinates.length === 1) cover(coordinates[0], coordinates[0]);
	for (let i = 1; i < coordinates.length && tiles.length < maxTiles; i++) {
		const a = coordinates[i - 1];
		const b = coordinates[i];
		const pieces = Math.max(1, Math.ceil(distanceMetres(a, b) / pieceMetres));
		let previous = a;
		for (let k = 1; k <= pieces; k++) {
			const t = k / pieces;
			const next = k === pieces ? b : { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
			cover(previous, next);
			previous = next;
		}
	}
	return tiles;
}

/** Tiles at `zoom` intersecting a { west, south, east, north } box (bounded by maxTiles). */
export function tilesForBounds(bounds, zoom, { maxTiles = 256 } = {}) {
	const west = Number(bounds?.west);
	const east = Number(bounds?.east);
	const south = Number(bounds?.south);
	const north = Number(bounds?.north);
	if (![west, east, south, north].every(Number.isFinite) || !Number.isInteger(zoom)) return [];
	const n = 2 ** zoom;
	const minX = Math.floor(lngToTileX(west, zoom));
	let maxX = Math.floor(lngToTileX(east, zoom));
	if (east < west) maxX += n;
	const minY = Math.max(0, Math.floor(latToTileY(Math.max(south, north), zoom)));
	const maxY = Math.min(n - 1, Math.floor(latToTileY(Math.min(south, north), zoom)));
	const tiles = [];
	for (let x = minX; x <= maxX; x++) {
		for (let y = minY; y <= maxY; y++) {
			if (tiles.length >= maxTiles) return tiles;
			tiles.push({ z: zoom, x: ((x % n) + n) % n, y });
		}
	}
	return tiles;
}

/** Distance in metres from a point to the centre of a tile. */
export function distanceToTileCentre(point, z, x, y) {
	const centre = { lat: tileYToLat(y + 0.5, z), lng: tileXToLng(x + 0.5, z) };
	const lng = point.lng + ((centre.lng - point.lng + 540) % 360) - 180;
	return distanceMetres(point, { lat: centre.lat, lng });
}
