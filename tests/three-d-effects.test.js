import { describe, expect, it } from 'vitest';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { generateGroundCover, groundCoverCells } from '../js/modules/three-d/groundCover.js';
import { boundaryVariation, fieldBoundaryLayout, keepRockCandidate, rockCluster, slopeAt } from '../js/modules/three-d/outcrops.js';
import { spectatorSpots, waveAngle, WAVE_RANGE_METRES } from '../js/modules/three-d/trackside.js';
import { dustEmissionRate, shouldRaiseDust } from '../js/modules/three-d/dust.js';
import { ridgeHeights } from '../js/modules/three-d/mountains.js';
import { BIOMES } from '../js/modules/three-d/biomes.js';
import { heightFogDensity, isWetWeather, sunsetStrength, windStrength } from '../js/modules/three-d/worldView.js';

describe('grass tufts and wildflowers', () => {
	const path = createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.1, lat: 11 }]);

	it('covers the 80 m sections around the camera and repeats each section exactly', () => {
		expect(groundCoverCells(500)).toEqual([5, 6, 7]);
		const cover = BIOMES.pine.groundCover;
		expect(generateGroundCover(path, 6, cover)).toEqual(generateGroundCover(path, 6, cover));
		const items = generateGroundCover(path, 6, cover);
		expect(items.every(item => item.along >= 480 && item.along < 560)).toBe(true);
		expect(new Set(items.map(item => item.kind))).toEqual(new Set(['tuft3', 'tuft5', 'flower']));
	});

	it('stays off the ballast, thins out with distance and follows the quality density', () => {
		const items = generateGroundCover(path, 6, BIOMES.pine.groundCover);
		for (const item of items) {
			const error = path.project(item).error;
			expect(error).toBeGreaterThan(2.5);
			expect(error).toBeLessThan(80);
		}
		const near = items.filter(item => item.offset < 20).length;
		const far = items.filter(item => item.offset > 60).length;
		expect(near).toBeGreaterThan(far * 2);
		expect(generateGroundCover(path, 6, BIOMES.pine.groundCover, 0.35).length).toBeLessThan(items.length / 2);
	});
});

describe('rock outcrops, walls and fences', () => {
	it('measures slope from heights 2 m apart and keeps rocks on steep ground', () => {
		expect(slopeAt((x, z) => x * 0.5 + z * 0.1, 10, 10)).toBeCloseTo(0.5, 6);
		expect(slopeAt(() => 4, 0, 0)).toBe(0);
		expect(Array.from({ length: 50 }, (_, seed) => keepRockCandidate(0.45, seed)).every(Boolean)).toBe(true);
		const flatKept = Array.from({ length: 1000 }, (_, seed) => keepRockCandidate(0.05, seed)).filter(Boolean).length;
		expect(flatKept).toBeGreaterThan(50);
		expect(flatKept).toBeLessThan(200);
	});

	it('builds bigger clusters on steep slopes', () => {
		const candidate = { seed: 17, size: 2 };
		const steep = rockCluster(candidate, true);
		const flat = rockCluster(candidate, false);
		expect(steep.length).toBeGreaterThanOrEqual(3);
		expect(flat.length).toBeLessThanOrEqual(2);
		expect(steep[0].size).toBeGreaterThan(flat[0].size);
		expect(rockCluster(candidate, true)).toEqual(steep);
	});

	it('rings a field with segments and leaves a single gate gap', () => {
		const { segments, gates } = fieldBoundaryLayout(40, 24, 1, 2.5, 3);
		expect(gates).toEqual([{ x: 20, z: 0, yaw: Math.PI / 2 }]);
		const fenced = segments.reduce((total, segment) => total + segment.length, 0);
		expect(fenced).toBeLessThan(2 * (40 + 24));
		expect(fenced).toBeGreaterThan(2 * (40 + 24) - 6);
		expect(segments.some(segment => segment.x === 20 && Math.abs(segment.z) < 2.4)).toBe(false);
		const variation = boundaryVariation(segments[0].seed);
		expect(variation.height).toBeGreaterThanOrEqual(0.88);
		expect(variation.height).toBeLessThanOrEqual(1.14);
		expect(Math.abs(variation.tilt)).toBeLessThanOrEqual(0.035);
	});
});

describe('trackside spectators', () => {
	it('places groups at both platform ends and at level crossings inside the route', () => {
		const spots = spectatorSpots([{ distance: 50 }, { distance: 1000 }], [{ along: 600, seed: 2 }], 1050);
		expect(spots.filter(spot => spot.platform).map(spot => spot.along)).toEqual([142, 908]);
		const crossing = spots.find(spot => !spot.platform);
		expect(Math.abs(crossing.along - 600)).toBeLessThanOrEqual(3);
		expect(Math.abs(crossing.lateral)).toBe(7.5);
		expect(spectatorSpots([{ distance: 50 }], [{ along: 600, seed: 2 }], 1050)).toEqual(spectatorSpots([{ distance: 50 }], [{ along: 600, seed: 2 }], 1050));
	});

	it('waves only while the train is close', () => {
		expect(waveAngle(1, WAVE_RANGE_METRES + 5)).toBeCloseTo(0.12, 6);
		expect(waveAngle(1, 5, 0, false)).toBeCloseTo(0.12, 6);
		expect(waveAngle(1, 5)).toBeGreaterThan(2);
		expect(waveAngle(1, -5)).toBe(waveAngle(1, 5));
	});
});

describe('trackbed dust', () => {
	it('rises only above 30 km/h on dry, open ground', () => {
		expect(shouldRaiseDust(60, 'clear sky', 0, false)).toBe(true);
		expect(shouldRaiseDust(25, 'clear sky', 0, false)).toBe(false);
		expect(shouldRaiseDust(60, 'light rain', 0, false)).toBe(false);
		expect(shouldRaiseDust(60, 'clear sky', 0.4, false)).toBe(false);
		expect(shouldRaiseDust(60, 'clear sky', 0, true)).toBe(false);
		expect(dustEmissionRate(20)).toBe(0);
		expect(dustEmissionRate(120)).toBeGreaterThan(dustEmissionRate(60));
		expect(dustEmissionRate(400)).toBe(70);
	});
});

describe('distant mountain ridges', () => {
	it('produces a seamless, normalised ridge that depends on the seed', () => {
		const heights = ridgeHeights(42);
		expect(heights).toEqual(ridgeHeights(42));
		expect(heights).not.toEqual(ridgeHeights(43));
		expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...heights)).toBeLessThanOrEqual(1);
		const steps = heights.slice(1).map((height, index) => Math.abs(height - heights[index]));
		expect(Math.abs(heights[0] - heights[heights.length - 1])).toBeLessThanOrEqual(Math.max(...steps));
	});
});

describe('sky, haze, wind and wet weather factors', () => {
	it('peaks the sunset glow with the sun near the horizon', () => {
		expect(sunsetStrength(0.01)).toBeCloseTo(1, 6);
		expect(sunsetStrength(1)).toBe(0);
		expect(sunsetStrength(-0.4)).toBe(0);
		expect(sunsetStrength(0.01, true)).toBeLessThan(0.5);
	});

	it('thickens height fog in fog and at low sun and clears it underground', () => {
		expect(heightFogDensity('fog')).toBeGreaterThan(heightFogDensity('rain'));
		expect(heightFogDensity('rain')).toBeGreaterThan(heightFogDensity('clear'));
		expect(heightFogDensity('clear', 1)).toBeGreaterThan(heightFogDensity('clear', 0));
		expect(heightFogDensity('fog', 1, true)).toBe(0);
	});

	it('scales sway with wind speed and storms and detects wet weather', () => {
		expect(windStrength(35, 'clear')).toBeCloseTo(1, 6);
		expect(windStrength(undefined, 'clear')).toBeCloseTo(0.25, 6);
		expect(windStrength(10, 'thunderstorm')).toBeGreaterThan(windStrength(10, 'clear'));
		expect(windStrength(200, 'storm')).toBe(1.4);
		expect(isWetWeather('moderate rain')).toBe(true);
		expect(isWetWeather('clear sky')).toBe(false);
	});
});
