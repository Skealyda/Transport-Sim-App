import { offsetPosition } from './pose.js';
import { ACTOR_CAPS, keepStableFeatureAtDensity } from '../graphicsQuality.js';
import { regionalSettlement } from './scenery.js';

// Illustrative livestock and villagers for regional themes. Placement is generated, never observed.
export const ANIMAL_KINDS = Object.freeze(['cow', 'buffalo', 'goat', 'camel', 'yak']);
export const ACTOR_KINDS = Object.freeze([...ANIMAL_KINDS, 'person']);
export const ANIMAL_CLEARANCE_METRES = 25;
export const PERSON_CLEARANCE_METRES = 6;
export const ACTOR_ANIMATION_RANGE_METRES = 150;
export const ACTOR_ANIMATION_INTERVAL_MS = 100;
// Instance capacity covering the largest tier cap.
export const ACTOR_CAPACITY = Object.freeze({
	animals: Math.max(...Object.values(ACTOR_CAPS).map(cap => cap.animals)),
	people: Math.max(...Object.values(ACTOR_CAPS).map(cap => cap.people))
});

const CELL_METRES = 80;
const DEG = Math.PI / 180;
const GOLDEN_ANGLE = 2.39996;
const HERD_SIZE = Object.freeze({ cow: [1, 4], buffalo: [2, 4], goat: [3, 6], camel: [1, 3], yak: [2, 4] });
const HERD_SPACING = Object.freeze({ cow: 2.4, buffalo: 2.4, goat: 1.4, camel: 3, yak: 2.4 });
const ANIMAL_SCALE = Object.freeze({ cow: [0.88, 1.08], buffalo: [0.92, 1.1], goat: [0.85, 1.1], camel: [0.92, 1.06], yak: [0.9, 1.08] });
const PALETTES = Object.freeze({
	cow: [0xf2efe6, 0xe9e2d2, 0xd8c3a0, 0xc9a47a, 0x9c7652, 0xb8b2a6],
	buffalo: [0x2b2a2a, 0x353230, 0x403b38, 0x24211f],
	goat: [0xf1ede4, 0x2e2a27, 0x7b5638, 0xb48a5c, 0x5a4a3c],
	camel: [0xc8a06a, 0xb98f5c, 0xd6b382, 0xa9824f],
	yak: [0x2f2924, 0x3e342c, 0x564638, 0xe7e2d8]
});
const CLOTHING = [0xf4f1ea, 0xe8892c, 0xd8457a, 0x2f64b8, 0x3f8f52, 0xe8c232, 0x7d2531, 0x5fa7c8, 0xb05cc0];
const SKIN = [0x8d5a3b, 0x7a4b31, 0x9c6a48, 0x6b412a, 0xa77a55];
const BLOCKED_FOR_ANIMALS = new Set(['building', 'water', 'forest', 'urban', 'conifer_forest']);
const BLOCKED_FOR_PEOPLE = new Set(['building', 'water']);
const UNGRAZED_COVERS = new Set(['water', 'mangrove', 'built', 'tree', 'wetland']);

function random(cell, slot) {
	let value = Math.imul(cell ^ 0x51ed270b, 0x2c1b3c6d) ^ Math.imul(slot + 11, 0x297a2d39);
	value = Math.imul(value ^ (value >>> 15), 0x85ebca6b);
	return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}

const pick = (list, value) => list[Math.floor(value * list.length) % list.length];
const between = (range, value) => range[0] + value * (range[1] - range[0]);

function placeActor(path, along, side, offset, facing) {
	const center = path.poseAt(along, 1);
	return {
		...offsetPosition(center.lng, center.lat, center.bearing + side * 90, offset),
		along, side, offset,
		// Yaw about +y in the scene frame; `facing` 0 looks at the line, like generated buildings.
		yaw: -center.bearing * DEG - side * Math.PI / 2 + facing
	};
}

function herdKind(biome, theme, value) {
	const kinds = biome.livestock.kinds;
	if (biome.snowCover > 0.3) return kinds.includes('yak') ? 'yak' : null;
	const weights = kinds.map((kind, index) => Math.max(1, 3 - index) * (kind === 'buffalo' && theme.nearWater ? 2 : 1));
	let target = value * weights.reduce((sum, weight) => sum + weight, 0);
	for (let index = 0; index < kinds.length; index++) {
		target -= weights[index];
		if (target < 0) return kinds[index];
	}
	return kinds[kinds.length - 1];
}

// Raw, unfiltered actor candidates for one 80 m cell; identical on every call.
// `sparse` must match the scenery pass so villagers stand by the same dwellings.
export function generateActorCell(path, cell, theme, { sparse = false, stations = [] } = {}) {
	const animals = [], people = [];
	const biome = theme?.biome;
	const cellStart = cell * CELL_METRES;
	if (!biome?.regional || cell < 0 || cellStart > path.length) return { animals, people };
	const inside = along => along >= 0 && along <= path.length;
	const settlement = biome.housing ? regionalSettlement(path, cell, theme, sparse) : null;
	const livestock = biome.livestock;
	const herdCount = livestock?.kinds?.length && random(cell, 1) < (livestock.chance || 0)
		? (random(cell, 2) < (livestock.chance || 0) * 0.5 ? 2 : 1) : 0;
	for (let herd = 0; herd < herdCount; herd++) {
		const base = 100 + herd * 60;
		const kind = herdKind(biome, theme, random(cell, base));
		if (!kind || UNGRAZED_COVERS.has(theme.cover) || (theme.cover === 'snow' && kind !== 'yak')) continue;
		const side = random(cell, base + 1) < 0.5 ? -1 : 1;
		const centreAlong = cellStart + 10 + random(cell, base + 2) * 60;
		const centreOffset = 34 + random(cell, base + 3) * 110;
		const [low, high] = HERD_SIZE[kind];
		const size = low + Math.floor(random(cell, base + 4) * (high - low + 1));
		const facing = random(cell, base + 5) * Math.PI * 2;
		const group = (cell * 1009 + 7000 + herd) | 0;
		for (let member = 0; member < size; member++) {
			const key = base + 10 + member * 4;
			const radius = HERD_SPACING[kind] * Math.sqrt(member + 0.5) * 1.6;
			const angle = member * GOLDEN_ANGLE + random(cell, key) * 0.6;
			const along = centreAlong + Math.cos(angle) * radius;
			const offset = centreOffset + Math.sin(angle) * radius;
			// A few extra metres keep curved track clear of the 25 m minimum.
			if (!inside(along) || offset < ANIMAL_CLEARANCE_METRES + 3) continue;
			if (settlement?.blocks(side, along, offset, 3)) continue;
			animals.push({
				...placeActor(path, along, side, offset, facing + (random(cell, key + 1) - 0.5) * 1.4),
				kind, group, seed: (group * 16 + member) | 0,
				scale: between(ANIMAL_SCALE[kind], random(cell, key + 2)),
				colour: pick(PALETTES[kind], random(cell, key + 3)),
				phase: random(cell, key + 1) * Math.PI * 2
			});
		}
	}
	let personIndex = 0;
	const addPerson = (along, side, offset, facing, anchor, slot) => {
		if (!inside(along) || offset < PERSON_CLEARANCE_METRES) return;
		people.push({
			...placeActor(path, along, side, offset, facing),
			kind: 'person', anchor, seed: (cell * 1009 + 8000 + personIndex++) | 0,
			scale: 0.92 + random(cell, slot) * 0.16,
			colour: pick(CLOTHING, random(cell, slot + 1)),
			skin: pick(SKIN, random(cell, slot + 2)),
			phase: random(cell, slot + 3) * Math.PI * 2
		});
	};
	settlement?.buildings.forEach((building, index) => {
		const chance = Math.min(1, (biome.people || 0) * (building.kit === 'stall' ? 1.6 : 1));
		const key = 3000 + index * 20;
		if (random(cell, key) >= chance) return;
		const count = random(cell, key + 1) < 0.4 ? 2 : 1;
		for (let person = 0; person < count; person++) {
			const slot = key + 2 + person * 6;
			const along = building.along + (random(cell, slot + 4) - 0.5) * building.width * 0.8;
			const offset = building.offset - building.depth / 2 - 1.5 - random(cell, slot + 5) * 2.5;
			addPerson(along, building.side, offset, (random(cell, slot + 4) - 0.5) * 1.2, building, slot);
		}
	});
	stations.forEach((station, index) => {
		if (Math.floor(station.distance / CELL_METRES) !== cell) return;
		const platform = station.platform || { start: station.distance - 60, end: station.distance + 60 };
		const start = Math.max(0, platform.start), end = Math.min(path.length, platform.end);
		const key = 4000 + index * 40;
		const count = 2 + Math.floor(random(cell, key) * 3);
		for (let person = 0; person < count; person++) {
			const slot = key + 1 + person * 6;
			const side = random(cell, slot + 4) < 0.5 ? -1 : 1;
			addPerson(start + random(cell, slot + 5) * (end - start), side, 14 + random(cell, slot + 4) * 8,
				(random(cell, slot + 5) - 0.5) * 1.6, null, slot);
		}
	});
	return { animals, people };
}

function nearest(list, cap, near) {
	if (list.length <= cap) return list;
	return list.map(item => [Math.abs(item.along - near), item])
		.sort((a, b) => a[0] - b[0] || a[1].seed - b[1].seed)
		.slice(0, cap).map(([, item]) => item);
}

export function actorCaps(tier) {
	return ACTOR_CAPS[tier] || ACTOR_CAPS.balanced;
}

/**
 * Illustrative livestock and villagers between `start` and `end` metres along `path`.
 * Optional callbacks reject points: `classify(point)` → { category }, `isWater`, `isRoad`, `isBlocked`,
 * and `keepAnchor(building)` for people standing by a generated dwelling. Density 0 skips generation;
 * lower densities keep stable subsets. Results are capped to the nearest items for `tier`.
 */
export function generateActors(path, start, end, themeAt, options = {}) {
	const {
		classify, isWater, isRoad, isBlocked, keepAnchor, stations = [], grazingSites = [], sparse = false, cache,
		animalDensity = 1, peopleDensity = 1, tier = 'balanced', near = (start + end) / 2
	} = options;
	const animals = [], people = [];
	const wantAnimals = Number(animalDensity) > 0, wantPeople = Number(peopleDensity) > 0;
	if (!wantAnimals && !wantPeople) return { animals, people };
	const clear = (item, blocked) => {
		if (item.along < start || item.along > end) return false;
		if (isWater?.(item) || isRoad?.(item) || isBlocked?.(item)) return false;
		const category = classify?.(item)?.category;
		if (!category) return true;
		if (blocked.has(category)) return false;
		return category !== 'sand' || blocked !== BLOCKED_FOR_ANIMALS || item.kind === 'camel' || item.kind === 'goat';
	};
	const herds = new Map();
	if (wantAnimals) {
		for (const site of grazingSites) {
			if (!keepStableFeatureAtDensity(site.seed, animalDensity)) continue;
			const cow = { ...site, kind: 'cow', yaw: random(site.seed, 0) * Math.PI * 2,
				phase: random(site.seed, 1) * Math.PI * 2, scale: between(ANIMAL_SCALE.cow, random(site.seed, 2)),
				colour: pick(PALETTES.cow, random(site.seed, 3)) };
			if (clear(cow, BLOCKED_FOR_ANIMALS)) animals.push(cow);
		}
	}
	for (let cell = Math.floor(Math.max(0, start) / CELL_METRES); cell <= Math.floor(Math.min(path.length, end) / CELL_METRES); cell++) {
		let raw = cache?.get(cell);
		if (!raw) {
			raw = generateActorCell(path, cell, themeAt(cell * CELL_METRES + 40), { sparse, stations });
			cache?.set(cell, raw);
		}
		if (wantAnimals) {
			for (const animal of raw.animals) {
				if (!herds.has(animal.group)) herds.set(animal.group, keepStableFeatureAtDensity(animal.group, animalDensity));
				if (herds.get(animal.group) && clear(animal, BLOCKED_FOR_ANIMALS)) animals.push(animal);
			}
		}
		if (wantPeople) {
			for (const person of raw.people) {
				if (!keepStableFeatureAtDensity(person.seed, peopleDensity)) continue;
				if (person.anchor && keepAnchor && !keepAnchor(person.anchor)) continue;
				if (clear(person, BLOCKED_FOR_PEOPLE)) people.push(person);
			}
		}
	}
	const caps = actorCaps(tier);
	return { animals: nearest(animals, caps.animals, near), people: nearest(people, caps.people, near) };
}

// Cheap shared idle motion: a slow grazing dip and sway for animals, a small sway for people.
export function actorMotion(actor, time) {
	const t = time + actor.phase;
	if (actor.kind === 'person') return { pitch: 0, yaw: 0.12 * Math.sin(t * 0.35), lift: 0.015 * Math.sin(t * 1.7) };
	return { pitch: 0.06 * Math.max(0, Math.sin(t * 0.45)), yaw: 0.07 * Math.sin(t * 0.21), lift: 0 };
}

function partGeometry(THREE, size, position, colour, rotation = [0, 0, 0]) {
	const geometry = new THREE.BoxGeometry(...size).toNonIndexed();
	geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...position),
		new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), new THREE.Vector3(1, 1, 1)));
	const count = geometry.attributes.position.count;
	const colours = new Float32Array(count * 3);
	for (let i = 0; i < count; i++) colours.set(colour, i * 3);
	geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
	return geometry;
}

function merge(THREE, parts) {
	const total = parts.reduce((sum, part) => sum + part.attributes.position.count, 0);
	const positions = new Float32Array(total * 3), normals = new Float32Array(total * 3), colours = new Float32Array(total * 3);
	let offset = 0;
	for (const part of parts) {
		positions.set(part.attributes.position.array, offset * 3);
		normals.set(part.attributes.normal.array, offset * 3);
		colours.set(part.attributes.color.array, offset * 3);
		offset += part.attributes.position.count;
		part.dispose();
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
	geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
	geometry.computeBoundingBox();
	geometry.computeBoundingSphere();
	return geometry;
}

const WHITE = [1, 1, 1];
const HORN = [0.3, 0.27, 0.23];
const HOOF = [0.22, 0.2, 0.18];
const PALE = [0.86, 0.84, 0.8];

function legs(part, width, height, x, z, hoof = HOOF) {
	for (const sx of [-1, 1]) {
		for (const sz of [-1, 1]) {
			part([width, height, width], [sx * x, height / 2 + 0.06, sz * z], WHITE);
			part([width * 1.1, 0.07, width * 1.1], [sx * x, 0.035, sz * z], hoof);
		}
	}
}

/**
 * Shared low-poly figures in metres, +z forward, feet at y = 0. White vertices take the instance
 * colour; horns, hooves and eyes stay dark. `personSkin` shares the person transform and is tinted
 * with a skin tone so clothing colours never tint faces.
 */
export function createActorModels(THREE) {
	const build = assemble => {
		const parts = [];
		assemble((size, position, colour, rotation) => parts.push(partGeometry(THREE, size, position, colour, rotation)));
		return merge(THREE, parts);
	};
	return {
		cow: build(part => {
			legs(part, 0.13, 0.68, 0.2, 0.55);
			part([0.6, 0.58, 1.45], [0, 1.03, 0], WHITE);
			part([0.32, 0.26, 0.32], [0, 1.4, 0.42], WHITE);
			part([0.3, 0.34, 0.4], [0, 1.12, 0.86], WHITE, [0.5, 0, 0]);
			part([0.26, 0.28, 0.46], [0, 1.08, 1.14], WHITE, [0.35, 0, 0]);
			part([0.08, 0.3, 0.42], [0, 0.78, 0.82], PALE);
			part([0.2, 0.12, 0.12], [0, 0.96, 1.36], HORN);
			for (const side of [-1, 1]) {
				part([0.05, 0.24, 0.05], [side * 0.11, 1.33, 1.02], HORN, [0, 0, side * -0.35]);
				part([0.14, 0.06, 0.1], [side * 0.17, 1.17, 1.04], WHITE, [0, 0, side * 0.4]);
			}
			part([0.05, 0.62, 0.05], [0, 0.76, -0.75], WHITE, [0.12, 0, 0]);
		}),
		buffalo: build(part => {
			legs(part, 0.16, 0.6, 0.24, 0.58);
			part([0.74, 0.68, 1.55], [0, 1.0, 0], WHITE);
			part([0.38, 0.4, 0.42], [0, 1.0, 0.86], WHITE, [0.6, 0, 0]);
			part([0.3, 0.3, 0.5], [0, 0.88, 1.14], WHITE, [0.55, 0, 0]);
			for (const side of [-1, 1]) {
				part([0.42, 0.08, 0.1], [side * 0.3, 1.14, 0.98], HORN, [0, side * 0.5, side * 0.25]);
				part([0.08, 0.08, 0.26], [side * 0.48, 1.2, 0.86], HORN, [0.4, 0, 0]);
			}
			part([0.05, 0.6, 0.05], [0, 0.78, -0.8], WHITE, [0.1, 0, 0]);
		}),
		goat: build(part => {
			legs(part, 0.07, 0.4, 0.1, 0.25);
			part([0.3, 0.32, 0.72], [0, 0.6, 0], WHITE);
			part([0.14, 0.24, 0.16], [0, 0.82, 0.38], WHITE, [0.4, 0, 0]);
			part([0.14, 0.16, 0.26], [0, 0.94, 0.52], WHITE, [0.5, 0, 0]);
			part([0.05, 0.12, 0.05], [0, 0.78, 0.6], HORN);
			for (const side of [-1, 1]) part([0.03, 0.16, 0.03], [side * 0.05, 1.08, 0.44], HORN, [-0.6, 0, 0]);
			part([0.05, 0.12, 0.05], [0, 0.8, -0.38], WHITE, [-0.6, 0, 0]);
		}),
		camel: build(part => {
			legs(part, 0.12, 1.2, 0.2, 0.52, PALE);
			part([0.56, 0.6, 1.4], [0, 1.58, 0], WHITE);
			part([0.42, 0.42, 0.56], [0, 2.0, -0.05], WHITE);
			part([0.2, 0.8, 0.24], [0, 1.82, 0.85], WHITE, [0.55, 0, 0]);
			part([0.22, 0.22, 0.48], [0, 2.18, 1.18], WHITE, [0.1, 0, 0]);
			part([0.05, 0.5, 0.05], [0, 1.3, -0.72], WHITE, [0.15, 0, 0]);
		}),
		yak: build(part => {
			legs(part, 0.15, 0.48, 0.24, 0.52);
			part([0.84, 0.36, 1.6], [0, 0.66, 0], WHITE);
			part([0.78, 0.66, 1.5], [0, 1.08, 0], WHITE);
			part([0.42, 0.3, 0.5], [0, 1.5, 0.36], WHITE);
			part([0.34, 0.34, 0.44], [0, 0.98, 0.98], WHITE, [0.3, 0, 0]);
			for (const side of [-1, 1]) part([0.06, 0.3, 0.06], [side * 0.2, 1.24, 1.0], HORN, [0, 0, side * -0.6]);
			part([0.14, 0.5, 0.12], [0, 0.82, -0.8], WHITE, [0.2, 0, 0]);
		}),
		person: build(part => {
			part([0.34, 0.82, 0.22], [0, 0.45, 0], WHITE);
			part([0.38, 0.58, 0.24], [0, 1.15, 0], WHITE);
			for (const side of [-1, 1]) part([0.09, 0.52, 0.1], [side * 0.235, 1.12, 0], WHITE, [0, 0, side * 0.06]);
		}),
		personSkin: build(part => {
			part([0.2, 0.24, 0.21], [0, 1.57, 0], WHITE);
			part([0.21, 0.07, 0.22], [0, 1.705, -0.01], [0.18, 0.16, 0.15]);
			part([0.08, 0.06, 0.07], [0, 1.43, 0.01], WHITE);
			for (const side of [-1, 1]) {
				part([0.08, 0.1, 0.09], [side * 0.25, 0.82, 0], WHITE);
				part([0.1, 0.05, 0.22], [side * 0.08, 0.025, 0.03], [0.55, 0.5, 0.45]);
			}
		})
	};
}
