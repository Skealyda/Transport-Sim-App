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

export function tunnelFixture(distance, stations) {
	const cell = Math.floor(distance / 32);
	const station = stationLightBlend(distance, stations);
	return {
		x: (hash(cell + 71) < 0.5 ? -1 : 1) * 6.6 * (1 - station),
		y: 6 + station * 0.65,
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

export function tunnelFinish(distance, tunnels, stations) {
	const tunnel = tunnels.find(({ start, end }) => distance >= start && distance <= end);
	if (!tunnel) return [0, 0];
	const offset = distance - tunnel.start;
	const span = 260 + 150 * hash(tunnel.end + tunnel.start);
	const seed = Math.floor(hash(tunnel.end - tunnel.start) * 3);
	const order = hash(tunnel.start + 14) < 0.5 ? 1 : 2;
	const cell = Math.floor((offset + 18) / span);
	const before = (seed + order * (cell + 2)) % 3;
	const after = (seed + order * cell) % 3;
	const blend = smooth(((offset + 18) % span) / 36);
	const stationGap = stations.reduce((gap, station) => Math.min(gap, platformGap(distance, station)), Infinity);
	const interior = smooth((Math.min(offset, tunnel.end - distance) - 25) / 65) *
		smooth((stationGap - 10) / 45);
	return [1, 2].map(kind => interior * ((before === kind ? 1 - blend : 0) + (after === kind ? blend : 0)));
}

export function tunnelProfile(distance, stations, [brick, rock] = [0, 0]) {
	const station = stationLightBlend(distance, stations);
	const shoulder = 4.9 + station * 2.3 - brick * 0.54 + rock * 0.7;
	const crown = 6 + station * 1.8 - brick * 1.45 - rock * 0.65;
	const height = 7.2 + brick * 0.65 + rock * 0.35;
	const uneven = Math.sin(distance * 0.13) * rock * 0.22;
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

export function tunnelWorkSpots(start, end) {
	const spots = [];
	for (let cell = Math.floor(start / 170); cell * 170 <= end; cell++) {
		const along = cell * 170 + 30 + hash(cell + 392) * 112;
		if (along >= start && along <= end && hash(cell + 511) < 0.42) {
			spots.push({ along, side: hash(cell + 601) < 0.5 ? -1 : 1, phase: hash(cell + 731) * Math.PI * 2 });
		}
	}
	return spots;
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
		finishes.push(...finish);
	}
	for (let index = 1; index < cuts.length; index++) {
		const a = cuts[index - 1], b = cuts[index];
		if (b - a < 0.001 || !world.isTunnelAt((a + b) / 2)) continue;
		const finishA = tunnelFinish(a, world.tunnels, world.stations), finishB = tunnelFinish(b, world.tunnels, world.stations);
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
