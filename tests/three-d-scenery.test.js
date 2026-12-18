import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { generateGroundCover } from '../js/modules/three-d/groundCover.js';
import { generateCorridorScenery, generateCorridorSceneryRange, generateMappedWoodTrees, illustrativeSpeedLimit } from '../js/modules/three-d/scenery.js';
import { BIOMES, REGIONAL_BIOME_IDS, regionalBiome } from '../js/modules/three-d/biomes.js';
import { REGIONAL_BUILDING_KITS } from '../js/modules/three-d/buildingModels.js';
import { SPECIES } from '../js/modules/three-d/treeModels.js';
import { stationBays, stationLightFixtures } from '../js/modules/three-d/trackside.js';

it('reserves separate bays for station names, seating and lifts', () => {
	const fixtures = stationBays(176, true).filter(bay => bay.kind !== 'clear');
	expect(fixtures.filter(bay => bay.kind === 'lift')).toEqual([{ at: 88, kind: 'lift' }]);
	expect(fixtures.some(bay => bay.kind === 'name')).toBe(true);
	expect(fixtures.some(bay => bay.kind === 'seat')).toBe(true);
	expect(fixtures.find(bay => bay.kind === 'stairs').at).toBeLessThan(32);
	expect(fixtures.slice(1).every((bay, i) => bay.at - fixtures[i].at >= 16)).toBe(true);
});

it('keeps alternating platform lights fixed as the corridor window moves', () => {
	const station = { distance: 1000, platform: { start: 765, end: 1024 } };
	const all = stationLightFixtures(station);
	expect(stationLightFixtures(station, 983, 1022)).toEqual(all.filter(({ along }) => along >= 983));
	expect(all.slice(-3)).toEqual([{ along: 988, side: -1 }, { along: 1000, side: 1 }, { along: 1012, side: -1 }]);
});

describe('illustrative 3D corridor scenery', () => {
	it('is deterministic, bounded and stays outside the track corridor', () => {
		const path = createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.1, lat: 11 }]);
		const scene = generateCorridorScenery(path, 500);
		expect(generateCorridorScenery(path, 500)).toEqual(scene);
		expect(scene.trees.length).toBeGreaterThan(40);
		expect(scene.trees.length).toBeLessThanOrEqual(120);
		expect(new Set(scene.trees.map(tree => tree.species)).size).toBe(5);
		expect(scene.buildings.length).toBeLessThanOrEqual(5);
		expect(scene.fields.length).toBeLessThanOrEqual(10);
		for (const point of [...scene.trees, ...scene.buildings]) {
			expect(path.project(point).error).toBeGreaterThan(13);
		}
		expect(generateCorridorScenery(path, 500, true).trees.length).toBeLessThan(scene.trees.length);
	});

	it('groups stylized woodland deterministically with a compact forest palette', () => {
		const path = createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.05, lat: 11 }]);
		const scene = generateCorridorScenery(path, 500, false, true);

		expect(generateCorridorScenery(path, 500, false, true)).toEqual(scene);
		expect(scene.trees.length).toBeGreaterThan(0);
		expect(new Set(scene.trees.map(tree => tree.species).filter(species => species > 2))).toEqual(new Set());
	});

	it('can skip optional tree and building generation without removing route context', () => {
		const path = createRoutePath([{ lng: 8, lat: 46.8 }, { lng: 8.12, lat: 46.8 }]);
		const city = generateCorridorSceneryRange(path, 1800, 2200, false, { biome: BIOMES.city, season: 'summer' }, 1,
			{ trees: false, buildings: false });
		expect(city.trees).toHaveLength(0);
		expect(city.buildings).toHaveLength(0);
		expect(city.roads.length).toBeGreaterThan(0);
		expect(city.crossings).toEqual(generateCorridorSceneryRange(
			path, 1800, 2200, false, { biome: BIOMES.city, season: 'summer' }, 1
		).crossings);
	});

	it('does not place scenery before a short route or beyond its end', () => {
		const path = createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.0001, lat: 11 }]);
		const scene = generateCorridorScenery(path, 0);
		for (const point of scene.trees) {
			const projection = path.project(point);
			expect(projection.distance).toBeGreaterThanOrEqual(0);
			expect(projection.distance).toBeLessThanOrEqual(path.length);
		}
	});
});

describe('landscape-themed corridor scenery', () => {
	const path = createRoutePath([{ lng: 8, lat: 46.8 }, { lng: 8.12, lat: 46.8 }]);
	const theme = (id, season = 'summer', overrides = {}) => ({ biome: { ...BIOMES[id], ...overrides }, season });
	const species = scene => new Set(scene.trees.map(tree => tree.species));
	it('plants distant trees only within mapped conifer woodland', () => {
		const classify = point => point.lat > 46.8
			? { category: 'forest', categories: ['forest', 'conifer_forest'] }
			: { category: null, categories: [] };
		const job = generateMappedWoodTrees(path, 0, 400, () => theme('desert'), classify);
		let result = job.next();
		while (!result.done) result = job.next();
		expect(result.value.length).toBeGreaterThan(0);
		expect(result.value.every(tree => tree.lat > 46.8 && tree.offset > 200 && tree.offset < 350)).toBe(true);
		expect(result.value.every(tree => tree.species !== SPECIES.cactus)).toBe(true);
	});
	it('grows a dense jungle without farms, and batches a city of towers and streets', () => {
		const jungle = generateCorridorScenery(path, 2000, false, true, theme('jungle'));
		const pine = generateCorridorScenery(path, 2000, false, true, theme('pine'));
		expect(jungle.trees.length).toBeGreaterThan(pine.trees.length * 1.2);
		expect(jungle.fields).toHaveLength(0);
		expect(jungle.buildings).toHaveLength(0);
		const city = generateCorridorScenery(path, 2000, false, true, theme('city'));
		expect(city.buildings.length).toBeGreaterThan(50);
		expect(city.buildings.some(building => building.kit === 'skyscraper' && building.height >= 45)).toBe(true);
		expect(city.roads.length).toBeGreaterThanOrEqual(8);
		expect(generateCorridorScenery(path, 2000, true, true, theme('city')).buildings.length).toBeLessThan(city.buildings.length);
		for (const building of city.buildings) expect(path.project(building).error).toBeGreaterThan(50);
		const normal = generateCorridorSceneryRange(path, 1800, 2200, true, theme('city'));
		const fast = generateCorridorSceneryRange(path, 1800, 2200, true, theme('city'), 0.55);
		expect(fast.buildings.length).toBe(normal.buildings.length / 2);
		expect(fast.buildings.some(building => building.kit === 'skyscraper')).toBe(true);
	});
	it('resolves streamed cells independently across a biome boundary', () => {
		const resolve = along => theme(along < 2000 ? 'jungle' : 'city');
		const scene = generateCorridorSceneryRange(path, 1800, 2200, false, resolve);
		expect(scene.buildings.every(building => building.along >= 2000)).toBe(true);
		expect(scene.trees.some(tree => tree.along < 2000)).toBe(true);
	});

	it('is deterministic and uses each theme tree mix', () => {
		const pine = generateCorridorScenery(path, 2000, false, true, theme('pine'));
		expect(generateCorridorScenery(path, 2000, false, true, theme('pine'))).toEqual(pine);
		expect(species(pine).has(SPECIES.tallPine)).toBe(true);
		for (const tree of pine.trees.filter(tree => tree.species === SPECIES.tallPine)) {
			expect(tree.height).toBeGreaterThanOrEqual(20);
			expect(tree.height).toBeLessThanOrEqual(40);
		}
		const desert = generateCorridorScenery(path, 2000, false, true, theme('desert'));
		expect([...species(desert)].every(id => [SPECIES.scrub, SPECIES.cactus, SPECIES.palm].includes(id))).toBe(true);
		expect(species(desert).has(SPECIES.cactus)).toBe(true);
		const savanna = generateCorridorScenery(path, 2000, false, true, theme('savanna'));
		expect(species(savanna).has(SPECIES.acacia)).toBe(true);
		expect(new Set(pine.trees.map(tree => tree.seed)).size).toBe(pine.trees.length);
	});

	it('plants bamboo in tight bands while other trees keep clear of the line', () => {
		const scene = generateCorridorScenery(path, 2000, false, true, theme('bamboo', 'summer', { bambooBands: 1 }));
		const bamboo = scene.trees.filter(tree => tree.species === SPECIES.bamboo);
		expect(bamboo.length).toBeGreaterThan(100);
		for (const tree of bamboo) {
			const error = path.project(tree).error;
			expect(error).toBeGreaterThan(7.5);
			expect(error).toBeLessThan(25.5);
		}
		for (const tree of scene.trees.filter(tree => tree.species !== SPECIES.bamboo)) expect(path.project(tree).error).toBeGreaterThan(13);
	});

	it('groups farmyards, adds castles and fenced fields with gates', () => {
		const scene = generateCorridorScenery(path, 2000, false, true, theme('moor', 'summer', { farms: 1, castles: 1, boundary: 'mixed' }));
		const kits = new Set(scene.buildings.map(building => building.kit));
		for (const kit of ['house', 'barn', 'silo', 'castleTower', 'castleWall']) expect(kits.has(kit)).toBe(true);
		const yard = scene.buildings.filter(building => building.farmyard !== undefined);
		expect(yard.length % 3).toBe(0);
		expect(new Set(scene.fields.map(field => field.boundary))).toEqual(new Set(['stone', 'fence']));
		for (const field of scene.fields) expect(field.gate).toBeGreaterThanOrEqual(0);
		for (const building of scene.buildings) expect(path.project(building).error).toBeGreaterThan(80);
	});

	it('marks kilometres and posts illustrative speed limits on curves', () => {
		const scene = generateCorridorScenery(path, 2000, false, true, theme('pine'));
		expect(scene.signs.filter(sign => sign.kind === 'km').map(sign => sign.value)).toContain(2);
		expect(illustrativeSpeedLimit(path, 1000)).toBe(160);
		const curve = createRoutePath(Array.from({ length: 40 }, (_, i) => {
			const angle = i / 39 * Math.PI / 2;
			return { lng: 8 + Math.sin(angle) * 0.004, lat: 46.8 + (1 - Math.cos(angle)) * 0.0027 };
		}));
		expect(illustrativeSpeedLimit(curve, 50)).toBeLessThan(160);
	});

	it('retains the same crossings and scenery in overlapping streaming windows without duplicates', () => {
		const first = generateCorridorSceneryRange(path, 500, 2200, false, theme('pine'));
		const next = generateCorridorSceneryRange(path, 820, 2520, false, theme('pine'));
		for (const kind of ['trees', 'buildings', 'fields', 'rocks', 'crossings', 'signs']) {
			const overlap = list => list.filter(item => item.along >= 1000 && item.along < 2100);
			expect(overlap(first[kind])).toEqual(overlap(next[kind]));
		}
		expect(new Set(first.trees.map(item => item.seed)).size).toBe(first.trees.length);
		expect(new Set(first.crossings.map(item => item.along)).size).toBe(first.crossings.length);
	});
});

describe('existing landscape scenery baseline', () => {
	// Captured before regional Indian assets were added; existing biomes must stay byte-identical.
	const BASELINE = {
		pine: ['3ad4c59f3b5c4ef1', 'f7898d33cb5ad40d'],
		autumn: ['480525bfc738e40a', '572233da5b850acc'],
		desert: ['fc256d13eff59a2f', '281e40535fad076b'],
		bamboo: ['98e7a6d2e0116d73', '7edae677e455db6c'],
		savanna: ['d4ca5b38fb6c8f9c', 'eff3b6fdaff4caef'],
		snow: ['d7789d08375eca8c', 'e792485fd630af50'],
		moor: ['4adc951e52e6fc6f', 'f6ff65a8159a9caf'],
		coast: ['70d5eb50ca2793b8', 'd3d953f557389c4f'],
		jungle: ['f93b505c67c84366', '3ec54a30bae0fe77'],
		city: ['3d324dac671733dd', '71c231d77f398264']
	};
	const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
	const path = createRoutePath(Array.from({ length: 30 }, (_, i) => ({ lng: 8 + i * 0.004, lat: 46.8 + Math.sin(i / 5) * 0.003 })));

	it.each(Object.keys(BASELINE))('keeps %s scenery and ground cover unchanged', id => {
		const runs = [];
		for (const season of ['summer', 'winter']) {
			const theme = { biome: BIOMES[id], season };
			runs.push(generateCorridorSceneryRange(path, 0, 2400, false, theme));
			runs.push(generateCorridorSceneryRange(path, 300, 2000, true, theme, 0.55));
			runs.push(generateCorridorSceneryRange(path, 0, 1600, false, theme, 1, { trees: false }));
			runs.push(generateCorridorSceneryRange(path, 0, 1600, false, theme, 1, { buildings: false }));
		}
		runs.push(generateCorridorScenery(path, 1200, false, true, { biome: BIOMES[id], season: 'summer' }));
		const cover = [];
		for (let cell = 0; cell < 6; cell++) {
			cover.push(generateGroundCover(path, cell, BIOMES[id].groundCover, 1), generateGroundCover(path, cell, BIOMES[id].groundCover, 0.35));
		}
		expect([hash(runs), hash(cover)]).toEqual(BASELINE[id]);
	});

	it('keeps the legacy corridor generator unchanged', () => {
		expect(hash([generateCorridorScenery(path, 900), generateCorridorScenery(path, 900, true, true)])).toBe('bf760e6d60190275');
	});
});

describe('regional South Asian scenery', () => {
	const path = createRoutePath(Array.from({ length: 40 }, (_, i) => ({ lng: 82.9 + i * 0.004, lat: 25.3 + Math.sin(i / 6) * 0.002 })));
	const village = { biome: regionalBiome('gangetic', 'wet'), season: 'wet', settlement: 1 };
	const regionalKits = new Set(REGIONAL_BUILDING_KITS);

	it('adds regional dwellings only to regional themes', () => {
		for (const id of Object.keys(BIOMES)) {
			const scene = generateCorridorSceneryRange(path, 0, 4000, false, { biome: BIOMES[id], season: 'summer', settlement: 2 });
			expect(scene.buildings.some(building => regionalKits.has(building.kit))).toBe(false);
		}
		for (const id of REGIONAL_BIOME_IDS) {
			const biome = regionalBiome(id, 'dry');
			const scene = generateCorridorSceneryRange(path, 0, 4000, false, { biome, season: 'dry', settlement: 2 });
			expect(scene.buildings.length).toBeGreaterThan(0);
			expect(scene.buildings.every(building => building.regional && regionalKits.has(building.kit))).toBe(true);
		}
	});

	it('places deterministic, spaced clusters clear of the line', () => {
		const town = { ...village, settlement: 2 };
		const scene = generateCorridorSceneryRange(path, 0, 4000, false, town);
		expect(generateCorridorSceneryRange(path, 0, 4000, false, town)).toEqual(scene);
		const stalls = scene.buildings.filter(building => building.kit === 'stall');
		const dwellings = scene.buildings.filter(building => building.kit !== 'stall');
		expect(stalls.length).toBeGreaterThan(0);
		expect(dwellings.length).toBeGreaterThan(20);
		const reach = building => Math.hypot(building.width, building.depth) / 2;
		expect(dwellings.every(building => building.offset - reach(building) >= 25)).toBe(true);
		expect(stalls.every(building => building.turn === 0 && building.offset - building.depth / 2 >= 12)).toBe(true);
		for (const [index, a] of scene.buildings.entries()) {
			for (const b of scene.buildings.slice(index + 1)) {
				if (a.side !== b.side) continue;
				const apart = Math.abs(a.along - b.along) >= (a.width + b.width) / 2 || Math.abs(a.offset - b.offset) >= (a.depth + b.depth) / 2;
				expect(apart).toBe(true);
			}
		}
		const metres = (a, b) => Math.hypot((a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180), a.lat - b.lat) * 111195;
		for (const tree of scene.trees) {
			expect(scene.buildings.some(building => metres(tree, building) < Math.min(building.width, building.depth) / 2)).toBe(false);
		}
	});

	it('honours Buildings Off without moving trees and uses crop hints for fields', () => {
		const full = generateCorridorSceneryRange(path, 0, 3000, false, village);
		const off = generateCorridorSceneryRange(path, 0, 3000, false, village, 1, { buildings: false });
		expect(off.buildings).toEqual([]);
		expect(off.trees).toEqual(full.trees);
		expect(full.fields.length).toBeGreaterThan(0);
		expect(full.fields.every(field => field.crop === 'paddy')).toBe(true);
		const dry = generateCorridorSceneryRange(path, 0, 3000, false, { biome: regionalBiome('gangetic', 'dry'), season: 'dry' });
		expect(new Set(dry.fields.map(field => field.crop))).toEqual(new Set(['stubble']));
		const tea = generateCorridorSceneryRange(path, 0, 3000, false, { biome: regionalBiome('northeast', 'wet'), season: 'wet' });
		expect(tea.fields.every(field => field.crop === 'tea')).toBe(true);
		const water = generateCorridorSceneryRange(path, 0, 3000, false, { ...village, cover: 'water' });
		expect(water.fields).toEqual([]);
		expect(water.buildings).toEqual([]);
	});

	it('adds reed beds only with wetland context and keeps other ground cover', () => {
		const groundCover = BIOMES.coast.groundCover;
		for (let cell = 0; cell < 8; cell++) {
			const plain = generateGroundCover(path, cell, groundCover, 1);
			expect(generateGroundCover(path, cell, groundCover, 1, { wetland: 0, cover: 'wetland' })).toEqual(plain);
			expect(generateGroundCover(path, cell, groundCover, 1, { wetland: 0.5, cover: 'grass', nearWater: false })).toEqual(plain);
			const wet = generateGroundCover(path, cell, groundCover, 1, { wetland: 0.5, cover: 'wetland' });
			expect(wet.slice(0, plain.length)).toEqual(plain);
			const reeds = wet.slice(plain.length);
			expect(reeds.length).toBeGreaterThan(10);
			expect(reeds.every(item => item.kind === 'reed' && item.offset >= 12)).toBe(true);
			expect(generateGroundCover(path, cell, groundCover, 0, { wetland: 1, cover: 'wetland' })).toEqual([]);
		}
	});
});
