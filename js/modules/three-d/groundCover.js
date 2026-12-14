import { offsetPosition } from './pose.js';

export const GROUND_COVER_CELL_METRES = 80;
const BASE_ITEMS_PER_CELL = 230;
const MAX_OFFSET = 78;

function random(cell, slot) {
	let value = Math.imul(cell ^ 0x2c1b3c6d, 0x297a2d39) ^ Math.imul(slot + 7, 0x165667b1);
	value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
	return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}

// Route cells whose centre lies within `radius` metres of `distance` along the line.
export function groundCoverCells(distance, radius = 80) {
	const first = Math.floor((distance - radius) / GROUND_COVER_CELL_METRES);
	const last = Math.floor((distance + radius) / GROUND_COVER_CELL_METRES);
	return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

// Tufts and flower specks for one 80 m cell, identical every time the cell is generated.
// Items cluster near the ballast and thin out towards MAX_OFFSET.
export function generateGroundCover(path, cell, groundCover, density = 1) {
	const items = [];
	const flowers = groundCover?.flowers || [];
	const tufts = groundCover?.tufts?.length ? groundCover.tufts : [0x6f9c4f];
	const count = Math.round(BASE_ITEMS_PER_CELL * (groundCover?.density ?? 1) * Math.max(0, density));
	const cellStart = cell * GROUND_COVER_CELL_METRES;
	for (let slot = 0; slot < count; slot++) {
		const along = cellStart + random(cell, slot * 7) * GROUND_COVER_CELL_METRES;
		if (along < 0 || along > path.length) continue;
		const spread = random(cell, slot * 7 + 1);
		const offset = 2.8 + spread * spread * (MAX_OFFSET - 2.8);
		if (random(cell, slot * 7 + 2) > 1 - 0.7 * (offset - 2.8) / (MAX_OFFSET - 2.8)) continue;
		const side = random(cell, slot * 7 + 3) < 0.5 ? -1 : 1;
		const flower = flowers.length > 0 && random(cell, slot * 7 + 4) < (groundCover.flowerShare || 0);
		const palette = flower ? flowers : tufts;
		const center = path.poseAt(along, 1);
		items.push({
			...offsetPosition(center.lng, center.lat, center.bearing + side * 90, offset),
			along, side, offset,
			kind: flower ? 'flower' : random(cell, slot * 7 + 5) < 0.5 ? 'tuft3' : 'tuft5',
			colour: palette[Math.floor(random(cell, slot * 7 + 6) * palette.length) % palette.length],
			scale: flower ? 0.75 + spread * 0.45 : 0.6 + random(cell, slot * 7 + 5) * 0.75,
			yaw: random(cell, slot * 7 + 6) * Math.PI * 2
		});
	}
	return items;
}

function blade(positions, colours, x, z, angle, lean, height, width, base, tip) {
	const cos = Math.cos(angle), sin = Math.sin(angle);
	const tipX = x + Math.sin(angle) * lean, tipZ = z + Math.cos(angle) * lean;
	positions.push(x - cos * width, 0, z + sin * width, x + cos * width, 0, z - sin * width, tipX, height, tipZ);
	colours.push(...base, ...base, ...tip);
}

function build(THREE, positions, colours) {
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
	// Upward normals keep thin blades evenly lit from every side.
	geometry.setAttribute('normal', new THREE.Float32BufferAttribute(
		Array.from({ length: positions.length / 3 }, () => [0, 1, 0]).flat(), 3));
	geometry.computeBoundingSphere();
	return geometry;
}

export function createGroundCoverModels(THREE) {
	const base = [0.55, 0.6, 0.5], tip = [1, 1, 1];
	const tuft = blades => {
		const positions = [], colours = [];
		for (let i = 0; i < blades; i++) {
			const angle = (i / blades) * Math.PI * 2 + i * 0.7;
			blade(positions, colours, Math.cos(angle) * 0.05, Math.sin(angle) * 0.05, angle,
				0.08 + (i % 2) * 0.06, 0.34 + ((i * 37) % 5) * 0.05, 0.035, base, tip);
		}
		return build(THREE, positions, colours);
	};
	const positions = [], colours = [];
	const stem = [0.42, 0.62, 0.3];
	[[0, 0, 0.3], [0.11, 0.06, 0.24], [-0.07, 0.1, 0.27]].forEach(([x, z, height]) => {
		blade(positions, colours, x, z, x * 9, 0.02, height, 0.012, stem, stem);
		const head = new THREE.OctahedronGeometry(0.055, 0).toNonIndexed();
		head.scale(1, 0.6, 1);
		head.translate(x + 0.02, height, z);
		positions.push(...head.attributes.position.array);
		for (let i = 0; i < head.attributes.position.count; i++) colours.push(1, 1, 1);
		head.dispose();
	});
	return { tuft3: tuft(3), tuft5: tuft(5), flower: build(THREE, positions, colours) };
}
