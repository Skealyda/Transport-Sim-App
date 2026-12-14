export const BUILDING_KITS = Object.freeze(['house', 'barn', 'silo', 'castleTower', 'castleWall', 'block', 'skyscraper']);

const TINTS = Object.freeze({
	house: [0xf4ead2, 0xffffff, 0xf2dfb4, 0xecd0c0, 0xdde2e4, 0xf7f0e2],
	barn: [0xffffff, 0xf2e8e2, 0xe8dcd4],
	silo: [0xffffff, 0xeaf0f4, 0xe0e7eb],
	castleTower: [0xffffff, 0xece6dc, 0xdcd8d0],
	castleWall: [0xffffff, 0xece6dc, 0xdcd8d0],
	block: [0xd39d72, 0xc3cfd3, 0xbcae94, 0xdccbb2, 0xb8b8b0]
});

const HOUSE_TYPES = new Set(['house', 'residential', 'detached', 'semidetached_house', 'semi', 'terrace', 'bungalow', 'cabin', 'hut', 'farm', 'farmhouse', 'cottage', 'villa']);
const BARN_TYPES = new Set(['barn', 'farm_auxiliary', 'shed', 'stable', 'cowshed', 'sty', 'greenhouse']);
const SILO_TYPES = new Set(['silo', 'storage_tank', 'tank']);
const CASTLE_TYPES = new Set(['castle', 'fort', 'fortress', 'tower', 'city_wall', 'manor']);

// Maps OpenStreetMap building/historic tags to a low-poly kit; unknown small buildings become houses.
export function kitForOsmBuilding({ buildingType = null, historic = null, height = 6, footprint = 100 } = {}) {
	if (CASTLE_TYPES.has(historic) || CASTLE_TYPES.has(buildingType)) return 'castleTower';
	if (SILO_TYPES.has(buildingType)) return 'silo';
	if (BARN_TYPES.has(buildingType)) return 'barn';
	if (height >= 40) return 'skyscraper';
	if (HOUSE_TYPES.has(buildingType)) return height <= 14 ? 'house' : 'block';
	if (!buildingType || buildingType === 'yes') return height <= 9 && footprint <= 260 ? 'house' : 'block';
	return 'block';
}

export function kitTint(kit, seed) {
	const tints = TINTS[kit] || TINTS.block;
	let value = Math.imul((seed | 0) ^ 0x2c1b3c6d, 0x297a2d39);
	value ^= value >>> 15;
	return tints[(value >>> 0) % tints.length];
}

// Unit kits: footprint -0.5..0.5 on x/z, base at y=0, top at y=1. Instances scale to metres.
export function createBuildingKits(THREE) {
	const colour = new THREE.Color();

	function add(parts, geometry, hex, matrix) {
		const mesh = geometry.index ? geometry.toNonIndexed() : geometry;
		if (mesh !== geometry) geometry.dispose();
		if (matrix) mesh.applyMatrix4(matrix);
		colour.setHex(hex, THREE.SRGBColorSpace);
		const colours = new Float32Array(mesh.attributes.position.count * 3);
		for (let i = 0; i < colours.length; i += 3) colours.set([colour.r, colour.g, colour.b], i);
		mesh.setAttribute('color', new THREE.BufferAttribute(colours, 3));
		parts.push(mesh);
	}

	function box(parts, hex, x, y, z, sx, sy, sz, rotation = null) {
		const matrix = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
			rotation ? new THREE.Quaternion().setFromEuler(rotation) : new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
		add(parts, new THREE.BoxGeometry(1, 1, 1), hex, matrix);
	}

	function polygon(parts, hex, points, z, facing) {
		const vertices = [];
		for (let i = 1; i < points.length - 1; i++) {
			const triangle = [points[0], points[i], points[i + 1]];
			if (facing < 0) triangle.reverse();
			for (const [x, y] of triangle) vertices.push(x, y, z);
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
		add(parts, geometry, hex);
	}

	function slope(parts, hex, from, to, length, axis = 'x', thickness = 0.03) {
		// from/to are [across, y] pairs; the slab runs `length` along `axis`.
		const dx = to[0] - from[0], dy = to[1] - from[1];
		const angle = Math.atan2(dy, dx);
		const run = Math.hypot(dx, dy);
		const centreAcross = (from[0] + to[0]) / 2, centreY = (from[1] + to[1]) / 2;
		if (axis === 'x') box(parts, hex, 0, centreY, centreAcross, length, thickness, run, new THREE.Euler(-angle, 0, 0));
		else box(parts, hex, centreAcross, centreY, 0, run, thickness, length, new THREE.Euler(0, 0, angle));
	}

	function pane(parts, x, y, z, normal, width = 0.16, height = 0.16, glass = 0x26343f, frame = 0xf1eee6) {
		const thin = 0.016;
		if (normal === 'z') {
			box(parts, frame, x, y, z, width + 0.04, height + 0.04, thin * 0.6);
			box(parts, glass, x, y, z + Math.sign(z) * 0.004, width, height, thin);
		} else {
			box(parts, frame, x, y, z, thin * 0.6, height + 0.04, width + 0.04);
			box(parts, glass, x + Math.sign(x) * 0.004, y, z, thin, height, width);
		}
	}

	function house(parts) {
		const wall = 0xffffff, roof = 0xa2563e;
		box(parts, wall, 0, 0.31, 0, 1, 0.62, 1);
		for (const side of [-1, 1]) {
			const points = side > 0 ? [[0.5, 0.62], [-0.5, 0.62], [0, 0.98]] : [[-0.5, 0.62], [0.5, 0.62], [0, 0.98]];
			const vertices = points.flatMap(([z, y]) => [side * 0.5, y, z]);
			const geometry = new THREE.BufferGeometry();
			geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
			add(parts, geometry, wall);
			slope(parts, roof, [side * 0.58, 0.57], [0, 1], 1.1, 'x', 0.035);
		}
		box(parts, 0x8a4a3a, 0.26, 0.9, 0.14, 0.08, 0.28, 0.08);
		for (const side of [-1, 1]) {
			pane(parts, -0.28, 0.38, side * 0.5, 'z');
			pane(parts, 0.28, 0.38, side * 0.5, 'z');
			pane(parts, side * 0.5, 0.38, 0, 'x');
		}
		box(parts, 0x5a3a28, 0, 0.18, 0.506, 0.14, 0.34, 0.016);
		box(parts, 0xf1eee6, 0, 0.36, 0.503, 0.2, 0.03, 0.012);
	}

	function barn(parts) {
		const wall = 0xa8382c, roof = 0x4f5254, trim = 0xf2efe6;
		box(parts, wall, 0, 0.275, 0, 1, 0.55, 1);
		const gable = [[-0.5, 0.55], [0.5, 0.55], [0.3, 0.8], [0, 0.98], [-0.3, 0.8]];
		polygon(parts, wall, gable, 0.5, 1);
		polygon(parts, wall, gable, -0.5, -1);
		for (const side of [-1, 1]) {
			slope(parts, roof, [side * 0.56, 0.52], [side * 0.32, 0.81], 1.06, 'z', 0.035);
			slope(parts, roof, [side * 0.33, 0.8], [0, 0.995], 1.06, 'z', 0.035);
			for (const end of [-1, 1]) box(parts, trim, side * 0.49, 0.275, end * 0.49, 0.035, 0.55, 0.035);
		}
		for (const end of [-1, 1]) {
			const z = end * 0.505;
			box(parts, 0x6a2a22, 0, 0.21, z, 0.36, 0.42, 0.014);
			box(parts, trim, 0, 0.43, z, 0.42, 0.035, 0.02);
			for (const side of [-1, 1]) box(parts, trim, side * 0.195, 0.21, z, 0.035, 0.44, 0.02);
			for (const lean of [-1, 1]) box(parts, trim, 0, 0.21, z + end * 0.004, 0.026, 0.52, 0.016, new THREE.Euler(0, 0, lean * 0.7));
			pane(parts, 0, 0.7, z, 'z', 0.12, 0.12, 0x2a2420, trim);
		}
	}

	function silo(parts) {
		const body = 0xb9c2c6;
		add(parts, new THREE.CylinderGeometry(0.5, 0.5, 0.84, 12, 1, true), body, new THREE.Matrix4().makeTranslation(0, 0.42, 0));
		for (const y of [0.2, 0.45, 0.7]) {
			add(parts, new THREE.CylinderGeometry(0.508, 0.508, 0.025, 12, 1, true), 0x8e979b, new THREE.Matrix4().makeTranslation(0, y, 0));
		}
		add(parts, new THREE.SphereGeometry(0.5, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0xd4dadc,
			new THREE.Matrix4().compose(new THREE.Vector3(0, 0.84, 0), new THREE.Quaternion(), new THREE.Vector3(1, 0.32, 1)));
		box(parts, 0x5d6468, 0.5, 0.5, 0, 0.03, 0.9, 0.08);
	}

	function battlements(parts, hex, count, place) {
		for (let i = 0; i < count; i++) place(i, (x, y, z, sx, sy, sz, rotation) => box(parts, hex, x, y, z, sx, sy, sz, rotation));
	}

	function castleTower(parts) {
		const stone = 0x9c978b;
		add(parts, new THREE.CylinderGeometry(0.45, 0.5, 0.86, 10), stone, new THREE.Matrix4().makeTranslation(0, 0.43, 0));
		add(parts, new THREE.CylinderGeometry(0.53, 0.5, 0.06, 10), 0x8d887d, new THREE.Matrix4().makeTranslation(0, 0.89, 0));
		battlements(parts, stone, 10, (i, place) => {
			const angle = i / 10 * Math.PI * 2;
			place(Math.cos(angle) * 0.49, 0.96, Math.sin(angle) * 0.49, 0.15, 0.09, 0.1, new THREE.Euler(0, -angle, 0));
		});
		for (const [angle, y] of [[0.3, 0.38], [1.9, 0.62], [3.5, 0.4], [5.1, 0.66]]) {
			box(parts, 0x1f2328, Math.cos(angle) * 0.47, y, Math.sin(angle) * 0.47, 0.03, 0.13, 0.045, new THREE.Euler(0, -angle, 0));
		}
	}

	function castleWall(parts) {
		const stone = 0x9c978b;
		box(parts, stone, 0, 0.42, 0, 1, 0.84, 1);
		box(parts, 0x8d887d, 0, 0.86, 0, 1.08, 0.04, 1.02);
		battlements(parts, stone, 7, (i, place) => {
			const z = -0.45 + i * 0.15;
			for (const side of [-1, 1]) place(side * 0.42, 0.93, z, 0.16, 0.12, 0.08);
		});
	}

	function block(parts) {
		box(parts, 0xffffff, 0, 0.47, 0, 1, 0.94, 1);
		box(parts, 0x6b5345, 0, 0.965, 0, 1.04, 0.05, 1.04);
		box(parts, 0x8c8a84, 0.22, 1, -0.18, 0.18, 0.06, 0.14);
		for (const y of [0.2, 0.47, 0.74]) {
			for (const side of [-1, 1]) {
				box(parts, 0x2d3d48, 0, y, side * 0.504, 0.86, 0.12, 0.012);
				box(parts, 0x2d3d48, side * 0.504, y, 0, 0.012, 0.12, 0.86);
			}
		}
		box(parts, 0x3a2e28, 0, 0.07, 0.506, 0.16, 0.14, 0.012);
	}

	function merge(parts) {
		const positions = [], colours = [];
		for (const geometry of parts) {
			positions.push(...geometry.attributes.position.array);
			colours.push(...geometry.attributes.color.array);
			geometry.dispose();
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
		geometry.computeVertexNormals();
		geometry.computeBoundingSphere();
		return geometry;
	}

	function skyscraper(parts) {
		box(parts, 0x92a8b4, 0, 0.44, 0, 1, 0.88, 1);
		box(parts, 0x547788, 0, 0.93, 0, 0.72, 0.1, 0.72);
		for (const side of [-1, 1]) {
			box(parts, 0x284958, 0, 0.46, side * 0.504, 0.92, 0.82, 0.01);
			box(parts, 0x284958, side * 0.504, 0.46, 0, 0.01, 0.82, 0.92);
			for (let floor = 1; floor < 17; floor++) {
				const y = floor * 0.05;
				box(parts, 0xaec4cd, 0, y, side * 0.512, 0.94, 0.004, 0.015);
				box(parts, 0xaec4cd, side * 0.512, y, 0, 0.015, 0.004, 0.94);
			}
		}
	}

	const builders = { house, barn, silo, castleTower, castleWall, block, skyscraper };
	return Object.fromEntries(BUILDING_KITS.map(kit => {
		const parts = [];
		builders[kit](parts);
		return [kit, merge(parts)];
	}));
}
