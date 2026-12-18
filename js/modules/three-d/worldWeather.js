export const WORLD_WEATHER_LABELS = Object.freeze({
	clear: 'Clear', 'partly-cloudy': 'Partly cloudy', cloudy: 'Cloudy', overcast: 'Overcast',
	'light-rain': 'Light rain', rain: 'Rain', thunderstorm: 'Thunderstorm', snow: 'Snow', fog: 'Fog', haze: 'Haze'
});

export function normalizeWorldWeather(value) {
	return Object.hasOwn(WORLD_WEATHER_LABELS, value) ? value : 'live';
}

export function weatherVisuals(condition) {
	const key = String(condition || '').toLowerCase();
	if (/thunder|storm/.test(key)) return { cover: 0.96, sun: 0.25, visibility: 760, precipitation: 1.4 };
	if (/drizzle|light rain/.test(key)) return { cover: 0.74, sun: 0.66, visibility: 1700, precipitation: 0.35 };
	if (/rain|shower/.test(key)) return { cover: 0.88, sun: 0.48, visibility: 1050, precipitation: 1 };
	if (/snow/.test(key)) return { cover: 0.85, sun: 0.48, visibility: 850, precipitation: 1 };
	if (/fog|mist/.test(key)) return { cover: 0.5, sun: 0.5, visibility: 520, precipitation: 0 };
	if (/haze|smoke|dust/.test(key)) return { cover: 0.28, sun: 0.78, visibility: 1400, precipitation: 0 };
	if (/overcast/.test(key)) return { cover: 0.94, sun: 0.5, visibility: 2300, precipitation: 0 };
	if (/partly|few clouds|scattered clouds/.test(key)) return { cover: 0.49, sun: 0.9, visibility: Infinity, precipitation: 0 };
	if (/cloud/.test(key)) return { cover: 0.7, sun: 0.65, visibility: 2100, precipitation: 0 };
	return { cover: 0.22, sun: 1, visibility: Infinity, precipitation: 0 };
}
