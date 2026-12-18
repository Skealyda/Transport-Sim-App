import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { regionalBiome } from '../js/modules/three-d/biomes.js';
import { ACTOR_CAPS } from '../js/modules/graphicsQuality.js';
import { ACTOR_KINDS, ANIMAL_KINDS, createActorModels, generateActorCell, generateActors } from '../js/modules/three-d/actors.js';

const path = createRoutePath(Array.from({ length: 160 }, (_, i) => ({ lng: 82.9 + i * 0.004, lat: 25.3 + Math.sin(i / 9) * 0.003 })));
const stations = [{ distance: 2000, platform: { start: 1900, end: 2100 } }, { distance: 30000, platform: { start: 29900, end: 30100 } }];
const themes = ['gangetic', 'thar', 'delta'].map(id => ({ biome: regionalBiome(id, 'dry'), season: 'dry', settlement: 1 }));
const themeAt = along => themes[Math.floor(along / 8000) % themes.length];
const options = { stations, tier: 'high' };

describe('regional livestock and villagers', () => {
	it('is deterministic and keeps animals and people clear of the line', () => {
		const actors = generateActors(path, 0, path.length, themeAt, options);
		expect(generateActors(path, 0, path.length, themeAt, options)).toEqual(actors);
		expect(actors.animals.length).toBeGreaterThan(10);
		expect(actors.people.length).toBeGreaterThan(5);
		expect(actors.animals.every(animal => ANIMAL_KINDS.includes(animal.kind) && animal.offset >= 25)).toBe(true);
		expect(actors.people.every(person => person.kind === 'person' && person.offset >= 6)).toBe(true);
		for (const actor of [...actors.animals, ...actors.people]) {
			const projected = path.project(actor);
			expect(projected.error).toBeGreaterThan(actor.kind === 'person' ? 5.5 : 24);
		}
		const nearStation = generateActors(path, 1500, 2500, themeAt, options);
		expect(nearStation.people.some(person => !person.anchor && person.along >= 1900 && person.along <= 2100)).toBe(true);
		const origin = [{ distance: 0, platform: { start: -190, end: 40 } }];
		const atOrigin = generateActorCell(path, 0, themes[0], { stations: origin }).people.filter(person => !person.anchor);
		expect(atOrigin.length).toBeGreaterThanOrEqual(2);
		expect(atOrigin.every(person => person.along >= 0 && person.along <= 40)).toBe(true);
		const thar = actors.animals.filter(animal => themeAt(animal.along).biome.id === 'thar');
		expect(thar.every(animal => ['camel', 'goat', 'cow'].includes(animal.kind))).toBe(true);
	});

	it('only appears for regional themes', () => {
		const plain = { biome: { ...regionalBiome('gangetic', 'dry'), regional: false }, season: 'dry' };
		expect(generateActorCell(path, 5, plain, { stations })).toEqual({ animals: [], people: [] });
	});

	it('rejects water, roads and blocked mapped land', () => {
		const all = generateActors(path, 0, 3000, themeAt, options);
		const water = item => Math.floor(item.along / 400) % 2 === 0;
		const road = item => item.offset > 60 && item.offset < 70;
		const classify = item => ({ category: item.offset > 100 ? 'forest' : null });
		const filtered = generateActors(path, 0, 3000, themeAt, { ...options, isWater: water, isRoad: road, classify });
		expect(all.animals.length).toBeLessThan(ACTOR_CAPS.high.animals);
		expect(filtered.animals.length).toBeGreaterThan(0);
		for (const actor of [...filtered.animals, ...filtered.people]) {
			expect(water(actor) || road(actor)).toBe(false);
			if (actor.kind !== 'person') expect(actor.offset).toBeLessThanOrEqual(100);
		}
		expect(filtered.animals.length).toBeLessThan(all.animals.length);
		const sand = generateActors(path, 0, path.length, themeAt, { ...options, classify: () => ({ category: 'sand' }) });
		expect(sand.animals.every(animal => animal.kind === 'camel' || animal.kind === 'goat')).toBe(true);
		const kept = generateActors(path, 0, path.length, themeAt, { ...options, keepAnchor: () => false });
		expect(kept.people.every(person => !person.anchor)).toBe(true);
	});

	it('caps counts per tier and keeps the nearest actors', () => {
		const busy = along => ({ ...themeAt(along), biome: { ...themeAt(along).biome, livestock: { kinds: ['goat', 'cow'], chance: 1 }, people: 1 }, settlement: 2 });
		for (const tier of Object.keys(ACTOR_CAPS)) {
			const actors = generateActors(path, 0, path.length, busy, { ...options, tier, near: 5000 });
			expect(actors.animals.length).toBe(ACTOR_CAPS[tier].animals);
			expect(actors.people.length).toBe(ACTOR_CAPS[tier].people);
			const farthest = Math.max(...actors.animals.map(animal => Math.abs(animal.along - 5000)));
			expect(farthest).toBeLessThan(5000);
		}
	});

	it('keeps stable subsets at reduced density and generates nothing when Off', () => {
		const start = 0, end = 3000;
		const full = generateActors(path, start, end, themeAt, options);
		const reduced = generateActors(path, start, end, themeAt, { ...options, animalDensity: 0.5, peopleDensity: 0.5 });
		expect(full.animals.length).toBeLessThan(ACTOR_CAPS.high.animals);
		expect(reduced.animals.length).toBeLessThan(full.animals.length);
		expect(reduced.animals.every(animal => full.animals.includes(animal) || full.animals.some(other => other.seed === animal.seed))).toBe(true);
		expect(reduced.people.every(person => full.people.some(other => other.seed === person.seed))).toBe(true);
		const herd = new Map();
		for (const animal of reduced.animals) herd.set(animal.group, (herd.get(animal.group) || 0) + 1);
		for (const [group, count] of herd) expect(count).toBe(full.animals.filter(animal => animal.group === group).length);
		let calls = 0;
		const counted = along => { calls++; return themeAt(along); };
		expect(generateActors(path, start, end, counted, { ...options, animalDensity: 0, peopleDensity: 0 })).toEqual({ animals: [], people: [] });
		expect(calls).toBe(0);
		expect(generateActors(path, start, end, themeAt, { ...options, animalDensity: 0 }).animals).toEqual([]);
		expect(generateActors(path, start, end, themeAt, { ...options, peopleDensity: 0 }).people).toEqual([]);
	});

	it('uses yaks on snowy alpine ground', () => {
		const alpine = { biome: { ...regionalBiome('alpine', 'winter'), snowCover: 0.6, livestock: { kinds: ['yak', 'goat'], chance: 1 } }, season: 'winter' };
		const actors = generateActors(path, 0, 8000, () => alpine, options);
		expect(actors.animals.length).toBeGreaterThan(0);
		expect(actors.animals.every(animal => animal.kind === 'yak')).toBe(true);
	});

	it('puts illustrative cattle at suitable field sites under the existing animal setting', () => {
		const blankTheme = () => ({ biome: { regional: false } });
		const grazingSites = [
			{ seed: 1, along: 10, offset: 75 },
			{ seed: 2, along: 20, offset: 75 }
		];
		const config = { grazingSites, isRoad: site => site.seed === 2 };
		const actors = generateActors(path, 0, 100, blankTheme, config);
		expect(actors.animals.map(({ kind, seed }) => ({ kind, seed }))).toEqual([{ kind: 'cow', seed: 1 }]);
		expect(generateActors(path, 0, 100, blankTheme, { ...config, animalDensity: 0 }).animals).toEqual([]);
	});

	it('builds one shared low-poly model per actor kind', () => {
		const models = createActorModels(THREE);
		for (const kind of [...ACTOR_KINDS, 'personSkin']) {
			const geometry = models[kind];
			expect(geometry.attributes.position.count).toBeGreaterThan(30);
			expect(geometry.attributes.color.count).toBe(geometry.attributes.position.count);
			expect(geometry.boundingBox.min.y).toBeGreaterThanOrEqual(-0.01);
		}
		const height = kind => models[kind].boundingBox.max.y;
		expect(height('camel')).toBeGreaterThan(height('cow'));
		expect(height('cow')).toBeGreaterThan(height('goat'));
		expect(height('personSkin')).toBeGreaterThan(1.6);
		expect(height('personSkin')).toBeLessThan(1.85);
	});
});
