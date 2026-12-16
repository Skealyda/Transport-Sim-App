import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createWorldRoute } from '../js/modules/three-d/worldRoute.js';
import { decodeOceanMask } from '../js/modules/three-d/oceanMask.js';
import { sampleRoutePosition } from '../js/modules/routePosition.js';
import { trainCarLength, trainCarOffset } from '../js/modules/three-d/trainModel.js';

const route = [
	{ latlng: { lng: 78, lat: 11 }, placeName: 'A' },
	{ latlng: { lng: 78.04, lat: 11 }, type: 'waypoint' },
	{ latlng: { lng: 78.08, lat: 11 }, placeName: 'B', type: 'stop' }
];
const scenicRoute = [0, 0.19, 0.4, 0.63, 1.35].map((offset, index) => ({
	latlng: { lng: 78 + offset, lat: 11 }, type: index % 2 ? 'stop' : 'waypoint'
}));
const scenicWorld = settings => createWorldRoute(scenicRoute, null, true, 10, settings);
const flyoversOf = world => world.elevated.filter(section => section.kind === 'flyover');

describe('3D world route', () => {
	it('uses the detailed Pamban shoreline for the sea crossing while retaining nearby land', () => {
		const isOcean = decodeOceanMask(gunzipSync(readFileSync(new URL('../assets/ocean-mask.bin', import.meta.url))));
		expect(isOcean(9.283, 79.2)).toBe(true);
		expect(isOcean(9.283, 79.215)).toBe(false);
		expect(isOcean(9.27, 79.2)).toBe(false);
		const points = [{ lat: 9.283, lng: 79.18 }, { lat: 9.283, lng: 79.22 }];
		const world = createWorldRoute(points, null, true, 10, { flyoverFrequency: 'off' }, { isOcean });
		const crossing = world.ocean.find(span => span.end - span.start > 1000);
		expect(crossing).toBeDefined();
		expect(world.heightAt((crossing.start + crossing.end) / 2)).toBeGreaterThanOrEqual(10);
	});

	it('bridges mapped San Francisco Bay water even when illustrative flyovers are off', () => {
		const isOcean = decodeOceanMask(gunzipSync(readFileSync(new URL('../assets/ocean-mask.bin', import.meta.url))));
		expect(isOcean(11, 78)).toBe(false);
		expect(isOcean(46, -87)).toBe(false); // Lake Superior is not ocean.
		expect(isOcean(0, 179.99) && isOcean(0, -179.99)).toBe(true);
		const points = [{ lat: 37.81, lng: -122.53 }, { lat: 37.81, lng: -122.30 }];
		const world = createWorldRoute(points, null, true, 10, { flyoverFrequency: 'off' }, { isOcean });
		const span = world.ocean.find(section => section.start > 800 && section.end - section.start > 1000);
		expect(span).toBeDefined();
		const middle = (span.start + span.end) / 2;
		expect(world.elevatedAt(middle)).toMatchObject({ kind: 'flyover', marine: true });
		expect(world.heightAt(middle)).toBeGreaterThanOrEqual(10);
		expect(world.heightAt(span.start)).toBeCloseTo(world.heightAt(middle), 6);
		expect(world.isTunnelAt(middle)).toBe(false);
		expect(Math.abs(world.gradeAt(span.start - 275))).toBeLessThan(0.04);
	});

	it('keeps platform tracks level and maps manual progress to distance', () => {
		const world = createWorldRoute(route, null, true);
		expect(world.stations.map(s => s.name)).toEqual(['A', 'B']);
		expect(world.heightAt(0)).toBe(-28);
		expect(world.heightAt(world.path.length)).toBe(-28);
		expect(world.heightAt(-500)).toBe(-28);
		expect(world.heightAt(world.path.length + 500)).toBe(-28);
		expect(world.heightAt(world.boundaries[1])).toBe(0);
		expect(world.distanceAt(1, 0.5)).toBeCloseTo((world.boundaries[1] + world.path.length) / 2);
	});

	it('renders named pass-through waypoints as stations, but excludes dummy and unnamed routing points', () => {
		const points = [
			{ latlng: { lat: 11, lng: 78 }, placeName: 'Start', type: 'stop' },
			{ latlng: { lat: 11, lng: 78.02 }, placeName: 'Passing', type: 'waypoint' },
			{ latlng: { lat: 11, lng: 78.04 }, type: 'waypoint' },
			{ latlng: { lat: 11, lng: 78.06 }, placeName: 'Dummy', type: 'dummy' },
			{ latlng: { lat: 11, lng: 78.08 }, placeName: 'End', type: 'stop' }
		];
		const world = createWorldRoute(points, null, true);
		expect(world.stations.map(({ name, index }) => ({ name, index }))).toEqual([
			{ name: 'Start', index: 0 }, { name: 'Passing', index: 1 }, { name: 'End', index: 4 }
		]);
		expect(world.stations[1].distance).toBeCloseTo(world.boundaries[1]);
		expect(points[1].type).toBe('waypoint');
		const unnamed = points.map((point, index) => index === 1 ? { ...point, placeName: '' } : point);
		expect(world.tunnels).toEqual(createWorldRoute(unnamed, null, true).tunnels);
	});

	it('fits the entire rake behind the locomotive stop, including at the route endpoints', () => {
		for (const coachCount of [10, 18]) {
			const world = createWorldRoute(route, null, true, coachCount);
			for (const { distance, platform } of world.stations) {
				const rear = distance - trainCarOffset(coachCount - 1) - trainCarLength(coachCount - 1) / 2;
				expect(platform.start).toBeLessThan(rear);
				expect(platform.end - (distance + trainCarLength(0) / 2)).toBeGreaterThanOrEqual(30);
				expect(platform.end - distance).toBeLessThan((platform.end - platform.start) * 0.18);
				expect(world.heightAt(platform.start)).toBe(world.heightAt(platform.end));
			}
		}
	});

	it('does not make undersized tunnels or bury platforms on short routes', () => {
		const close = [
			{ latlng: { lng: 78, lat: 11 } },
			{ latlng: { lng: 78.025, lat: 11 } }
		];
		const world = createWorldRoute(close, null, true);
		expect(world.path.length).toBeGreaterThan(2000);
		expect(world.path.length).toBeLessThan(3000);
		for (let d = 0; d <= world.path.length; d += 100) {
			expect(world.heightAt(d)).toBeGreaterThanOrEqual(0);
			expect(world.isTunnelAt(d)).toBe(false);
		}
		expect(world.portals).toEqual([]);
		expect(world.heightAt(0)).toBe(0);
		expect(world.heightAt(world.path.length)).toBe(0);
	});

	it('varies tunnel lengths and locations without rerolling the route on rebuild', () => {
		const longRoute = [0, 0.19, 0.4, 0.63, 1].map((offset, index) => ({
			latlng: { lng: 78 + offset, lat: 11 }, type: index % 2 ? 'stop' : 'waypoint'
		}));
		const world = createWorldRoute(longRoute, null, true);
		expect(world.tunnels).toEqual(createWorldRoute(longRoute, null, false).tunnels);
		expect(world.tunnels.length).toBeGreaterThan(2);
		expect(new Set(world.tunnels.map(({ start, end }) => Math.round(end - start))).size).toBeGreaterThan(2);
		for (const { start, end } of world.tunnels) {
			expect(end - start).toBeGreaterThanOrEqual(3000);
			expect(end - start).toBeLessThanOrEqual(6000);
			expect(world.isTunnelAt((start + end) / 2)).toBe(true);
		}
	});

	it('prefers frequent flyovers and keeps both elevated styles out of tunnels and platforms', () => {
		const world = createWorldRoute([0, 0.2, 0.4].map(offset => ({ lng: 78 + offset, lat: 11 })), null, true);
		const flyovers = world.elevated.filter(section => section.kind === 'flyover');
		const bridges = world.elevated.filter(section => section.kind === 'bridge');
		expect(bridges.length).toBeGreaterThan(0);
		expect(flyovers.length).toBeGreaterThan(bridges.length);
		for (const { start, end, height } of world.elevated) {
			expect(world.heightAt(start)).toBeCloseTo(0);
			expect(world.heightAt(end)).toBeCloseTo(0);
			expect(world.heightAt((start + end) / 2)).toBeCloseTo(height);
			expect(world.tunnels.every(tunnel => end < tunnel.surfaceStart || start > tunnel.surfaceEnd)).toBe(true);
			expect(world.stations.every(station => station.distance + 100 < start || station.distance - 100 > end)).toBe(true);
		}
	});

	it('changes tunnel frequency without moving the tunnels shared by adjoining presets', () => {
		const standard = scenicWorld();
		const low = scenicWorld({ tunnelFrequency: 'low' });
		const high = scenicWorld({ tunnelFrequency: 'high' });
		const off = scenicWorld({ tunnelFrequency: 'off' });
		expect(low.tunnels.length).toBeLessThan(standard.tunnels.length);
		expect(standard.tunnels).toEqual(expect.arrayContaining(low.tunnels));
		expect(high.tunnels.length).toBeGreaterThan(standard.tunnels.length);
		expect(high.tunnels).toEqual(expect.arrayContaining(standard.tunnels));
		expect(off.tunnels).toEqual([]);
		expect(off.portals).toEqual([]);
		expect(off.boundaries).toEqual(standard.boundaries);
	});

	it('controls flyover frequency without disabling steel bridges or changing tunnel locations', () => {
		const standard = scenicWorld();
		const off = scenicWorld({ flyoverFrequency: 'off', flyoverLength: 'long' });
		expect(flyoversOf(off)).toEqual([]);
		expect(off.elevated).toEqual(standard.elevated.filter(section => section.kind === 'bridge'));
		const low = scenicWorld({ flyoverFrequency: 'low' });
		const high = scenicWorld({ flyoverFrequency: 'high' });
		expect(flyoversOf(low).length).toBeLessThan(flyoversOf(standard).length);
		expect(flyoversOf(high).length).toBeGreaterThan(flyoversOf(standard).length);
		expect(high.tunnels).toEqual(standard.tunnels);
	});

	it.each([
		['short', 3000, 4000, 400, 1000],
		['long', 4000, 6000, 2000, 4000]
	])('keeps %s structures within their selected ranges and clear of approaches', (length, tMin, tMax, fMin, fMax) => {
		const world = scenicWorld({ tunnelLength: length, flyoverLength: length });
		expect(world.tunnels.length).toBeGreaterThan(0);
		const flyovers = flyoversOf(world);
		expect(flyovers.length).toBeGreaterThan(0);
		for (const { start, end } of world.tunnels) {
			expect(end - start).toBeGreaterThanOrEqual(tMin);
			expect(end - start).toBeLessThanOrEqual(tMax);
		}
		for (const { start, end } of flyovers) {
			expect(end - start).toBeGreaterThanOrEqual(fMin);
			expect(end - start).toBeLessThanOrEqual(fMax);
			expect(world.stations.every(({ platform }) => end < platform.start || start > platform.end)).toBe(true);
			expect(world.tunnels.every(tunnel => end < tunnel.surfaceStart || start > tunnel.surfaceEnd)).toBe(true);
		}
	});

	it('places portals at actual tunnel transitions, not at waypoints or buried endpoints', () => {
		const world = createWorldRoute(route, null, true);
		expect(world.portals).toHaveLength(2);
		expect(world.portals.map(portal => portal.direction)).toEqual([-1, 1]);
		for (const portal of world.portals) {
			expect(world.heightAt(portal.distance)).toBe(0);
			expect(world.heightAt(portal.coverDistance)).toBeCloseTo(-8.5, 5);
			expect(portal.direction * (portal.coverDistance - portal.distance)).toBeGreaterThan(0);
			expect(world.isTunnelAt(portal.coverDistance + portal.direction)).toBe(true);
			expect(world.isTunnelAt(portal.distance)).toBe(false);
			expect(world.isRampAt(portal.distance + portal.direction * 100)).toBe(true);
		}
		expect(world.portals[0].distance).toBeLessThan(world.boundaries[1]);
		expect(world.portals[1].distance).toBeGreaterThan(world.boundaries[1]);
	});

	it('ramps smoothly between the surface and both tunnel portals', () => {
		const world = createWorldRoute(route, null, true);
		for (const portal of world.portals) {
			const start = portal.distance;
			const end = portal.distance + portal.direction * 900;
			let previous = world.heightAt(start);
			for (let i = 1; i <= 100; i++) {
				const height = world.heightAt(start + (end - start) * i / 100);
				expect(height).toBeLessThanOrEqual(previous + 1e-8);
				expect(Math.abs(height - previous)).toBeLessThan(0.5);
				previous = height;
			}
			expect(previous).toBeCloseTo(-28);
		}
	});

	it('reports meaningful route grade through a portal approach', () => {
		const world = createWorldRoute(route, null, true);
		const entering = world.portals.find(portal => portal.direction === 1);
		const exiting = world.portals.find(portal => portal.direction === -1);
		expect(world.gradeAt(entering.distance + 250)).toBeLessThan(-0.02);
		expect(world.gradeAt(exiting.distance - 250)).toBeGreaterThan(0.02);
	});

	it('blends lighting across the actual roof opening in both directions', () => {
		const world = createWorldRoute(route, null, true);
		for (const portal of world.portals) {
			expect(world.tunnelBlendAt(portal.coverDistance - portal.direction * 50)).toBe(0);
			expect(world.tunnelBlendAt(portal.coverDistance + portal.direction * 70)).toBe(1);
			let previous = 0;
			for (let metres = -50; metres <= 70; metres++) {
				const value = world.tunnelBlendAt(portal.coverDistance + portal.direction * metres);
				expect(value).toBeGreaterThanOrEqual(previous - 1e-6);
				expect(value - previous).toBeLessThan(0.014);
				previous = value;
			}
		}
	});

	it('does not make dummy route points underground stations', () => {
		const withDummy = route.map((point, index) => index === 1 ? { ...point, type: 'dummy' } : point);
		expect(createWorldRoute(withDummy, null, true).stations.map(station => station.index)).toEqual([0, 2]);
	});

	it('uses segment metadata rather than proximity at a crossing', () => {
		const crossing = [
			{ lng: 78, lat: 11, originalIndex: 0, originalProgress: 0 },
			{ lng: 78.01, lat: 11.01, originalIndex: 0, originalProgress: 0.5 },
			{ lng: 78.02, lat: 11, originalIndex: 1, originalProgress: 0 },
			{ lng: 78.01, lat: 11.01, originalIndex: 1, originalProgress: 0.5 },
			{ lng: 78, lat: 11, originalIndex: 2, originalProgress: 1 }
		];
		const world = createWorldRoute(route, crossing, false);
		expect(world.distanceAt(1, 0.5)).toBeCloseTo(world.path.cumulative[3]);
		expect(world.distanceAt(0, 0.5)).toBeCloseTo(world.path.cumulative[1]);
	});

	it('matches the shared 2D track position across eased segment boundaries', () => {
		const smooth = [
			{ lng: 78, lat: 11, originalIndex: 0, originalProgress: 0 },
			{ lng: 78.006, lat: 11.001, originalIndex: 0, originalProgress: 0.6 },
			{ lng: 78.009, lat: 11.002, originalIndex: 1, originalProgress: 0 },
			{ lng: 78.015, lat: 11.001, originalIndex: 1, originalProgress: 0.5 },
			{ lng: 78.02, lat: 11, originalIndex: 2, originalProgress: 1 }
		];
		const world = createWorldRoute(route, smooth, false);
		for (const [index, progress] of [[0, 0.3], [0, 0.9], [1, 0], [1, 0.7]]) {
			const expected = sampleRoutePosition(route, smooth, index, progress);
			const actual = world.path.pointAt(world.distanceAt(index, progress));
			expect(actual.lat).toBeCloseTo(expected.lat, 6);
			expect(actual.lng).toBeCloseTo(expected.lng, 6);
		}
	});

	it('rejects invalid and degenerate routes', () => {
		expect(() => createWorldRoute([], null, true)).toThrow();
		expect(() => createWorldRoute([{ latlng: { lng: 1, lat: 1 } }, { latlng: { lng: 1, lat: 1 } }], null, true)).toThrow();
	});
});
