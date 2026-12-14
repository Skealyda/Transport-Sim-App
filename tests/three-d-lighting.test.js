import { expect, it } from 'vitest';
import * as THREE from 'three';
import { createTunnelLining, tunnelFixture, tunnelLightFade, tunnelSurfaceLight } from '../js/modules/three-d/tunnel.js';
import { createWorldRoute } from '../js/modules/three-d/worldRoute.js';
import { nearestTunnelLampDistances, resolveEnvironmentDate, resolveEnvironmentWeather, solarDirection, solarElevation, tunnelLampDistance, tunnelLightingBand } from '../js/modules/three-d/worldView.js';

it('uses UTC and route longitude for daytime and nighttime', () => {
	const middayIndia = new Date('2025-03-20T06:30:00Z');
	const midnightIndia = new Date('2025-03-20T18:30:00Z');
	expect(solarElevation(middayIndia, 11, 78)).toBeGreaterThan(1);
	expect(solarElevation(midnightIndia, 11, 78)).toBeLessThan(-1);
	expect(solarElevation(middayIndia, 11, -102)).toBeLessThan(-1);
	expect(solarDirection(new Date('2025-03-20T01:00:00Z'), 11, 78).east).toBeGreaterThan(0.9);
	expect(solarDirection(new Date('2025-03-20T13:00:00Z'), 11, 78).east).toBeLessThan(-0.9);
});

it('keeps station surfaces bright and tunnel lights deterministic but irregular', () => {
	const stations = [{ distance: 500 }];
	expect(tunnelLightingBand(500, stations)).toBe(3);
	expect(tunnelLightingBand(400, stations)).toBe(3);
	expect(tunnelLightingBand(0, stations)).toBe(2);
	expect(tunnelLightingBand(8, stations)).toBe(1);
	expect(tunnelLightingBand(16, stations)).toBe(0);
	expect(tunnelLightingBand(-8, stations)).toBe(1);
	const firstGap = tunnelLampDistance(1) - tunnelLampDistance(0);
	const secondGap = tunnelLampDistance(2) - tunnelLampDistance(1);
	expect(firstGap).not.toBe(secondGap);
	expect(nearestTunnelLampDistances(100)).toEqual(nearestTunnelLampDistances(100));
});

it('applies a route-local manual 3D time and explicit weather override', () => {
	const date = resolveEnvironmentDate(
		new Date('2025-03-20T03:00:00Z'),
		78,
		{ timeMode: 'custom', customTime: '12:00' }
	);
	expect(date.toISOString()).toBe('2025-03-20T06:48:00.000Z');
	expect(solarElevation(date, 11, 78)).toBeGreaterThan(1);
	expect(resolveEnvironmentWeather('Heavy Rain', { weather: 'clear' })).toBe('Clear');
	expect(resolveEnvironmentWeather('Heavy Rain', { weather: 'live' })).toBe('Heavy Rain');
});

it('keeps every visible light pool stable while local fill lamps swap outside their fade range', () => {
	let previous = nearestTunnelLampDistances(200);
	for (let d = 201; d < 600; d++) {
		const current = nearestTunnelLampDistances(d);
		for (const lamp of previous.filter(value => !current.includes(value))) expect(tunnelLightFade(d, lamp)).toBe(0);
		for (const lamp of current.filter(value => !previous.includes(value))) expect(tunnelLightFade(d - 1, lamp)).toBe(0);
		for (const side of [-7.8, 0, 7.8]) {
			expect(Math.abs(tunnelSurfaceLight(d, side, []) - tunnelSurfaceLight(d - 1, side, []))).toBeLessThan(0.04);
		}
		previous = current;
	}
	const fixtures = Array.from({ length: 10 }, (_, index) => tunnelFixture(tunnelLampDistance(index + 5), []));
	expect(new Set(fixtures.map(fixture => Math.sign(fixture.x))).size).toBe(2);
	expect(new Set(fixtures.map(fixture => fixture.length)).size).toBe(10);
	expect(new Set(fixtures.map(fixture => fixture.colour)).size).toBe(2);
});

it('ends joined tunnel lining at the physical portal and keeps its overlapping chunk vertices identical', () => {
	const world = createWorldRoute([{ lat: 11, lng: 78 }, { lat: 11, lng: 78.05 }], null, true);
	const portal = world.portals[0].coverDistance;
	const at = d => ({ position: new THREE.Vector3(0, world.heightAt(d), -d), quaternion: new THREE.Quaternion() });
	const first = createTunnelLining(THREE, world, 0, 900, at);
	const next = createTunnelLining(THREE, world, 320, 1220, at);
	const positions = first.getAttribute('position');
	const distances = Array.from({ length: positions.count }, (_, i) => -positions.getZ(i));
	expect(Math.max(...distances)).toBeCloseTo(portal, 4);
	function rows(geometry) {
		const p = geometry.getAttribute('position'), c = geometry.getAttribute('color');
		return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i), c.getX(i), c.getY(i), c.getZ(i)])
			.filter(row => -row[2] >= 324 && -row[2] <= 600);
	}
	expect(rows(first)).toEqual(rows(next));
	expect([...first.getAttribute('normal').array].every(Number.isFinite)).toBe(true);
	first.dispose();
	next.dispose();
});
