import { TUNNEL_STYLES } from './tunnelFinishes.js';

function hash(cell) {
	const value = Math.sin(cell * 91.17 + 13.71) * 43758.5453;
	return value - Math.floor(value);
}

export function tunnelLampDistance(cell) {
	return cell * 32 + (cell === 0 ? 0 : 5 + hash(cell) * 18);
}

export function nearestTunnelLampDistances(distance, count = 3) {
	const center = Math.floor(distance / 32);
	return Array.from({ length: 9 }, (_, offset) => tunnelLampDistance(center + offset - 4))
		.filter(position => position >= 0)
		.sort((a, b) => Math.abs(a - distance) - Math.abs(b - distance))
		.slice(0, count);
}

export function stationLightBlend(distance, stations) {
	const gap = stations.reduce((nearest, station) => Math.min(nearest, platformGap(distance, station)), Infinity);
	const t = Math.max(0, Math.min(1, (gap + 10) / 40));
	return 1 - t * t * (3 - 2 * t);
}

export function tunnelLightingBand(distance, stations) {
	if (stations.some(station => platformGap(distance, station) <= 0)) return 3;
	const fromLamp = Math.min(...nearestTunnelLampDistances(distance).map(position => Math.abs(position - distance)));
	return fromLamp <= 4 ? 2 : fromLamp <= 12 ? 1 : 0;
}

export function platformGap(distance, station) {
	const { start, end } = station.platform || { start: station.distance - 100, end: station.distance + 100 };
	return Math.max(start - distance, distance - end);
}

export function tunnelFixture(distance, stations, tunnels) {
	const cell = Math.floor(distance / 32);
	const station = stationLightBlend(distance, stations);
	let lateral = 6.6 * (1 - station);
	const y = 6 + station * 0.65;
	if (tunnels) {
		const profile = tunnelProfile(distance, stations, tunnelFinish(distance, tunnels, stations));
		const [crown, shoulder] = [profile[3], profile[4]];
		const rise = Math.max(0, Math.min(1, (y - shoulder[1]) / Math.max(0.01, crown[1] - shoulder[1])));
		lateral = Math.min(lateral, shoulder[0] + (crown[0] - shoulder[0]) * rise - 0.24);
	}
	return {
		x: (hash(cell + 71) < 0.5 ? -1 : 1) * lateral,
		y,
		length: 1.2 + hash(cell + 31) * 0.8,
		strength: 0.65 + hash(cell + 17) * 0.35,
		colour: hash(cell + 47) < 0.3 ? 0xd5e1dc : 0xe7d9bb,
		intensity: 35 + station * 30
	};
}

export function tunnelLightFade(viewDistance, lampDistance) {
	// Replacement lamps are already dark before the bounded nearest-three pool changes.
	const t = Math.max(0, Math.min(1, (Math.abs(viewDistance - lampDistance) - 18) / 18));
	return 1 - t * t * (3 - 2 * t);
}

export function tunnelSurfaceLight(distance, lateral, stations) {
	let brightness = 0.16 + stationLightBlend(distance, stations) * 0.36;
	for (const position of nearestTunnelLampDistances(distance)) {
		const fixture = tunnelFixture(position, stations);
		const along = (distance - position) / (9 + fixture.strength * 6);
		const across = (lateral - fixture.x) / 11;
		brightness += 0.45 * fixture.strength * Math.exp(-along * along - across * across);
	}
	return Math.min(1, brightness);
}

const smooth = value => {
	const t = Math.max(0, Math.min(1, value));
	return t * t * (3 - 2 * t);
};

const CONCRETE_FINISH = { style: 0, interior: 0 };

function styleForTunnel(tunnels, index) {
	const count = TUNNEL_STYLES.length;
	const first = tunnels[0];
	const seed = Math.floor(hash(first.end - first.start) * count);
	// With 13 styles, any nonzero stride visits every style before repeating.
	const stride = 1 + Math.floor(hash(first.start + 14) * (count - 1));
	return (seed + stride * index) % count;
}

function finishAt(distance, tunnel, stations, style) {
	const stationGap = stations.reduce((gap, station) => Math.min(gap, platformGap(distance, station)), Infinity);
	const interior = smooth((Math.min(distance - tunnel.start, tunnel.end - distance) - 25) / 65) *
		smooth((stationGap - 10) / 45);
	return { style, interior };
}

export function tunnelFinish(distance, tunnels, stations) {
	const index = tunnels.findIndex(({ start, end }) => distance >= start && distance <= end);
	return index < 0 ? CONCRETE_FINISH : finishAt(distance, tunnels[index], stations, styleForTunnel(tunnels, index));
}

export function tunnelProfile(distance, stations, finish = CONCRETE_FINISH) {
	const station = stationLightBlend(distance, stations);
	const profile = TUNNEL_STYLES[finish.style].profile;
	const offset = index => profile[index] * finish.interior;
	const shoulder = 4.9 + station * 2.3 + offset(0);
	const crown = 6 + station * 1.8 + offset(1);
	const height = 7.2 + offset(2);
	const uneven = Math.sin(distance * 0.13) * offset(3);
	return [[-7.8, -0.05], [-7.8, shoulder + uneven], [-crown, height - uneven],
		[crown, height + uneven], [7.8, shoulder - uneven], [7.8, -0.05]];
}

export function tunnelSigns(tunnels, routeLength, start, end, stations = []) {
	return tunnels.flatMap((tunnel, index) => {
		const target = tunnel.end === routeLength ? 'TERMINUS' : 'EXIT';
		const tunnelNumber = index + 1;
		const from = Math.max(start, tunnel.start + 40);
		const to = Math.min(end, tunnel.end - 100);
		const signs = [];
		if (from > to) return signs;
		for (let value = 100; value <= tunnel.end - tunnel.start - 40; value += 250) {
			const along = tunnel.end - value;
			if (along < from || along > to || stations.some(station => platformGap(along, station) < 12)) continue;
			signs.push({ along, side: -1, kind: 'tunnel', target, tunnelNumber, value });
		}
		return signs.reverse();
	});
}

export function tunnelRockPockets(start, end) {
	const pockets = [];
	for (let cell = Math.ceil(start / 72); cell * 72 <= end; cell++) {
		if (hash(cell + 487) > 0.28) continue;
		const along = cell * 72 + hash(cell + 629) * 24;
		if (along <= end) pockets.push({ along, side: hash(cell + 709) < 0.5 ? -1 : 1, seed: cell });
	}
	return pockets;
}

export function tunnelWorkSpots(start, end, seed = 0) {
	const spots = [];
	for (let cell = Math.floor(start / 520); cell * 520 <= end; cell++) {
		const key = cell + seed;
		const along = cell * 520 + 160 + hash(key + 392) * 200;
		if (along < start || along > end || hash(key + 511) >= 0.36) continue;
		const crewRoll = hash(key + 881);
		const size = crewRoll < 0.55 ? 1 : crewRoll < 0.87 ? 2 : 3;
		const members = Array.from({ length: size }, (_, index) => {
			const member = key * 3 + index;
			const walking = index === 1 || ((index > 0 || size === 1) && hash(member + 2021) < 0.5);
			const offset = index === 2 ? -5.5 : walking ? 5.5 : 0;
			return {
				along: along + offset,
				walking, headlamp: hash(member + 2291) < (walking ? 0.72 : 0.38),
				phase: hash(member + 731) * Math.PI * 2
			};
		});
		spots.push({ along, side: hash(key + 601) < 0.5 ? -1 : 1, members });
	}
	return spots;
}

export function tunnelAccessLadders(start, end, seed = 0) {
	const ladders = [];
	for (let cell = Math.floor(start / 640); cell * 640 <= end; cell++) {
		const key = cell + seed;
		const along = cell * 640 + 190 + hash(key + 451) * 240;
		if (along >= start && along <= end && hash(key + 745) < 0.31) {
			ladders.push({ along, side: hash(key + 903) < 0.5 ? -1 : 1 });
		}
	}
	return ladders;
}

export function tunnelWorkerMotion(worker, time) {
	const cycle = time * 0.35 + worker.phase;
	const pace = Math.cos(cycle);
	const offset = 2.4 * Math.sin(cycle);
	return { along: worker.along + offset, forward: pace >= 0,
		stride: Math.sin(offset * 10) * Math.min(1, Math.abs(pace) * 2.5) };
}

// Joined, chamfered lining with exact portal ends and route-anchored light pools.
export function createTunnelLining(THREE, world, start, end, transformAt) {
	const cuts = [start, end];
	for (let d = Math.ceil(start / 4) * 4; d < end; d += 4) cuts.push(d);
	for (const portal of world.portals) {
		if (portal.coverDistance > start && portal.coverDistance < end) cuts.push(portal.coverDistance);
	}
	cuts.sort((a, b) => a - b);
	const positions = [], colours = [], uvs = [], finishes = [];
	const crossDistances = [0, 5, 8, 20, 23, 28, 44];
	const point = new THREE.Vector3();
	const tint = new THREE.Color();
	function vertex(distance, cross, transform, u, finish) {
		point.set(cross[0], cross[1], 0).applyQuaternion(transform.quaternion).add(transform.position);
		positions.push(point.x, point.y, point.z);
		const light = tunnelSurfaceLight(Math.max(0, distance), cross[0], world.stations);
		tint.setRGB(light * 0.95, light, light * 0.97);
		colours.push(tint.r, tint.g, tint.b);
		uvs.push(u / 6, distance / 9);
		finishes.push(finish.style, finish.interior);
	}
	for (let index = 1; index < cuts.length; index++) {
		const a = cuts[index - 1], b = cuts[index];
		const midpoint = (a + b) / 2;
		const tunnelIndex = world.tunnels.findIndex(({ start, end }) => midpoint >= start && midpoint <= end);
		if (b - a < 0.001 || tunnelIndex < 0) continue;
		const tunnel = world.tunnels[tunnelIndex], style = styleForTunnel(world.tunnels, tunnelIndex);
		const finishA = finishAt(a, tunnel, world.stations, style), finishB = finishAt(b, tunnel, world.stations, style);
		const from = tunnelProfile(a, world.stations, finishA), to = tunnelProfile(b, world.stations, finishB);
		const ta = transformAt(a), tb = transformAt(b);
		for (let side = 0; side < from.length; side++) {
			const next = (side + 1) % from.length;
			const u0 = crossDistances[side], u1 = crossDistances[side + 1];
			vertex(a, from[side], ta, u0, finishA);
			vertex(b, to[side], tb, u0, finishB);
			vertex(a, from[next], ta, u1, finishA);
			vertex(a, from[next], ta, u1, finishA);
			vertex(b, to[side], tb, u0, finishB);
			vertex(b, to[next], tb, u1, finishB);
		}
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	geometry.setAttribute('tunnelFinish', new THREE.Float32BufferAttribute(finishes, 2));
	geometry.computeVertexNormals();
	geometry.computeBoundingSphere();
	return geometry;
}
