import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/modules/cache.js', () => ({ monitoredFetch: vi.fn() }));

const { monitoredFetch } = await import('../js/modules/cache.js');
const { createGeoScenery } = await import('../js/modules/three-d/geoScenery.js');
const { tileXToLng, tileYToLat } = await import('../js/modules/routeTiles.js');
const {
	fetchMappedTile,
	mappedProvider,
	mappedProviderStatus,
	normalizeMvtTile
} = await import('../js/modules/net/mappedTiles.js');
const { fetchTerrariumTile, terrariumProvider } = await import('../js/modules/net/terrainTiles.js');
const { parseRetryAfter } = await import('../js/modules/net/tileHttp.js');

// ---------- Minimal Mapbox Vector Tile (protobuf) writer ----------

function varint(out, value) {
	let remaining = value;
	while (remaining > 0x7f) {
		out.push((remaining & 0x7f) | 0x80);
		remaining = Math.floor(remaining / 128);
	}
	out.push(remaining);
}

function tag(out, field, wire) {
	varint(out, (field << 3) | wire);
}

function lengthDelimited(out, field, bytes) {
	tag(out, field, 2);
	varint(out, bytes.length);
	for (const byte of bytes) out.push(byte);
}

function packed(out, field, values) {
	const body = [];
	for (const value of values) varint(body, value);
	lengthDelimited(out, field, body);
}

const zigzag = n => (n << 1) ^ (n >> 31);
const command = (id, count) => (id & 7) | (count << 3);
const utf8 = text => [...new TextEncoder().encode(text)];

// rings/lines are arrays of [px, py] tile-pixel positions (extent 4096, y down).
function encodeGeometry(type, parts) {
	const out = [];
	let cx = 0;
	let cy = 0;
	for (const part of parts) {
		const points = type === 3 ? part.slice(0, -1) : part;
		out.push(command(1, 1), zigzag(points[0][0] - cx), zigzag(points[0][1] - cy));
		[cx, cy] = points[0];
		out.push(command(2, points.length - 1));
		for (const [x, y] of points.slice(1)) {
			out.push(zigzag(x - cx), zigzag(y - cy));
			[cx, cy] = [x, y];
		}
		if (type === 3) out.push(command(7, 1));
	}
	return out;
}

function encodeValue(value) {
	const out = [];
	if (typeof value === 'string') lengthDelimited(out, 1, utf8(value));
	else if (Number.isInteger(value) && value >= 0) {
		tag(out, 5, 0);
		varint(out, value);
	} else {
		tag(out, 3, 1);
		const view = new DataView(new ArrayBuffer(8));
		view.setFloat64(0, value, true);
		out.push(...new Uint8Array(view.buffer));
	}
	return out;
}

function encodeLayer(name, features) {
	const keys = [];
	const values = [];
	const index = (list, value) => {
		let i = list.indexOf(value);
		if (i < 0) i = list.push(value) - 1;
		return i;
	};
	const out = [];
	tag(out, 15, 0);
	varint(out, 2);
	lengthDelimited(out, 1, utf8(name));
	for (const feature of features) {
		const body = [];
		if (feature.id !== undefined) {
			tag(body, 1, 0);
			varint(body, feature.id);
		}
		const tags = [];
		for (const [key, value] of Object.entries(feature.properties || {})) tags.push(index(keys, key), index(values, value));
		if (tags.length) packed(body, 2, tags);
		tag(body, 3, 0);
		varint(body, feature.type);
		packed(body, 4, encodeGeometry(feature.type, feature.parts));
		lengthDelimited(out, 2, body);
	}
	for (const key of keys) lengthDelimited(out, 3, utf8(key));
	for (const value of values) lengthDelimited(out, 4, encodeValue(value));
	tag(out, 5, 0);
	varint(out, 4096);
	return out;
}

function encodeTile(layers) {
	const out = [];
	for (const [name, features] of Object.entries(layers)) lengthDelimited(out, 3, encodeLayer(name, features));
	return new Uint8Array(out);
}

const square = (x0, y0, size) => [[[x0, y0], [x0 + size, y0], [x0 + size, y0 + size], [x0, y0 + size], [x0, y0]]];
const Z = 14;
const X = 8185;
const Y = 5448;

function pixelToLngLat(px, py) {
	return [tileXToLng(X + px / 4096, Z), tileYToLat(Y + py / 4096, Z)];
}

function sampleTile() {
	return encodeTile({
		landcover: [
			{ id: 1, type: 3, properties: { class: 'wood', subclass: 'forest' }, parts: square(100, 100, 800) },
			{ id: 2, type: 3, properties: { class: 'wood', subclass: 'wood', leaf_type: 'needleleaved' }, parts: square(1000, 100, 400) },
			{ id: 3, type: 3, properties: { class: 'grass', subclass: 'meadow' }, parts: square(1500, 100, 300) },
			{ id: 4, type: 3, properties: { class: 'sand' }, parts: square(2000, 100, 300) },
			{ id: 5, type: 3, properties: { class: 'farmland', subclass: 'farmland' }, parts: square(2500, 100, 300) }
		],
		landuse: [
			{ id: 10, type: 3, properties: { class: 'residential' }, parts: square(100, 1100, 600) },
			{ id: 11, type: 3, properties: { class: 'cemetery' }, parts: square(800, 1100, 200) }
		],
		water: [{ id: 20, type: 3, properties: { class: 'lake' }, parts: square(1200, 1100, 500) }],
		waterway: [{ id: 30, type: 2, properties: { class: 'river' }, parts: [[[0, 2000], [2048, 2100], [4096, 2050]]] }],
		building: [
			{ id: 40, type: 3, properties: { render_height: 12.5, render_min_height: 3 }, parts: square(300, 2500, 40) },
			{ id: 41, type: 3, properties: { hide_3d: 'true' }, parts: square(400, 2500, 40) }
		],
		transportation: [
			{ id: 50, type: 2, properties: { class: 'primary' }, parts: [[[0, 3000], [4096, 3000]]] },
			{ id: 51, type: 2, properties: { class: 'minor', brunnel: 'tunnel' }, parts: [[[0, 3200], [4096, 3200]]] },
			{ id: 52, type: 2, properties: { class: 'rail' }, parts: [[[0, 3400], [4096, 3400]]] },
			{ id: 53, type: 2, properties: { class: 'path', subclass: 'footway' }, parts: [[[100, 3600], [900, 3700]]] }
		],
		poi: [{ id: 60, type: 1, properties: { class: 'shop' }, parts: [[[10, 10]]] }]
	});
}

function featureById(collection, id) {
	return collection.features.find(feature => feature.id === id);
}

describe('mapped tile normalization', () => {
	it('decodes OpenMapTiles layers into exact lon/lat GeoJSON accepted by createGeoScenery', () => {
		const { status, collection } = normalizeMvtTile(sampleTile(), Z, X, Y);
		expect(status).toBe('complete');
		expect(collection.features.map(feature => feature.id).sort((a, b) => a - b))
			.toEqual([1, 2, 3, 4, 5, 10, 20, 30, 40, 50, 51, 53]);

		expect(featureById(collection, 1).properties).toEqual({ landuse: 'forest' });
		expect(featureById(collection, 2).properties).toEqual({ natural: 'wood', leaf_type: 'needleleaved' });
		expect(featureById(collection, 3).properties).toEqual({ landuse: 'grass' });
		expect(featureById(collection, 4).properties).toEqual({ natural: 'sand' });
		expect(featureById(collection, 5).properties).toEqual({ landuse: 'farmland' });
		expect(featureById(collection, 10).properties).toEqual({ landuse: 'residential' });
		expect(featureById(collection, 20).properties).toEqual({ natural: 'water' });
		expect(featureById(collection, 30).properties).toEqual({ waterway: 'river' });
		expect(featureById(collection, 40).properties).toEqual({ building: 'yes', height: 12.5 });
		expect(featureById(collection, 50).properties).toEqual({ highway: 'primary' });
		expect(featureById(collection, 51).properties).toEqual({ highway: 'unclassified', tunnel: 'yes' });
		expect(featureById(collection, 53).properties).toEqual({ highway: 'footway' });

		const forestRing = featureById(collection, 1).geometry.coordinates[0];
		const expected = [[100, 100], [900, 100], [900, 900], [100, 900], [100, 100]].map(([px, py]) => pixelToLngLat(px, py));
		expect(forestRing).toHaveLength(5);
		forestRing.forEach((position, i) => {
			expect(position[0]).toBeCloseTo(expected[i][0], 9);
			expect(position[1]).toBeCloseTo(expected[i][1], 9);
		});
		const river = featureById(collection, 30).geometry;
		expect(river.type).toBe('LineString');
		expect(river.coordinates[1][0]).toBeCloseTo(pixelToLngLat(2048, 2100)[0], 9);
		expect(river.coordinates[1][1]).toBeCloseTo(pixelToLngLat(2048, 2100)[1], 9);

		const scenery = createGeoScenery(collection);
		const categories = id => scenery.records.find(record => record.id === id)?.categories;
		expect(categories(1)).toEqual(['forest']);
		expect(categories(2)).toEqual(['forest', 'conifer_forest']);
		expect(categories(3)).toEqual(['grass']);
		expect(categories(4)).toEqual(['sand']);
		expect(categories(5)).toEqual(['farmland']);
		expect(categories(10)).toEqual(['urban']);
		expect(categories(20)).toEqual(['water']);
		expect(categories(30)).toEqual(['water']);
		expect(categories(40)).toEqual(['building']);
		expect(categories(50)).toEqual(['road']);
		expect(categories(51)).toBeUndefined();
		expect(scenery.footprints[0].heightMetres).toBe(12.5);
		const [lng, lat] = pixelToLngLat(500, 500);
		expect(scenery.classify({ lat, lng }).category).toBe('forest');
	});

	it('reports valid-empty and partial tiles separately from complete ones', () => {
		expect(normalizeMvtTile(encodeTile({ poi: [{ id: 1, type: 1, properties: { class: 'shop' }, parts: [[[1, 1]]] }] }), Z, X, Y))
			.toEqual({ status: 'valid-empty', collection: { type: 'FeatureCollection', features: [] } });
		const capped = normalizeMvtTile(sampleTile(), Z, X, Y, { maxFeatures: 3 });
		expect(capped.status).toBe('partial');
		expect(capped.collection.features).toHaveLength(3);
	});
});

describe('mapped provider availability', () => {
	it('explains why mapped downloads are unavailable without a permitted custom source', () => {
		const none = mappedProviderStatus({ mappedTilesUrl: null });
		expect(none).toMatchObject({ available: false, source: 'none' });
		expect(none.reason).toMatch(/No custom OpenMapTiles/);
		expect(none.blockedSources.map(source => source.id)).toEqual(['openfreemap', 'osmf']);
		expect(none.blockedSources[0].reason).toMatch(/3,000 tiles/);
		expect(none.blockedSources[1].reason).toMatch(/prohibits bulk and offline/);

		const unconfirmed = mappedProviderStatus({ mappedTilesUrl: 'https://tiles.example.com/{z}/{x}/{y}.pbf' });
		expect(unconfirmed).toMatchObject({ available: false, source: 'custom' });
		expect(unconfirmed.reason).toMatch(/permits automated prefetch/);

		expect(mappedProviderStatus({ mappedTilesUrl: 'https://tiles.example.com/{z}/{x}/{y}.pbf', mappedTilesPrefetchAllowed: true }))
			.toMatchObject({ available: true, source: 'custom' });
		expect(mappedProviderStatus({ mappedTilesUrl: 'https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf', mappedTilesPrefetchAllowed: true }))
			.toMatchObject({ available: false, reason: expect.stringMatching(/^Unavailable: OpenFreeMap/) });
		expect(mappedProviderStatus({ mappedTilesUrl: 'http://tiles.example.com/{z}/{x}/{y}.pbf', mappedTilesPrefetchAllowed: true }).available)
			.toBe(false);
	});
});

describe('tile fetchers', () => {
	const allowed = { mappedTilesUrl: 'https://tiles.example.com/v1/{z}/{x}/{y}.pbf?key=secret', mappedTilesPrefetchAllowed: true };

	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.mocked(monitoredFetch).mockReset();
	});

	it('requests only tile coordinates and reports 429 Retry-After without leaking the URL', async () => {
		fetch.mockResolvedValueOnce(new Response('busy', { status: 429, headers: { 'Retry-After': '120' } }));
		const error = await fetchMappedTile(14, 1, 2, { config: allowed }).catch(caught => caught);
		expect(fetch).toHaveBeenCalledWith('https://tiles.example.com/v1/14/1/2.pbf?key=secret', expect.objectContaining({ credentials: 'omit' }));
		expect(error).toMatchObject({ kind: 'rate-limited', status: 429, retryAfterMs: 120_000 });
		expect(error.message).not.toMatch(/secret|example/);

		fetch.mockResolvedValueOnce(new Response(sampleTile(), { status: 200 }));
		const result = await fetchMappedTile(Z, X, Y, { config: allowed });
		expect(result.status).toBe('complete');
		expect(normalizeMvtTile(result.bytes, Z, X, Y).status).toBe('complete');

		await expect(fetchMappedTile(Z, X, Y, { config: { mappedTilesUrl: allowed.mappedTilesUrl } }))
			.rejects.toMatchObject({ kind: 'unavailable' });
	});

	it('rejects oversize mapped payloads', async () => {
		fetch.mockResolvedValueOnce(new Response(new Uint8Array(16), { status: 200, headers: { 'Content-Length': String(3 * 1024 * 1024) } }));
		await expect(fetchMappedTile(Z, X, Y, { config: allowed })).rejects.toMatchObject({ kind: 'oversize' });
	});

	it('parses Retry-After as seconds or an HTTP date', () => {
		const now = Date.parse('2024-01-01T00:00:00Z');
		expect(parseRetryAfter('30', now)).toBe(30_000);
		expect(parseRetryAfter('Mon, 01 Jan 2024 00:02:00 GMT', now)).toBe(120_000);
		expect(parseRetryAfter('garbage', now)).toBeNull();
	});

	it('stores only complete Terrarium PNGs and treats missing ocean tiles as valid-empty', async () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
		monitoredFetch.mockResolvedValueOnce(new Response(png, { status: 200 }));
		const tile = await terrariumProvider.fetchTile(12, 2048, 1361);
		expect(tile).toMatchObject({ status: 'complete', size: png.byteLength });
		expect(monitoredFetch.mock.calls[0][0]).toBe('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/2048/1361.png');

		monitoredFetch.mockResolvedValueOnce(new Response(png.slice(0, 12), { status: 200 }));
		await expect(fetchTerrariumTile(12, 2048, 1362)).rejects.toMatchObject({ kind: 'invalid' });

		monitoredFetch.mockResolvedValueOnce(new Response('', { status: 404 }));
		await expect(terrariumProvider.fetchTile(12, 0, 0)).resolves.toEqual({ status: 'valid-empty', bytes: null, size: 0 });

		monitoredFetch.mockResolvedValueOnce(new Response('', { status: 503, headers: { 'Retry-After': '5' } }));
		await expect(fetchTerrariumTile(12, 1, 1)).rejects.toMatchObject({ kind: 'rate-limited', retryAfterMs: 5000 });
	});

	it('versions mapped tiles by source so changing the source refreshes them', () => {
		expect(mappedProvider.zoom).toBe(14);
		expect(mappedProvider.version).toMatch(/^mvt-1-/);
	});
});
