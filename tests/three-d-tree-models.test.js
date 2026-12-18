import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createTreeModels, SPECIES, TREE_SPECIES } from '../js/modules/three-d/treeModels.js';

describe('procedural 3D tree models', () => {
	it('builds finite, metre-tall geometry for every species', () => {
		const models = createTreeModels(THREE);
		expect(models).toHaveLength(TREE_SPECIES.length);
		models.forEach(({ bark, leaves }, species) => {
			expect(Boolean(bark)).toBe(Boolean(TREE_SPECIES[species].bark));
			expect(leaves.attributes.position.count).toBeGreaterThanOrEqual(150);
			if (bark) expect(bark.attributes.position.count).toBeGreaterThan(100);
			for (const geometry of [bark, leaves].filter(Boolean)) {
				expect(geometry.attributes.uv.count).toBe(geometry.attributes.position.count);
				expect(Array.from(geometry.attributes.position.array).every(Number.isFinite)).toBe(true);
				expect(Array.from(geometry.attributes.normal.array).every(Number.isFinite)).toBe(true);
				geometry.computeBoundingBox();
				expect(geometry.boundingBox.min.y).toBeGreaterThanOrEqual(-0.06);
				expect(geometry.boundingBox.max.y).toBeLessThanOrEqual(1.08);
				expect(geometry.boundingBox.max.x - geometry.boundingBox.min.x).toBeGreaterThan(0.03);
				geometry.dispose();
			}
			const top = Math.max(...[bark, leaves].filter(Boolean).map(geometry => geometry.boundingBox.max.y));
			expect(top).toBeGreaterThan(0.7);
		});
	});

	it('creates distinct silhouettes for the new species', () => {
		const models = createTreeModels(THREE);
		const size = geometry => { geometry.computeBoundingBox(); return geometry.boundingBox.getSize(new THREE.Vector3()); };
		const acacia = size(models[SPECIES.acacia].leaves);
		expect(acacia.x / acacia.y).toBeGreaterThan(3);
		models[SPECIES.tallPine].leaves.computeBoundingBox();
		expect(models[SPECIES.tallPine].leaves.boundingBox.min.y).toBeGreaterThan(0.5);
		expect(size(models[SPECIES.scrub].leaves).x).toBeGreaterThan(size(models[SPECIES.scrub].leaves).y);
		const counts = [SPECIES.broadleaf, SPECIES.conifer, SPECIES.palm, SPECIES.birch, SPECIES.bamboo]
			.map(index => models[index].leaves.attributes.position.count);
		expect(new Set(counts).size).toBe(counts.length);
		models.forEach(({ bark, leaves }) => { bark?.dispose(); leaves.dispose(); });
	});

	it('gives regional species dedicated silhouettes in full and low detail', () => {
		const size = geometry => { geometry.computeBoundingBox(); return geometry.boundingBox.getSize(new THREE.Vector3()); };
		for (const lowDetail of [false, true]) {
			const models = createTreeModels(THREE, { lowDetail });
			for (const id of ['banyan', 'bambooClump', 'alpineShrub', 'mangrove']) {
				const { bark, leaves } = models[SPECIES[id]];
				expect(leaves.attributes.position.count).toBeGreaterThan(lowDetail ? 50 : 150);
				expect(Boolean(bark)).toBe(Boolean(TREE_SPECIES[SPECIES[id]].bark));
				expect(Array.from(leaves.attributes.position.array).every(Number.isFinite)).toBe(true);
			}
			const banyan = size(models[SPECIES.banyan].leaves);
			expect(banyan.x / banyan.y).toBeGreaterThan(2.5);
			expect(size(models[SPECIES.banyan].bark).x).toBeGreaterThan(0.5);
			models[SPECIES.mangrove].bark.computeBoundingBox();
			expect(models[SPECIES.mangrove].bark.boundingBox.min.y).toBeLessThan(0.02);
			expect(size(models[SPECIES.mangrove].bark).x).toBeGreaterThan(0.5);
			const shrub = size(models[SPECIES.alpineShrub].leaves);
			expect(shrub.x).toBeGreaterThan(shrub.y);
			expect(models[SPECIES.bambooClump].leaves.attributes.position.count)
				.not.toBe(models[SPECIES.bamboo].leaves.attributes.position.count);
			models.forEach(({ bark, leaves }) => { bark?.dispose(); leaves.dispose(); });
		}
	});
});
