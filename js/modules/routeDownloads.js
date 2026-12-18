// ====================================
// ROUTE DOWNLOADS — resumable automatic offline map downloads for saved routes
// ====================================
// Derives tile corridors from saved-route geometry, deduplicates shared tiles across routes,
// downloads them in the background (one request in flight per provider, focus-near tiles
// first, then fair round-robin across routes), honours 429/503 Retry-After with exponential
// backoff, and keeps everything in IndexedDB under one shared byte limit.
// Requests contain only tile coordinates — never route names, ids, progress or account data.

import { getOfflineMapStore, isStoredTileStatus, offlineTileKey, parseOfflineTileKey } from './offlineMapStore.js';
import { ROUTE_TILE_ALGORITHM_VERSION, distanceMetres, distanceToTileCentre, tilesAlongRoute, tilesForBounds } from './routeTiles.js';
import { getRouteInventory } from './routeStore.js';
import { terrariumProvider } from './net/terrainTiles.js';
import { MAPPED_PROVIDER_ID, mappedProvider } from './net/mappedTiles.js';
import { toLonLat } from 'ol/proj.js';
import state from './state.js';

export const OFFLINE_MAPS_APP_BYTE_CAP = 512 * 1024 * 1024;
export const OFFLINE_MAPS_QUOTA_SHARE = 0.5;
export const OFFLINE_MAPS_PAUSED_KEY = 'transportSimulatorOfflineMaps_paused_v1';
const PERSIST_REQUESTED_KEY = 'transportSimulatorOfflineMaps_persistRequested_v1';
const ROUTES_KEY = 'transportSimulatorWebApp_routes_v1';
const API_SETTINGS_KEY = 'transportSimulator_apiSettings_v1';
const CHANNEL_NAME = 'transportSimulatorOfflineMaps';
const LOCK_PREFIX = 'transportSimulatorOfflineMaps:';
const CLAIM_TTL_MS = 60_000;
const PROVIDER_BASE_BACKOFF_MS = 30_000;
const PROVIDER_MAX_BACKOFF_MS = 30 * 60_000;
const TILE_BASE_BACKOFF_MS = 60_000;
const TILE_MAX_BACKOFF_MS = 6 * 60 * 60_000;
const FOCUS_RADIUS_METRES = 10_000;
const FOCUS_MOVE_METRES = 250;
const FOCUS_POLL_MS = 10_000;
const NOTIFY_INTERVAL_MS = 250;
const DEFAULT_TILE_BYTES = 32_000;
const MAX_SCENERY_TILES = 64;
const MAX_TIMER_MS = 2 ** 31 - 1;
const PROVIDER_WIDE_KINDS = new Set(['rate-limited', 'server', 'network', 'timeout']);

function defaultSleep(ms) {
	return new Promise(resolve => setTimeout(resolve, Math.max(0, Math.min(MAX_TIMER_MS, ms))));
}

// Background work yields to the browser between tiles and never runs inside requestAnimationFrame.
function defaultYield() {
	return new Promise(resolve => {
		if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(() => resolve(), { timeout: 1000 });
		else setTimeout(resolve, 0);
	});
}

function hashText(text, seed = 2166136261) {
	let hash = seed;
	for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
	return hash >>> 0;
}

function routeSignature(points) {
	let hash = 2166136261;
	for (const point of points) hash = hashText(`${point.lat.toFixed(6)},${point.lng.toFixed(6)};`, hash);
	return `${points.length}:${hash.toString(36)}`;
}

function layoutSignature(provider) {
	return `${provider.zoom}:${provider.bufferMetres ?? 0}:${ROUTE_TILE_ALGORITHM_VERSION}`;
}

function normalizeInventory(routes) {
	const result = [];
	const seen = new Set();
	for (const route of Array.isArray(routes) ? routes : []) {
		const id = String(route?.id ?? route?.name ?? '').trim();
		if (!id || seen.has(id)) continue;
		const points = (Array.isArray(route.points) ? route.points : [])
			.map(point => ({ lat: Number(point?.lat), lng: Number(point?.lng) }))
			.filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng) &&
				Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180);
		if (!points.length) continue;
		seen.add(id);
		result.push({ id, name: String(route.name ?? id), points, updatedAt: Number(route.updatedAt) || 0 });
	}
	return result;
}

function toMeta(record) {
	const { bytes: _bytes, data: _data, ...meta } = record;
	meta.routes = Array.isArray(meta.routes) ? [...meta.routes] : [];
	return meta;
}

function sameList(a = [], b = []) {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

function emptyCounts() {
	return { total: 0, complete: 0, partial: 0, validEmpty: 0, failed: 0, unavailable: 0, pending: 0 };
}

// Approximate distance from a point to a polyline (local equirectangular per segment).
function distanceToRoute(point, points) {
	let best = Infinity;
	const radians = Math.PI / 180;
	for (let i = 0; i < points.length; i++) {
		const a = points[i];
		const b = points[i + 1] ?? a;
		const cos = Math.cos(((a.lat + b.lat) / 2) * radians);
		const ax = (a.lng - point.lng) * cos;
		const ay = a.lat - point.lat;
		const bx = (b.lng - point.lng) * cos;
		const by = b.lat - point.lat;
		const dx = bx - ax;
		const dy = by - ay;
		const lengthSquared = dx * dx + dy * dy;
		const t = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
		best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy) * 111_320);
	}
	return best;
}

/**
 * Testable core. `providers` follow `{ id, label, attribution, version, zoom, bufferMetres?,
 * estimatedTileBytes?, status(), tilesForRoute(points), fetchTile(z, x, y, { signal }) }`.
 */
export function createRouteDownloadManager({
	store,
	providers = [],
	getRoutes = () => [],
	isOnline = () => globalThis.navigator?.onLine !== false,
	now = Date.now,
	sleep = defaultSleep,
	byteLimit = OFFLINE_MAPS_APP_BYTE_CAP,
	estimateStorage = null,
	requestPersistence = null,
	locks = null,
	channel = null,
	pausedStorage = null,
	yieldToEventLoop = defaultYield,
	focusRadiusMetres = FOCUS_RADIUS_METRES
} = {}) {
	if (!store) throw new Error('An offline map store is required');
	const providerList = [...providers];
	const providerById = new Map(providerList.map(provider => [provider.id, provider]));
	const workers = new Map(providerList.map(provider => [provider.id, {
		failures: 0, retryAt: 0, lastError: null, urgent: [], waiters: new Map(),
		wake: null, running: false, idle: true, job: null, controller: null
	}]));
	let tiles = new Map();
	let coverage = new Map();
	let refIndex = new Map();
	let routeGeometry = new Map();
	let routeOrder = [];
	const fits = new Map();
	const tileFailures = new Map();
	const unfit = new Set();
	const overflowRoutes = new Set();
	const remoteClaims = new Map();
	const cursors = new Map();
	const roundRobin = new Map();
	const focusCache = new Map();
	const listeners = new Set();
	const idleWaiters = [];
	let usageBytes = 0;
	let limit = Number.isFinite(byteLimit) ? byteLimit : OFFLINE_MAPS_APP_BYTE_CAP;
	let paused = Boolean(pausedStorage?.get?.());
	let started = false;
	let disposed = false;
	let generation = 0;
	let loadPromise = null;
	let pendingReconcile = null;
	let reconcileTail = Promise.resolve();
	let reconciling = false;
	let reconciledOnce = false;
	let focus = null;
	let notifyTimer = null;
	let persistenceRequested = false;

	// ---------- Helpers ----------

	function providerStatus(provider) {
		try {
			const value = provider.status?.() || {};
			return { available: value.available === true, reason: String(value.reason || ''), source: value.source };
		} catch {
			return { available: false, reason: 'Provider status could not be read' };
		}
	}

	const isAvailable = provider => providerStatus(provider).available;
	const providerOf = key => providerById.get(key.slice(0, key.indexOf('/')));
	const refsOf = key => [...(refIndex.get(key) || [])].sort();

	function isDone(key, provider) {
		const meta = tiles.get(key);
		return Boolean(meta && isStoredTileStatus(meta.status) && meta.version === provider.version);
	}

	function rememberMeta(record) {
		const previous = tiles.get(record.key);
		if (previous && isStoredTileStatus(previous.status)) usageBytes -= previous.size || 0;
		const meta = toMeta(record);
		tiles.set(record.key, meta);
		if (isStoredTileStatus(meta.status)) usageBytes += meta.size || 0;
	}

	function forgetMeta(key) {
		const previous = tiles.get(key);
		if (previous && isStoredTileStatus(previous.status)) usageBytes -= previous.size || 0;
		tiles.delete(key);
	}

	function rebuildRefIndex() {
		refIndex = new Map();
		for (const entry of coverage.values()) {
			for (const keys of Object.values(entry.tiles || {})) {
				for (const key of keys) {
					let refs = refIndex.get(key);
					if (!refs) refIndex.set(key, refs = new Set());
					refs.add(entry.routeId);
				}
			}
		}
	}

	function broadcast(message) {
		try { channel?.postMessage?.(message); } catch { /* channel closed */ }
	}

	function scheduleNotify() {
		if (!listeners.size || notifyTimer || disposed) return;
		notifyTimer = setTimeout(() => {
			notifyTimer = null;
			const snapshot = status();
			for (const listener of [...listeners]) {
				try { listener(snapshot); } catch (error) { console.warn('Offline maps: status listener failed', error); }
			}
		}, NOTIFY_INTERVAL_MS);
	}

	function isIdle() {
		if (reconciling || pendingReconcile) return false;
		for (const worker of workers.values()) {
			if (worker.running && (!worker.idle || worker.urgent.length)) return false;
		}
		return true;
	}

	function checkIdle() {
		if (!isIdle()) return;
		while (idleWaiters.length) idleWaiters.shift()();
	}

	function wake(provider) {
		const worker = workers.get(provider.id);
		if (worker.wake) {
			worker.idle = false;
			const resolve = worker.wake;
			worker.wake = null;
			resolve();
		}
	}

	function wakeAll() {
		for (const provider of providerList) {
			const worker = workers.get(provider.id);
			if (started && !worker.running) ensureWorker(provider);
			else wake(provider);
		}
	}

	// ---------- Loading, reconcile, budget ----------

	function ensureLoaded() {
		if (!loadPromise) {
			loadPromise = (async () => {
				const [metas, coverages] = await Promise.all([store.listTiles(), store.listRouteCoverage()]);
				tiles = new Map();
				usageBytes = 0;
				for (const meta of metas) {
					rememberMeta(meta);
					if (meta.status === 'failed') {
						tileFailures.set(meta.key, { failures: meta.failures || 1, retryAt: meta.retryAt || 0, kind: meta.error || 'failed' });
					}
				}
				coverage = new Map(coverages.filter(entry => entry?.routeId).map(entry => [entry.routeId, entry]));
				rebuildRefIndex();
			})().catch(error => {
				loadPromise = null;
				throw error;
			});
		}
		return loadPromise;
	}

	async function resolveLimit() {
		let value = OFFLINE_MAPS_APP_BYTE_CAP;
		try {
			const configured = typeof byteLimit === 'function' ? await byteLimit() : byteLimit;
			if (Number.isFinite(configured) && configured >= 0) value = configured;
		} catch { /* keep the app cap */ }
		if (estimateStorage) {
			try {
				const quota = Number((await estimateStorage())?.quota);
				if (Number.isFinite(quota) && quota > 0) value = Math.min(value, Math.floor(quota * OFFLINE_MAPS_QUOTA_SHARE));
			} catch { /* estimate unavailable */ }
		}
		return value;
	}

	function averageTileBytes(provider) {
		let total = 0;
		let count = 0;
		for (const meta of tiles.values()) {
			if (meta.provider !== provider.id || meta.status !== 'complete') continue;
			total += meta.size || 0;
			count++;
		}
		return count >= 3 ? total / count : provider.estimatedTileBytes ?? DEFAULT_TILE_BYTES;
	}

	function prioritise() {
		const focusRoute = focus ? [...routeGeometry.entries()]
			.map(([id, points]) => ({ id, distance: distanceToRoute(focus, points) }))
			.sort((a, b) => a.distance - b.distance)[0]?.id ?? null : null;
		routeOrder = [...coverage.values()].sort((a, b) =>
			Number(b.routeId === focusRoute) - Number(a.routeId === focusRoute) ||
			(b.updatedAt || 0) - (a.updatedAt || 0) ||
			String(a.name).localeCompare(String(b.name))).map(entry => entry.routeId);
	}

	// Projects each route's remaining download onto the shared limit in priority order. Stored
	// referenced data is never evicted; routes that cannot fit are reported as fits:false.
	function allocate() {
		fits.clear();
		const averages = new Map(providerList.map(provider => [provider.id, averageTileBytes(provider)]));
		const available = providerList.filter(isAvailable);
		const counted = new Set();
		let referencedBytes = 0;
		for (const [key, meta] of tiles) {
			if (!isStoredTileStatus(meta.status) || !refIndex.has(key)) continue;
			referencedBytes += meta.size || 0;
			counted.add(key);
		}
		let budget = limit - referencedBytes;
		for (const routeId of routeOrder) {
			const entry = coverage.get(routeId);
			let need = 0;
			const fresh = [];
			for (const provider of available) {
				for (const key of entry?.tiles?.[provider.id] || []) {
					if (counted.has(key)) continue;
					fresh.push(key);
					need += averages.get(provider.id);
				}
			}
			const ok = !overflowRoutes.has(routeId) && need <= budget;
			fits.set(routeId, ok);
			if (!ok) continue;
			budget -= need;
			for (const key of fresh) counted.add(key);
		}
	}

	function reprioritise() {
		prioritise();
		allocate();
		scheduleNotify();
	}

	async function evictUnreferenced(bytesNeeded, exceptKey = null) {
		const candidates = [...tiles.values()]
			.filter(meta => meta.key !== exceptKey && isStoredTileStatus(meta.status) && (meta.size || 0) > 0 && !refIndex.get(meta.key)?.size)
			.sort((a, b) => (a.fetchedAt || 0) - (b.fetchedAt || 0));
		const keys = [];
		let freed = 0;
		for (const meta of candidates) {
			if (freed >= bytesNeeded) break;
			keys.push(meta.key);
			freed += meta.size || 0;
		}
		if (!keys.length) return 0;
		await store.deleteTiles(keys);
		for (const key of keys) forgetMeta(key);
		broadcast({ type: 'evicted', keys });
		return freed;
	}

	async function doReconcile() {
		reconciling = true;
		try {
			await ensureLoaded();
			limit = await resolveLimit();
			const routes = normalizeInventory(await getRoutes());
			const next = new Map();
			let index = 0;
			for (const route of routes) {
				const signature = routeSignature(route.points);
				const previous = coverage.get(route.id);
				const layout = {};
				const tilesByProvider = {};
				for (const provider of providerList) {
					layout[provider.id] = layoutSignature(provider);
					const reusable = previous && previous.signature === signature &&
						previous.layout?.[provider.id] === layout[provider.id] && Array.isArray(previous.tiles?.[provider.id]);
					tilesByProvider[provider.id] = reusable ? previous.tiles[provider.id]
						: provider.tilesForRoute(route.points).map(tile => offlineTileKey(provider.id, tile.z, tile.x, tile.y));
				}
				next.set(route.id, { routeId: route.id, name: route.name, signature, layout, updatedAt: route.updatedAt, tiles: tilesByProvider });
				if (++index % 4 === 0) await yieldToEventLoop();
			}
			const removed = [...coverage.keys()].filter(id => !next.has(id));
			const changed = [...next.values()].filter(entry => {
				const previous = coverage.get(entry.routeId);
				return !previous || previous.signature !== entry.signature || previous.name !== entry.name ||
					previous.updatedAt !== entry.updatedAt || JSON.stringify(previous.layout) !== JSON.stringify(entry.layout);
			});
			coverage = next;
			routeGeometry = new Map(routes.map(route => [route.id, route.points]));
			rebuildRefIndex();
			for (const id of removed) await store.deleteRouteCoverage(id);
			for (const entry of changed) await store.setRouteCoverage(entry.routeId, entry);

			// Release references of edited/deleted routes only; unreferenced data stays until evicted.
			const updates = [];
			const deletions = [];
			for (const [key, meta] of tiles) {
				const refs = refsOf(key);
				if (!isStoredTileStatus(meta.status) && !refs.length) {
					deletions.push(key);
					continue;
				}
				if (!sameList(meta.routes, refs)) {
					meta.routes = refs;
					updates.push({ ...meta });
				}
			}
			for (const key of deletions) {
				forgetMeta(key);
				tileFailures.delete(key);
			}
			await store.putTileMeta(updates);
			await store.deleteTiles(deletions);

			unfit.clear();
			overflowRoutes.clear();
			cursors.clear();
			focusCache.clear();
			if (usageBytes > limit) await evictUnreferenced(usageBytes - limit);
			prioritise();
			allocate();
			reconciledOnce = true;
		} finally {
			reconciling = false;
		}
	}

	function reconcile(reason = 'manual') {
		if (disposed) return Promise.resolve(status());
		if (!pendingReconcile) {
			const run = reconcileTail.then(async () => {
				pendingReconcile = null;
				try {
					await doReconcile(reason);
				} catch (error) {
					console.warn('Offline maps: could not reconcile saved routes', error?.message || error);
				}
				scheduleNotify();
				wakeAll();
				checkIdle();
				return status();
			});
			pendingReconcile = run;
			reconcileTail = run.catch(() => {});
		}
		return pendingReconcile;
	}

	// ---------- Scheduling ----------

	function eligible(key, provider, t) {
		if (!refIndex.has(key) || unfit.has(key) || isDone(key, provider)) return false;
		if ((remoteClaims.get(key) || 0) > t) return false;
		const failure = tileFailures.get(key);
		if (failure && failure.retryAt > t) return false;
		return workers.get(provider.id).job?.key !== key;
	}

	function focusCandidates(provider) {
		if (!focus) return [];
		let list = focusCache.get(provider.id);
		if (!list) {
			list = tilesAlongRoute([focus], { zoom: provider.zoom, bufferMetres: focusRadiusMetres })
				.map(tile => ({ key: offlineTileKey(provider.id, tile.z, tile.x, tile.y), distance: distanceToTileCentre(focus, tile.z, tile.x, tile.y) }))
				.filter(entry => refIndex.has(entry.key))
				.sort((a, b) => a.distance - b.distance)
				.map(entry => entry.key);
			focusCache.set(provider.id, list);
		}
		return list;
	}

	function nextForRoute(routeId, provider, t) {
		const keys = coverage.get(routeId)?.tiles?.[provider.id] || [];
		const cursorKey = `${routeId}\u0000${provider.id}`;
		let cursor = cursors.get(cursorKey) || 0;
		while (cursor < keys.length && isDone(keys[cursor], provider)) cursor++;
		cursors.set(cursorKey, cursor);
		for (let i = cursor; i < keys.length; i++) if (eligible(keys[i], provider, t)) return keys[i];
		return null;
	}

	function nextBackground(provider, t) {
		const worker = workers.get(provider.id);
		if (!started || paused || !isOnline() || worker.retryAt > t || !isAvailable(provider)) return null;
		for (const key of focusCandidates(provider)) if (eligible(key, provider, t)) return key;
		const order = routeOrder.filter(id => fits.get(id));
		if (!order.length) return null;
		const start = (roundRobin.get(provider.id) || 0) % order.length;
		for (let i = 0; i < order.length; i++) {
			const key = nextForRoute(order[(start + i) % order.length], provider, t);
			if (!key) continue;
			roundRobin.set(provider.id, (start + i + 1) % order.length);
			return key;
		}
		return null;
	}

	function settleUrgent(provider, key, value) {
		const worker = workers.get(provider.id);
		const waiter = worker.waiters.get(key);
		if (!waiter) return;
		worker.waiters.delete(key);
		worker.urgent = worker.urgent.filter(job => job.key !== key);
		waiter.resolve(value);
	}

	function takeUrgent(provider, t) {
		const worker = workers.get(provider.id);
		while (worker.urgent.length) {
			const job = worker.urgent.shift();
			if (!worker.waiters.has(job.key)) continue;
			if (!isOnline() || worker.retryAt > t || !isAvailable(provider)) {
				settleUrgent(provider, job.key, null);
				continue;
			}
			return job;
		}
		return null;
	}

	function nextWakeDelay(provider, t) {
		if (!started || paused || !isOnline()) return null;
		const worker = workers.get(provider.id);
		let next = worker.retryAt > t ? worker.retryAt : Infinity;
		if (worker.retryAt <= t) {
			for (const [key, failure] of tileFailures) {
				if (failure.retryAt > t && failure.retryAt < next && providerOf(key) === provider && refIndex.has(key)) next = failure.retryAt;
			}
			for (const [key, until] of remoteClaims) {
				if (until > t && until < next && providerOf(key) === provider) next = until;
			}
		}
		return Number.isFinite(next) ? next - t : null;
	}

	async function waitForWork(provider) {
		const worker = workers.get(provider.id);
		const wakeSignal = new Promise(resolve => { worker.wake = resolve; });
		worker.idle = true;
		checkIdle();
		const delay = nextWakeDelay(provider, now());
		await (delay === null ? wakeSignal : Promise.race([wakeSignal, sleep(delay)]));
		worker.wake = null;
		worker.idle = false;
	}

	function ensureWorker(provider) {
		const worker = workers.get(provider.id);
		if (worker.running || disposed) return;
		worker.running = true;
		worker.idle = false;
		runWorker(provider).catch(error => console.warn('Offline maps: download worker stopped', error?.message || error));
	}

	async function runWorker(provider) {
		const worker = workers.get(provider.id);
		try {
			while (!disposed) {
				const t = now();
				let job = takeUrgent(provider, t);
				if (!job) {
					const key = nextBackground(provider, t);
					if (key) job = { key, ...parseOfflineTileKey(key), urgent: false };
				}
				if (!job) {
					await waitForWork(provider);
					continue;
				}
				await processJob(provider, job);
				await yieldToEventLoop();
			}
		} finally {
			worker.running = false;
			worker.idle = true;
			checkIdle();
		}
	}

	// ---------- Fetching and persistence ----------

	function acquireLock(key) {
		if ((remoteClaims.get(key) || 0) > now()) return Promise.resolve(null);
		if (typeof locks?.request === 'function') {
			return new Promise(resolve => {
				let settled = false;
				Promise.resolve(locks.request(`${LOCK_PREFIX}${key}`, { ifAvailable: true }, lock => {
					settled = true;
					if (!lock) {
						resolve(null);
						return undefined;
					}
					return new Promise(release => resolve(() => release()));
				})).catch(() => {
					if (!settled) resolve(() => {});
				});
			});
		}
		broadcast({ type: 'claim', key, until: now() + CLAIM_TTL_MS });
		return Promise.resolve(() => broadcast({ type: 'release', key }));
	}

	function requestPersistenceOnce() {
		if (persistenceRequested || typeof requestPersistence !== 'function') return;
		persistenceRequested = true;
		Promise.resolve().then(requestPersistence).catch(() => {});
	}

	function markUnfit(key, refs) {
		unfit.add(key);
		for (const id of refs) overflowRoutes.add(id);
		allocate();
	}

	async function persistRecord(record, jobGeneration) {
		if (paused) return false;
		requestPersistenceOnce();
		const previous = tiles.get(record.key);
		const previousSize = previous && isStoredTileStatus(previous.status) ? previous.size || 0 : 0;
		const required = usageBytes - previousSize + record.size;
		if (required > limit) await evictUnreferenced(required - limit, record.key);
		if (usageBytes - previousSize + record.size > limit) {
			markUnfit(record.key, record.routes);
			return false;
		}
		try {
			await store.putTile(record);
		} catch (error) {
			if (error?.name !== 'QuotaExceededError') {
				console.warn('Offline maps: could not store a tile', error?.name || error);
				return false;
			}
			await evictUnreferenced(Infinity, record.key);
			try {
				await store.putTile(record);
			} catch {
				markUnfit(record.key, record.routes);
				return false;
			}
		}
		if (generation !== jobGeneration) {
			await store.deleteTile(record.key).catch(() => {});
			return false;
		}
		rememberMeta(record);
		return true;
	}

	async function recordFailure(provider, job, error, existing) {
		const kind = error?.kind || 'error';
		if (kind === 'unavailable') return;
		const t = now();
		const worker = workers.get(provider.id);
		if (PROVIDER_WIDE_KINDS.has(kind)) {
			if (kind === 'network' && !isOnline()) return;
			worker.failures++;
			worker.lastError = kind;
			const backoff = Math.min(PROVIDER_MAX_BACKOFF_MS, PROVIDER_BASE_BACKOFF_MS * 2 ** (worker.failures - 1));
			const retryAfter = kind === 'rate-limited' && Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : 0;
			worker.retryAt = t + Math.max(backoff, retryAfter);
			return;
		}
		const failures = (tileFailures.get(job.key)?.failures || 0) + 1;
		const retryAt = t + Math.min(TILE_MAX_BACKOFF_MS, TILE_BASE_BACKOFF_MS * 4 ** (failures - 1));
		tileFailures.set(job.key, { failures, retryAt, kind });
		if (existing && isStoredTileStatus(existing.status)) return; // keep the last good copy
		const refs = refsOf(job.key);
		if (!refs.length || paused) return;
		const meta = {
			key: job.key, provider: provider.id, z: job.z, x: job.x, y: job.y, version: provider.version,
			status: 'failed', size: 0, fetchedAt: t, routes: refs, failures, retryAt, error: kind
		};
		try {
			await store.putTile(meta);
			rememberMeta(meta);
		} catch { /* failure bookkeeping is best effort */ }
	}

	async function processJob(provider, job) {
		const worker = workers.get(provider.id);
		const jobGeneration = generation;
		worker.job = job;
		const release = await acquireLock(job.key);
		if (!release) {
			remoteClaims.set(job.key, now() + CLAIM_TTL_MS);
			settleUrgent(provider, job.key, null);
			worker.job = null;
			return;
		}
		const controller = new AbortController();
		worker.controller = controller;
		let existing = null;
		try {
			try {
				existing = await store.getTile(provider.id, job.z, job.x, job.y);
			} catch { /* treat as missing */ }
			if (existing && isStoredTileStatus(existing.status) && existing.version === provider.version) {
				rememberMeta(existing);
				settleUrgent(provider, job.key, existing);
				return;
			}
			const result = await provider.fetchTile(job.z, job.x, job.y, { signal: controller.signal });
			if (generation !== jobGeneration || controller.signal.aborted) {
				settleUrgent(provider, job.key, null);
				return;
			}
			if (!result || !isStoredTileStatus(result.status)) {
				throw Object.assign(new Error('Provider returned an invalid tile result'), { kind: 'invalid' });
			}
			const bytes = result.bytes ?? null;
			const data = result.data ?? null;
			const record = {
				key: job.key, provider: provider.id, z: job.z, x: job.x, y: job.y, version: provider.version,
				status: result.status, bytes, data,
				size: Number.isFinite(result.size) ? result.size : (bytes?.byteLength ?? 0) + (data ? JSON.stringify(data).length : 0),
				fetchedAt: now(), routes: refsOf(job.key)
			};
			worker.failures = 0;
			worker.retryAt = 0;
			worker.lastError = null;
			tileFailures.delete(job.key);
			if (await persistRecord(record, jobGeneration)) broadcast({ type: 'tile', key: job.key });
			settleUrgent(provider, job.key, record);
		} catch (error) {
			const aborted = controller.signal.aborted || error?.kind === 'aborted' || error?.name === 'AbortError';
			if (!aborted && generation === jobGeneration) await recordFailure(provider, job, error, existing);
			settleUrgent(provider, job.key, existing && isStoredTileStatus(existing.status) ? existing : null);
		} finally {
			release();
			worker.controller = null;
			worker.job = null;
			scheduleNotify();
		}
	}

	// ---------- Cross-tab coordination ----------

	async function refreshTile(key) {
		const parsed = parseOfflineTileKey(key);
		const provider = parsed && providerById.get(parsed.provider);
		if (!provider) return;
		remoteClaims.delete(key);
		try {
			const record = await store.getTile(parsed.provider, parsed.z, parsed.x, parsed.y);
			if (!record) return;
			rememberMeta(record);
			if (isStoredTileStatus(record.status)) {
				tileFailures.delete(key);
				settleUrgent(provider, key, record);
			}
			scheduleNotify();
		} catch { /* the next reconcile will catch up */ }
	}

	function resetLocalState() {
		generation++;
		for (const provider of providerList) {
			const worker = workers.get(provider.id);
			worker.controller?.abort();
			worker.failures = 0;
			worker.retryAt = 0;
			worker.lastError = null;
			for (const key of [...worker.waiters.keys()]) settleUrgent(provider, key, null);
		}
		tiles = new Map();
		usageBytes = 0;
		tileFailures.clear();
		unfit.clear();
		overflowRoutes.clear();
		cursors.clear();
		focusCache.clear();
		remoteClaims.clear();
	}

	function onChannelMessage(event) {
		const message = event?.data;
		if (!message || typeof message !== 'object' || disposed) return;
		if (message.type === 'claim' && typeof message.key === 'string') {
			remoteClaims.set(message.key, Math.min(Number(message.until) || 0, now() + CLAIM_TTL_MS));
		} else if (message.type === 'release') {
			remoteClaims.delete(message.key);
			wakeAll();
		} else if (message.type === 'tile') {
			refreshTile(message.key);
		} else if (message.type === 'evicted' && Array.isArray(message.keys)) {
			for (const key of message.keys) forgetMeta(key);
			scheduleNotify();
		} else if (message.type === 'cleared') {
			paused = true;
			resetLocalState();
			reconcile('remote-clear');
		} else if (message.type === 'paused') {
			paused = Boolean(message.paused);
			if (!paused) started = true;
			wakeAll();
			scheduleNotify();
		}
	}

	if (channel) {
		if (typeof channel.addEventListener === 'function') channel.addEventListener('message', onChannelMessage);
		else channel.onmessage = onChannelMessage;
	}

	// ---------- Public API ----------

	function status() {
		const t = now();
		const availability = new Map();
		const providerSummaries = {};
		for (const provider of providerList) {
			const state = providerStatus(provider);
			availability.set(provider.id, state);
			const worker = workers.get(provider.id);
			providerSummaries[provider.id] = {
				id: provider.id,
				label: provider.label,
				attribution: provider.attribution,
				available: state.available,
				reason: state.reason,
				source: state.source,
				...emptyCounts(),
				retryAt: worker.retryAt > t ? worker.retryAt : null,
				lastError: worker.lastError,
				inFlight: Boolean(worker.job)
			};
		}
		const classify = (key, available) => {
			const meta = tiles.get(key);
			if (meta?.status === 'complete') return 'complete';
			if (meta?.status === 'partial') return 'partial';
			if (meta?.status === 'valid-empty') return 'validEmpty';
			if (!available) return 'unavailable';
			if (meta?.status === 'failed' || tileFailures.has(key)) return 'failed';
			return 'pending';
		};
		for (const key of refIndex.keys()) {
			const provider = providerOf(key);
			if (!provider) continue;
			const summary = providerSummaries[provider.id];
			summary.total++;
			summary[classify(key, summary.available)]++;
		}
		const order = routeOrder.length === coverage.size ? routeOrder : [...coverage.keys()];
		const routes = order.map(routeId => {
			const entry = coverage.get(routeId);
			const totals = emptyCounts();
			const byProvider = {};
			let relevantTotal = 0;
			let relevantDone = 0;
			let relevantStarted = 0;
			for (const provider of providerList) {
				const available = availability.get(provider.id).available;
				const counts = emptyCounts();
				for (const key of entry?.tiles?.[provider.id] || []) {
					counts.total++;
					counts[classify(key, available)]++;
				}
				byProvider[provider.id] = counts;
				for (const field of Object.keys(totals)) totals[field] += counts[field];
				if (!available) continue;
				relevantTotal += counts.total;
				relevantDone += counts.complete + counts.validEmpty;
				relevantStarted += counts.complete + counts.validEmpty + counts.partial;
			}
			const anyAvailable = providerList.some(provider => availability.get(provider.id).available);
			const state = !anyAvailable ? 'unavailable'
				: relevantTotal > 0 && relevantDone === relevantTotal ? 'complete'
					: relevantStarted > 0 ? 'partial' : 'none';
			return { id: routeId, name: entry?.name ?? routeId, coverage: state, fits: fits.get(routeId) !== false, tiles: totals, providers: byProvider };
		});
		let storedTiles = 0;
		for (const meta of tiles.values()) if (isStoredTileStatus(meta.status)) storedTiles++;
		const retryTimes = Object.values(providerSummaries).map(summary => summary.retryAt).filter(Boolean);
		const online = Boolean(isOnline());
		const running = started && !paused && online && Object.values(providerSummaries).some(summary =>
			summary.inFlight || (summary.available && summary.pending > 0 && !summary.retryAt));
		return {
			paused,
			online,
			running,
			started,
			storage: store.kind || 'unknown',
			providers: providerSummaries,
			routes,
			usage: { bytes: usageBytes, limit, tiles: storedTiles },
			retryAt: retryTimes.length ? Math.min(...retryTimes) : null
		};
	}

	function start() {
		if (disposed) return;
		started = true;
		if (!reconciledOnce && !pendingReconcile) reconcile('start');
		wakeAll();
		scheduleNotify();
	}

	function pause() {
		paused = true;
		pausedStorage?.set?.(true);
		for (const worker of workers.values()) if (worker.job && !worker.job.urgent) worker.controller?.abort();
		broadcast({ type: 'paused', paused: true });
		scheduleNotify();
	}

	function resume() {
		paused = false;
		started = true;
		pausedStorage?.set?.(false);
		overflowRoutes.clear();
		unfit.clear();
		for (const failure of tileFailures.values()) failure.retryAt = 0;
		allocate();
		broadcast({ type: 'paused', paused: false });
		wakeAll();
		scheduleNotify();
	}

	async function clear() {
		paused = true;
		pausedStorage?.set?.(true);
		resetLocalState();
		await store.clear();
		coverage = new Map();
		refIndex = new Map();
		routeOrder = [];
		fits.clear();
		broadcast({ type: 'cleared' });
		await reconcile('clear');
		return status();
	}

	function setFocus(point) {
		const lat = Number(point?.lat);
		const lng = Number(point?.lng);
		if (!point || !Number.isFinite(lat) || !Number.isFinite(lng)) {
			if (!focus) return;
			focus = null;
			focusCache.clear();
			reprioritise();
			return;
		}
		const next = { lat, lng };
		if (focus && distanceMetres(focus, next) < FOCUS_MOVE_METRES) return;
		focus = next;
		focusCache.clear();
		reprioritise();
		wakeAll();
	}

	async function requestTile(providerId, z, x, y, { priority = 'urgent' } = {}) {
		const provider = providerById.get(providerId);
		if (!provider || disposed || ![z, x, y].every(Number.isInteger)) return null;
		const key = offlineTileKey(providerId, z, x, y);
		let stored = null;
		try {
			stored = await store.getTile(providerId, z, x, y);
		} catch { /* fall through to the network */ }
		if (stored && isStoredTileStatus(stored.status)) return stored;
		const t = now();
		const worker = workers.get(provider.id);
		if (!isOnline() || worker.retryAt > t || !isAvailable(provider)) return null;
		if ((tileFailures.get(key)?.retryAt || 0) > t) return null;
		if (worker.waiters.has(key)) return worker.waiters.get(key).promise;
		let resolve;
		const promise = new Promise(done => { resolve = done; });
		worker.waiters.set(key, { promise, resolve });
		if (worker.job?.key !== key) {
			const job = { key, z, x, y, urgent: true };
			if (priority === 'urgent') worker.urgent.unshift(job);
			else worker.urgent.push(job);
		}
		if (!worker.running) ensureWorker(provider);
		else wake(provider);
		return promise;
	}

	async function getMappedScenery(bounds) {
		const provider = providerById.get(MAPPED_PROVIDER_ID);
		const empty = { collection: { type: 'FeatureCollection', features: [] }, coverage: 'none' };
		if (!provider) return empty;
		const list = tilesForBounds(bounds, provider.zoom, { maxTiles: MAX_SCENERY_TILES + 1 });
		if (!list.length) return empty;
		const truncated = list.length > MAX_SCENERY_TILES;
		const features = [];
		const seen = new Set();
		let stored = 0;
		let partial = false;
		for (const tile of list.slice(0, MAX_SCENERY_TILES)) {
			let record = null;
			try {
				record = await store.getTile(provider.id, tile.z, tile.x, tile.y);
			} catch { /* missing */ }
			if (!record || !isStoredTileStatus(record.status)) continue;
			stored++;
			if (record.status === 'partial') partial = true;
			for (const feature of record.data?.features || []) {
				// Features repeated in neighbouring tiles' buffers decode to the same positions within float noise.
				const signature = `${feature.id ?? ''}|${JSON.stringify(feature.geometry, (_key, value) =>
					typeof value === 'number' ? Math.round(value * 1e7) : value)}`;
				if (seen.has(signature)) continue;
				seen.add(signature);
				features.push(feature);
			}
		}
		const state = stored === 0 ? 'none'
			: stored === Math.min(list.length, MAX_SCENERY_TILES) && !partial && !truncated ? 'complete' : 'partial';
		return { collection: { type: 'FeatureCollection', features }, coverage: state };
	}

	function subscribe(listener) {
		if (typeof listener !== 'function') return () => {};
		listeners.add(listener);
		try { listener(status()); } catch (error) { console.warn('Offline maps: status listener failed', error); }
		return () => listeners.delete(listener);
	}

	function whenIdle() {
		return new Promise(resolve => {
			idleWaiters.push(resolve);
			reconcileTail.then(checkIdle);
		});
	}

	function setPausedFromStorage(value) {
		if (Boolean(value) === paused) return;
		paused = Boolean(value);
		if (!paused) started = true;
		wakeAll();
		scheduleNotify();
	}

	function dispose() {
		disposed = true;
		clearTimeout(notifyTimer);
		notifyTimer = null;
		for (const provider of providerList) {
			const worker = workers.get(provider.id);
			worker.controller?.abort();
			for (const key of [...worker.waiters.keys()]) settleUrgent(provider, key, null);
			wake(provider);
		}
		if (channel) {
			if (typeof channel.removeEventListener === 'function') channel.removeEventListener('message', onChannelMessage);
			try { channel.close?.(); } catch { /* already closed */ }
		}
		listeners.clear();
	}

	return {
		reconcile,
		start,
		pause,
		resume,
		clear,
		status,
		subscribe,
		setFocus,
		requestTile,
		getMappedScenery,
		whenIdle,
		dispose,
		setPausedFromStorage
	};
}

// ---------- App singleton ----------

let manager = null;

export function getRouteDownloadManager() {
	return manager;
}

function localFlag(key) {
	return {
		get() {
			try { return localStorage.getItem(key) === 'true'; } catch { return false; }
		},
		set(value) {
			try { localStorage.setItem(key, value ? 'true' : 'false'); } catch { /* storage unavailable */ }
		}
	};
}

async function requestPersistentStorage() {
	const storage = globalThis.navigator?.storage;
	if (typeof storage?.persist !== 'function') return;
	try {
		if (localStorage.getItem(PERSIST_REQUESTED_KEY)) return;
		localStorage.setItem(PERSIST_REQUESTED_KEY, String(Date.now()));
	} catch { /* still ask once this session */ }
	if (await storage.persisted?.()) return;
	await storage.persist();
}

// Fallback focus: the 2D map centre, which follows the vehicle while driving. The 3D view may
// also call manager.setFocus() with its camera position.
function mapFocus() {
	try {
		const view = state.map?.getView?.();
		const centre = view?.getCenter?.();
		if (!Array.isArray(centre) || !centre.every(Number.isFinite)) return null;
		const [lng, lat] = toLonLat(centre, view.getProjection?.());
		return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
	} catch {
		return null;
	}
}

/** Wires the shared manager into the app. Never blocks start-up and no-ops offline. */
export function initRouteDownloads() {
	if (manager) return manager;
	if (typeof window === 'undefined') return null;
	try {
		const storage = globalThis.navigator?.storage;
		manager = createRouteDownloadManager({
			store: getOfflineMapStore(),
			providers: [terrariumProvider, mappedProvider],
			getRoutes: getRouteInventory,
			isOnline: () => globalThis.navigator?.onLine !== false,
			estimateStorage: typeof storage?.estimate === 'function' ? () => storage.estimate() : null,
			requestPersistence: requestPersistentStorage,
			locks: globalThis.navigator?.locks ?? null,
			channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null,
			pausedStorage: localFlag(OFFLINE_MAPS_PAUSED_KEY)
		});
	} catch (error) {
		console.warn('Offline maps: downloads are unavailable in this browser', error?.message || error);
		manager = null;
		return null;
	}
	const reconcile = reason => () => manager.reconcile(reason);
	window.addEventListener('routes:changed', reconcile('routes-changed'));
	window.addEventListener('routes:synced', reconcile('routes-synced'));
	window.addEventListener('apiSettings:changed', reconcile('settings'));
	window.addEventListener('online', reconcile('online'));
	window.addEventListener('offline', reconcile('offline'));
	window.addEventListener('storage', event => {
		if (event.key === OFFLINE_MAPS_PAUSED_KEY) manager.setPausedFromStorage(event.newValue === 'true');
		else if (event.key === null || event.key === ROUTES_KEY || event.key === API_SETTINGS_KEY) manager.reconcile('storage');
	});
	const begin = () => manager.reconcile('start').then(() => manager.start())
		.catch(error => console.warn('Offline maps: start-up reconcile failed', error?.message || error));
	if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(begin, { timeout: 4000 });
	else setTimeout(begin, 1500);
	setInterval(() => {
		if (globalThis.document?.hidden) return;
		const point = mapFocus();
		if (point) manager.setFocus(point);
	}, FOCUS_POLL_MS);
	return manager;
}
