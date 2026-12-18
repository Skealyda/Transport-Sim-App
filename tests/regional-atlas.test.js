import { describe, expect, it } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
	ATLAS_BOUNDS, LAND_COVER, REGIONAL_ZONES, decodeRegionalAtlas, getRegionalAtlas, loadRegionalAtlas
} from '../js/modules/three-d/regionalAtlas.js';

const atlasUrl = new URL('../assets/regional-atlas-v1.bin', import.meta.url);
const compressed = readFileSync(atlasUrl);
const raw = gunzipSync(compressed);
const atlas = decodeRegionalAtlas(raw);
const KM_PER_DEG = 111.32;

function densify(points, maxStepKm) {
	const samples = [];
	for (let i = 1; i < points.length; i++) {
		const [lat0, lng0] = points[i - 1], [lat1, lng1] = points[i];
		const kmLng = KM_PER_DEG * Math.cos((lat0 + lat1) / 2 * Math.PI / 180);
		const dy = (lat1 - lat0) * KM_PER_DEG, dx = (lng1 - lng0) * kmLng;
		const length = Math.hypot(dx, dy);
		const steps = Math.ceil(length / maxStepKm);
		for (let s = 0; s <= steps; s++) {
			const t = s / steps;
			samples.push({ lat: lat0 + (lat1 - lat0) * t, lng: lng0 + (lng1 - lng0) * t, ux: dx / length, uy: dy / length, kmLng });
		}
	}
	return samples;
}

function offsetPoint({ lat, lng, ux, uy, kmLng }, side, km) {
	// Perpendicular to the local direction: (-uy, ux) is left of travel.
	return { lat: lat + side * ux * km / KM_PER_DEG, lng: lng - side * uy * km / kmLng };
}

const isLand = sample => sample.cover !== 'water' && sample.cover !== 'none';
const weightSum = weights => weights.reduce((sum, item) => sum + item.weight, 0);

const ROUTES = {
	'Jodhpur to Jaisalmer (sharp bend at Pokaran)': [[26.2865, 73.0236], [26.75, 72.85], [27.1311, 72.3647], [26.9196, 71.9157], [26.9157, 70.9083]],
	'Delhi to Varanasi (sparse straight segment)': [[28.6431, 77.2197], [26.4499, 80.3319], [25.4358, 81.8463], [25.3176, 82.9739]],
	'Mumbai to Pune via the Bhor Ghat': [[18.9398, 72.8355], [19.186, 72.975], [19.2437, 73.1355], [18.9107, 73.3236], [18.7546, 73.4062], [18.5286, 73.8743]],
	'Kalka to Shimla': [[30.8396, 76.9346], [30.9, 77.01], [30.9045, 77.0967], [30.966, 77.1133], [31.1048, 77.1734]],
	'Guwahati to Jorhat': [[26.1445, 91.7362], [26.114, 92.201], [26.348, 92.6838], [26.5239, 93.9623], [26.7509, 94.2037]],
	'Kolkata to Canning and the Sundarbans': [[22.5675, 88.37], [22.444, 88.431], [22.315, 88.665], [22.165, 88.807]],
	'Chennai to Bengaluru (sharp bend at Jolarpettai)': [[13.0827, 80.2707], [13.0835, 79.671], [12.97, 79.14], [12.56, 78.58], [12.99, 78.18], [12.9784, 77.5714]],
	'Konkan coast Ratnagiri to Madgaon': [[16.9902, 73.312], [16.66, 73.52], [16.01, 73.69], [15.9, 73.82], [15.62, 73.88], [15.2736, 73.9581]]
};

describe('regional atlas format', () => {
	it('has a versioned header, fixed bounds and the expected grids', () => {
		expect(String.fromCharCode(...raw.subarray(0, 4))).toBe('RATL');
		expect(atlas.version).toBe(1);
		expect(atlas.bounds).toEqual(ATLAS_BOUNDS);
		expect(atlas.zoneCellDegrees).toBeCloseTo(0.05, 12);
		expect(atlas.coverCellDegrees).toBeCloseTo(0.025, 12);
		expect([atlas.zoneCols, atlas.zoneRows, atlas.coverCols, atlas.coverRows]).toEqual([760, 660, 1520, 1320]);
	});

	it('rejects bad magic, unsupported versions and truncated payloads', () => {
		const badMagic = Uint8Array.from(raw);
		badMagic[0] = 0;
		expect(() => decodeRegionalAtlas(badMagic)).toThrow(/magic/);
		const badVersion = Uint8Array.from(raw);
		badVersion[4] = 2;
		expect(() => decodeRegionalAtlas(badVersion)).toThrow(/version/);
		expect(() => decodeRegionalAtlas(raw.subarray(0, raw.length - 1))).toThrow();
		expect(decodeRegionalAtlas(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)).version).toBe(1);
	});

	it('treats the bounds as inclusive and returns nothing outside them', () => {
		const { west, east, south, north } = ATLAS_BOUNDS;
		for (const [lat, lng] of [[south, west], [north, east], [south, east], [north, west], [20, east], [north, 80]]) {
			expect(atlas.inside(lat, lng)).toBe(true);
			expect(LAND_COVER).toContain(atlas.sample(lat, lng).cover);
		}
		for (const [lat, lng] of [[south - 1e-9, 70], [north + 1e-9, 70], [20, west - 1e-9], [20, east + 1e-9], [NaN, 70], [20, NaN], [51.5, -0.12]]) {
			expect(atlas.inside(lat, lng)).toBe(false);
			expect(atlas.sample(lat, lng)).toBeNull();
			expect(atlas.zoneWeights(lat, lng)).toEqual([]);
		}
	});

	it('stays within the compressed size budget', () => {
		expect(statSync(atlasUrl).size).toBeLessThanOrEqual(1_500_000);
	});
});

describe('regional atlas reference locations', () => {
	const zones = {
		Jaisalmer: [26.9157, 70.9083, 'thar'],
		Bikaner: [28.0229, 73.3119, 'thar'],
		Varanasi: [25.3176, 82.9739, 'gangetic'],
		Patna: [25.5941, 85.1376, 'gangetic'],
		Nagpur: [21.1458, 79.0882, 'deccan'],
		Agumbe: [13.5027, 75.091, 'ghats'],
		Munnar: [10.0889, 77.0595, 'ghats'],
		Shimla: [31.1048, 77.1734, 'foothill'],
		Leh: [34.1526, 77.5771, 'alpine'],
		Shillong: [25.5788, 91.8933, 'northeast'],
		Jorhat: [26.7509, 94.2037, 'northeast'],
		Kochi: [9.9312, 76.2673, 'coastal'],
		Sundarbans: [21.95, 88.9, 'delta']
	};
	for (const [name, [lat, lng, zone]] of Object.entries(zones)) {
		it(`classifies ${name} as ${zone}`, () => {
			expect(atlas.sample(lat, lng).zone).toBe(zone);
			expect(atlas.zoneWeights(lat, lng).map(item => item.zone)).toContain(zone);
		});
	}

	it('marks Mumbai and Delhi centres as built-up towns or cities', () => {
		for (const [lat, lng] of [[18.9398, 72.8355], [19.076, 72.8777], [28.6506, 77.2303], [28.6315, 77.2167]]) {
			const sample = atlas.sample(lat, lng);
			expect(sample.cover).toBe('built');
			expect(sample.settlement).toBeGreaterThanOrEqual(2);
		}
	});

	it('finds Chilika lake water, Thar sand, Himalayan snow and the Leh elevation band', () => {
		const chilika = atlas.sample(19.72, 85.32);
		expect(chilika.cover).toBe('water');
		expect(chilika.nearWater).toBe(true);
		expect(['bare', 'shrub']).toContain(atlas.sample(26.8333, 70.5).cover);
		expect(atlas.sample(26.9157, 70.9083).elevationBand).toBe(0);
		expect(atlas.sample(34.1526, 77.5771).elevationBand).toBeGreaterThanOrEqual(3);
		expect(atlas.sample(35.8808, 76.5155).cover).toBe('snow'); // K2
	});

	it('flags the open coast but not the inland plateau', () => {
		expect(atlas.sample(9.9312, 76.2673).coastal).toBe(true);
		expect(atlas.sample(21.1458, 79.0882).coastal).toBe(false);
		expect(atlas.sample(10, 72).zone).toBeNull(); // open Arabian Sea
	});
});

describe('regional atlas route corridors', () => {
	for (const [name, points] of Object.entries(ROUTES)) {
		it(`covers 5 km either side of ${name}`, () => {
			const samples = densify(points, 0.5);
			const failures = [];
			let land = 0;
			for (const point of samples) for (const side of [-1, 1]) {
				const { lat, lng } = offsetPoint(point, side, 5);
				const sample = atlas.sample(lat, lng);
				if (!sample || !LAND_COVER.includes(sample.cover) || !(sample.elevationBand >= 0 && sample.elevationBand <= 4) ||
					!(sample.settlement >= 0 && sample.settlement <= 3)) {
					failures.push(`${lat.toFixed(4)},${lng.toFixed(4)} invalid sample`);
					continue;
				}
				if (!isLand(sample)) continue;
				land++;
				const weights = atlas.zoneWeights(lat, lng);
				if (!REGIONAL_ZONES.includes(sample.zone) || Math.abs(weightSum(weights) - 1) > 1e-9 ||
					weights.some(item => !REGIONAL_ZONES.includes(item.zone) || !(item.weight > 0)))
					failures.push(`${lat.toFixed(4)},${lng.toFixed(4)} ${sample.cover} zone=${sample.zone}`);
			}
			expect(failures).toEqual([]);
			expect(land).toBeGreaterThan(samples.length / 2);
		});
	}

	it('is continuous across zone-grid and cover-grid cell boundaries', () => {
		const epsilon = 1e-9;
		for (const [lat0, lng0] of [[25.3, 82.95], [21.15, 79.1], [18.75, 73.4], [26.75, 94.2], [30.9, 77.05]]) {
			for (const boundary of [0, 0.025, 0.05]) {
				for (const [lat, lng] of [[lat0 + boundary, lng0 + 0.0123], [lat0 + 0.0123, lng0 + boundary]]) {
					const before = atlas.zoneWeights(lat - epsilon, lng - epsilon);
					const after = atlas.zoneWeights(lat + epsilon, lng + epsilon);
					for (const weights of [before, after, atlas.zoneWeights(lat, lng)]) {
						expect(weightSum(weights)).toBeCloseTo(1, 9);
						for (const item of weights) expect(Number.isFinite(item.weight)).toBe(true);
					}
					const lookup = weights => Object.fromEntries(weights.map(item => [item.zone, item.weight]));
					const a = lookup(before), b = lookup(after);
					for (const zone of new Set([...Object.keys(a), ...Object.keys(b)])) expect(Math.abs((a[zone] || 0) - (b[zone] || 0))).toBeLessThan(1e-6);
					for (const point of [[lat - epsilon, lng], [lat, lng], [lat + epsilon, lng], [lat, lng - epsilon], [lat, lng + epsilon]]) {
						const sample = atlas.sample(...point);
						expect(LAND_COVER).toContain(sample.cover);
						expect(Number.isInteger(sample.elevationBand)).toBe(true);
					}
				}
			}
		}
	});

	it('blends zones smoothly along a dense inland transect from the Konkan coast to the Deccan', () => {
		let previous = null;
		const seen = new Set();
		for (let lng = 73.1; lng <= 77; lng += 0.001) {
			const weights = Object.fromEntries(atlas.zoneWeights(18.6, lng).map(item => [item.zone, item.weight]));
			expect(Object.values(weights).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 9);
			if (previous) {
				for (const zone of new Set([...Object.keys(previous), ...Object.keys(weights)]))
					expect(Math.abs((previous[zone] || 0) - (weights[zone] || 0))).toBeLessThan(0.1);
			}
			Object.keys(weights).forEach(zone => seen.add(zone));
			previous = weights;
		}
		expect(seen).toContain('ghats');
		expect(seen).toContain('deccan');
	});
});

describe('regional atlas loader', () => {
	it('resolves null on failure, then memoizes a successful load', async () => {
		expect(getRegionalAtlas()).toBeNull();
		await expect(loadRegionalAtlas({ fetchImpl: async () => new Response('missing', { status: 404 }) })).resolves.toBeNull();
		await expect(loadRegionalAtlas({ fetchImpl: async () => { throw new Error('offline'); } })).resolves.toBeNull();
		expect(getRegionalAtlas()).toBeNull();
		const requested = [];
		const fetchImpl = async url => {
			requested.push(String(url));
			return new Response(compressed);
		};
		const loaded = await loadRegionalAtlas({ fetchImpl });
		expect(loaded.version).toBe(1);
		expect(requested[0]).toMatch(/assets\/regional-atlas-v1\.bin$/);
		expect(getRegionalAtlas()).toBe(loaded);
		expect(await loadRegionalAtlas({ fetchImpl })).toBe(loaded);
		expect(requested).toHaveLength(1);
		expect(loaded.sample(26.9157, 70.9083).zone).toBe('thar');
	});
});
