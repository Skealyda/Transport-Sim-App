// Angular rock outcrops and field/trackside boundaries. Generators are pure so layouts stay stable.
function hash01(seed) {
	let value = Math.imul((seed | 0) ^ 0x3243f6a9, 0x5bd1e995);
	value = Math.imul(value ^ (value >>> 15), 0x27d4eb2d);
	return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}

export const STEEP_SLOPE = 0.3;

// Largest rise over `step` metres in the x and z directions, as a gradient (rise / run).
export function slopeAt(heightAt, x, z, step = 2) {
	const height = heightAt(x, z);
	return Math.max(
		Math.abs(heightAt(x + step, z) - height),
		Math.abs(heightAt(x - step, z) - height),
		Math.abs(heightAt(x, z + step) - height),
		Math.abs(heightAt(x, z - step) - height)
	) / step;
}

// Steep candidates always grow an outcrop; flat ones keep only an occasional lone boulder.
export function keepRockCandidate(slope, seed) {
	return slope >= STEEP_SLOPE || hash01(seed) < 0.12;
}

// One outcrop: a main block plus smaller companions, all in metres relative to the candidate.
export function rockCluster(candidate, steep) {
	const count = steep ? 3 + Math.floor(hash01(candidate.seed + 1) * 3) : 1 + Math.floor(hash01(candidate.seed + 1) * 2);
	return Array.from({ length: count }, (_, index) => {
		const angle = hash01(candidate.seed * 7 + index) * Math.PI * 2;
		const reach = index ? 0.8 + hash01(candidate.seed * 11 + index) * candidate.size * 1.4 : 0;
		const size = candidate.size * (index ? 0.35 + hash01(candidate.seed * 13 + index) * 0.5 : 1) * (steep ? 1.35 : 1);
		return {
			dx: Math.cos(angle) * reach,
			dz: Math.sin(angle) * reach,
			size,
			squash: 0.55 + hash01(candidate.seed * 17 + index) * 0.4,
			yaw: hash01(candidate.seed * 19 + index) * Math.PI * 2,
			tilt: (hash01(candidate.seed * 23 + index) - 0.5) * 0.5,
			variant: Math.floor(hash01(candidate.seed * 29 + index) * 3),
			colour: hash01(candidate.seed * 31 + index)
		};
	});
}

export function createRockGeometries(THREE, variants = 3) {
	return Array.from({ length: variants }, (_, variant) => {
		const geometry = new THREE.DodecahedronGeometry(1, 0);
		const position = geometry.attributes.position;
		for (let i = 0; i < position.count; i++) {
			const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
			// Hash the rounded corner so every face sharing it moves together and the rock stays closed.
			const key = Math.round(x * 97) * 73856093 ^ Math.round(y * 97) * 19349663 ^ Math.round(z * 97) * 83492791;
			const nudge = 0.78 + hash01(key + variant * 7919) * 0.44;
			position.setXYZ(i, x * nudge, y * nudge, z * nudge);
		}
		geometry.computeVertexNormals();
		geometry.computeBoundingSphere();
		return geometry;
	});
}

// Wall or fence segments around a width × depth field, in field-local metres, leaving a gap for the gate.
export function fieldBoundaryLayout(width, depth, gateSide = 0, segmentLength = 2.5, seed = 0) {
	const segments = [], gates = [];
	const sides = [
		{ length: width, x: (t) => t, z: () => -depth / 2, yaw: 0 },
		{ length: depth, x: () => width / 2, z: (t) => t, yaw: Math.PI / 2 },
		{ length: width, x: (t) => -t, z: () => depth / 2, yaw: 0 },
		{ length: depth, x: () => -width / 2, z: (t) => -t, yaw: Math.PI / 2 }
	];
	sides.forEach((side, sideIndex) => {
		const count = Math.max(1, Math.round(side.length / segmentLength));
		const step = side.length / count;
		for (let i = 0; i < count; i++) {
			const t = -side.length / 2 + (i + 0.5) * step;
			if (sideIndex === gateSide && Math.abs(t) < 2.4) continue;
			segments.push({ x: side.x(t), z: side.z(t), yaw: side.yaw, length: step, seed: seed * 4099 + sideIndex * 211 + i });
		}
		if (sideIndex === gateSide) gates.push({ x: side.x(0), z: side.z(0), yaw: side.yaw });
	});
	return { segments, gates };
}

// Small random height and tilt so repeated wall pieces never look machine-made.
export function boundaryVariation(seed) {
	return {
		height: 0.88 + hash01(seed) * 0.26,
		tilt: (hash01(seed + 1) - 0.5) * 0.07,
		lean: (hash01(seed + 2) - 0.5) * 0.05,
		shade: hash01(seed + 3)
	};
}
