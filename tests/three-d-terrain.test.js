import { describe, expect, it } from 'vitest';
import { createRoutePath } from '../js/modules/three-d/routePath.js';
import { createElevationSampler, createTerrainField, shapeCoastline } from '../js/modules/three-d/terrain.js';

describe('3D coastline shaping', () => {
	it('slopes land down to the shore and sinks sea vertices below sea level', () => {
		const stride = 8;
		const wet = Uint8Array.from({ length: stride * stride }, (_, i) => i % stride >= 5 ? 1 : 0);
		const heights = shapeCoastline(new Float32Array(stride * stride).fill(60), wet, stride, 20);
		const row = Array.from(heights.slice(0, stride));
		expect(row[0]).toBeGreaterThan(row[3]);
		expect(row[4]).toBeGreaterThan(0);
		expect(row[4]).toBeLessThan(3);
		expect(row[3]).toBeGreaterThan(row[4]);
		expect(row.slice(5).every(height => height < -1)).toBe(true);
	});
});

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

	it('puts rails and terrain on the same elevation datum and retains overlapping grids', () => {
		const grid = { lat: 11, lng: 78, spacing: 0.01, longitudeSpacing: 0.01, size: 5,
			elevations: Array.from({ length: 25 }, (_, index) => Math.floor(index / 5) * 20 + index % 5 * 10) };
		const sample = createElevationSampler(grid);
		expect(sample({ lat: 11.005, lng: 78.005 })).toBeCloseTo(75);
		expect(sample({ lat: 12, lng: 78 })).toBeNull();
		expect(() => createElevationSampler({ ...grid, elevations: [] })).toThrow('Invalid elevation grid');
		const field = fieldFor([{ lng: 78, lat: 11 }, { lng: 78.005, lat: 11 }]);
		field.setElevationGrid(grid);
		expect(field.hasElevationAt({ lat: 11, lng: 78.015 })).toBe(true);
		expect(field.hasElevationAt({ lat: 11, lng: 78.015 }, 0.9)).toBe(false);
		expect(field.hasElevationAt({ lat: 11, lng: 78 }, 0.9)).toBe(true);
		const along = field.toWorld({ lng: 78.0025, lat: 11 }).x / field.toWorld({ lng: 78.005, lat: 11 }).x;
		const distance = along * createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.005, lat: 11 }]).length;
		expect(field.heightAtPoint({ lng: 78.0025, lat: 11 })).toBeCloseTo(62.5, 3);
		expect(field.railHeightAt(distance + 50)).toBeGreaterThan(field.railHeightAt(distance - 50));
		expect(field.heightAtPoint({ lng: 78.0025, lat: 11.005 })).toBeCloseTo(72.5, 3);
		field.setElevationGrid({ ...grid, lng: 78.02,
			elevations: grid.elevations.map(value => value + 20) });
		expect(field.heightAtPoint({ lng: 78.0025, lat: 11 })).toBeCloseTo(62.5, 3);
		field.setElevationGrid(null);
		expect(field.railHeightAt(distance)).toBe(0);
	});

	it('ignores missing DEM samples and levels station platforms without flattening the approach', () => {
		const path = createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.03, lat: 11 }]);
		const field = createTerrainField(path, undefined, [{ distance: 1100, platform: { start: 900, end: 1150 } }]);
		const grid = { lat: 11, lng: 78.01, spacing: 0.01, longitudeSpacing: 0.01, size: 5,
			elevations: Array.from({ length: 25 }, (_, index) => 80 + index % 5 * 30) };
		grid.elevations[0] = null;
		expect(createElevationSampler(grid)({ lat: 10.98, lng: 77.99 })).toBeNull();
		expect(createElevationSampler(grid)({ lat: 10.985, lng: 77.995 })).toBeCloseTo(100);
		field.setElevationGrid(grid);
		expect(field.railHeightAt(900)).toBeCloseTo(field.railHeightAt(1150), 8);
		expect(field.railHeightAt(1500)).toBeGreaterThan(field.railHeightAt(800));
	});

	it('prefers the real DEM for land and the shared route profile for the rail', () => {
		const path = createRoutePath([{ lng: 78, lat: 11 }, { lng: 78.03, lat: 11 }]);
		const field = createTerrainField(path);
		const dem = { size: 1, heightAt: lat => 500 + (lat - 11) * 10000, hasDataAt: () => true };
		field.setElevationGrid({ lat: 11, lng: 78.01, spacing: 0.01, longitudeSpacing: 0.01, size: 5,
			elevations: Array(25).fill(5) });
		field.setDemSource(dem);
		expect(field.heightAtPoint({ lng: 78.01, lat: 11.01 })).toBeCloseTo(600, 3);
		expect(field.hasElevationAt({ lng: 90, lat: 30 })).toBe(true);
		expect(field.railHeightAt(1000)).toBeCloseTo(500, 3);
		field.setRailProfile({ altitudeAt: distance => 480 + distance * 0.01 });
		expect(field.hasRailProfile).toBe(true);
		expect(field.railHeightAt(1000)).toBeCloseTo(490, 6);
		const track = field.toWorld(path.pointAt(1000));
		expect(field.sample(track.x, track.z).height).toBeCloseTo(490, 6);
		field.setRailProfile(null);
		field.setDemSource(null);
		expect(field.heightAtPoint({ lng: 78.01, lat: 11.01 })).toBeCloseTo(5, 3);
	});
});

