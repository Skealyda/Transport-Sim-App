export function normalizeCabAppearance(environment = {}) {
	const transparency = Number(environment.windshieldTransparency ?? 90);
	return {
		windshieldColor: /^#[\da-f]{6}$/i.test(environment.windshieldColor || '') ? environment.windshieldColor : '#a7d8e8',
		windshieldTransparency: Number.isFinite(transparency) ? Math.max(0, Math.min(100, transparency)) : 90
	};
}

export function normalizeCabMiniMapSettings(environment = {}) {
	const zoom = Number(environment.miniMapZoom ?? 15);
	return {
		miniMapLayer: ['dark', 'light', 'current'].includes(environment.miniMapLayer) ? environment.miniMapLayer : 'dark',
		miniMapZoom: Number.isFinite(zoom) ? Math.max(10, Math.min(18, zoom)) : 15,
		miniMapOrientation: environment.miniMapOrientation === 'north-up' ? 'north-up' : 'vehicle-up'
	};
}
