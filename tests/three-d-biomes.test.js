import { describe, expect, it } from 'vitest';
import {
	BIOME_IDS, BIOMES, biomeAtDistance, normalizeBiomeChunkKm, foliagePalette, normalizeBiomeSetting, pickSpecies, resolveBiome, resolveRouteBiome, seasonFor, selectBiome, treeMixFor, variedColour
} from '../js/modules/three-d/biomes.js';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { generateCorridorSceneryRange } from '../js/modules/three-d/scenery.js';
import { SPECIES, TREE_SPECIES } from '../js/modules/three-d/treeModels.js';
import { lunarDirection, moonIllumination, celestialToScene } from '../js/modules/three-d/celestial.js';
import { solarDirection } from '../js/modules/three-d/worldView.js';

const july = new Date('2024-07-15T12:00:00Z');
const october = new Date('2024-10-15T12:00:00Z');
const january = new Date('2024-01-15T12:00:00Z');

describe('landscape themes', () => {
	it('keeps random biomes stable within 25 km chunks and changes at each boundary', () => {
		const point = { lat: 11, lng: 78 };
		const first = biomeAtDistance(point, 0);
		expect(biomeAtDistance(point, 24999.99)).toBe(first);
		expect(biomeAtDistance(point, 25000)).not.toBe(first);
		const ids = Array.from({ length: 30 }, (_, i) => biomeAtDistance(point, i * 25000));
		expect(new Set(ids)).toEqual(new Set(BIOME_IDS));
		expect(ids.every((id, i) => i === 0 || id !== ids[i - 1])).toBe(true);
		expect(resolveBiome(point, july, 'random', 25000).biome.id).toBe(ids[1]);
		expect(biomeAtDistance(point, 1000, 1)).not.toBe(first);
		expect(normalizeBiomeChunkKm(undefined)).toBe(25);
		expect(normalizeBiomeChunkKm('0')).toBe(25);
		expect(normalizeBiomeChunkKm('150')).toBe(100);
		expect(normalizeBiomeSetting('random')).toBe('random');
	});
	it('chooses a theme from latitude, longitude and month', () => {
		expect(selectBiome({ lat: 46.8, lng: 8.2 }, july)).toBe('pine');
		expect(selectBiome({ lat: 46.8, lng: 8.2 }, october)).toBe('autumn');
		expect(selectBiome({ lat: 51.5, lng: 13 }, january)).toBe('snow');
		expect(selectBiome({ lat: 68, lng: 20 }, july)).toBe('snow');
		expect(selectBiome({ lat: 25, lng: 30 }, july)).toBe('desert');
		expect(selectBiome({ lat: 35, lng: 135 }, july)).toBe('bamboo');
		expect(selectBiome({ lat: 11, lng: 78 }, july)).toBe('savanna');
		expect(selectBiome({ lat: 54.5, lng: -3 }, january)).toBe('moor');
		expect(selectBiome({ lat: 43.3, lng: 5.4 }, july)).toBe('coast');
		expect(selectBiome({ lat: -33, lng: 140 }, july)).toBe('coast');
	});

	it('honours a manual Landscape setting and rejects unknown values', () => {
		expect(selectBiome({ lat: 25, lng: 30 }, july, 'snow')).toBe('snow');
		expect(normalizeBiomeSetting('volcano')).toBe('auto');
		expect(resolveBiome({ lat: 46.8, lng: 8.2 }, july, 'autumn').season).toBe('autumn');
	});

	it('uses the current location and builds city blocks in mapped urban areas without overriding natural land', () => {
		const path = createRoutePath([{ lat: 25, lng: 30 }, { lat: 68, lng: 30 }]);
		expect(resolveRouteBiome(path, july, 'auto', 0).biome.id).toBe('desert');
		expect(resolveRouteBiome(path, july, 'auto', path.length).biome.id).toBe('snow');
		const city = resolveRouteBiome(path, july, 'auto', 40, 25, ['urban']);
		expect(city.biome.id).toBe('city');
		expect(generateCorridorSceneryRange(path, 0, 79, true, city, 0.55).buildings.length).toBeGreaterThan(0);
		expect(resolveRouteBiome(path, july, 'auto', 40, 25, ['forest', 'urban']).biome.id).toBe('desert');
		expect(resolveRouteBiome(path, july, 'moor', 40, 25, ['urban']).biome.id).toBe('moor');
		expect(resolveRouteBiome(path, july, 'auto', 40, 25, ['forest', 'conifer_forest']).biome.id).toBe('pine');
		expect(resolveRouteBiome(path, july, 'auto', 40, 25, ['heath']).biome.id).toBe('moor');
		expect(resolveRouteBiome(path, july, 'snow', 40, 25, ['sand']).biome.id).toBe('snow');
	});

	it('reverses seasons south of the equator and keeps the tropics in summer', () => {
		expect(seasonFor(july, 45)).toBe('summer');
		expect(seasonFor(july, -45)).toBe('winter');
		expect(seasonFor(january, 5)).toBe('summer');
	});

	it('uses the regional atlas for Automatic inside its coverage only', () => {
		const zoneFor = lat => lat > 30 ? 'alpine' : 'ghats';
		const atlas = {
			inside: lat => lat >= 5 && lat <= 38,
			sample: (lat, lng) => ({ zone: zoneFor(lat), cover: lng > 80 ? 'built' : 'tree', elevationBand: 2, settlement: lng > 80 ? 3 : 0, nearWater: false, coastal: false }),
			zoneWeights: lat => [{ zone: zoneFor(lat), weight: 1 }]
		};
		const path = createRoutePath([{ lat: 12, lng: 75 }, { lat: 32, lng: 77 }, { lat: 50, lng: 77 }]);
		const ghats = resolveRouteBiome(path, july, 'auto', 0, 25, [], atlas);
		expect(ghats).toMatchObject({ source: 'atlas', zone: 'ghats', season: 'wet' });
		expect(ghats.biome.id).toBe('ghats');
		const alpineWinter = resolveRouteBiome(createRoutePath([{ lat: 32, lng: 77 }, { lat: 33, lng: 77 }]), january, 'auto', 0, 25, [], atlas);
		expect(alpineWinter.biome.id).toBe('alpine');
		expect(alpineWinter.biome.snowCover).toBeGreaterThan(0);
		expect(resolveRouteBiome(path, july, 'auto', path.length, 25, [], atlas).source).toBeUndefined();
		expect(resolveRouteBiome(path, july, 'desert', 0, 25, [], atlas).biome.id).toBe('desert');
		expect(resolveRouteBiome(path, july, 'auto', 0, 25, ['urban'], atlas).biome.id).toBe('city');
		const built = createRoutePath([{ lat: 19, lng: 85 }, { lat: 19.1, lng: 85 }]);
		expect(resolveRouteBiome(built, july, 'auto', 0, 25, [], atlas).biome.id).toBe('city');
		expect(normalizeBiomeSetting('deccan')).toBe('deccan');
		expect(resolveBiome({ lat: 50, lng: 0 }, july, 'delta').biome.id).toBe('delta');
		const punjab = { ...atlas, sample: () => ({ zone: 'thar', cover: 'crop', settlement: 1 }), zoneWeights: () => [{ zone: 'thar', weight: 1 }] };
		expect(resolveRouteBiome(path, july, 'auto', 0, 25, [], punjab).biome.id).toBe('gangetic');
		const thar = { ...punjab, sample: () => ({ zone: 'thar', cover: 'bare', settlement: 0 }) };
		expect(resolveRouteBiome(path, july, 'auto', 0, 25, [], thar).biome.id).toBe('thar');
	});

	it('defines complete palettes and valid tree mixes for every theme', () => {
		for (const id of BIOME_IDS) {
			const biome = BIOMES[id];
			expect(biome.ground.patches.length).toBeGreaterThanOrEqual(3);
			expect(biome.treeMix.length).toBeGreaterThan(1);
			for (const [species, weight] of biome.treeMix) {
				expect(TREE_SPECIES[species]).toBeDefined();
				expect(weight).toBeGreaterThan(0);
			}
		}
		const desert = BIOMES.desert.treeMix.map(([species]) => species);
		expect(desert).toContain(SPECIES.cactus);
		for (const id of BIOME_IDS.filter(other => other !== 'desert')) {
			expect(BIOMES[id].treeMix.map(([species]) => species)).not.toContain(SPECIES.cactus);
		}
	});

	it('adds blossom in spring and picks species by weight', () => {
		const spring = treeMixFor(BIOMES.autumn, 'spring');
		expect(spring.map(([species]) => species)).toContain(SPECIES.blossom);
		const picks = Array.from({ length: 200 }, (_, i) => pickSpecies(BIOMES.desert.treeMix, i / 200));
		expect(new Set(picks)).toEqual(new Set([SPECIES.scrub, SPECIES.cactus, SPECIES.palm]));
	});

	it('mixes gold, red and green autumn foliage with per-tree variation', () => {
		const palette = foliagePalette('deciduous', 'autumn');
		const colours = Array.from({ length: 60 }, (_, seed) => variedColour(palette, seed));
		expect(new Set(colours).size).toBeGreaterThan(40);
		const redDominant = colours.filter(colour => ((colour >> 16) & 255) > ((colour >> 8) & 255) + 40);
		const greenDominant = colours.filter(colour => ((colour >> 8) & 255) > ((colour >> 16) & 255));
		expect(redDominant.length).toBeGreaterThan(10);
		expect(greenDominant.length).toBeGreaterThan(3);
		expect(variedColour(palette, 7)).toBe(variedColour(palette, 7));
	});
});

describe('night sky positions', () => {
	const elongation = date => {
		const sun = solarDirection(date, 51.5, 0);
		const moon = lunarDirection(date, 51.5, 0);
		return Math.acos(sun.east * moon.east + sun.north * moon.north + sun.up * moon.up) * 180 / Math.PI;
	};

	it('places a full moon opposite the sun and a new moon beside it', () => {
		expect(elongation(new Date('2024-01-25T17:54:00Z'))).toBeGreaterThan(160);
		expect(elongation(new Date('2024-01-11T11:57:00Z'))).toBeLessThan(15);
		const full = new Date('2024-01-25T17:54:00Z');
		expect(moonIllumination(solarDirection(full, 51.5, 0), lunarDirection(full, 51.5, 0))).toBeGreaterThan(0.95);
	});

	it('rotates the celestial pole to the observer latitude', () => {
		const matrix = celestialToScene(new Date('2024-03-01T22:00:00Z'), 51.5, 0);
		const pole = matrix.slice(6, 9);
		expect(pole[0]).toBeCloseTo(0, 6);
		expect(Math.asin(pole[1]) * 180 / Math.PI).toBeCloseTo(51.5, 4);
		expect(pole[2]).toBeLessThan(0);
	});
});
