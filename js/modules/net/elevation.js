import { PersistentCache, monitoredFetch } from '../cache.js';
import { createGate } from './gate.js';

const gate = createGate({ minIntervalMs: 8000, baseBackoffMs: 60000 });
const CACHE = 'worldElevation_v1';
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const SIZE = 9;
const SPACING = 0.008;

export function elevationGridFor(point) {
	const lat = Math.round(point.lat / SPACING) * SPACING;
	const longitudeSpacing = SPACING / Math.cos(lat * Math.PI / 180);
	const lng = Math.round(point.lng / longitudeSpacing) * longitudeSpacing;
	if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 ||
		Math.abs(lng) + longitudeSpacing * 4 > 180) return null;
	return { lat, lng, spacing: SPACING, size: SIZE };
}

export async function fetchElevationGrid(point) {
	const grid = elevationGridFor(point);
	if (!grid) return null;
	const key = `${grid.lat.toFixed(5)},${grid.lng.toFixed(5)}`;
	const store = PersistentCache.load(CACHE) || {};
	if (store[key] && Date.now() - store[key].t < MAX_AGE) return store[key].v;
	if (navigator.onLine === false || gate.isBlocked()) return null;
	return gate.run(key, async () => {
		const latitudes = [], longitudes = [];
		const longitudeSpacing = grid.spacing / Math.cos(grid.lat * Math.PI / 180);
		if (Math.abs(grid.lng) + longitudeSpacing * 4 > 180) return null;
		for (let row = 0; row < grid.size; row++) {
			for (let column = 0; column < grid.size; column++) {
				latitudes.push((grid.lat + (row - 4) * grid.spacing).toFixed(5));
				longitudes.push((grid.lng + (column - 4) * longitudeSpacing).toFixed(5));
			}
		}
		const url = new URL('https://api.open-meteo.com/v1/elevation');
		url.searchParams.set('latitude', latitudes.join(','));
		url.searchParams.set('longitude', longitudes.join(','));
		try {
			const response = await monitoredFetch(url, { signal: AbortSignal.timeout(15000) });
			if (!response.ok) throw new Error(`Elevation provider HTTP ${response.status}`);
			const data = await response.json();
			if (!Array.isArray(data.elevation) || data.elevation.length !== SIZE * SIZE ||
				!data.elevation.every(value => value === null || Number.isFinite(value))) throw new Error('Invalid elevation response');
			const value = { ...grid, longitudeSpacing, elevations: data.elevation };
			store[key] = { t: Date.now(), v: value };
			const keys = Object.keys(store).sort((a, b) => store[b].t - store[a].t);
			for (const old of keys.slice(24)) delete store[old];
			PersistentCache.save(CACHE, store, MAX_AGE);
			gate.reportSuccess();
			return value;
		} catch (error) {
			gate.reportFailure();
			throw error;
		}
	});
}
