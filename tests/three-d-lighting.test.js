import { expect, it } from 'vitest';
import * as THREE from 'three';
import { createTunnelLining, tunnelAccessLadders, tunnelFinish, tunnelFixture, tunnelLightFade, tunnelProfile, tunnelSigns, tunnelSurfaceLight, tunnelWorkerMotion, tunnelWorkSpots } from '../js/modules/three-d/tunnel.js';
import { signLabel } from '../js/modules/three-d/trackside.js';
import { createWorldRoute } from '../js/modules/three-d/worldRoute.js';
import { createHeadlampPattern, headlampOptics, normalizeHeadlamp } from '../js/modules/three-d/headlamp.js';
import { nearestTunnelLampDistances, resolveEnvironmentDate, resolveEnvironmentWeather, solarDirection, solarElevation, tunnelLampDistance, tunnelLightingBand } from '../js/modules/three-d/worldView.js';
import { normalizeWorldWeather, weatherVisuals } from '../js/modules/three-d/worldWeather.js';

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

it('distinguishes expanded weather presets in coverage, illumination, rain and visibility', () => {
	const profile = preset => weatherVisuals(resolveEnvironmentWeather(null, { weather: normalizeWorldWeather(preset) }));
	expect(profile('partly-cloudy').cover).toBeGreaterThan(profile('clear').cover);
	expect(profile('overcast').cover).toBeGreaterThan(profile('partly-cloudy').cover);
	expect(profile('light-rain').precipitation).toBeGreaterThan(0);
	expect(profile('light-rain').precipitation).toBeLessThan(profile('rain').precipitation);
	expect(profile('thunderstorm').precipitation).toBeGreaterThan(profile('rain').precipitation);
	expect(profile('thunderstorm').sun).toBeLessThan(profile('rain').sun);
	expect(profile('haze').visibility).toBeGreaterThan(profile('fog').visibility);
	expect(profile('haze').visibility).toBeLessThan(profile('clear').visibility);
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
	const first = createTunnelLining(THREE, world, portal - 500, portal + 250, at);
	const next = createTunnelLining(THREE, world, portal - 300, portal + 420, at);
	const positions = first.getAttribute('position');
	const distances = Array.from({ length: positions.count }, (_, i) => -positions.getZ(i));
	expect(Math.max(...distances)).toBe(Math.fround(portal));
	function rows(geometry) {
		const p = geometry.getAttribute('position'), c = geometry.getAttribute('color'), f = geometry.getAttribute('tunnelFinish');
		return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i), c.getX(i), c.getY(i), c.getZ(i),
			f.getX(i), f.getY(i)])
			.filter(row => -row[2] >= portal - 260 && -row[2] <= portal - 50);
	}
	expect(rows(first).length).toBeGreaterThan(0);
	expect(rows(first)).toEqual(rows(next));
	expect([...first.getAttribute('normal').array].every(Number.isFinite)).toBe(true);
	first.dispose();
	next.dispose();
});

it('uses 13 different styles across bores and keeps each style through the whole tunnel', () => {
	const tunnels = Array.from({ length: 13 }, (_, index) => ({ start: 475.6 + index * 4800, end: 4475.6 + index * 4800 }));
	const stations = [{ platform: { start: 1430, end: 1620 } }];
	const styles = new Set();
	for (const { start, end } of tunnels) {
		const { style } = tunnelFinish(start + 300, tunnels, stations);
		styles.add(style);
		for (let distance = start; distance <= end; distance += 50) {
			expect(tunnelFinish(distance, tunnels, stations).style).toBe(style);
		}
		for (const distance of [start, end]) {
			expect(tunnelProfile(distance, stations, tunnelFinish(distance, tunnels, stations))).toEqual(tunnelProfile(distance, stations));
		}
	}
	expect(styles.size).toBe(13);
	for (const distance of [1430, 1525, 1620]) {
		const finish = tunnelFinish(distance, tunnels, stations);
		expect(tunnelProfile(distance, stations, finish)).toEqual(tunnelProfile(distance, stations));
	}
});

it('streams sparse ladders and mixed crews at fixed route positions with bounded walking', () => {
	const seed = 4098, end = 60000;
	const crews = tunnelWorkSpots(0, end, seed);
	const ladders = tunnelAccessLadders(0, end, seed);
	for (const [spots, sample] of [[crews, tunnelWorkSpots], [ladders, tunnelAccessLadders]]) {
		expect(spots.length).toBeGreaterThan(10);
		expect(spots.length).toBeLessThan(60);
		expect(spots.slice(1).every((spot, index) => spot.along - spots[index].along >= 320)).toBe(true);
		expect(sample(1500, 5100, seed)).toEqual(spots.filter(spot => spot.along >= 1500 && spot.along <= 5100));
	}
	expect(new Set(crews.map(crew => crew.members.length))).toEqual(new Set([1, 2, 3]));
	const members = crews.flatMap(crew => crew.members);
	const worker = members.find(member => member.walking && member.headlamp);
	expect(worker).toBeDefined();
	expect(members.some(member => !member.headlamp)).toBe(true);
	const patrol = Array.from({ length: 30 }, (_, time) => tunnelWorkerMotion(worker, time));
	expect(new Set(patrol.map(pose => pose.forward))).toEqual(new Set([false, true]));
	expect(Math.max(...patrol.map(pose => Math.abs(pose.along - worker.along)))).toBeCloseTo(2.4, 1);
});

it('labels actual distance to the correct exit or terminus and keeps boards fixed across streaming windows', () => {
	const tunnels = [{ start: 1300, end: 3684 }, { start: 6719, end: 9000 }];
	const signs = tunnelSigns(tunnels, 9000, 1700, 8850);
	expect(signs.some(sign => sign.target === 'EXIT')).toBe(true);
	expect(signs.some(sign => sign.target === 'TERMINUS')).toBe(true);
	for (const sign of signs) {
		const tunnel = tunnels.find(({ start, end }) => sign.along >= start && sign.along < end);
		expect(sign.value).toBe(tunnel.end - sign.along);
		expect(signLabel(sign)).toMatch(/^\d+(?:\.\d+)? (?:km|m)$/);
	}
	expect(tunnelSigns(tunnels, 9000, 2800, 3520)).toEqual(signs.filter(sign => sign.along >= 2800 && sign.along <= 3520));
	const platform = { start: 3300, end: 3650 };
	const outside = tunnelSigns(tunnels, 9000, 1700, 8850, [{ platform }]);
	expect(outside).toEqual(signs.filter(sign => sign.along < platform.start - 12 || sign.along > platform.end + 12));
	expect(outside.length).toBeLessThan(signs.length);
});

it('keeps one exit countdown across nearby platforms and identifies a new countdown after the portal', () => {
	const tunnels = [{ start: 0, end: 2250.25 }, { start: 3100.25, end: 6200.25 }];
	const stations = [
		{ platform: { start: 1050, end: 1220 } },
		{ platform: { start: 1350, end: 1520 } }
	];
	const signs = tunnelSigns(tunnels, 7000, 0, 7000, stations);
	const first = signs.filter(sign => sign.tunnelNumber === 1);
	expect(first.filter(sign => sign.along >= 900 && sign.along <= 1700)
		.map(sign => signLabel(sign))).toEqual(['1.35 km', '600 m']);
	for (const [index, sign] of first.slice(1).entries()) {
		expect(first[index].value - sign.value).toBe(sign.along - first[index].along);
	}
	const next = signs[first.length];
	expect(next).toMatchObject({ along: 3350.25, tunnelNumber: 2, target: 'EXIT', value: 2850 });
});

it('aims a wider, dipped low beam and scales lamp output to zero', () => {
	const low = headlampOptics({ beam: 'low' });
	const high = headlampOptics({ beam: 'high' });
	expect(high.reach).toBeGreaterThan(low.reach * 2);
	expect(high.intensity).toBeGreaterThan(low.intensity * 3);
	expect(low.angle).toBeGreaterThan(high.angle);
	expect(low.pitch).toBeGreaterThan(high.pitch);
	expect(headlampOptics({ beam: 'high', intensity: 50 }).intensity).toBe(high.intensity / 2);
	expect(headlampOptics({ beam: 'high', intensity: 0 }).intensity).toBe(0);
});

it('keeps distinct lamp colours and restores safe defaults from old or invalid settings', () => {
	expect(new Set(['led', 'halogen', 'neon'].map(type => headlampOptics({ type }).colour)).size).toBe(3);
	expect(normalizeHeadlamp(null)).toEqual({ type: 'led', beam: 'low', intensity: 100 });
	expect(normalizeHeadlamp({ type: 'constructor', beam: 'unknown', intensity: -10 }))
		.toEqual({ type: 'led', beam: 'low', intensity: 0 });
});

it('cuts upward spill in the low-beam projection without cutting the high beam', () => {
	const samples = beam => {
		const texture = createHeadlampPattern(THREE, beam);
		const { data, width } = texture.image;
		const result = [20, 32, 43].map(row => data[(row * width + width / 2) * 4]);
		texture.dispose();
		return result;
	};
	const [lowBottom, lowCentre, lowTop] = samples('low');
	const [highBottom, highCentre, highTop] = samples('high');
	expect(lowCentre).toBeGreaterThan(lowBottom);
	expect(lowTop).toBe(0);
	expect(highCentre).toBeGreaterThan(highTop);
	expect(highTop).toBeGreaterThan(0);
	expect(highTop).toBe(highBottom);
});
