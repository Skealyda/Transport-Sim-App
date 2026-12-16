import { describe, expect, it } from 'vitest';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { createElevationSampler, createTerrainField } from '../js/modules/three-d/terrain.js';

function fieldFor(points) {
	return createTerrainField(createRoutePath(points));
}

describe('3D procedural terrain field', () => {
	it('is deterministic and flat at the railway with gradual terrain beyond the clearance', () => {
		const field = fieldFor([{ lng: 78, lat: 11 }, { lng: 78.05, lat: 11 }]);
		const route = field.toWorld({ lng: 78.02, lat: 11 });
		const atTrack = field.sample(route.x, route.z);
		const besideTrack = field.sample(route.x + 8, route.z);
		const hillside = field.sample(route.x + 220, route.z + 140);

		expect(atTrack.routeOffset).toBeLessThan(0.01);
		expect(atTrack.height).toBe(0);
		expect(besideTrack.height).toBe(0);
		expect(hillside.height).toBeGreaterThan(0);
		expect(field.sample(route.x + 220, route.z + 140)).toEqual(hillside);
	});

	it('keeps terrain samples stable across world-coordinate round trips', () => {
		const field = fieldFor([{ lng: 78, lat: 11 }, { lng: 78.05, lat: 11 }]);
		const first = field.toWorld({ lng: 78.025, lat: 11.004 });
		const roundTrip = field.toWorld(field.fromWorld(first.x, first.z));

		expect(field.sample(first.x, first.z)).toEqual(field.sample(roundTrip.x, roundTrip.z));
		expect(roundTrip.x).toBeCloseTo(first.x, 6);
		expect(roundTrip.z).toBeCloseTo(first.z, 6);
		expect(Number.isFinite(field.heightAtPoint({ lng: 78.025, lat: 11.004 }))).toBe(true);
	});

	it('handles curved routes and maintains a protected corridor along every segment', () => {
		const field = fieldFor([
			{ lng: 78, lat: 11 },
			{ lng: 78.01, lat: 11.01 },
			{ lng: 78.02, lat: 11 }
		]);

		for (const point of [{ lng: 78.005, lat: 11.005 }, { lng: 78.015, lat: 11.005 }]) {
			const position = field.toWorld(point);
			expect(field.sample(position.x, position.z).height).toBe(0);
		}
	});

	it('interpolates measured elevation while preserving the track corridor and offline fallback', () => {
		const grid = { lat: 11, lng: 78, spacing: 0.01, longitudeSpacing: 0.01, size: 5,
			elevations: Array.from({ length: 25 }, (_, index) => Math.floor(index / 5) * 20 + index % 5 * 10) };
		const sample = createElevationSampler(grid);
		expect(sample({ lat: 11.005, lng: 78.005 })).toBeCloseTo(75);
		expect(sample({ lat: 12, lng: 78 })).toBeNull();
		expect(() => createElevationSampler({ ...grid, elevations: [] })).toThrow('Invalid elevation grid');
		const field = fieldFor([{ lng: 78, lat: 11 }, { lng: 78.005, lat: 11 }]);
		field.setElevationGrid(grid, { lng: 78, lat: 11 });
		expect(field.heightAtPoint({ lng: 78.002, lat: 11 })).toBe(0);
		expect(field.heightAtPoint({ lng: 78.002, lat: 11.005 })).toBeCloseTo(12, 4);
		field.setElevationGrid(null);
		expect(field.heightAtPoint({ lng: 78.002, lat: 11.005 })).not.toBeCloseTo(12, 4);
	});
});

