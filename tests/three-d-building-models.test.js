import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BUILDING_KITS, createBuildingKits, kitForOsmBuilding, kitTint } from '../js/modules/three-d/buildingModels.js';

describe('low-poly building kits', () => {
	it('builds unit-sized, vertex-coloured kits that sit on the ground', () => {
		const kits = createBuildingKits(THREE);
		expect(Object.keys(kits)).toEqual([...BUILDING_KITS]);
		for (const kit of BUILDING_KITS) {
			const geometry = kits[kit];
			expect(geometry.attributes.color.count).toBe(geometry.attributes.position.count);
			expect(Array.from(geometry.attributes.position.array).every(Number.isFinite)).toBe(true);
			geometry.computeBoundingBox();
			expect(geometry.boundingBox.min.y).toBeGreaterThanOrEqual(-0.01);
			expect(geometry.boundingBox.max.y).toBeGreaterThan(0.95);
			expect(geometry.boundingBox.max.y).toBeLessThan(1.1);
			expect(geometry.boundingBox.max.x).toBeLessThan(0.62);
			geometry.dispose();
		}
	});

	it('gives houses a pitched roof with dark window insets', () => {
		const { house } = createBuildingKits(THREE);
		const positions = house.attributes.position;
		const colours = house.attributes.color;
		let ridge = 0, eaveWidth = 0, darkFront = 0;
		for (let i = 0; i < positions.count; i++) {
			const y = positions.getY(i), z = positions.getZ(i);
			if (y > 0.97 && Math.abs(positions.getX(i)) > 0.4) ridge = Math.max(ridge, Math.abs(z));
			if (y > 0.55 && y < 0.65) eaveWidth = Math.max(eaveWidth, Math.abs(z));
			if (z > 0.505 && colours.getX(i) < 0.1) darkFront++;
		}
		expect(ridge).toBeLessThan(0.1);
		expect(eaveWidth).toBeGreaterThan(0.5);
		expect(darkFront).toBeGreaterThan(0);
	});

	it('matches OpenStreetMap tags to kits', () => {
		expect(kitForOsmBuilding({ buildingType: 'house' })).toBe('house');
		expect(kitForOsmBuilding({ buildingType: 'barn' })).toBe('barn');
		expect(kitForOsmBuilding({ buildingType: 'silo' })).toBe('silo');
		expect(kitForOsmBuilding({ buildingType: 'yes', historic: 'castle' })).toBe('castleTower');
		expect(kitForOsmBuilding({ buildingType: 'yes', height: 6, footprint: 120 })).toBe('house');
		expect(kitForOsmBuilding({ buildingType: 'yes', height: 18, footprint: 900 })).toBe('block');
		expect(kitForOsmBuilding({ buildingType: 'apartments', height: 30 })).toBe('block');
		expect(kitForOsmBuilding({ buildingType: 'commercial', height: 120 })).toBe('skyscraper');
		expect(kitTint('house', 4)).toBe(kitTint('house', 4));
	});
});
