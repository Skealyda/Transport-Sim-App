import { describe, expect, it } from 'vitest';
import {
	buildElevationProfile, createProfileSamples, createRouteDistanceIndex, ELEVATION_PROFILES,
	elevationProfileKind, fillProfileSamples, profileFromSamples, terrainGForces
} from '../js/modules/routeElevation.js';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { calculateDistance } from '../js/modules/utils.js';

// Straight east-west line along the equator: distance (m) ≈ longitude × 111 195.
const line = km => createRoutePath([{ lat: 0, lng: 0 }, { lat: 0, lng: km / 111.195 }]);
const metresAt = point => point.lng * 111195;

describe('route elevation profile', () => {
	it('limits a cliff to the ruling grade while keeping both levels', () => {
		const path = line(10);
		const profile = buildElevationProfile(path, point => metresAt(point) < 5000 ? 0 : 100, { kind: 'rail' });
		const maxGrade = Math.max(...Array.from(profile.grades, Math.abs));
		expect(maxGrade).toBeLessThanOrEqual(ELEVATION_PROFILES.rail.maxGrade + 1e-6);
		expect(maxGrade).toBeGreaterThan(0.02);
		expect(profile.altitudeAt(0)).toBeCloseTo(0, 1);
		expect(profile.altitudeAt(path.length)).toBeCloseTo(100, 1);
		expect(profile.ascent).toBeCloseTo(100, 0);
		expect(profile.coverage).toBe(1);
	});

	it('keeps route ends and stops on their ground when a climb sits next to them', () => {
		const path = line(12);
		// Valley floor, then an escarpment right before the terminus, like a ghat summit station.
		const ghat = point => metresAt(point) < 10500 ? 0 : 200;
		const profile = buildElevationProfile(path, ghat, { kind: 'rail', anchors: [6000] });
		expect(profile.altitudeAt(path.length)).toBeCloseTo(200, 1);
		expect(profile.altitudeAt(0)).toBeCloseTo(0, 1);
		expect(Math.abs(profile.altitudeAt(6000))).toBeLessThan(0.5);
		expect(Math.max(...Array.from(profile.grades, Math.abs))).toBeLessThanOrEqual(ELEVATION_PROFILES.rail.maxGrade + 1e-6);
		// Without the stop, the climb may start earlier, but the terminus still sits on its ground.
		expect(buildElevationProfile(path, ghat, { kind: 'rail' }).altitudeAt(path.length)).toBeCloseTo(200, 1);
	});

	it('follows a steady climb and allows roads steeper grades than rail', () => {
		const path = line(4);
		const ramp = point => metresAt(point) * 0.1;
		const road = buildElevationProfile(path, ramp, { kind: 'road' });
		const rail = buildElevationProfile(path, ramp, { kind: 'rail' });
		expect(road.gradeAt(2000)).toBeCloseTo(0.1, 2);
		expect(rail.gradeAt(2000)).toBeLessThanOrEqual(0.04 + 1e-6);
	});

	it('curves upward in a sag and downward over a crest', () => {
		const path = line(6);
		const valley = buildElevationProfile(path, point => Math.abs(metresAt(point) - 3000) * 0.01, { kind: 'road' });
		const hill = buildElevationProfile(path, point => 30 - Math.abs(metresAt(point) - 3000) * 0.01, { kind: 'road' });
		expect(valley.curvatureAt(3000)).toBeGreaterThan(0);
		expect(hill.curvatureAt(3000)).toBeLessThan(0);
	});

	it('interpolates unknown samples between measured ones and reports coverage', () => {
		const samples = createProfileSamples(line(1), 25);
		const last = samples.count - 1;
		fillProfileSamples(samples, point => metresAt(point) < 1 ? 10 : metresAt(point) > 999 ? 30 : null);
		expect(samples.measured).toBe(2);
		const profile = profileFromSamples(samples, 'road');
		expect(profile.groundAt(500)).toBeCloseTo(20, 0);
		expect(profile.coverage).toBeCloseTo(2 / samples.count);
		expect(profile.measuredAt(0)).toBe(true);
		expect(profile.measuredAt(samples.spacing * Math.round(last / 2))).toBe(false);
		expect(profileFromSamples(createProfileSamples(line(1), 25), 'road')).toBeNull();
	});

	it('uses rail, road or hyperloop limits and no profile in the air', () => {
		expect(elevationProfileKind('air', 'flight')).toBeNull();
		expect(elevationProfileKind('road', 'car')).toBe('road');
		expect(elevationProfileKind('hyperloop', 'hyperloop')).toBe('hyperloop');
		expect(elevationProfileKind('rail', 'train')).toBe('rail');
	});
});

describe('terrain G-forces', () => {
	it('adds the slope to the felt longitudinal load and the vertical curve to the seat load', () => {
		const level = terrainGForces(20, 0, 0, 0);
		expect(level.longitudinal).toBe(0);
		expect(level.vertical).toBe(1);
		const climb = terrainGForces(0, 0, 0.1, 0);
		expect(climb.longitudinal).toBeCloseTo(Math.sin(Math.atan(0.1)), 6);
		expect(climb.vertical).toBeCloseTo(Math.cos(Math.atan(0.1)), 6);
		const sag = terrainGForces(30, 1, 0, 0.002);
		expect(sag.longitudinal).toBeCloseTo(1 / 9.81, 6);
		expect(sag.vertical).toBeCloseTo(1 + 900 * 0.002 / 9.81, 6);
	});
});

describe('route distance index', () => {
	const route = [{ latlng: { lat: 0, lng: 0 } }, { latlng: { lat: 0, lng: 0.01 } }, { latlng: { lat: 0, lng: 0.03 } }];

	it('maps raw segment progress to path distance', () => {
		const index = createRouteDistanceIndex(route, null, false);
		const first = calculateDistance(route[0].latlng, route[1].latlng) * 1000;
		expect(index.smooth).toBe(false);
		expect(index.distanceAt(0, 0)).toBe(0);
		expect(index.distanceAt(1, 0)).toBeCloseTo(first, 3);
		expect(index.distanceAt(1, 0.5)).toBeCloseTo((first + index.path.length) / 2, 3);
		expect(index.distanceAt(2, 0)).toBeCloseTo(index.path.length, 6);
	});

	it('uses smooth-vertex original indices as segment boundaries', () => {
		const smooth = [
			{ lat: 0, lng: 0, originalIndex: 0 },
			{ lat: 0.001, lng: 0.005, originalIndex: 0 },
			{ lat: 0.001, lng: 0.012, originalIndex: 1 },
			{ lat: 0, lng: 0.03, originalIndex: 2 }
		];
		const index = createRouteDistanceIndex(route, smooth, false);
		expect(index.smooth).toBe(true);
		expect(index.distanceAt(1, 0)).toBeCloseTo(index.path.cumulative[2], 6);
		expect(createRouteDistanceIndex(route, smooth, true).smooth).toBe(false);
	});
});
