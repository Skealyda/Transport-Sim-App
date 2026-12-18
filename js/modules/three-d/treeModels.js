// Indices match the instance buckets in worldView.js and the species ids used by scenery.js.
export const SPECIES = Object.freeze({
	broadleaf: 0, tallBroadleaf: 1, conifer: 2, blossom: 3, palm: 4,
	tallPine: 5, birch: 6, acacia: 7, bamboo: 8, cactus: 9, scrub: 10,
	banyan: 11, bambooClump: 12, alpineShrub: 13, mangrove: 14
});

// `bark`/`leaves` name entries in the worldView materials table; `foliage` names a biome palette.
export const TREE_SPECIES = Object.freeze([
	{ id: 'broadleaf', bark: 'trunk', leaves: 'leaf', foliage: 'deciduous', height: [7, 18], width: [0.9, 1.15] },
	{ id: 'tallBroadleaf', bark: 'trunk', leaves: 'leaf', foliage: 'deciduous', height: [9, 20], width: [0.85, 1.05] },
	{ id: 'conifer', bark: 'trunk', leaves: 'leaf', foliage: 'evergreen', height: [9, 20], width: [0.85, 1.1] },
	{ id: 'blossom', bark: 'trunk', leaves: 'leaf', foliage: 'blossom', height: [6, 12], width: [0.95, 1.2] },
	{ id: 'palm', bark: 'trunk', leaves: 'palmLeaf', foliage: 'palm', height: [8, 16], width: [0.9, 1.1] },
	{ id: 'tallPine', bark: 'trunk', leaves: 'leaf', foliage: 'pine', height: [20, 40], width: [0.85, 1.1] },
	{ id: 'birch', bark: 'birchBark', leaves: 'leaf', foliage: 'birch', height: [10, 20], width: [0.85, 1.1] },
	{ id: 'acacia', bark: 'trunk', leaves: 'leaf', foliage: 'acacia', height: [6, 11], width: [0.9, 1.25] },
	{ id: 'bamboo', bark: 'bamboo', leaves: 'palmLeaf', foliage: 'bamboo', height: [9, 16], width: [0.9, 1.2] },
	{ id: 'cactus', bark: null, leaves: 'cactus', foliage: 'cactus', height: [3, 9], width: [0.9, 1.1] },
	{ id: 'scrub', bark: null, leaves: 'leaf', foliage: 'scrub', height: [0.8, 2.2], width: [1.1, 1.6] },
	{ id: 'banyan', bark: 'trunk', leaves: 'leaf', foliage: 'banyan', height: [10, 18], width: [1.5, 2.1] },
	{ id: 'bambooClump', bark: 'bamboo', leaves: 'palmLeaf', foliage: 'bamboo', height: [7, 13], width: [1.1, 1.5] },
	{ id: 'alpineShrub', bark: null, leaves: 'leaf', foliage: 'alpine', height: [0.5, 1.4], width: [1.1, 1.7] },
	{ id: 'mangrove', bark: 'trunk', leaves: 'leaf', foliage: 'mangrove', height: [4, 9], width: [1.1, 1.5] }
].map(Object.freeze));

// The models are one metre tall; instances scale them to their chosen height.
export function createTreeModels(THREE, { lowDetail = false } = {}) {
	const up = new THREE.Vector3(0, 1, 0);

	function addPart(parts, geometry, position, scale, quaternion = new THREE.Quaternion(), flat = false) {
		const mesh = geometry.index ? geometry.toNonIndexed() : geometry;
		if (mesh !== geometry) geometry.dispose();
		mesh.applyMatrix4(new THREE.Matrix4().compose(position, quaternion, scale));
		if (flat) mesh.computeVertexNormals();
		parts.push(mesh);
	}

	function branch(parts, start, end, radius, tip = radius * 0.45, segments = 5, flat = false) {
		const delta = end.clone().sub(start);
		addPart(parts, new THREE.CylinderGeometry(tip, radius, 1, segments),
			start.clone().add(end).multiplyScalar(0.5),
			new THREE.Vector3(1, delta.length(), 1),
			new THREE.Quaternion().setFromUnitVectors(up, delta.normalize()), flat);
	}

	function foliage(parts, x, y, z, width, height, seed, depth = width) {
		const geometry = new THREE.IcosahedronGeometry(1, 0);
		const positions = geometry.attributes.position;
		for (let i = 0; i < positions.count; i++) {
			const variation = 1 + 0.12 * Math.sin(positions.getX(i) * 11 + positions.getY(i) * 17 + seed);
			positions.setXYZ(i, positions.getX(i) * variation, positions.getY(i) * variation, positions.getZ(i) * variation);
		}
		geometry.computeVertexNormals();
		addPart(parts, geometry, new THREE.Vector3(x, y, z), new THREE.Vector3(width, height, depth));
	}

	function triangles(parts, vertices) {
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
		geometry.computeVertexNormals();
		parts.push(geometry);
	}

	function broadleaf(bark, leaves, species) {
		const tall = species === 1;
		branch(bark, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.012, 0.86, 0), 0.035, 0.009);
		for (let i = 0; i < (lowDetail ? 3 : 12); i++) {
			const angle = i * 2.399 + species * 0.6;
			const y = 0.40 + (i % 4) * 0.075;
			const length = (tall ? 0.19 : 0.26) * (0.78 + (i % 5) * 0.055);
			const x = Math.cos(angle) * length;
			const z = Math.sin(angle) * length;
			const tip = new THREE.Vector3(x, y + 0.23, z);
			branch(bark, new THREE.Vector3(0, y, 0), tip, 0.013, 0.004);
			foliage(leaves, x, tip.y, z, length * 0.63, 0.12, i);
			if (!lowDetail) foliage(leaves, x * 0.65, tip.y + 0.09, z * 0.65, length * 0.58, 0.115, i + 13);
		}
		foliage(leaves, 0, 0.87, 0, tall ? 0.15 : 0.19, 0.13, species);
	}

	function conifer(bark, leaves) {
		branch(bark, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.98, 0), 0.028, 0.004);
		for (let level = 0; level < (lowDetail ? 3 : 5); level++) {
			const y = 0.34 + level * (lowDetail ? 0.2 : 0.12);
			const length = 0.28 * (1 - level * 0.15);
			for (let i = 0; i < (lowDetail ? 3 : 6); i++) {
				const angle = i * Math.PI / 3 + level * 0.45;
				const x = Math.cos(angle) * length;
				const z = Math.sin(angle) * length;
				branch(bark, new THREE.Vector3(0, y, 0), new THREE.Vector3(x, y + 0.04, z), 0.007, 0.002);
				foliage(leaves, x * 0.68, y + 0.08, z * 0.68, length * 0.48, 0.095, i + level * 7);
			}
		}
		foliage(leaves, 0, 0.9, 0, 0.075, 0.1, 23);
	}

	function palm(bark, leaves) {
		for (let i = 0; i < 5; i++) {
			const start = new THREE.Vector3(i * 0.003, i * 0.17, 0);
			const end = new THREE.Vector3((i + 1) * 0.003, (i + 1) * 0.17, 0);
			branch(bark, start, end, 0.027 - i * 0.002, 0.024 - i * 0.002);
		}
		const vertices = [];
		const crown = new THREE.Vector3(0.015, 0.85, 0);
		for (let i = 0; i < (lowDetail ? 5 : 10); i++) {
			const angle = i * Math.PI * 2 / (lowDetail ? 5 : 10);
			const radial = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
			const side = new THREE.Vector3(-radial.z, 0, radial.x);
			const point = t => crown.clone().addScaledVector(radial, 0.39 * t).add(new THREE.Vector3(0, 0.12 * Math.sin(Math.PI * t) - 0.14 * t * t, 0));
			const steps = lowDetail ? 2 : 5;
			for (let j = 0; j < steps; j++) {
				const a = point(j / steps), b = point((j + 1) / steps);
				branch(bark, a, b, 0.003, 0.0015);
				for (const sign of [-1, 1]) {
					const tip = a.clone().lerp(b, 0.65).addScaledVector(side, sign * 0.075 * (1 - j / 6));
					tip.y -= 0.03;
					vertices.push(a.x, a.y, a.z, b.x, b.y, b.z, tip.x, tip.y, tip.z);
				}
			}
		}
		triangles(leaves, vertices);
	}

	// Bare column for the lower ~60%, then a small stack of six-sided cones.
	function tallPine(bark, leaves) {
		branch(bark, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.004, 0.97, 0), 0.016, 0.005, 6);
		for (let i = 0; i < 4; i++) {
			const angle = i * 2.1;
			const y = 0.66 + i * 0.075;
			branch(bark, new THREE.Vector3(0, y - 0.04, 0), new THREE.Vector3(Math.cos(angle) * 0.05, y - 0.02, Math.sin(angle) * 0.05), 0.004, 0.0015, 4);
		}
		const layers = [[0.645, 0.115, 0.15], [0.735, 0.095, 0.14], [0.82, 0.075, 0.13], [0.9, 0.05, 0.13]];
		layers.forEach(([y, radius, height], i) => {
			addPart(leaves, new THREE.ConeGeometry(radius, height, 6), new THREE.Vector3((i % 2) * 0.006, y, 0),
				new THREE.Vector3(1, 1, 1), new THREE.Quaternion().setFromAxisAngle(up, i * 0.5), true);
		});
		addPart(leaves, new THREE.ConeGeometry(0.028, 0.08, 6), new THREE.Vector3(0.004, 0.975, 0), new THREE.Vector3(1, 1, 1), undefined, true);
	}

	function birch(bark, leaves) {
		const trunk = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.012, 0.35, 0.004), new THREE.Vector3(-0.006, 0.7, 0.01), new THREE.Vector3(0.008, 0.96, 0)];
		for (let i = 0; i < trunk.length - 1; i++) branch(bark, trunk[i], trunk[i + 1], 0.017 - i * 0.004, 0.014 - i * 0.004, 6);
		const clumps = [[0.07, 0.62, 0.02, 0.085], [-0.06, 0.7, -0.04, 0.08], [0.03, 0.78, -0.07, 0.075], [-0.05, 0.84, 0.06, 0.07], [0.05, 0.89, 0.04, 0.065], [0, 0.96, 0, 0.055]];
		clumps.forEach(([x, y, z, size], i) => {
			const stem = new THREE.Vector3(0, y - 0.12, 0);
			if (i < 5) branch(bark, stem, new THREE.Vector3(x * 0.8, y - 0.02, z * 0.8), 0.005, 0.002, 4);
			foliage(leaves, x, y, z, size, size * 1.25, i * 5 + 3, size * 0.9);
		});
	}

	// Forked trunk under a wide, flat umbrella crown.
	function acacia(bark, leaves) {
		const fork = new THREE.Vector3(0.01, 0.42, 0);
		branch(bark, new THREE.Vector3(0, 0, 0), fork, 0.04, 0.026);
		const tops = [new THREE.Vector3(0.2, 0.8, 0.05), new THREE.Vector3(-0.17, 0.78, -0.08), new THREE.Vector3(0.02, 0.84, 0.19)];
		for (const top of tops) branch(bark, fork, top, 0.022, 0.009);
		foliage(leaves, 0.01, 0.86, 0.04, 0.5, 0.08, 7);
		foliage(leaves, 0.2, 0.82, 0.03, 0.24, 0.06, 11);
		foliage(leaves, -0.18, 0.8, -0.07, 0.22, 0.055, 17);
		foliage(leaves, 0.03, 0.83, 0.2, 0.2, 0.05, 29);
	}

	// A clump of jointed, tapered stems with small blades near the tops.
	function bamboo(bark, leaves) {
		const blades = [];
		for (let i = 0; i < 11; i++) {
			const angle = i * 2.399;
			const spread = 0.018 + (i % 4) * 0.012;
			const base = new THREE.Vector3(Math.cos(angle) * spread, 0, Math.sin(angle) * spread);
			const height = 0.78 + ((i * 7) % 5) * 0.055;
			const top = new THREE.Vector3(base.x * 2.6, height, base.z * 2.6);
			branch(bark, base, top, 0.0065, 0.0035, 4);
			const axis = top.clone().sub(base).normalize();
			for (let j = 1; j <= 5; j++) {
				const t = j / 6.2;
				const joint = base.clone().lerp(top, t);
				addPart(bark, new THREE.CylinderGeometry(0.0072 - t * 0.0028, 0.0072 - t * 0.0028, 0.008, 4, 1, true), joint,
					new THREE.Vector3(1, 1, 1), new THREE.Quaternion().setFromUnitVectors(up, axis));
			}
			for (let j = 0; j < 4; j++) {
				const at = base.clone().lerp(top, 0.72 + j * 0.07);
				const bladeAngle = angle + j * 1.7;
				const out = new THREE.Vector3(Math.cos(bladeAngle), -0.25, Math.sin(bladeAngle)).multiplyScalar(0.075);
				const side = new THREE.Vector3(-Math.sin(bladeAngle), 0, Math.cos(bladeAngle)).multiplyScalar(0.009);
				const mid = at.clone().addScaledVector(out, 0.45);
				const tip = at.clone().add(out);
				blades.push(at.x, at.y, at.z, mid.x + side.x, mid.y, mid.z + side.z, tip.x, tip.y, tip.z);
				blades.push(at.x, at.y, at.z, tip.x, tip.y, tip.z, mid.x - side.x, mid.y, mid.z - side.z);
			}
		}
		triangles(leaves, blades);
	}

	// Saguaro column with two bent arms; the body takes the instance colour.
	function cactus(body) {
		branch(body, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.92, 0), 0.085, 0.075, 8, true);
		addPart(body, new THREE.SphereGeometry(0.075, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.Vector3(0, 0.92, 0),
			new THREE.Vector3(1, 0.9, 1), undefined, true);
		for (const [side, y, reach, rise] of [[1, 0.38, 0.19, 0.33], [-1, 0.52, 0.16, 0.24]]) {
			const elbow = new THREE.Vector3(side * reach, y + 0.05, 0.01);
			const top = new THREE.Vector3(side * (reach + 0.015), y + 0.05 + rise, 0.01);
			branch(body, new THREE.Vector3(0, y, 0), elbow, 0.05, 0.048, 8, true);
			addPart(body, new THREE.SphereGeometry(0.049, 8, 4), elbow, new THREE.Vector3(1, 1, 1), undefined, true);
			branch(body, elbow, top, 0.049, 0.044, 8, true);
			addPart(body, new THREE.SphereGeometry(0.044, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2), top, new THREE.Vector3(1, 0.9, 1), undefined, true);
		}
	}

	// Low desert/moor bush built from squashed icosahedra.
	function scrub(body) {
		const clumps = [[0, 0.42, 0, 0.42, 0.42], [0.26, 0.3, 0.12, 0.3, 0.3], [-0.24, 0.3, -0.08, 0.32, 0.28], [0.08, 0.32, -0.27, 0.28, 0.27], [-0.1, 0.62, 0.1, 0.26, 0.36]];
		clumps.forEach(([x, y, z, width, height], i) => foliage(body, x, y, z, width, height, i * 3 + 1, width * 0.92));
	}

	// Short massive trunk, wide flat-topped canopy and a few aerial prop roots.
	function banyan(bark, leaves) {
		branch(bark, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.01, 0.5, 0), 0.075, 0.055, 7);
		const limbs = lowDetail ? 3 : 6;
		for (let i = 0; i < limbs; i++) {
			const angle = i * Math.PI * 2 / limbs + 0.3;
			const reach = 0.36 + (i % 3) * 0.04;
			const end = new THREE.Vector3(Math.cos(angle) * reach, 0.64 + (i % 2) * 0.04, Math.sin(angle) * reach);
			branch(bark, new THREE.Vector3(0, 0.44, 0), end, 0.03, 0.014, 5);
			if (i < (lowDetail ? 2 : 5)) {
				const root = new THREE.Vector3(end.x * 0.82, 0, end.z * 0.82);
				branch(bark, new THREE.Vector3(end.x * 0.82, end.y - 0.02, end.z * 0.82), root, 0.008, 0.012, 4);
			}
		}
		foliage(leaves, 0, 0.84, 0, 0.5, 0.1, 31);
		const clumps = lowDetail ? 3 : 9;
		for (let i = 0; i < clumps; i++) {
			const angle = i * 2.399;
			const radius = 0.22 + (i % 3) * 0.11;
			foliage(leaves, Math.cos(angle) * radius, 0.76 + (i % 2) * 0.05, Math.sin(angle) * radius, 0.22, 0.09, i * 5 + 2);
		}
	}

	// Tight clump of tall arching culms that fan out into feathery tops.
	function bambooClump(bark, leaves) {
		const blades = [];
		const culms = lowDetail ? 7 : 16;
		for (let i = 0; i < culms; i++) {
			const angle = i * 2.399;
			const spread = 0.008 + (i % 5) * 0.007;
			const base = new THREE.Vector3(Math.cos(angle) * spread, 0, Math.sin(angle) * spread);
			const lean = 0.09 + (i % 4) * 0.035;
			const mid = new THREE.Vector3(Math.cos(angle) * lean * 0.45, 0.55, Math.sin(angle) * lean * 0.45);
			const top = new THREE.Vector3(Math.cos(angle) * lean, 0.86 + ((i * 3) % 5) * 0.025, Math.sin(angle) * lean);
			branch(bark, base, mid, 0.006, 0.005, 4);
			branch(bark, mid, top, 0.005, 0.0025, 4);
			const sprays = lowDetail ? 3 : 7;
			for (let j = 0; j < sprays; j++) {
				const at = mid.clone().lerp(top, 0.35 + j * 0.65 / sprays);
				const bladeAngle = angle + (j - sprays / 2) * 0.55;
				const out = new THREE.Vector3(Math.cos(bladeAngle), -0.42, Math.sin(bladeAngle)).multiplyScalar(0.055 + (j % 3) * 0.012);
				const side = new THREE.Vector3(-Math.sin(bladeAngle), 0, Math.cos(bladeAngle)).multiplyScalar(0.006);
				const tip = at.clone().add(out);
				const middle = at.clone().addScaledVector(out, 0.5);
				blades.push(at.x, at.y, at.z, middle.x + side.x, middle.y, middle.z + side.z, tip.x, tip.y, tip.z);
				blades.push(at.x, at.y, at.z, tip.x, tip.y, tip.z, middle.x - side.x, middle.y, middle.z - side.z);
			}
		}
		triangles(leaves, blades);
	}

	// Low cushion/juniper mound with a few upright sprays; no trunk.
	function alpineShrub(body) {
		foliage(body, 0, 0.4, 0, 0.55, 0.38, 41, 0.5);
		const cushions = lowDetail ? 2 : 5;
		for (let i = 0; i < cushions; i++) {
			const angle = i * Math.PI * 2 / cushions + 0.4;
			foliage(body, Math.cos(angle) * 0.42, 0.21, Math.sin(angle) * 0.4, 0.26, 0.19, i * 7 + 5, 0.24);
		}
		for (let i = 0; i < (lowDetail ? 1 : 3); i++) {
			const angle = i * 2.1;
			addPart(body, new THREE.ConeGeometry(0.09, 0.42, 5), new THREE.Vector3(Math.cos(angle) * 0.14, 0.68, Math.sin(angle) * 0.14),
				new THREE.Vector3(1, 1, 1), new THREE.Quaternion().setFromAxisAngle(up, angle), true);
		}
	}

	// Trunk raised on arching stilt roots under a dense, low and broad canopy.
	function mangrove(bark, leaves) {
		branch(bark, new THREE.Vector3(0, 0.3, 0), new THREE.Vector3(0.01, 0.66, 0), 0.032, 0.02, 6);
		const roots = lowDetail ? 4 : 8;
		for (let i = 0; i < roots; i++) {
			const angle = i * Math.PI * 2 / roots + 0.2;
			const reach = 0.3 + (i % 3) * 0.04;
			const start = new THREE.Vector3(0, 0.3 + (i % 2) * 0.06, 0);
			const elbow = new THREE.Vector3(Math.cos(angle) * reach * 0.5, 0.36 + (i % 2) * 0.05, Math.sin(angle) * reach * 0.5);
			const foot = new THREE.Vector3(Math.cos(angle) * reach, 0, Math.sin(angle) * reach);
			branch(bark, start, elbow, 0.014, 0.012, 4);
			branch(bark, elbow, foot, 0.012, 0.009, 4);
		}
		for (let i = 0; i < (lowDetail ? 2 : 5); i++) {
			const angle = i * 2.399;
			branch(bark, new THREE.Vector3(0, 0.58, 0), new THREE.Vector3(Math.cos(angle) * 0.2, 0.74, Math.sin(angle) * 0.2), 0.012, 0.005, 4);
		}
		foliage(leaves, 0, 0.8, 0, 0.36, 0.14, 51);
		const clumps = lowDetail ? 3 : 8;
		for (let i = 0; i < clumps; i++) {
			const angle = i * Math.PI * 2 / clumps;
			foliage(leaves, Math.cos(angle) * 0.26, 0.7 + (i % 2) * 0.05, Math.sin(angle) * 0.26, 0.17, 0.11, i * 3 + 17);
		}
	}

	function combine(parts) {
		if (!parts.length) return null;
		const positions = [], normals = [], uvs = [];
		for (const geometry of parts) {
			positions.push(...geometry.attributes.position.array);
			normals.push(...geometry.attributes.normal.array);
			if (geometry.attributes.uv) uvs.push(...geometry.attributes.uv.array);
			else for (let i = 0; i < geometry.attributes.position.count; i++) uvs.push(0, 0);
			geometry.dispose();
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
		geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
		geometry.computeBoundingSphere();
		return geometry;
	}

	return TREE_SPECIES.map((_, species) => {
		const bark = [], leaves = [];
		if (species === SPECIES.conifer) conifer(bark, leaves);
		else if (species === SPECIES.palm) palm(bark, leaves);
		else if (species === SPECIES.tallPine) tallPine(bark, leaves);
		else if (species === SPECIES.birch) birch(bark, leaves);
		else if (species === SPECIES.acacia) acacia(bark, leaves);
		else if (species === SPECIES.bamboo) bamboo(bark, leaves);
		else if (species === SPECIES.cactus) cactus(leaves);
		else if (species === SPECIES.scrub) scrub(leaves);
		else if (species === SPECIES.banyan) banyan(bark, leaves);
		else if (species === SPECIES.bambooClump) bambooClump(bark, leaves);
		else if (species === SPECIES.alpineShrub) alpineShrub(leaves);
		else if (species === SPECIES.mangrove) mangrove(bark, leaves);
		else broadleaf(bark, leaves, species);
		if (!TREE_SPECIES[species].bark) bark.forEach(geometry => geometry.dispose());
		return { bark: TREE_SPECIES[species].bark ? combine(bark) : null, leaves: combine(leaves) };
	});
}
