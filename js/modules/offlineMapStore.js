// ====================================
// OFFLINE MAP STORE — IndexedDB persistence for saved-route map tiles
// ====================================
// Separate from routeStore.js's 'transportSimulator' database and from Cache Storage /
// the service-worker precache. Tile metadata and payloads live in separate object stores so
// usage, coverage and reference bookkeeping never load tile bytes. Falls back to memory
// (session-only) when IndexedDB is unavailable or cannot be opened.

export const OFFLINE_MAP_DB_NAME = 'transportSimulatorOfflineMaps';
// Bumping the database version invalidates every stored record (format change).
export const OFFLINE_MAP_DB_VERSION = 1;
const TILES = 'tiles';
const PAYLOADS = 'payloads';
const COVERAGE = 'routeCoverage';
const STORED_STATUSES = new Set(['complete', 'partial', 'valid-empty']);
const META_FIELDS = ['key', 'provider', 'z', 'x', 'y', 'version', 'status', 'size', 'fetchedAt', 'routes', 'failures', 'retryAt', 'error'];

export function offlineTileKey(providerId, z, x, y) {
	return `${providerId}/${z}/${x}/${y}`;
}

export function parseOfflineTileKey(key) {
	const match = /^(.+)\/(\d+)\/(\d+)\/(\d+)$/.exec(String(key));
	return match ? { provider: match[1], z: Number(match[2]), x: Number(match[3]), y: Number(match[4]) } : null;
}

export function isStoredTileStatus(status) {
	return STORED_STATUSES.has(status);
}

function payloadSize(record) {
	if (Number.isFinite(record.size) && record.size >= 0) return record.size;
	const bytes = record.bytes?.byteLength ?? 0;
	return bytes + (record.data == null ? 0 : JSON.stringify(record.data).length);
}

function metaOf(record) {
	const key = record.key ?? offlineTileKey(record.provider, record.z, record.x, record.y);
	const meta = {};
	for (const field of META_FIELDS) if (record[field] !== undefined) meta[field] = record[field];
	meta.key = key;
	meta.routes = Array.isArray(record.routes) ? [...record.routes] : [];
	meta.size = payloadSize(record);
	meta.fetchedAt = Number(record.fetchedAt) || 0;
	meta.status = record.status || 'pending';
	return meta;
}

function joinRecord(meta, payload) {
	if (!meta) return null;
	return { ...meta, routes: [...(meta.routes || [])], bytes: payload?.bytes ?? null, data: payload?.data ?? null };
}

function cloneValue(value) {
	return value == null ? value : structuredClone(value);
}

/** Same API as the IndexedDB store, kept in memory (tests and browsers without IndexedDB). */
export function createMemoryOfflineMapStore() {
	const metas = new Map();
	const payloads = new Map();
	const coverage = new Map();
	return {
		kind: 'memory',
		async getTile(providerId, z, x, y) {
			return this.getTileByKey(offlineTileKey(providerId, z, x, y));
		},
		async getTileByKey(key) {
			const meta = metas.get(key);
			return meta ? cloneValue(joinRecord(meta, payloads.get(key))) : null;
		},
		async putTile(record) {
			const meta = metaOf(record);
			metas.set(meta.key, cloneValue(meta));
			if (record.bytes != null || record.data != null) {
				payloads.set(meta.key, cloneValue({ bytes: record.bytes ?? null, data: record.data ?? null }));
			} else payloads.delete(meta.key);
			return meta;
		},
		async putTileMeta(records) {
			for (const record of records) {
				const previous = metas.get(record.key);
				metas.set(record.key, cloneValue(metaOf({ ...previous, ...record })));
			}
		},
		async deleteTile(key) {
			metas.delete(key);
			payloads.delete(key);
		},
		async deleteTiles(keys) {
			for (const key of keys) await this.deleteTile(key);
		},
		async listTiles() {
			return [...metas.values()].map(meta => cloneValue(joinRecord(meta, null)));
		},
		async setRouteCoverage(routeId, value) {
			coverage.set(routeId, cloneValue({ ...value, routeId }));
		},
		async getRouteCoverage(routeId) {
			return cloneValue(coverage.get(routeId) ?? null);
		},
		async listRouteCoverage() {
			return [...coverage.values()].map(cloneValue);
		},
		async deleteRouteCoverage(routeId) {
			coverage.delete(routeId);
		},
		async usage() {
			let bytes = 0;
			let tiles = 0;
			for (const meta of metas.values()) {
				if (!STORED_STATUSES.has(meta.status)) continue;
				bytes += meta.size || 0;
				tiles++;
			}
			return { bytes, tiles };
		},
		async clear() {
			metas.clear();
			payloads.clear();
			coverage.clear();
		},
		close() {}
	};
}

function openDatabase(factory) {
	return new Promise((resolve, reject) => {
		const request = factory.open(OFFLINE_MAP_DB_NAME, OFFLINE_MAP_DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name);
			db.createObjectStore(TILES, { keyPath: 'key' });
			db.createObjectStore(PAYLOADS);
			db.createObjectStore(COVERAGE, { keyPath: 'routeId' });
		};
		request.onsuccess = () => {
			const db = request.result;
			db.onversionchange = () => db.close();
			resolve(db);
		};
		request.onerror = () => reject(request.error);
		request.onblocked = () => reject(new Error('Offline map database upgrade is blocked by another tab'));
	});
}

// Runs `work(stores)` synchronously inside one transaction and resolves when it commits.
function transact(db, names, mode, work) {
	return new Promise((resolve, reject) => {
		let tx;
		try {
			tx = db.transaction(names, mode);
		} catch (error) {
			reject(error);
			return;
		}
		const stores = Object.fromEntries(names.map(name => [name, tx.objectStore(name)]));
		let result;
		try {
			result = work(stores);
		} catch (error) {
			try { tx.abort(); } catch { /* already finished */ }
			reject(error);
			return;
		}
		tx.oncomplete = () => resolve(typeof result === 'function' ? result() : result);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error || new Error('Offline map transaction aborted'));
	});
}

function collect(request) {
	let value;
	request.onsuccess = () => { value = request.result; };
	return () => value;
}

export function createIndexedDbOfflineMapStore(factory = globalThis.indexedDB) {
	const memory = createMemoryOfflineMapStore();
	let dbPromise = null;
	const store = { kind: 'indexeddb' };
	const ready = () => {
		if (!dbPromise) {
			dbPromise = openDatabase(factory).catch(error => {
				console.warn('Offline maps: IndexedDB unavailable, using session memory', error?.name || error);
				store.kind = 'memory';
				return null;
			});
		}
		return dbPromise;
	};
	const run = async (method, args, idb) => {
		const db = await ready();
		return db ? idb(db) : memory[method](...args);
	};

	Object.assign(store, {
		ready,
		getTile(providerId, z, x, y) {
			return store.getTileByKey(offlineTileKey(providerId, z, x, y));
		},
		getTileByKey(key) {
			return run('getTileByKey', [key], db => transact(db, [TILES, PAYLOADS], 'readonly', stores => {
				const meta = collect(stores[TILES].get(key));
				const payload = collect(stores[PAYLOADS].get(key));
				return () => joinRecord(meta(), payload());
			}));
		},
		putTile(record) {
			const meta = metaOf(record);
			return run('putTile', [record], db => transact(db, [TILES, PAYLOADS], 'readwrite', stores => {
				stores[TILES].put(meta);
				if (record.bytes != null || record.data != null) {
					stores[PAYLOADS].put({ bytes: record.bytes ?? null, data: record.data ?? null }, meta.key);
				} else stores[PAYLOADS].delete(meta.key);
				return meta;
			}));
		},
		putTileMeta(records) {
			if (!records.length) return Promise.resolve();
			return run('putTileMeta', [records], db => transact(db, [TILES], 'readwrite', stores => {
				for (const record of records) {
					const request = stores[TILES].get(record.key);
					request.onsuccess = () => stores[TILES].put(metaOf({ ...request.result, ...record }));
				}
			}));
		},
		deleteTile(key) {
			return store.deleteTiles([key]);
		},
		deleteTiles(keys) {
			if (!keys.length) return Promise.resolve();
			return run('deleteTiles', [keys], db => transact(db, [TILES, PAYLOADS], 'readwrite', stores => {
				for (const key of keys) {
					stores[TILES].delete(key);
					stores[PAYLOADS].delete(key);
				}
			}));
		},
		listTiles() {
			return run('listTiles', [], db => transact(db, [TILES], 'readonly', stores => {
				const all = collect(stores[TILES].getAll());
				return () => (all() || []).map(meta => joinRecord(meta, null));
			}));
		},
		setRouteCoverage(routeId, value) {
			return run('setRouteCoverage', [routeId, value], db => transact(db, [COVERAGE], 'readwrite', stores => {
				stores[COVERAGE].put({ ...value, routeId });
			}));
		},
		getRouteCoverage(routeId) {
			return run('getRouteCoverage', [routeId], db => transact(db, [COVERAGE], 'readonly', stores => {
				const value = collect(stores[COVERAGE].get(routeId));
				return () => value() ?? null;
			}));
		},
		listRouteCoverage() {
			return run('listRouteCoverage', [], db => transact(db, [COVERAGE], 'readonly', stores => {
				const all = collect(stores[COVERAGE].getAll());
				return () => all() || [];
			}));
		},
		deleteRouteCoverage(routeId) {
			return run('deleteRouteCoverage', [routeId], db => transact(db, [COVERAGE], 'readwrite', stores => {
				stores[COVERAGE].delete(routeId);
			}));
		},
		async usage() {
			const metas = await store.listTiles();
			let bytes = 0;
			let tiles = 0;
			for (const meta of metas) {
				if (!STORED_STATUSES.has(meta.status)) continue;
				bytes += meta.size || 0;
				tiles++;
			}
			return { bytes, tiles };
		},
		clear() {
			return run('clear', [], db => transact(db, [TILES, PAYLOADS, COVERAGE], 'readwrite', stores => {
				for (const name of [TILES, PAYLOADS, COVERAGE]) stores[name].clear();
			}));
		},
		async close() {
			const db = await dbPromise;
			db?.close();
			dbPromise = null;
		}
	});
	return store;
}

let singleton = null;

/** Lazily opened shared store (IndexedDB when available, otherwise session memory). */
export function getOfflineMapStore() {
	if (!singleton) {
		singleton = typeof globalThis.indexedDB?.open === 'function'
			? createIndexedDbOfflineMapStore(globalThis.indexedDB)
			: createMemoryOfflineMapStore();
	}
	return singleton;
}

