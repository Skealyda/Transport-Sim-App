export const BUILDING_KITS = Object.freeze([
	'house', 'barn', 'silo', 'castleTower', 'castleWall', 'block', 'skyscraper', 'simple',
	'hut', 'flatRoofHouse', 'flatRoofTankHouse', 'tileRoofHouse', 'stiltHouse', 'alpineHouse', 'stall', 'shrine'
]);

// Generated regional kits for South Asian scenery; illustrative, not mapped building types.
export const REGIONAL_BUILDING_KITS = Object.freeze(['hut', 'flatRoofHouse', 'flatRoofTankHouse', 'tileRoofHouse', 'stiltHouse', 'alpineHouse', 'stall', 'shrine']);

const TINTS = Object.freeze({
	house: [0xf4ead2, 0xffffff, 0xf2dfb4, 0xecd0c0, 0xdde2e4, 0xf7f0e2],
	barn: [0xffffff, 0xf2e8e2, 0xe8dcd4],
	silo: [0xffffff, 0xeaf0f4, 0xe0e7eb],
	castleTower: [0xffffff, 0xece6dc, 0xdcd8d0],
	castleWall: [0xffffff, 0xece6dc, 0xdcd8d0],
	block: [0xd39d72, 0xc3cfd3, 0xbcae94, 0xdccbb2, 0xb8b8b0],
	hut: [0xffffff, 0xf2e2cc, 0xe6d2b6, 0xfff0dc],
	flatRoofHouse: [0xffffff, 0xf6d6d6, 0xd6e4f2, 0xf6ecc0, 0xe8e0d0, 0xd8eedc],
	flatRoofTankHouse: [0xffffff, 0xf6d6d6, 0xd6e4f2, 0xf6ecc0, 0xe8e0d0, 0xd8eedc],
	tileRoofHouse: [0xfff8e8, 0xf2dcae, 0xe8c890, 0xffffff],
	stiltHouse: [0xffffff, 0xf0e4cc, 0xe0d0b0],
	alpineHouse: [0xffffff, 0xe8e4dc, 0xd8d4cc, 0xf0ece4],
	stall: [0xffb060, 0x7fb0ff, 0xff8070, 0x90d070, 0xffe070, 0xffffff],
	shrine: [0xffffff, 0xf4e2c0, 0xf0c890, 0xffe8d8]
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

	function simple(parts) {
		box(parts, 0xffffff, 0, 0.5, 0, 1, 1, 1);
	}

	// Gable triangle on the x = `x` plane, facing outwards; points are [z, y].
	function gable(parts, hex, x, back, front, apex) {
		const points = x > 0 ? [front, back, apex] : [back, front, apex];
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(([z, y]) => [x, y, z]), 3));
		add(parts, geometry, hex);
	}

	function cylinder(parts, hex, x, y, z, top, bottom, height, segments = 10, open = false) {
		add(parts, new THREE.CylinderGeometry(top, bottom, height, segments, 1, open), hex, new THREE.Matrix4().makeTranslation(x, y, z));
	}

	// Round mud-walled hut under a conical thatch.
	function hut(parts) {
		cylinder(parts, 0xb8a080, 0, 0.025, 0, 0.47, 0.5, 0.05);
		cylinder(parts, 0xd2ae84, 0, 0.29, 0, 0.42, 0.45, 0.48, 10, true);
		add(parts, new THREE.ConeGeometry(0.56, 0.54, 10), 0xb89a5c, new THREE.Matrix4().makeTranslation(0, 0.77, 0));
		box(parts, 0x3a2a1c, 0, 0.19, 0.44, 0.16, 0.3, 0.04);
		box(parts, 0x8a6a40, 0, 1.02, 0, 0.04, 0.06, 0.04);
	}

	// Plastered brick box with a parapet, sunshade and painted window frames.
	function flatRoofHouse(parts, tank = false) {
		const wall = 0xffffff, top = tank ? 0.8 : 0.88;
		box(parts, wall, 0, top / 2, 0, 1, top, 1);
		box(parts, 0x9a8e80, 0, top + 0.005, 0, 0.94, 0.01, 0.94);
		for (const side of [-1, 1]) {
			box(parts, wall, 0, top + 0.05, side * 0.48, 1, 0.1, 0.04);
			box(parts, wall, side * 0.48, top + 0.05, 0, 0.04, 0.1, 0.92);
			pane(parts, side * 0.25, top * 0.55, 0.5, 'z', 0.15, 0.17, 0x26343f, 0x5f8ea4);
			pane(parts, side * 0.5, top * 0.55, 0, 'x', 0.15, 0.17, 0x26343f, 0x5f8ea4);
		}
		box(parts, 0xd8d0c4, 0, top * 0.55 + 0.13, 0.53, 0.86, 0.025, 0.07);
		box(parts, 0x5a3a28, 0, 0.18, 0.506, 0.15, 0.34, 0.016);
		if (tank) {
			box(parts, 0x6a6660, -0.24, top + 0.03, -0.2, 0.26, 0.06, 0.26);
			cylinder(parts, 0x1d1f22, -0.24, top + 0.13, -0.2, 0.1, 0.11, 0.14, 8);
			cylinder(parts, 0x1d1f22, -0.24, top + 0.21, -0.2, 0.03, 0.1, 0.03, 8);
		}
	}

	// Pitched clay-tile roof over plastered walls with a front verandah on posts.
	function tileRoofHouse(parts) {
		const roof = 0xb5523a;
		box(parts, 0xb0a090, 0, 0.03, 0.04, 1, 0.06, 1);
		box(parts, 0xffffff, 0, 0.3, -0.08, 0.92, 0.54, 0.76);
		for (const side of [-1, 1]) gable(parts, 0xffffff, side * 0.46, [-0.46, 0.56], [0.3, 0.56], [-0.08, 0.95]);
		slope(parts, roof, [-0.58, 0.5], [-0.08, 1.0], 1.04, 'x', 0.035);
		slope(parts, roof, [0.42, 0.5], [-0.08, 1.0], 1.04, 'x', 0.035);
		slope(parts, roof, [0.32, 0.6], [0.58, 0.42], 1.02, 'x', 0.03);
		for (const x of [-0.44, -0.15, 0.15, 0.44]) box(parts, 0x6a4a30, x, 0.27, 0.5, 0.05, 0.46, 0.05);
		box(parts, 0x5a3a28, 0, 0.22, 0.305, 0.16, 0.38, 0.016);
		pane(parts, -0.3, 0.32, 0.3, 'z', 0.14, 0.15, 0x26343f, 0x5a7a4a);
		pane(parts, 0.3, 0.32, 0.3, 'z', 0.14, 0.15, 0x26343f, 0x5a7a4a);
	}

	// Bamboo-walled house raised on posts with a ladder and steep thatched roof.
	function stiltHouse(parts) {
		const wood = 0x6b5136;
		for (const x of [-0.4, 0, 0.4]) for (const z of [-0.38, 0.38]) box(parts, wood, x, 0.19, z, 0.05, 0.38, 0.05);
		box(parts, 0x8a6a48, 0, 0.39, 0, 1, 0.04, 1);
		box(parts, 0xe0c896, 0, 0.575, 0, 0.86, 0.33, 0.8);
		for (const side of [-1, 1]) {
			gable(parts, 0xe0c896, side * 0.43, [-0.4, 0.74], [0.4, 0.74], [0, 0.97]);
			slope(parts, 0xa88a56, [side * 0.58, 0.66], [0, 1.0], 1.08, 'x', 0.035);
		}
		for (const x of [-0.08, 0.08]) box(parts, wood, x, 0.225, 0.55, 0.025, 0.46, 0.025, new THREE.Euler(-0.38, 0, 0));
		for (const y of [0.1, 0.22, 0.34]) box(parts, wood, 0, y, 0.64 - y * 0.4, 0.16, 0.02, 0.02);
		box(parts, 0x3a2a1c, 0.2, 0.55, 0.402, 0.15, 0.27, 0.012);
		pane(parts, -0.22, 0.6, 0.4, 'z', 0.14, 0.1, 0x2a2420, wood);
	}

	// Stone house with a timber band, low slate roof and chimney.
	function alpineHouse(parts) {
		const timber = 0x6a4a32;
		box(parts, 0xa8a49c, 0, 0.31, 0, 1, 0.62, 1);
		box(parts, timber, 0, 0.6, 0, 1.02, 0.05, 1.02);
		for (const side of [-1, 1]) {
			gable(parts, 0xa8a49c, side * 0.5, [-0.5, 0.62], [0.5, 0.62], [0, 0.8]);
			slope(parts, 0x4c5058, [side * 0.58, 0.58], [0, 0.82], 1.08, 'x', 0.04);
			pane(parts, side * 0.28, 0.38, 0.5, 'z', 0.12, 0.13, 0x1e2428, timber);
			pane(parts, side * 0.5, 0.38, 0, 'x', 0.12, 0.13, 0x1e2428, timber);
		}
		box(parts, 0x8a8680, 0.28, 0.86, -0.14, 0.1, 0.28, 0.1);
		box(parts, 0x3a2a1c, 0, 0.17, 0.506, 0.15, 0.32, 0.016);
	}

	// Open-fronted roadside stall with counter, awning and signboard.
	function stall(parts) {
		box(parts, 0xd8cfc0, 0, 0.42, -0.46, 1, 0.84, 0.06);
		for (const side of [-1, 1]) {
			box(parts, 0xd8cfc0, side * 0.48, 0.42, 0, 0.04, 0.84, 0.9);
			box(parts, 0x5a4a3a, side * 0.47, 0.43, 0.46, 0.04, 0.86, 0.04);
		}
		box(parts, 0x8a6a48, 0, 0.22, 0.3, 0.96, 0.44, 0.2);
		box(parts, 0x8a8a8a, 0, 0.86, 0, 1.02, 0.03, 1.02);
		slope(parts, 0xffffff, [0.44, 0.88], [0.62, 0.72], 1.04, 'x', 0.02);
		box(parts, 0xffffff, 0, 0.93, 0.42, 0.9, 0.12, 0.03);
		[[0xd8a040, -0.3], [0x5a9a40, 0], [0xc04030, 0.3]].forEach(([hex, x]) => box(parts, hex, x, 0.47, 0.3, 0.2, 0.06, 0.14));
	}

	// Small roadside shrine with a tapered tower and pennant.
	function shrine(parts) {
		box(parts, 0xd8d0c0, 0, 0.05, 0, 1, 0.1, 1);
		box(parts, 0xd8d0c0, 0, 0.03, 0.52, 0.4, 0.06, 0.06);
		box(parts, 0xffffff, 0, 0.32, -0.04, 0.6, 0.44, 0.6);
		box(parts, 0x2a1a14, 0, 0.24, 0.262, 0.16, 0.28, 0.012);
		add(parts, new THREE.CylinderGeometry(0.05, 0.34, 0.42, 4), 0xffffff,
			new THREE.Matrix4().compose(new THREE.Vector3(0, 0.75, -0.04), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4), new THREE.Vector3(1, 1, 1)));
		cylinder(parts, 0xd8b060, 0, 0.975, -0.04, 0.07, 0.07, 0.03, 8);
		add(parts, new THREE.ConeGeometry(0.025, 0.07, 6), 0xd8a030, new THREE.Matrix4().makeTranslation(0, 1.025, -0.04));
		box(parts, 0xffffff, 0, 0.5, 0.36, 0.44, 0.04, 0.24);
		for (const side of [-1, 1]) box(parts, 0xd8d0c0, side * 0.19, 0.3, 0.45, 0.04, 0.4, 0.04);
		box(parts, 0x6a4a32, 0.24, 0.8, 0.2, 0.012, 0.4, 0.012);
		box(parts, 0xe07a20, 0.3, 0.94, 0.2, 0.11, 0.07, 0.008);
	}

	const builders = {
		house, barn, silo, castleTower, castleWall, block, skyscraper, simple,
		hut, flatRoofHouse, flatRoofTankHouse: parts => flatRoofHouse(parts, true), tileRoofHouse, stiltHouse, alpineHouse, stall, shrine
	};
	return Object.fromEntries(BUILDING_KITS.map(kit => {
		const parts = [];
		builders[kit](parts);
		return [kit, merge(parts)];
	}));
}
