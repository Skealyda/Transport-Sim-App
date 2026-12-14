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
		maxPixelRatio: 1.5,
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

export function normalizeGraphicsQuality(value) {
	return Object.hasOwn(GRAPHICS_QUALITY_PRESETS, value) ? value : null;
}

export function defaultGraphicsQuality({ mobile = false, hardwareConcurrency = 4 } = {}) {
	return mobile || hardwareConcurrency <= 2 ? 'performance' : 'balanced';
}

export function resolveGraphicsQuality(value, {
	devicePixelRatio = 1,
	mobile = false,
	performanceMode = false,
	viewportWidth = 1280
} = {}) {
	const quality = normalizeGraphicsQuality(value) || 'balanced';
	const preset = GRAPHICS_QUALITY_PRESETS[quality];
	const rawRatio = Number(devicePixelRatio);
	const safeDeviceRatio = Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 1;
	const mobileCap = mobile && quality === 'high';
	const maxPixelRatio = mobileCap ? 1.25 : (performanceMode ? 1 : preset.maxPixelRatio);
	const minPixelRatio = Math.min(maxPixelRatio, performanceMode ? 0.6 : (mobileCap ? 0.65 : preset.minPixelRatio));
	const pixelRatio = Math.max(minPixelRatio, Math.min(maxPixelRatio, safeDeviceRatio));
	const shadows = preset.shadows && !performanceMode && viewportWidth > 768 && !mobileCap;
	return {
		quality,
		pixelRatio,
		minPixelRatio,
		maxPixelRatio,
		adaptiveStep: preset.adaptiveStep,
		cullDistance: performanceMode ? Math.min(preset.cullDistance, 1500) : (mobileCap ? 1800 : preset.cullDistance),
		maxViewDistance: performanceMode ? Math.min(preset.maxViewDistance, 1500) : (mobileCap ? 1800 : preset.maxViewDistance),
		sceneDetail: performanceMode ? Math.min(preset.sceneDetail, 0.55) : (mobileCap ? 0.9 : preset.sceneDetail),
		fogNear: mobileCap ? 340 : preset.fogNear,
		fogFar: performanceMode ? Math.min(preset.fogFar, 900) : (mobileCap ? 1050 : preset.fogFar),
		shadowMapSize: mobileCap ? 1024 : preset.shadowMapSize,
		maxAnisotropy: performanceMode ? 1 : (mobileCap ? 4 : preset.maxAnisotropy),
		shadows,
		// Bloom, grading and sun rays are full-screen passes, so low-end and mobile devices skip them.
		postProcessing: preset.postProcessing && !performanceMode && !mobile,
		reflections: preset.reflections && !performanceMode,
		groundCoverDensity: performanceMode ? Math.min(preset.groundCoverDensity, 0.35) : (mobileCap ? 0.6 : preset.groundCoverDensity),
		performanceCapped: performanceMode || (mobile && quality === 'high')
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
