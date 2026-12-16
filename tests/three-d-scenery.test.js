import { describe, expect, it } from 'vitest';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { generateCorridorScenery, generateCorridorSceneryRange, generateMappedWoodTrees, illustrativeSpeedLimit } from '../js/modules/three-d/scenery.js';
import { BIOMES } from '../js/modules/three-d/biomes.js';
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
