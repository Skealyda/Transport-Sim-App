export const GRAPHICS_QUALITY_PRESETS = Object.freeze({
	performance: Object.freeze({
		maxPixelRatio: 1,
		minPixelRatio: 0.6,
		adaptiveStep: 0.1,
		maxViewDistance: 1500,
		cullDistance: 1500,
		sceneDetail: 0.55,
		fogNear: 320,
		fogFar: 900,
		shadowMapSize: 512,
		maxAnisotropy: 1,
		shadows: false,
		postProcessing: false,
		reflections: false,
		groundCoverDensity: 0.35
	}),
	balanced: Object.freeze({
		maxPixelRatio: 1.5,
		minPixelRatio: 0.7,
		adaptiveStep: 0.05,
		maxViewDistance: 2000,
		cullDistance: 2000,
		sceneDetail: 1,
		fogNear: 400,
		fogFar: 1200,
		shadowMapSize: 1024,
		maxAnisotropy: 4,
		shadows: true,
		postProcessing: true,
		reflections: true,
		groundCoverDensity: 0.75
	}),
	high: Object.freeze({
		maxPixelRatio: 2,
		minPixelRatio: 0.8,
		adaptiveStep: 0.05,
		maxViewDistance: 2400,
		cullDistance: 2400,
		sceneDetail: 1.25,
		fogNear: 450,
		fogFar: 1400,
		shadowMapSize: 2048,
		maxAnisotropy: 8,
		shadows: true,
		postProcessing: true,
		reflections: true,
		groundCoverDensity: 1
	})
});

const GRAPHICS_OVERRIDE_OPTIONS = Object.freeze({
	trees: Object.freeze(['reduced', 'full', 'off']),
	groundCover: Object.freeze(['reduced', 'full', 'off']),
	buildings: Object.freeze(['simplified', 'full', 'off']),
	birds: Object.freeze(['reduced', 'full', 'off']),
	people: Object.freeze(['reduced', 'full', 'off']),
	renderScale: Object.freeze(['75', '50']),
	shadows: Object.freeze(['off']),
	postProcessing: Object.freeze(['off']),
	reflections: Object.freeze(['off'])
});

export function normalizeGraphicsOverrides(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	return Object.fromEntries(Object.entries(GRAPHICS_OVERRIDE_OPTIONS)
		.filter(([key, options]) => options.includes(String(value[key])))
		.map(([key]) => [key, String(value[key])]));
}

// Fixed per-tier budgets for illustrative regional animals and villagers; Performance Mode uses
// the performance row. Animation is a cheap shared idle motion, disabled on performance.
export const ACTOR_CAPS = Object.freeze({
	performance: Object.freeze({ animals: 12, people: 8, animate: false }),
	balanced: Object.freeze({ animals: 40, people: 30, animate: true }),
	high: Object.freeze({ animals: 64, people: 48, animate: true })
});

export function keepStableFeatureAtDensity(seed, density) {
	const value = Number(density);
	if (!Number.isFinite(value) || value >= 1) return true;
	if (value <= 0) return false;
	let hash = Math.imul((seed | 0) ^ 0x5bd1e995, 0x27d4eb2d);
	hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
	return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296 < value;
}

export function normalizeGraphicsQuality(value) {
	return Object.hasOwn(GRAPHICS_QUALITY_PRESETS, value) ? value : null;
}

export function defaultGraphicsQuality({ mobile = false, hardwareConcurrency = 4 } = {}) {
	return mobile || hardwareConcurrency <= 2 ? 'performance' : 'balanced';
}

export function normalizeRenderDistance(value) {
	return ['900', '1600', '2400'].includes(String(value)) ? String(value) : 'auto';
}

export function resolveGraphicsQuality(value, {
	devicePixelRatio = 1,
	performanceMode = false,
	renderDistance = 'auto',
	graphicsOverrides = null
} = {}) {
	const quality = normalizeGraphicsQuality(value) || 'balanced';
	const preset = GRAPHICS_QUALITY_PRESETS[quality];
	const overrides = normalizeGraphicsOverrides(graphicsOverrides);
	const rawRatio = Number(devicePixelRatio);
	const safeDeviceRatio = Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 1;
	const presetPixelRatio = Math.min(safeDeviceRatio, performanceMode ? 1 : preset.maxPixelRatio);
	const renderScale = overrides.renderScale === '50' ? 0.5 : overrides.renderScale === '75' ? 0.75 : 1;
	const maxPixelRatio = presetPixelRatio * renderScale;
	const pixelRatio = maxPixelRatio;
	const minPixelRatio = Math.min(pixelRatio, performanceMode ? 0.6 : (quality === 'high' ? pixelRatio : preset.minPixelRatio));
	const shadows = preset.shadows && !performanceMode && overrides.shadows !== 'off';
	const requestedDistance = Number(normalizeRenderDistance(renderDistance));
	const maxViewDistance = Math.min(requestedDistance || preset.maxViewDistance, performanceMode ? 1500 : Infinity);
	const fogFar = requestedDistance ? maxViewDistance * 0.83 : performanceMode ? Math.min(preset.fogFar, 900) : preset.fogFar;
	const cappedOverrides = [];
	const resolveDensity = (key, selection) => {
		if (!selection || selection === 'off') return selection === 'off' ? 0 : 1;
		const requested = selection === 'reduced' ? 0.5 : selection === 'simplified' ? 0.65 : 1;
		const cap = performanceMode ? 0.5 : quality === 'performance' ? 0.75 : 1;
		if (requested > cap) cappedOverrides.push(key);
		return Math.min(requested, cap);
	};
	const treeDensity = resolveDensity('trees', overrides.trees);
	const buildingDensity = resolveDensity('buildings', overrides.buildings);
	const birdDensity = resolveDensity('birds', overrides.birds);
	const peopleDensity = resolveDensity('people', overrides.people);
	const buildingMode = overrides.buildings === 'off' ? 'off'
		: overrides.buildings === 'simplified' ? 'simplified' : 'full';
	const groundCoverFactor = overrides.groundCover === 'off' ? 0
		: overrides.groundCover === 'reduced' ? 0.5 : 1;
	return {
		quality,
		pixelRatio,
		minPixelRatio,
		maxPixelRatio,
		adaptiveStep: preset.adaptiveStep,
		cullDistance: Math.min(requestedDistance || preset.cullDistance, maxViewDistance),
		maxViewDistance,
		sceneDetail: performanceMode ? Math.min(preset.sceneDetail, 0.55) : preset.sceneDetail,
		fogNear: Math.min(preset.fogNear, fogFar * 0.66),
		fogFar,
		shadowMapSize: preset.shadowMapSize,
		maxAnisotropy: performanceMode ? 1 : preset.maxAnisotropy,
		shadows,
		postProcessing: preset.postProcessing && !performanceMode && overrides.postProcessing !== 'off',
		reflections: preset.reflections && !performanceMode && overrides.reflections !== 'off',
		groundCoverDensity: (performanceMode ? Math.min(preset.groundCoverDensity, 0.35) : preset.groundCoverDensity) * groundCoverFactor,
		treeDensity,
		buildingDensity,
		buildingMode,
		birdDensity,
		peopleDensity,
		renderScale,
		cappedOverrides,
		performanceCapped: performanceMode
	};
}

export function graphicsQualityOptions() {
	return Object.keys(GRAPHICS_QUALITY_PRESETS);
}

export function nextAdaptivePixelRatio(current, config, {
	frameTimeMs,
	targetFps = 60,
	overBudgetFactor = 1.3,
	underBudgetFactor = 1.05
} = {}) {
	const safeCurrent = Number.isFinite(current) ? current : config.pixelRatio;
	const targetMs = 1000 / Math.max(1, Number(targetFps) || 60);
	const measuredMs = Number(frameTimeMs);
	if (!Number.isFinite(measuredMs) || measuredMs <= 0) return safeCurrent;
	const next = measuredMs > targetMs * overBudgetFactor
		? safeCurrent - config.adaptiveStep
		: measuredMs < targetMs * underBudgetFactor
			? safeCurrent + config.adaptiveStep
			: safeCurrent;
	return Math.max(config.minPixelRatio, Math.min(config.maxPixelRatio, next));
}

export function readGraphicsTelemetry(renderer, config) {
	return {
		quality: config?.quality || 'balanced',
		sceneDetail: config?.sceneDetail ?? 1,
		maxViewDistance: config?.maxViewDistance ?? 0,
		cullDistance: config?.cullDistance ?? 0,
		drawCalls: renderer?.info?.render?.calls ?? 0,
		triangles: renderer?.info?.render?.triangles ?? 0
	};
}
