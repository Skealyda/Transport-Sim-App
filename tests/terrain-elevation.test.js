import { describe, expect, it } from 'vitest';
import { createDemSource, decodeTerrariumPixels, DEM_TILE_SIZE, terrariumHeight } from '../js/modules/terrainElevation.js';
import { latToTileY, lngToTileX } from '../js/modules/routeTiles.js';

const ZOOM = 4;

// A tilted plane in global pixel coordinates: bilinear sampling reproduces it exactly.
const plane = (gx, gy) => 2 * gx + 0.5 * gy;

function planeSource(options = {}) {
	const calls = [];
	const source = createDemSource({
		zoom: ZOOM,
		loadTile: async (z, x, y) => {
			calls.push(`${x}/${y}`);
			return { status: 'complete', bytes: new Uint8Array([x, y]) };
		},
		decode: async bytes => {
			const [tx, ty] = bytes;
			const heights = new Float32Array(DEM_TILE_SIZE * DEM_TILE_SIZE);
			for (let py = 0; py < DEM_TILE_SIZE; py++) {
				for (let px = 0; px < DEM_TILE_SIZE; px++) {
					heights[py * DEM_TILE_SIZE + px] = plane(tx * DEM_TILE_SIZE + px, ty * DEM_TILE_SIZE + py);
				}
			}
			return { width: DEM_TILE_SIZE, height: DEM_TILE_SIZE, heights };
		},
		...options
	});
	return { source, calls };
}

const expectedAt = (lat, lng) => plane(lngToTileX(lng, ZOOM) * DEM_TILE_SIZE - 0.5, latToTileY(lat, ZOOM) * DEM_TILE_SIZE - 0.5);

describe('Terrarium decoding', () => {
	it('decodes metres and clamps bathymetry to sea level', () => {
		expect(terrariumHeight(128, 0, 0)).toBe(0);
		expect(terrariumHeight(128, 100, 128)).toBe(100.5);
		const { heights } = decodeTerrariumPixels(new Uint8Array([128, 100, 128, 255, 127, 0, 0, 255]), 2, 1);
		expect(Array.from(heights)).toEqual([100.5, 0]);
	});
});

describe('DEM source', () => {
	it('returns null until loaded, then interpolates bilinearly across a tile edge', async () => {
		const { source } = planeSource();
		// Longitude on the boundary between tiles x=11 and x=12 at zoom 4.
		const lng = 12 / 16 * 360 - 180 + 0.001;
		const lat = 20;
		expect(source.heightAt(lat, lng)).toBeNull();
		await source.ensurePoint(lat, lng);
		expect(source.size).toBeGreaterThanOrEqual(2);
		expect(source.heightAt(lat, lng)).toBeCloseTo(expectedAt(lat, lng), 3);
		expect(source.heightAt(lat, 150)).toBeNull();
	});

	it('stores valid-empty tiles as sea level and retries failures only after the back-off', async () => {
		let time = 0;
		let fail = true;
		const calls = [];
		const source = createDemSource({
			zoom: ZOOM,
			now: () => time,
			loadTile: async (z, x, y) => {
				calls.push(`${x}/${y}`);
				if (x === 0) return { status: 'valid-empty' };
				return fail ? null : { status: 'complete', bytes: new Uint8Array(1) };
			},
			decode: async () => ({ width: DEM_TILE_SIZE, height: DEM_TILE_SIZE, heights: new Float32Array(DEM_TILE_SIZE ** 2).fill(42) })
		});
		expect(await source.ensureTile(0, 5)).toBe(true);
		expect(source.heightAt(latFor(5.5), lngFor(0.5))).toBe(0);
		expect(await source.ensureTile(3, 5)).toBe(false);
		expect(await source.ensureTile(3, 5)).toBe(false);
		expect(calls.filter(call => call === '3/5')).toHaveLength(1);
		fail = false;
		time = 31_000;
		expect(await source.ensureTile(3, 5)).toBe(true);
		expect(source.heightAt(latFor(5.5), lngFor(3.5))).toBe(42);
	});

	it('evicts the least recently used tile and notifies listeners once per batch', async () => {
		const { source } = planeSource({ capacity: 2 });
		const revisions = [];
		source.subscribe(revision => revisions.push(revision));
		await source.ensureTile(1, 5);
		await source.ensureTile(2, 5);
		source.heightAt(latFor(5.5), lngFor(1.5));
		await source.ensureTile(3, 5);
		await Promise.resolve();
		expect(source.size).toBe(2);
		expect(source.hasDataAt(latFor(5.5), lngFor(1.5))).toBe(true);
		expect(source.hasDataAt(latFor(5.5), lngFor(2.5))).toBe(false);
		expect(revisions.length).toBeGreaterThan(0);
		expect(revisions.length).toBeLessThan(4);
	});

	it('requests each tile once along a route', async () => {
		const { source, calls } = planeSource();
		const points = Array.from({ length: 50 }, (_, i) => ({ lat: 20, lng: 70 + i * 0.01 }));
		const result = await source.ensureAlong(points);
		expect(result.loaded).toBe(result.requested);
		expect(new Set(calls).size).toBe(calls.length);
	});
});

function lngFor(tileX) {
	return tileX / 2 ** ZOOM * 360 - 180;
}

function latFor(tileY) {
	const n = Math.PI - 2 * Math.PI * tileY / 2 ** ZOOM;
	return Math.atan(Math.sinh(n)) * 180 / Math.PI;
}
