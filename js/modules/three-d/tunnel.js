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
	const gap = stations.reduce((nearest, station) => Math.min(nearest, Math.abs(station.distance - distance)), Infinity);
	const t = Math.max(0, Math.min(1, (gap - 90) / 40));
	return 1 - t * t * (3 - 2 * t);
}

export function tunnelLightingBand(distance, stations) {
	if (stations.some(station => Math.abs(station.distance - distance) <= 100)) return 3;
	const fromLamp = Math.min(...nearestTunnelLampDistances(distance).map(position => Math.abs(position - distance)));
	return fromLamp <= 4 ? 2 : fromLamp <= 12 ? 1 : 0;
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

// Joined, chamfered lining with exact portal ends and route-anchored light pools.
export function createTunnelLining(THREE, world, start, end, transformAt) {
	const cuts = [start, end];
	for (let d = Math.ceil(start / 4) * 4; d < end; d += 4) cuts.push(d);
	for (const portal of world.portals) {
		if (portal.coverDistance > start && portal.coverDistance < end) cuts.push(portal.coverDistance);
	}
	cuts.sort((a, b) => a - b);
	const positions = [], colours = [], uvs = [];
	const point = new THREE.Vector3();
	const tint = new THREE.Color();
	function ring(distance) {
		const station = stationLightBlend(distance, world.stations);
		const shoulder = 4.9 + station * 2.3;
		const crown = 6 + station * 1.8;
		return [[-7.8, -0.05], [-7.8, shoulder], [-crown, 7.2],
			[crown, 7.2], [7.8, shoulder], [7.8, -0.05]];
	}
	function vertex(distance, cross, transform, u) {
		point.set(cross[0], cross[1], 0).applyQuaternion(transform.quaternion).add(transform.position);
		positions.push(point.x, point.y, point.z);
		const light = tunnelSurfaceLight(Math.max(0, distance), cross[0], world.stations);
		tint.setRGB(light * 0.95, light, light * 0.97);
		colours.push(tint.r, tint.g, tint.b);
		uvs.push(u, distance / 9);
	}
	for (let index = 1; index < cuts.length; index++) {
		const a = cuts[index - 1], b = cuts[index];
		if (b - a < 0.001 || !world.isTunnelAt((a + b) / 2)) continue;
		const from = ring(a), to = ring(b);
		const ta = transformAt(a), tb = transformAt(b);
		for (let side = 0; side < from.length; side++) {
			const next = (side + 1) % from.length;
			for (const [d, cross, transform, u] of [
				[a, from[side], ta, 0], [b, to[side], tb, 0], [a, from[next], ta, 1],
				[a, from[next], ta, 1], [b, to[side], tb, 0], [b, to[next], tb, 1]
			]) vertex(d, cross, transform, u);
		}
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	geometry.computeVertexNormals();
	geometry.computeBoundingSphere();
	return geometry;
}
