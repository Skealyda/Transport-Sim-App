import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/modules/cache.js', () => ({ monitoredFetch: vi.fn() }));

const { createRouteDownloadManager } = await import('../js/modules/routeDownloads.js');
const { createIndexedDbOfflineMapStore, createMemoryOfflineMapStore, offlineTileKey } = await import('../js/modules/offlineMapStore.js');
const { tileForPoint, tileXToLng, tileYToLat, tilesAlongRoute } = await import('../js/modules/routeTiles.js');
const { TileFetchError, responseError } = await import('../js/modules/net/tileHttp.js');
const { getRouteInventory } = await import('../js/modules/routeStore.js');

const START = Date.parse('2024-05-01T12:00:00Z');

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
	return { promise, resolve, reject };
}

function fakeProvider({ id = 'elev', zoom = 12, bufferMetres = 0, version = 1, estimatedTileBytes = 100, handler } = {}) {
	const provider = {
		id,
		label: `Provider ${id}`,
		attribution: `Attribution ${id}`,
		version,
		zoom,
		bufferMetres,
		estimatedTileBytes,
		available: true,
		calls: [],
		active: 0,
		maxActive: 0,
		handler: handler || (() => ({ status: 'complete', bytes: new Uint8Array(100), size: 100 })),
		status() {
			return { available: provider.available, reason: provider.available ? 'ok' : 'Provider switched off' };
		},
		tilesForRoute(points) {
			return tilesAlongRoute(points, { zoom, bufferMetres });
		},
		async fetchTile(z, x, y, { signal } = {}) {
			const key = offlineTileKey(id, z, x, y);
			provider.calls.push(key);
			provider.active++;
			provider.maxActive = Math.max(provider.maxActive, provider.active);
			try {
				return await provider.handler({ z, x, y, key, signal, call: provider.calls.length });
			} finally {
				provider.active--;
			}
		}
	};
	return provider;
}

const managers = [];

function setup({ routes = [], providers = [fakeProvider()], store = createMemoryOfflineMapStore(), ...options } = {}) {
	const env = { clock: START, online: true, routes, store, providers, paused: false };
	const manager = createRouteDownloadManager({
		store,
		providers,
		getRoutes: () => env.routes,
		isOnline: () => env.online,
		now: () => env.clock,
		sleep: () => new Promise(() => {}),
		yieldToEventLoop: () => Promise.resolve(),
		pausedStorage: { get: () => env.paused, set: value => { env.paused = value; } },
		...options
	});
	managers.push(manager);
	env.manager = manager;
	return env;
}

async function run(env) {
	await env.manager.reconcile('test');
	env.manager.start();
	await env.manager.whenIdle();
}

async function advance(env, ms) {
	env.clock += ms;
	await env.manager.reconcile('timer');
	await env.manager.whenIdle();
}

// East-west line at `lat` covering `count` z12 tiles, starting at tile column `x0`.
function rowRoute(id, x0, count, lat, updatedAt = 0) {
	const y = tileForPoint(lat, 0, 12).y;
	const centreLat = tileYToLat(y + 0.5, 12);
	return {
		id,
		name: `Route ${id}`,
		updatedAt,
		points: [
			{ lat: centreLat, lng: tileXToLng(x0 + 0.5, 12) },
			{ lat: centreLat, lng: tileXToLng(x0 + count - 0.5, 12) }
		]
	};
}

function ownerOf(routes, provider, key) {
	return routes.filter(route => provider.tilesForRoute(route.points)
		.some(tile => offlineTileKey(provider.id, tile.z, tile.x, tile.y) === key)).map(route => route.id);
}

afterEach(() => {
	while (managers.length) managers.pop().dispose();
	vi.unstubAllGlobals();
});

describe('route corridor tiles', () => {
	function offset(point, metres, bearing) {
		const radians = bearing * Math.PI / 180;
		return {
			lat: point.lat + metres * Math.cos(radians) / 111_320,
			lng: point.lng + metres * Math.sin(radians) / (111_320 * Math.cos(point.lat * Math.PI / 180))
		};
	}

	function expectCorridorCovered(points, zoom, bufferMetres) {
		const keys = new Set(tilesAlongRoute(points, { zoom, bufferMetres }).map(tile => `${tile.x}/${tile.y}`));
		for (let i = 1; i < points.length; i++) {
			const a = points[i - 1];
			const b = points[i];
			for (let step = 0; step <= 400; step++) {
				const t = step / 400;
				const sample = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
				const probes = [sample];
				if (bufferMetres) for (let bearing = 0; bearing < 360; bearing += 30) probes.push(offset(sample, bufferMetres * 0.95, bearing));
				for (const probe of probes) {
					const tile = tileForPoint(probe.lat, probe.lng, zoom);
					expect(keys.has(`${tile.x}/${tile.y}`), `${tile.x}/${tile.y} near ${JSON.stringify(sample)}`).toBe(true);
				}
			}
		}
		return keys;
	}

	it('densifies long sparse segments so the corridor has no gaps', () => {
		const sparse = [{ lat: 47.2, lng: 7.1 }, { lat: 46.4, lng: 8.9 }];
		const keys = expectCorridorCovered(sparse, 14, 0);
		expect(keys.size).toBeGreaterThan(100);
		expectCorridorCovered(sparse, 12, 2500);
	});

	it('covers the inside and outside of sharp bends', () => {
		const hairpin = [{ lat: 46.5, lng: 8.0 }, { lat: 46.55, lng: 8.05 }, { lat: 46.5, lng: 8.1 }, { lat: 46.56, lng: 8.1 }];
		expectCorridorCovered(hairpin, 14, 350);
		expectCorridorCovered(hairpin, 12, 2500);
		const corner = hairpin[1];
		const outside = offset(corner, 340, 0);
		const tile = tileForPoint(outside.lat, outside.lng, 14);
		expect(tilesAlongRoute(hairpin, { zoom: 14, bufferMetres: 350 }).some(t => t.x === tile.x && t.y === tile.y)).toBe(true);
	});
});

describe('route download manager', () => {
	it('derives tiles from route geometry and dedupes shared tiles across overlapping routes', async () => {
		const provider = fakeProvider();
		const a = rowRoute('a', 2000, 6, 46);
		const b = rowRoute('b', 2003, 6, 46);
		const env = setup({ routes: [a, b], providers: [provider] });
		await run(env);

		expect(provider.calls).toHaveLength(9);
		expect(new Set(provider.calls).size).toBe(9);
		const status = env.manager.status();
		expect(status.providers.elev).toMatchObject({ total: 9, complete: 9, pending: 0 });
		expect(status.routes.map(route => [route.id, route.coverage, route.fits])).toEqual([['a', 'complete', true], ['b', 'complete', true]]);
		const shared = await env.store.getTile('elev', 12, 2004, tileForPoint(46, 0, 12).y);
		expect(shared.routes).toEqual(['a', 'b']);
		expect(status.usage).toMatchObject({ bytes: 900, tiles: 9 });
	});

	it('releases only the edited or deleted route references', async () => {
		const provider = fakeProvider();
		const a = rowRoute('a', 2000, 4, 46);
		const b = rowRoute('b', 2002, 4, 46);
		const env = setup({ routes: [a, b], providers: [provider] });
		await run(env);
		const y = tileForPoint(46, 0, 12).y;

		env.routes = [a, { ...rowRoute('b', 2100, 2, 46), updatedAt: 5 }];
		await env.manager.reconcile('edit');
		await env.manager.whenIdle();
		expect((await env.store.getTile('elev', 12, 2002, y)).routes).toEqual(['a']);
		expect((await env.store.getTile('elev', 12, 2005, y))).toMatchObject({ routes: [], status: 'complete' });
		expect((await env.store.getTile('elev', 12, 2100, y)).routes).toEqual(['b']);

		env.routes = [{ ...rowRoute('b', 2100, 2, 46), updatedAt: 5 }];
		await env.manager.reconcile('delete');
		expect((await env.store.getTile('elev', 12, 2000, y)).routes).toEqual([]);
		expect((await env.store.getTile('elev', 12, 2101, y)).routes).toEqual(['b']);
		expect(await env.store.getRouteCoverage('a')).toBeNull();
		expect(env.manager.status().routes.map(route => route.id)).toEqual(['b']);
	});

	it('downloads focus-near tiles first, then round-robins fairly across routes', async () => {
		const provider = fakeProvider();
		const routes = [rowRoute('a', 1000, 3, 40, 3), rowRoute('b', 1500, 3, 50, 2), rowRoute('c', 2000, 3, 60, 1)];
		const env = setup({ routes, providers: [provider] });
		await run(env);
		const owners = provider.calls.map(key => ownerOf(routes, provider, key)[0]);
		expect(owners).toEqual(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c']);

		const focused = fakeProvider();
		const env2 = setup({ routes, providers: [focused], focusRadiusMetres: 12_000 });
		const target = routes[2].points[1];
		env2.manager.setFocus(target);
		await run(env2);
		const focusTile = tileForPoint(target.lat, target.lng, 12);
		expect(focused.calls[0]).toBe(offlineTileKey('elev', 12, focusTile.x, focusTile.y));
		expect(ownerOf(routes, focused, focused.calls[1])).toEqual(['c']);
		expect(focused.calls).toHaveLength(9);
	});

	it('keeps exactly one request in flight per provider', async () => {
		const gates = [];
		const handler = () => {
			const gate = deferred();
			gates.push(gate);
			return gate.promise;
		};
		const elev = fakeProvider({ handler });
		const mapped = fakeProvider({ id: 'mapped', zoom: 13, handler });
		const env = setup({ routes: [rowRoute('a', 2000, 4, 46)], providers: [elev, mapped] });
		await env.manager.reconcile('test');
		env.manager.start();
		for (let i = 0; i < 500; i++) {
			await new Promise(resolve => setTimeout(resolve, 0));
			while (gates.length) gates.shift().resolve({ status: 'complete', bytes: new Uint8Array(10), size: 10 });
			const { providers } = env.manager.status();
			if (!providers.elev.pending && !providers.mapped.pending) break;
		}
		await env.manager.whenIdle();
		expect(elev.maxActive).toBe(1);
		expect(mapped.maxActive).toBe(1);
		expect(elev.calls).toHaveLength(4);
		expect(mapped.calls.length).toBeGreaterThan(1);
	});

	it('honours 429 Retry-After seconds and resumes automatically afterwards', async () => {
		let throttled = true;
		const provider = fakeProvider({
			handler: () => {
				if (throttled) {
					throttled = false;
					throw new TileFetchError('rate-limited', 'slow down', { status: 429, retryAfterMs: 120_000 });
				}
				return { status: 'complete', bytes: new Uint8Array(5), size: 5 };
			}
		});
		const env = setup({ routes: [rowRoute('a', 2000, 3, 46)], providers: [provider] });
		await run(env);
		expect(provider.calls).toHaveLength(1);
		expect(env.manager.status().providers.elev).toMatchObject({ retryAt: START + 120_000, lastError: 'rate-limited', complete: 0 });
		expect(env.manager.status().retryAt).toBe(START + 120_000);

		await advance(env, 60_000);
		expect(provider.calls).toHaveLength(1);
		await advance(env, 60_001);
		expect(env.manager.status().providers.elev).toMatchObject({ complete: 3, retryAt: null });
	});

	it('honours 503 Retry-After HTTP dates', async () => {
		let throttled = true;
		const retryDate = new Date(START + 10 * 60_000).toUTCString();
		const provider = fakeProvider({
			handler: () => {
				if (!throttled) return { status: 'complete', bytes: new Uint8Array(5), size: 5 };
				throttled = false;
				throw responseError(new Response('', { status: 503, headers: { 'Retry-After': retryDate } }), 'Test', START);
			}
		});
		const env = setup({ routes: [rowRoute('a', 2000, 2, 46)], providers: [provider] });
		await run(env);
		expect(env.manager.status().providers.elev.retryAt).toBe(START + 10 * 60_000);
		await advance(env, 10 * 60_000 + 1);
		expect(env.manager.status().providers.elev.complete).toBe(2);
	});

	it('backs off exponentially during an outage and recovers', async () => {
		let failures = 3;
		const provider = fakeProvider({
			handler: () => {
				if (failures-- > 0) throw new TileFetchError('server', 'down', { status: 500 });
				return { status: 'complete', bytes: new Uint8Array(5), size: 5 };
			}
		});
		const env = setup({ routes: [rowRoute('a', 2000, 2, 46)], providers: [provider] });
		await run(env);
		expect(env.manager.status().providers.elev.retryAt).toBe(START + 30_000);
		await advance(env, 30_001);
		expect(env.manager.status().providers.elev.retryAt).toBe(env.clock + 60_000);
		await advance(env, 60_001);
		expect(env.manager.status().providers.elev.retryAt).toBe(env.clock + 120_000);
		await advance(env, 120_001);
		expect(env.manager.status().providers.elev).toMatchObject({ complete: 2, retryAt: null, lastError: null });
		expect(provider.calls).toHaveLength(5);
	});

	it('keeps the last good copy when a refresh fails', async () => {
		const store = createMemoryOfflineMapStore();
		const route = rowRoute('a', 2000, 1, 46);
		const tile = tilesAlongRoute(route.points, { zoom: 12 })[0];
		const key = offlineTileKey('elev', 12, tile.x, tile.y);
		await store.putTile({ key, provider: 'elev', z: 12, x: tile.x, y: tile.y, version: 1, status: 'complete', bytes: new Uint8Array([7, 7]), size: 2, fetchedAt: START - 1000, routes: ['a'] });
		const provider = fakeProvider({ version: 2, handler: () => { throw new TileFetchError('http', 'gone', { status: 403 }); } });
		const env = setup({ routes: [route], providers: [provider], store });
		await run(env);
		expect(provider.calls).toEqual([key]);
		const kept = await store.getTile('elev', 12, tile.x, tile.y);
		expect(kept).toMatchObject({ status: 'complete', version: 1 });
		expect([...kept.bytes]).toEqual([7, 7]);
		expect(await env.manager.requestTile('elev', 12, tile.x, tile.y)).toMatchObject({ status: 'complete', version: 1 });
	});

	it('tracks complete, partial, valid-empty, failed and unavailable tiles separately', async () => {
		const results = ['complete', 'partial', 'valid-empty', 'fail'];
		const provider = fakeProvider({
			handler: ({ call }) => {
				const result = results[call - 1];
				if (result === 'fail') throw new TileFetchError('http', 'forbidden', { status: 403 });
				return { status: result, bytes: result === 'valid-empty' ? null : new Uint8Array(4), size: result === 'valid-empty' ? 0 : 4 };
			}
		});
		const offline = fakeProvider({ id: 'mapped', zoom: 13 });
		offline.available = false;
		const env = setup({ routes: [rowRoute('a', 2000, 4, 46)], providers: [provider, offline] });
		await run(env);
		const status = env.manager.status();
		expect(status.providers.elev).toMatchObject({ total: 4, complete: 1, partial: 1, validEmpty: 1, failed: 1, pending: 0 });
		expect(status.providers.mapped).toMatchObject({ available: false, reason: 'Provider switched off', unavailable: status.providers.mapped.total, pending: 0 });
		expect(offline.calls).toHaveLength(0);
		expect(status.routes[0].coverage).toBe('partial');
		const failed = (await env.store.listTiles()).find(meta => meta.status === 'failed');
		expect(failed).toMatchObject({ error: 'http', routes: ['a'] });

		provider.available = false;
		expect(env.manager.status().routes[0].coverage).toBe('unavailable');
	});

	it('only marks a route complete when every tile is complete or valid-empty', async () => {
		const provider = fakeProvider({ handler: ({ call }) => ({ status: call === 1 ? 'valid-empty' : 'complete', bytes: null, data: { ok: true }, size: 10 }) });
		const env = setup({ routes: [rowRoute('a', 2000, 2, 46)], providers: [provider] });
		await run(env);
		expect(env.manager.status().routes[0]).toMatchObject({ coverage: 'complete', fits: true });
	});

	it('pauses and resumes background downloads', async () => {
		const env = setup({ routes: [rowRoute('a', 2000, 4, 46)] });
		const provider = env.providers[0];
		provider.handler = ({ call }) => {
			if (call === 2) env.manager.pause();
			return { status: 'complete', bytes: new Uint8Array(1), size: 1 };
		};
		await run(env);
		expect(provider.calls).toHaveLength(2);
		expect(env.manager.status()).toMatchObject({ paused: true, running: false });
		expect(env.manager.status().providers.elev.complete).toBe(1);
		expect(env.paused).toBe(true);

		env.manager.resume();
		await env.manager.whenIdle();
		expect(env.paused).toBe(false);
		expect(env.manager.status().providers.elev.complete).toBe(4);
	});

	it('clears downloaded data and keeps auto-download paused until resume', async () => {
		const env = setup({ routes: [rowRoute('a', 2000, 3, 46)] });
		await run(env);
		expect((await env.store.usage()).tiles).toBe(3);

		const status = await env.manager.clear();
		expect(status).toMatchObject({ paused: true, usage: { bytes: 0, tiles: 0 } });
		expect(status.routes[0].coverage).toBe('none');
		expect(await env.store.usage()).toEqual({ bytes: 0, tiles: 0 });
		await env.manager.reconcile('routes-changed');
		await env.manager.whenIdle();
		expect(env.providers[0].calls).toHaveLength(3);

		env.manager.resume();
		await env.manager.whenIdle();
		expect(env.providers[0].calls).toHaveLength(6);
		expect(env.manager.status().routes[0].coverage).toBe('complete');
	});

	it('evicts unreferenced tiles first and reports routes that do not fit', async () => {
		const store = createMemoryOfflineMapStore();
		await store.putTile({ provider: 'elev', z: 12, x: 1, y: 1, version: 1, status: 'complete', bytes: new Uint8Array(100), size: 100, fetchedAt: 1, routes: [] });
		const a = rowRoute('a', 2000, 3, 46, 2);
		const b = rowRoute('b', 3000, 3, 46, 1);
		const env = setup({ routes: [a, b], store, byteLimit: 350 });
		await run(env);
		const status = env.manager.status();
		expect(status.routes.map(route => [route.id, route.coverage, route.fits])).toEqual([['a', 'complete', true], ['b', 'none', false]]);
		expect(await store.getTile('elev', 12, 1, 1)).toBeNull();
		expect(status.usage).toMatchObject({ bytes: 300, limit: 350 });
		expect(env.providers[0].calls.every(key => ownerOf([a, b], env.providers[0], key).includes('a'))).toBe(true);
	});

	it('stops when real tile sizes exceed the projection without evicting referenced data', async () => {
		const provider = fakeProvider({ handler: () => ({ status: 'complete', bytes: new Uint8Array(400), size: 400 }) });
		const env = setup({ routes: [rowRoute('a', 2000, 5, 46)], providers: [provider], byteLimit: 1000 });
		await run(env);
		const status = env.manager.status();
		expect(status.routes[0]).toMatchObject({ coverage: 'partial', fits: false });
		expect(status.usage.bytes).toBe(800);
		expect((await env.store.usage()).tiles).toBe(2);
	});

	it('uses the smaller of the app cap and half the storage quota', async () => {
		const env = setup({ routes: [], estimateStorage: async () => ({ quota: 200 * 1024 * 1024 }) });
		await env.manager.reconcile('test');
		expect(env.manager.status().usage.limit).toBe(100 * 1024 * 1024);
		const big = setup({ routes: [], byteLimit: 512 * 1024 * 1024, estimateStorage: async () => ({ quota: 50 * 1024 ** 3 }) });
		await big.manager.reconcile('test');
		expect(big.manager.status().usage.limit).toBe(512 * 1024 * 1024);
	});

	it('does nothing while offline and resumes when back online', async () => {
		const env = setup({ routes: [rowRoute('a', 2000, 2, 46)] });
		env.online = false;
		await run(env);
		const tile = tilesAlongRoute(env.routes[0].points, { zoom: 12 })[0];
		expect(await env.manager.requestTile('elev', 12, tile.x, tile.y)).toBeNull();
		expect(env.providers[0].calls).toHaveLength(0);
		expect(env.manager.status()).toMatchObject({ online: false, running: false });

		env.online = true;
		await env.manager.reconcile('online');
		await env.manager.whenIdle();
		expect(env.providers[0].calls).toHaveLength(2);
	});

	it('serves urgent runtime requests ahead of background work and from storage afterwards', async () => {
		const gates = [];
		const provider = fakeProvider({
			handler: () => {
				const gate = deferred();
				gates.push(gate);
				return gate.promise;
			}
		});
		const env = setup({ routes: [rowRoute('a', 2000, 4, 46)], providers: [provider] });
		await env.manager.reconcile('test');
		env.manager.start();
		while (!gates.length) await new Promise(resolve => setTimeout(resolve, 0));
		const urgent = env.manager.requestTile('elev', 12, 10, 10);
		gates.shift().resolve({ status: 'complete', bytes: new Uint8Array(3), size: 3 });
		while (!gates.length) await new Promise(resolve => setTimeout(resolve, 0));
		expect(provider.calls[1]).toBe('elev/12/10/10');
		gates.shift().resolve({ status: 'complete', bytes: new Uint8Array([1, 2, 3]), size: 3 });
		const record = await urgent;
		expect(record).toMatchObject({ key: 'elev/12/10/10', status: 'complete', routes: [] });

		const again = await env.manager.requestTile('elev', 12, 10, 10);
		expect([...again.bytes]).toEqual([1, 2, 3]);
		expect(provider.calls.filter(key => key === 'elev/12/10/10')).toHaveLength(1);
		provider.handler = () => ({ status: 'complete', bytes: new Uint8Array(3), size: 3 });
		while (gates.length) gates.shift().resolve({ status: 'complete', bytes: new Uint8Array(3), size: 3 });
		await env.manager.whenIdle();
	});

	it('does not fetch the same tile twice across tabs sharing storage and locks', async () => {
		const held = new Set();
		const locks = {
			request(name, options, callback) {
				if (held.has(name)) return Promise.resolve(callback(null));
				held.add(name);
				return Promise.resolve(callback({ name })).finally(() => held.delete(name));
			}
		};
		const store = createMemoryOfflineMapStore();
		const routes = [rowRoute('a', 2000, 5, 46)];
		const first = setup({ routes, store, locks, providers: [fakeProvider()] });
		const second = setup({ routes, store, locks, providers: [fakeProvider()] });
		await Promise.all([first.manager.reconcile('test'), second.manager.reconcile('test')]);
		first.manager.start();
		second.manager.start();
		await Promise.all([first.manager.whenIdle(), second.manager.whenIdle()]);
		const calls = [...first.providers[0].calls, ...second.providers[0].calls];
		expect(new Set(calls).size).toBe(calls.length);
		expect((await store.usage()).tiles).toBe(5);
	});

	it('merges stored mapped tiles for scenery and dedupes features repeated across tiles', async () => {
		const store = createMemoryOfflineMapStore();
		const mapped = fakeProvider({ id: 'mapped', zoom: 14 });
		const env = setup({ routes: [], store, providers: [mapped] });
		const shared = { type: 'Feature', id: 7, geometry: { type: 'LineString', coordinates: [[8.00001, 46.1], [8.00002, 46.1]] }, properties: { highway: 'primary' } };
		const own = id => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [8, 46] }, properties: { building: 'yes' } });
		const nudged = { ...shared, geometry: { type: 'LineString', coordinates: [[8.00001 + 1e-12, 46.1], [8.00002, 46.1]] } };
		await store.putTile({ provider: 'mapped', z: 14, x: 100, y: 200, version: 1, status: 'complete', data: { type: 'FeatureCollection', features: [shared, own(1)] }, size: 10, routes: [] });
		await store.putTile({ provider: 'mapped', z: 14, x: 101, y: 200, version: 1, status: 'partial', data: { type: 'FeatureCollection', features: [nudged, own(2)] }, size: 10, routes: [] });
		const bounds = { west: tileXToLng(100.5, 14), east: tileXToLng(101.5, 14), north: tileYToLat(200.2, 14), south: tileYToLat(200.8, 14) };
		const merged = await env.manager.getMappedScenery(bounds);
		expect(merged.collection.features.map(feature => feature.id)).toEqual([7, 1, 2]);
		expect(merged.coverage).toBe('partial');

		await store.putTile({ provider: 'mapped', z: 14, x: 101, y: 200, version: 1, status: 'complete', data: { type: 'FeatureCollection', features: [] }, size: 10, routes: [] });
		expect((await env.manager.getMappedScenery(bounds)).coverage).toBe('complete');
		const wider = { ...bounds, east: tileXToLng(102.5, 14) };
		expect((await env.manager.getMappedScenery(wider)).coverage).toBe('partial');
		expect((await env.manager.getMappedScenery({ west: 0, east: 0.001, south: 0, north: 0.001 })).coverage).toBe('none');
	});

	it('notifies subscribers with status snapshots', async () => {
		const env = setup({ routes: [rowRoute('a', 2000, 1, 46)] });
		const listener = vi.fn();
		const unsubscribe = env.manager.subscribe(listener);
		expect(listener).toHaveBeenCalledWith(expect.objectContaining({ paused: false, providers: expect.any(Object) }));
		unsubscribe();
	});
});

// Minimal asynchronous IndexedDB stand-in: enough of open/transaction/objectStore for the store.
function fakeIndexedDb({ failOpen = false } = {}) {
	const databases = new Map();
	const later = fn => setTimeout(fn, 0);
	const clone = value => (value === undefined ? undefined : structuredClone(value));
	function connect(db) {
		return {
			get objectStoreNames() { return [...db.stores.keys()]; },
			createObjectStore(name, options = {}) { db.stores.set(name, { keyPath: options.keyPath, data: new Map() }); },
			deleteObjectStore(name) { db.stores.delete(name); },
			close() {},
			transaction(names) {
				let pending = 1;
				let finished = false;
				const tx = {
					abort() { finished = true; later(() => tx.onabort?.()); },
					objectStore(name) {
						const store = db.stores.get(name);
						const request = fn => {
							pending++;
							const req = {};
							later(() => {
								req.result = fn();
								req.onsuccess?.();
								settle();
							});
							return req;
						};
						return {
							get: key => request(() => clone(store.data.get(key))),
							put: (value, key) => request(() => store.data.set(store.keyPath ? value[store.keyPath] : key, clone(value))),
							delete: key => request(() => store.data.delete(key)),
							getAll: () => request(() => [...store.data.values()].map(clone)),
							clear: () => request(() => store.data.clear())
						};
					}
				};
				function settle() {
					if (--pending === 0 && !finished) {
						finished = true;
						later(() => tx.oncomplete?.());
					}
				}
				expect(names.every(name => db.stores.has(name))).toBe(true);
				later(settle);
				return tx;
			}
		};
	}
	return {
		open(name, version) {
			const request = {};
			later(() => {
				if (failOpen) {
					request.error = new Error('denied');
					request.onerror?.();
					return;
				}
				let db = databases.get(name);
				const upgrade = !db || db.version < version;
				if (!db) databases.set(name, db = { version, stores: new Map() });
				request.result = connect(db);
				if (upgrade) {
					db.version = version;
					request.onupgradeneeded?.();
				}
				request.onsuccess?.();
			});
			return request;
		}
	};
}

describe('offline map store', () => {
	it('persists tiles, payloads and route coverage in IndexedDB', async () => {
		const store = createIndexedDbOfflineMapStore(fakeIndexedDb());
		await store.putTile({ provider: 'elev', z: 12, x: 1, y: 2, version: 1, status: 'complete', bytes: new Uint8Array([1, 2]), size: 2, fetchedAt: 5, routes: ['a'] });
		await store.putTile({ provider: 'elev', z: 12, x: 1, y: 3, version: 1, status: 'failed', size: 0, routes: ['a'] });
		expect(store.kind).toBe('indexeddb');
		const tile = await store.getTile('elev', 12, 1, 2);
		expect(tile).toMatchObject({ key: 'elev/12/1/2', status: 'complete', size: 2, routes: ['a'] });
		expect([...tile.bytes]).toEqual([1, 2]);
		await store.putTileMeta([{ key: 'elev/12/1/2', routes: ['a', 'b'] }]);
		expect((await store.getTile('elev', 12, 1, 2)).routes).toEqual(['a', 'b']);
		expect((await store.listTiles()).map(meta => [meta.key, meta.bytes])).toEqual([['elev/12/1/2', null], ['elev/12/1/3', null]]);
		expect(await store.usage()).toEqual({ bytes: 2, tiles: 1 });
		await store.setRouteCoverage('a', { name: 'A', tiles: { elev: ['elev/12/1/2'] } });
		expect(await store.getRouteCoverage('a')).toMatchObject({ routeId: 'a', name: 'A' });
		expect(await store.listRouteCoverage()).toHaveLength(1);
		await store.deleteTiles(['elev/12/1/3']);
		expect(await store.getTile('elev', 12, 1, 3)).toBeNull();
		await store.clear();
		expect(await store.listTiles()).toEqual([]);
		expect(await store.listRouteCoverage()).toEqual([]);
	});

	it('falls back to session memory when IndexedDB cannot be opened', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = createIndexedDbOfflineMapStore(fakeIndexedDb({ failOpen: true }));
		await store.putTile({ provider: 'elev', z: 1, x: 0, y: 0, version: 1, status: 'valid-empty', size: 0 });
		expect(store.kind).toBe('memory');
		expect(await store.getTile('elev', 1, 0, 0)).toMatchObject({ status: 'valid-empty' });
		warn.mockRestore();
	});
});

describe('saved route inventory', () => {
	it('exposes read-only route geometry from the device copy', () => {
		const storage = new Map([['transportSimulatorWebApp_routes_v1', JSON.stringify({
			routes: {
				'Coastal line': { points: [{ latlng: [13.1, 80.2], placeName: 'A' }, { latlng: [12.9, 80.1], placeName: 'B' }], total_distance: 24, updated_at: 99 }
			}
		})]]);
		vi.stubGlobal('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) });
		expect(getRouteInventory()).toEqual([{
			id: 'Coastal line',
			name: 'Coastal line',
			points: [{ lat: 13.1, lng: 80.2 }, { lat: 12.9, lng: 80.1 }],
			updatedAt: 99
		}]);
	});
});
