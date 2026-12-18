import { describe, expect, it } from 'vitest';
import { categorizeSatelliteRgb, deriveSatelliteScenery, satelliteTileIndices, satelliteTileUrl, toFeatureCollection } from '../js/modules/net/worldScenery.js';
import { createGeoScenery } from '../js/modules/three-d/geoScenery.js';

describe('world satellite coordinates', () => {
	it('wraps satellite tile indices and produces the pinned Esri endpoint', () => {
		expect(satelliteTileIndices(0, 0, 2)).toMatchObject({ zoom: 2, tileX: 2, tileY: 2 });
		expect(satelliteTileUrl(14, 8192, 5461)).toContain('/tile/14/5461/8192');
		expect(satelliteTileUrl(2, -1, 4)).toContain('/tile/2/0/3');
	});

	it('classifies vegetation and structure colours conservatively', () => {
		expect(categorizeSatelliteRgb(45, 100, 38)).toBe('forest');
		expect(categorizeSatelliteRgb(150, 95, 72)).toBe('building');
		expect(categorizeSatelliteRgb(5, 5, 5)).toBe('none');
	});

	it('derives batched location footprints from loaded satellite pixels', () => {
		const width = 768;
		const pixels = new Uint8ClampedArray(width * width * 4);
		for (let index = 0; index < pixels.length; index += 4) {
			pixels[index] = 160;
			pixels[index + 1] = 110;
			pixels[index + 2] = 75;
			pixels[index + 3] = 255;
		}
		const imagery = {
			loaded: 9,
			metresPerPixel: 9,
			center: { lat: 11, lng: 78 },
			canvas: { width, height: width, getContext: () => ({ getImageData: () => ({ data: pixels }) }) }
		};
		const collection = deriveSatelliteScenery(imagery, [
			{ lat: 11, lng: 78 }, { lat: 11.002, lng: 78.002 }
		]);
		expect(collection.features.length).toBeGreaterThan(0);
		expect(collection.features.every(feature => feature.properties.source === 'satellite-derived')).toBe(true);
		expect(collection.features.every(feature => feature.geometry.coordinates[0].length === 5)).toBe(true);
	});

	it('keeps mapped roads and assembles water relations with islands', () => {
		const points = list => list.map(([lon, lat]) => ({ lon, lat }));
		const collection = toFeatureCollection({ elements: [
			{ type: 'way', id: 1, tags: { highway: 'secondary' }, geometry: points([[0, 0], [1, 1]]) },
			{ type: 'way', id: 2, tags: { natural: 'water' }, geometry: points([[0, 0], [1, 0], [1, 1], [0, 1]]) },
			{ type: 'relation', id: 3, tags: { natural: 'water' }, members: [
				{ type: 'way', role: 'outer', geometry: points([[0, 0], [4, 0], [4, 4]]) },
				{ type: 'way', role: 'outer', geometry: points([[0, 0], [0, 4], [4, 4]]) },
				{ type: 'way', role: 'inner', geometry: points([[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]) }
			] }
		] });
		expect(collection.features.map(item => item.id)).toEqual(['relation/3', 'way/1']);
		const scene = createGeoScenery(collection);
		expect(scene.records.find(record => record.roadType === 'secondary').lines[0]).toHaveLength(2);
		expect(scene.classify({ lng: 3, lat: 3 }).category).toBe('water');
		expect(scene.classify({ lng: 1.5, lat: 1.5 }).category).toBeNull();
	});

	it('reserves part of the bounded response for roads, buildings and land cover', () => {
		const ring = [{ lon: 0, lat: 0 }, { lon: 1, lat: 0 }, { lon: 1, lat: 1 }, { lon: 0, lat: 0 }];
		const elements = Array.from({ length: 2400 }, (_, id) => ({
			type: 'way', id, geometry: ring,
			tags: id < 800 ? { natural: 'water' } : id < 1600 ? { highway: 'residential' } : { building: 'yes' }
		}));
		const features = toFeatureCollection({ elements }).features;
		expect(features).toHaveLength(1800);
		expect(features.filter(feature => feature.properties.natural)).toHaveLength(600);
		expect(features.filter(feature => feature.properties.highway)).toHaveLength(500);
		expect(features.filter(feature => feature.properties.building)).toHaveLength(700);
	});

	it('preserves surveyed well positions and the holes in farmland relations', () => {
		const ring = pairs => pairs.map(([lon, lat]) => ({ lon, lat }));
		const scene = createGeoScenery(toFeatureCollection({ elements: [
			{ type: 'node', id: 1, lat: 10.02, lon: 78.02, tags: { man_made: 'water_well' } },
			{ type: 'node', id: 2, lat: 100, lon: 78.02, tags: { man_made: 'water_well' } },
			{ type: 'relation', id: 3, tags: { landuse: 'farmland' }, members: [
				{ type: 'way', role: 'outer', geometry: ring([[78, 10], [78.1, 10], [78.1, 10.1], [78, 10.1], [78, 10]]) },
				{ type: 'way', role: 'inner', geometry: ring([[78.04, 10.04], [78.06, 10.04], [78.06, 10.06], [78.04, 10.06], [78.04, 10.04]]) }
			] }
		] }));
		expect(scene.records.filter(record => record.well).map(record => record.well)).toEqual([{ lat: 10.02, lng: 78.02 }]);
		expect(scene.classify({ lat: 10.02, lng: 78.02 }).category).toBe('farmland');
		expect(scene.classify({ lat: 10.05, lng: 78.05 }).category).toBeNull();
	});
});
