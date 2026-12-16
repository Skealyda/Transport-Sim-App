import { offsetPosition } from './pose.js';
import { BIOMES, pickSpecies, treeMixFor } from './biomes.js';
import { SPECIES, TREE_SPECIES } from './treeModels.js';

const CELL_METRES = 80;

function random(cell, slot) {
	let value = Math.imul(cell ^ 0x6d2b79f5, 0x45d9f3b) ^ Math.imul(slot + 1, 0x27d4eb2d);
	value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
	return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function placed(path, along, side, offset) {
	const center = path.poseAt(along, 1);
	return { ...offsetPosition(center.lng, center.lat, center.bearing + side * 90, offset), bearing: center.bearing };
}

function between(range, value) {
	return range[0] + value * (range[1] - range[0]);
}

export function* generateMappedWoodTrees(path, start, end, themeAt, classify) {
	const trees = [];
	for (let cell = Math.floor(start / CELL_METRES); cell <= Math.floor(end / CELL_METRES); cell++) {
		for (let slot = 0; slot < 12; slot++) {
			const along = cell * CELL_METRES + 20 + (slot % 2) * 40;
			if (along < start || along > end || along > path.length) continue;
			const side = slot < 6 ? -1 : 1;
			const offset = 210 + Math.floor((slot % 6) / 2) * 55 + random(cell, slot + 2200) * 10;
			const point = placed(path, along, side, offset);
			const mapped = classify(point);
			if (mapped.category !== 'forest') continue;
			const theme = themeAt(along);
			const biome = mapped.categories.includes('conifer_forest') ? BIOMES.pine : theme.biome;
			const species = pickSpecies(treeMixFor(biome, theme.season), random(cell, slot + 2300));
			const spec = TREE_SPECIES[species];
			trees.push({ ...point, along, offset, species,
				height: between(spec.height, random(cell, slot + 2400)),
				width: between(spec.width, random(cell, slot + 2500)), seed: cell * 1009 + slot + 2200 });
		}
		yield;
	}
	return trees;
}

const SPEED_STEPS = [40, 60, 80, 100, 120, 160];

// Illustrative limit from the sharpest curve in the next 300 m, using 1 m/s² lateral acceleration.
export function illustrativeSpeedLimit(path, along) {
	let sharpest = 0;
	let previous = path.poseAt(Math.min(path.length, Math.max(0, along)), 25).bearing;
	for (let step = 50; step <= 300; step += 50) {
		const bearing = path.poseAt(Math.min(path.length, Math.max(0, along + step)), 25).bearing;
		const turn = Math.abs(((bearing - previous + 540) % 360) - 180) * Math.PI / 180;
		sharpest = Math.max(sharpest, turn / 50);
		previous = bearing;
	}
	const kmh = sharpest > 0 ? Math.sqrt(1 / sharpest) * 3.6 : Infinity;
	return SPEED_STEPS.reduce((limit, step) => kmh >= step ? step : limit, SPEED_STEPS[0]);
}

function themedCell(path, cell, sparse, theme, mix, output, density = 1) {
	const { trees, buildings, fields, rocks, crossings, signs, roads } = output;
	const biome = theme.biome;
	const cellStart = cell * CELL_METRES;
	const inside = along => along >= 0 && along <= path.length;
	const forestDensity = Math.min(1, (0.38 + random(cell, 90) * 0.62) * biome.treeDensity);
	const treeCount = Math.round((sparse ? 16 : 32) * Math.min(4, biome.treeDensity) * density);
	for (let slot = 0; slot < treeCount; slot++) {
		if (random(cell, slot * 4 + 5) > forestDensity) continue;
		const along = cellStart + 8 + random(cell, slot * 4) * 64;
		if (!inside(along)) continue;
		const species = pickSpecies(mix, random(cell, slot * 4 + 3));
		const kind = TREE_SPECIES[species];
		const offset = 14 + random(cell, slot * 4 + 1) * (biome.id === 'jungle' ? 100 : 165);
		trees.push({
			...placed(path, along, slot % 2 ? 1 : -1, offset), along, offset, species,
			height: between(kind.height, random(cell, slot * 4 + 2)), width: between(kind.width, random(cell, slot * 4 + 6)),
			seed: (cell * 1009 + slot) | 0
		});
	}
	// Dense plantations of tall pines read as rows of bare columns.
	if (biome.plantations && random(cell, 120) < biome.plantations) {
		const side = random(cell, 121) < 0.5 ? -1 : 1;
		const near = 16 + random(cell, 122) * 18;
		const rows = sparse ? 3 : 5;
		for (let row = 0; row < rows; row++) {
			for (let column = 0; column < 13; column++) {
				const along = cellStart + 6 + column * 5.5 + (row % 2) * 2.7 + (random(cell, 200 + row * 16 + column) - 0.5) * 1.6;
				if (!inside(along)) continue;
				const slot = 300 + row * 16 + column;
				trees.push({
					...placed(path, along, side, near + row * 6.5 + random(cell, slot) * 1.5), along, offset: near + row * 6.5,
					species: SPECIES.tallPine, height: between(TREE_SPECIES[SPECIES.tallPine].height, random(cell, slot + 40)),
					width: between(TREE_SPECIES[SPECIES.tallPine].width, random(cell, slot + 80)), seed: (cell * 1009 + slot) | 0
				});
			}
		}
	}
	// Bamboo grows as tight walls 8–25 m from the line instead of scattered clumps.
	if (biome.bambooBands && random(cell, 150) < biome.bambooBands) {
		const sides = random(cell, 151) < 0.35 ? [-1, 1] : [random(cell, 152) < 0.5 ? -1 : 1];
		for (const side of sides) {
			const rowOffsets = sparse ? [10.5, 15.5] : [9, 13.5, 19, 23.5];
			rowOffsets.forEach((rowOffset, row) => {
				for (let column = 0; column < 14; column++) {
					const slot = 500 + (side > 0 ? 100 : 0) + row * 16 + column;
					const along = cellStart + 2 + column * 5.6 + (row % 2) * 2.8 + (random(cell, slot) - 0.5) * 1.8;
					if (!inside(along)) continue;
					const offset = Math.max(8, Math.min(25, rowOffset + (random(cell, slot + 40) - 0.5) * 2));
					trees.push({
						...placed(path, along, side, offset), along, offset, species: SPECIES.bamboo,
						height: between(TREE_SPECIES[SPECIES.bamboo].height, random(cell, slot + 80)),
						width: between([1.2, 1.7], random(cell, slot + 120)), seed: (cell * 1009 + slot) | 0
					});
				}
			});
		}
	}

	const along = cellStart + 40;
	if (inside(along)) {
		const side = cell % 4 === 0 ? 1 : -1;
		if (biome.id === 'city') {
			for (const citySide of [-1, 1]) {
				roads?.push({ ...placed(path, along, citySide, 32), along, width: 12, length: CELL_METRES + 0.15 });
				for (let row = 0; row < (sparse ? 2 : 4); row++) {
					for (let column = 0; column < (density < 0.75 ? 1 : 2); column++) {
						const slot = 900 + row * 20 + column + (citySide > 0 ? 100 : 0);
						const at = cellStart + 20 + column * 40;
						if (!inside(at)) continue;
						const tower = row >= 1 && random(cell, slot) > 0.35;
						buildings.push({
							...placed(path, at, citySide, 64 + row * 48), along: at, side: citySide,
							kit: tower ? 'skyscraper' : 'block', height: tower ? 45 + random(cell, slot + 3) * 100 : 12 + random(cell, slot + 3) * 22,
							width: 20 + random(cell, slot + 5) * 10, depth: 22 + random(cell, slot + 7) * 10
						});
					}
				}
				if (cell % 3 === 0) roads?.push({ ...placed(path, along, citySide, 138), along, width: 10, length: 200, turn: Math.PI / 2 });
			}
		} else if (random(cell, 160) < biome.farms) {
			const offset = 95 + random(cell, 161) * 45;
			const yard = [
				{ kit: 'house', shift: 0, out: 0, height: 6.5, width: 9, depth: 7.5 },
				{ kit: 'barn', shift: 21, out: 9, height: 8.5, width: 15, depth: 10 },
				{ kit: 'silo', shift: 33, out: 3, height: 13 + random(cell, 162) * 5, width: 4.6, depth: 4.6 }
			];
			for (const part of yard) {
				const at = Math.max(0, Math.min(path.length, along + part.shift - 16));
				buildings.push({ ...placed(path, at, side, offset + part.out), along: at, side, kit: part.kit, height: part.height, width: part.width, depth: part.depth, variant: 0, farmyard: cell });
			}
		} else if (biome.id !== 'jungle') {
			const kit = random(cell, 163) < 0.6 ? 'house' : 'block';
			buildings.push({
				...placed(path, along, side, 110), along, side, kit, variant: Math.abs(cell % 3),
				height: kit === 'house' ? 5 + random(cell, 90) * 3 : 4 + random(cell, 90) * 7,
				width: 7 + random(cell, 91) * 5, depth: 6 + random(cell, 92) * 6
			});
		}
		if (random(cell, 170) < biome.castles) {
			const castleSide = -side;
			const offset = 230 + random(cell, 171) * 90;
			const castle = [
				{ kit: 'castleTower', shift: 0, out: 0, height: 22, width: 9, depth: 9 },
				{ kit: 'castleTower', shift: -18, out: 12, height: 14, width: 6, depth: 6 },
				{ kit: 'castleTower', shift: 18, out: 12, height: 15, width: 6, depth: 6 },
				{ kit: 'castleWall', shift: -9, out: 7, height: 8, width: 3, depth: 19 },
				{ kit: 'castleWall', shift: 9, out: 7, height: 8, width: 3, depth: 19 }
			];
			for (const part of castle) {
				const at = Math.min(path.length, Math.max(0, along + part.shift));
				buildings.push({ ...placed(path, at, castleSide, offset + part.out), along: at, side: castleSide, kit: part.kit, height: part.height, width: part.width, depth: part.depth, variant: 0, castle: cell, turn: part.kit === 'castleWall' ? (part.shift < 0 ? 0.55 : -0.55) : 0 });
			}
		}
		for (const fieldSide of [-1, 1]) {
			if (biome.id === 'city' || biome.id === 'jungle') continue;
			const boundary = biome.boundary === 'mixed' ? (random(cell, fieldSide + 97) < 0.5 ? 'stone' : 'fence') : biome.boundary;
			fields.push({
				...placed(path, along, fieldSide, 260 + random(cell, fieldSide + 95) * 40), along, variant: Math.abs((cell + fieldSide) % 2),
				width: 90, depth: 65, boundary: boundary === 'none' ? null : boundary, gate: Math.floor(random(cell, fieldSide + 99) * 4)
			});
		}
		if (random(cell, 180) < 0.07) crossings.push({ along, bearing: path.poseAt(along, 1).bearing, seed: cell });
	}

	const rockCount = Math.round((sparse ? 5 : 10) * biome.rockDensity);
	for (let slot = 0; slot < rockCount; slot++) {
		const rockAlong = cellStart + random(cell, 700 + slot) * CELL_METRES;
		if (!inside(rockAlong)) continue;
		const offset = 18 + random(cell, 720 + slot) * 150;
		rocks.push({ ...placed(path, rockAlong, random(cell, 740 + slot) < 0.5 ? -1 : 1, offset), along: rockAlong, offset, size: 0.8 + random(cell, 760 + slot) * 2.6, seed: (cell * 53 + slot) | 0 });
	}

	const kilometre = Math.ceil(cellStart / 1000) * 1000;
	if (kilometre < cellStart + CELL_METRES && inside(kilometre) && kilometre > 0) {
		signs.push({ along: kilometre, side: -1, kind: 'km', value: kilometre / 1000 });
	}
	if (cellStart > 0 && inside(cellStart + 4)) {
		const limit = illustrativeSpeedLimit(path, cellStart);
		if (limit !== illustrativeSpeedLimit(path, cellStart - CELL_METRES)) {
			signs.push({ along: cellStart + 4, side: -1, kind: 'speed', value: limit });
		}
	}
	const posterChance = biome.id === 'city' ? 0.4 : 0.11;
	const poster = cellStart + 12 + random(cell, 1181) * 56;
	if (inside(poster) && random(cell, 1182) < posterChance) {
		signs.push({ along: poster, side: random(cell, 1183) < 0.5 ? -1 : 1, kind: 'poster', value: Math.floor(random(cell, 1184) * 3) });
	}
}

// Decorative scenery, not a land-cover or building dataset. `theme` comes from biomes.resolveBiome().
export function generateCorridorSceneryRange(path, start, end, sparse, theme, density = 1) {
	const output = { trees: [], buildings: [], fields: [], rocks: [], crossings: [], signs: [], roads: [] };
	for (let cell = Math.floor(Math.max(0, start) / CELL_METRES); cell <= Math.floor(Math.min(path.length, end) / CELL_METRES); cell++) {
		const current = typeof theme === 'function' ? theme(cell * CELL_METRES + 40) : theme;
		themedCell(path, cell, sparse, current, treeMixFor(current.biome, current.season), output, density);
	}
	return output;
}

export function generateCorridorScenery(path, distance, sparse = false, stylized = false, theme = null) {
	if (theme?.biome) {
		const output = { trees: [], buildings: [], fields: [], rocks: [], crossings: [], signs: [], roads: [] };
		const mix = treeMixFor(theme.biome, theme.season);
		const currentCell = Math.floor(distance / CELL_METRES);
		for (let cell = currentCell - 1; cell <= currentCell + 3; cell++) themedCell(path, cell, sparse, theme, mix, output);
		return output;
	}
	const trees = [];
	const buildings = [];
	const fields = [];
	const currentCell = Math.floor(distance / CELL_METRES);
	for (let cell = currentCell - 1; cell <= currentCell + 3; cell++) {
		const forestDensity = stylized ? 0.38 + random(cell, 90) * 0.62 : 1;
		const treeCount = sparse ? (stylized ? 16 : 12) : (stylized ? 32 : 24);
		for (let slot = 0; slot < treeCount; slot++) {
			if (random(cell, slot * 4 + 5) > forestDensity) continue;
			const along = cell * CELL_METRES + 8 + random(cell, slot * 4) * 64;
			if (along < 0 || along > path.length) continue;
			const center = path.poseAt(along, 1);
			const side = slot % 2 ? 1 : -1;
			const offset = 14 + random(cell, slot * 4 + 1) * 165;
			const position = offsetPosition(center.lng, center.lat, center.bearing + side * 90, offset);
			const species = stylized ? Math.floor(random(cell, slot * 4 + 3) * 3) : slot % 5;
			trees.push({ ...position, height: 7 + random(cell, slot * 4 + 2) * 11, species });
		}
		const along = cell * CELL_METRES + 40;
		if (along >= 0 && along <= path.length) {
			const center = path.poseAt(along, 1);
			const position = offsetPosition(center.lng, center.lat, center.bearing + (cell % 4 === 0 ? 90 : -90), 110);
			buildings.push({ ...position, bearing: center.bearing, height: 4 + random(cell, 90) * 7, width: 7 + random(cell, 91) * 5, depth: 6 + random(cell, 92) * 6, variant: Math.abs(cell % 3) });
			for (const side of [-1, 1]) {
				const field = offsetPosition(center.lng, center.lat, center.bearing + side * 90, 260 + random(cell, side + 95) * 40);
				fields.push({ ...field, bearing: center.bearing, variant: Math.abs((cell + side) % 2) });
			}
		}
	}
	return { trees, buildings, fields };
}
