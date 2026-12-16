import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/modules/cache.js', () => {
	let cache = null;
	return {
		PersistentCache: { load: () => cache, save: (_key, value) => { cache = structuredClone(value); } },
		monitoredFetch: vi.fn()
	};
});

import { monitoredFetch } from '../js/modules/cache.js';
import { elevationGridFor, fetchElevationGrid } from '../js/modules/net/elevation.js';

afterEach(() => vi.unstubAllGlobals());

describe('elevation grid requests', () => {
	it('requests bounded sample grids and reuses them offline', async () => {
		vi.stubGlobal('navigator', { onLine: true });
		monitoredFetch.mockResolvedValue({ ok: true, json: async () => ({ elevation: Array.from({ length: 81 }, (_, i) => i) }) });
		const point = { lat: 46.8, lng: 8.2 };
		const grid = await fetchElevationGrid(point);
		expect(grid.elevations).toHaveLength(81);
		const url = monitoredFetch.mock.calls[0][0];
		expect(url.searchParams.get('latitude').split(',')).toHaveLength(81);
		expect(url.searchParams.get('longitude').split(',')).toHaveLength(81);
		vi.stubGlobal('navigator', { onLine: false });
		expect(await fetchElevationGrid(point)).toEqual(grid);
		expect(monitoredFetch).toHaveBeenCalledTimes(1);
		expect(elevationGridFor({ lat: 90, lng: 0 })).toBeNull();
	});
});
