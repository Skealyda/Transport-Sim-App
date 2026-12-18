// ====================================
// OFFLINE MAPS SETTINGS — Settings panel controls for saved-route map downloads
// ====================================
// Renders live provider status, progress, per-route coverage and storage use from the route
// download manager, and saves the optional custom mapped-tile source on this device only.

import { getRouteDownloadManager } from './routeDownloads.js';
import { getClientConfig, saveLocalClientConfig } from './net/config.js';
import { BLOCKED_MAPPED_SOURCES, MAPPED_PROVIDER_ID, mappedProviderStatus } from './net/mappedTiles.js';
import { TERRARIUM_PROVIDER_ID } from './net/terrainTiles.js';

const MAX_LISTED_ROUTES = 60;
const COLORS = { ok: '#6ee7b7', warn: '#fbbf24', bad: '#f87171', muted: '#94a3b8', text: '#cbd5e1' };

let initialized = false;
let latest = null;
let visible = true;

const byId = id => document.getElementById(id);

function formatBytes(bytes) {
	const value = Math.max(0, Number(bytes) || 0);
	if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
	if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
	return `${Math.round(value / 1024)} KB`;
}

function setText(id, text, color) {
	const element = byId(id);
	if (!element) return;
	element.textContent = text;
	if (color) element.style.color = color;
}

function withoutPrefix(reason) {
	return String(reason || '').replace(/^Unavailable:\s*/, '');
}

function renderBlockedSources() {
	const list = byId('offlineMapsBlockedSources');
	if (!list) return;
	list.replaceChildren(...BLOCKED_MAPPED_SOURCES.map(source => {
		const item = document.createElement('li');
		item.textContent = `${source.label}: ${source.reason}`;
		return item;
	}));
}

function loadSourceInputs() {
	const config = getClientConfig();
	const url = byId('mappedTilesUrlSetting');
	const allowed = byId('mappedTilesPrefetchAllowedSetting');
	if (url) url.value = config.mappedTilesUrl || '';
	if (allowed) allowed.checked = config.mappedTilesPrefetchAllowed === true;
}

function providerProgress(summary) {
	const done = summary.complete + summary.validEmpty;
	const extra = [];
	if (summary.partial) extra.push(`${summary.partial} partial`);
	if (summary.failed) extra.push(`${summary.failed} failed, will retry`);
	return `${done}/${summary.total} tiles${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

function routeLabel(route, availableIds) {
	if (route.coverage === 'unavailable') return { text: 'Unavailable', color: COLORS.muted };
	let done = 0;
	let total = 0;
	for (const id of availableIds) {
		const counts = route.providers?.[id];
		if (!counts) continue;
		done += counts.complete + counts.validEmpty;
		total += counts.total;
	}
	if (route.coverage === 'complete') return { text: 'Complete', color: COLORS.ok };
	if (!route.fits) return { text: `Doesn't fit in storage (${done}/${total})`, color: COLORS.bad };
	if (route.coverage === 'partial') return { text: `Partial (${done}/${total})`, color: COLORS.warn };
	return { text: 'Not downloaded', color: COLORS.muted };
}

function summaryLine(status, done, total) {
	const notes = [];
	if (status.storage === 'memory') notes.push('IndexedDB is unavailable, so downloads last only for this session.');
	if (status.paused) return { text: ['Paused. Downloads resume when you press Resume.', ...notes].join(' '), color: COLORS.warn };
	if (!status.online) return { text: ['Offline. Saved map data is used; downloads continue when you are back online.', ...notes].join(' '), color: COLORS.warn };
	if (status.retryAt) {
		const time = new Date(status.retryAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
		return { text: [`A map provider asked us to wait; retrying automatically after ${time}.`, ...notes].join(' '), color: COLORS.warn };
	}
	if (!status.routes.length) return { text: ['No saved routes yet. Saved routes download automatically.', ...notes].join(' '), color: COLORS.muted };
	if (status.routes.some(route => !route.fits)) {
		return { text: ['Storage limit reached: some routes do not fit. Free space or clear downloaded maps.', ...notes].join(' '), color: COLORS.bad };
	}
	if (total && done >= total) return { text: ['All saved routes are downloaded.', ...notes].join(' '), color: COLORS.ok };
	if (status.running) return { text: ['Downloading saved routes in the background…', ...notes].join(' '), color: COLORS.text };
	return { text: ['Waiting to download.', ...notes].join(' '), color: COLORS.muted };
}

function render(status) {
	const providers = Object.values(status.providers || {});
	const availableIds = providers.filter(provider => provider.available).map(provider => provider.id);
	let done = 0;
	let total = 0;
	for (const provider of providers) {
		if (!provider.available) continue;
		done += provider.complete + provider.validEmpty;
		total += provider.total;
	}

	const summary = summaryLine(status, done, total);
	setText('offlineMapsStatus', summary.text, summary.color);

	const elevation = status.providers?.[TERRARIUM_PROVIDER_ID];
	if (elevation) setText('offlineMapsElevationStatus', `Elevation: AWS Terrain Tiles — automatic · ${providerProgress(elevation)}`, COLORS.text);
	const mapped = status.providers?.[MAPPED_PROVIDER_ID];
	if (mapped) {
		setText('offlineMapsMappedStatus', mapped.available
			? `Mapped features: custom source — ${providerProgress(mapped)}`
			: `Mapped features: Unavailable: ${withoutPrefix(mapped.reason)}`, mapped.available ? COLORS.text : COLORS.muted);
	}

	const progress = byId('offlineMapsProgress');
	if (progress) {
		progress.max = Math.max(1, total);
		progress.value = Math.min(done, Math.max(1, total));
	}
	setText('offlineMapsProgressText', total ? `${done} of ${total} tiles downloaded` : 'Nothing to download yet');

	const list = byId('offlineMapsRouteList');
	if (list) {
		const items = status.routes.slice(0, MAX_LISTED_ROUTES).map(route => {
			const item = document.createElement('li');
			item.style.cssText = 'display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px solid rgba(71,85,105,0.3);';
			const name = document.createElement('span');
			name.textContent = route.name;
			name.style.cssText = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #e2e8f0;';
			const label = routeLabel(route, availableIds);
			const state = document.createElement('span');
			state.textContent = label.text;
			state.style.cssText = `flex: none; color: ${label.color};`;
			item.append(name, state);
			return item;
		});
		if (status.routes.length > MAX_LISTED_ROUTES) {
			const more = document.createElement('li');
			more.textContent = `+${status.routes.length - MAX_LISTED_ROUTES} more routes`;
			more.style.color = COLORS.muted;
			items.push(more);
		}
		list.replaceChildren(...items);
	}

	const usage = status.usage || {};
	setText('offlineMapsStorage', `Storage: ${formatBytes(usage.bytes)} used of ${formatBytes(usage.limit)} limit · ${usage.tiles || 0} tiles stored`);

	const attributions = providers.filter(provider => provider.available && provider.attribution).map(provider => provider.attribution);
	setText('offlineMapsAttribution', attributions.length ? `Map data: ${attributions.join(' · ')}` : '');

	const needsResume = status.paused || status.routes.some(route => !route.fits) ||
		providers.some(provider => provider.available && provider.failed > 0);
	const pause = byId('offlineMapsPauseBtn');
	const resume = byId('offlineMapsResumeBtn');
	if (pause) pause.disabled = status.paused;
	if (resume) resume.disabled = !needsResume;
}

function renderUnavailable() {
	setText('offlineMapsStatus', 'Offline route maps are unavailable in this browser.', COLORS.muted);
	setText('offlineMapsMappedStatus', `Mapped features: Unavailable: ${withoutPrefix(mappedProviderStatus().reason)}`, COLORS.muted);
	for (const id of ['offlineMapsPauseBtn', 'offlineMapsResumeBtn', 'offlineMapsClearBtn']) {
		const button = byId(id);
		if (button) button.disabled = true;
	}
}

function onStatus(status) {
	latest = status;
	if (visible) render(status);
}

function saveMappedSource() {
	const url = (byId('mappedTilesUrlSetting')?.value || '').trim();
	const allowed = byId('mappedTilesPrefetchAllowedSetting')?.checked === true;
	if (url) {
		const check = mappedProviderStatus({ mappedTilesUrl: url, mappedTilesPrefetchAllowed: true });
		if (!check.available) {
			setText('offlineMapsSourceStatus', withoutPrefix(check.reason), COLORS.bad);
			return;
		}
	}
	try {
		saveLocalClientConfig({ mappedTilesUrl: url, mappedTilesPrefetchAllowed: Boolean(url) && allowed });
		const result = mappedProviderStatus();
		setText('offlineMapsSourceStatus', result.available
			? 'Saved on this device. Mapped features will download for saved routes.'
			: `Saved on this device. ${withoutPrefix(result.reason)}`, result.available ? COLORS.ok : COLORS.warn);
	} catch (error) {
		setText('offlineMapsSourceStatus', error.message, COLORS.bad);
	}
}

/** Binds the "Offline route maps" Settings section. Safe to call when the manager is missing. */
export function initOfflineMapsSettings() {
	if (initialized || typeof document === 'undefined') return;
	const section = byId('offlineMapsSection');
	if (!section) return;
	initialized = true;
	renderBlockedSources();
	loadSourceInputs();
	byId('offlineMapsSaveSourceBtn')?.addEventListener('click', saveMappedSource);
	window.addEventListener('apiSettings:changed', () => {
		loadSourceInputs();
		const manager = getRouteDownloadManager();
		if (manager) onStatus(manager.status());
	});

	const manager = getRouteDownloadManager();
	if (!manager) {
		renderUnavailable();
		return;
	}
	byId('offlineMapsPauseBtn')?.addEventListener('click', () => manager.pause());
	byId('offlineMapsResumeBtn')?.addEventListener('click', () => manager.resume());
	byId('offlineMapsClearBtn')?.addEventListener('click', async () => {
		const ok = typeof window.confirm !== 'function' || window.confirm(
			'Delete all downloaded offline map data on this device? Automatic downloads stay paused until you press Resume.');
		if (!ok) return;
		const button = byId('offlineMapsClearBtn');
		if (button) button.disabled = true;
		try {
			onStatus(await manager.clear());
		} catch (error) {
			setText('offlineMapsStatus', `Could not clear downloaded maps: ${error?.message || error}`, COLORS.bad);
		} finally {
			if (button) button.disabled = false;
		}
	});

	// Skip DOM work while the Settings panel is closed; refresh when the section is shown.
	if (typeof IntersectionObserver === 'function') {
		visible = false;
		new IntersectionObserver(entries => {
			visible = entries.some(entry => entry.isIntersecting);
			if (visible && latest) render(latest);
		}).observe(section);
	}
	manager.subscribe(onStatus);
}
