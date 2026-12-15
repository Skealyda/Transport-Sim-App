// Trackside dressing: sign faces drawn on canvases (no network) and spectator groups that wave at the train.
function hash01(seed) {
	let value = Math.imul((seed | 0) ^ 0x1b873593, 0xcc9e2d51);
	value = Math.imul(value ^ (value >>> 15), 0x85ebca6b);
	return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}

export const WAVE_RANGE_METRES = 60;

export function stationBays(length, underground) {
	const count = Math.max(1, Math.floor(length / 16));
	const spacing = length / count;
	const middle = Math.floor(count / 2);
	return Array.from({ length: count }, (_, index) => {
		const kind = underground
			? (index === middle ? 'lift' : index < 3 || index % 4 === 2 ? 'name' : index % 4 === 0 ? 'seat' : 'clear')
			: (index % 4 === 0 ? 'name' : index % 4 === 1 ? 'shelter' : 'clear');
		return { at: (index + 0.5) * spacing, kind: index === 1 && count >= 5 ? 'stairs' : kind };
	});
}

export function stationLightFixtures(station, from = station.platform.start, to = station.platform.end) {
	const first = Math.max(station.platform.start + 4, from);
	const last = Math.min(station.platform.end - 4, to);
	const fixtures = [];
	for (let cell = Math.ceil((first - station.distance) / 12); station.distance + cell * 12 <= last; cell++) {
		fixtures.push({ along: station.distance + cell * 12, side: cell % 2 === 0 ? 1 : -1 });
	}
	return fixtures;
}

export function signLabel(sign) {
	if (sign.kind === 'tunnel') return sign.value < 1000 ? `${sign.value} m` : `${(sign.value / 1000).toFixed(2).replace(/0$/, '')} km`;
	if (sign.kind === 'km') return Number.isInteger(sign.value) ? String(sign.value) : sign.value.toFixed(1);
	return String(Math.round(sign.value));
}

export function drawSignFace(context, size, sign) {
	const label = signLabel(sign);
	context.clearRect(0, 0, size, size);
	if (sign.kind === 'tunnel' || sign.kind === 'poster') {
		const poster = sign.kind === 'poster';
		const palettes = [['#153e56', '#f7d795'], ['#692d46', '#ffd6bd'], ['#254d3f', '#cbf1da']];
		const [background, ink] = poster ? palettes[sign.value] : ['#10493f', '#ecfff6'];
		context.fillStyle = background;
		context.fillRect(0, 0, size, size);
		context.strokeStyle = ink;
		context.lineWidth = size * 0.025;
		context.strokeRect(size * 0.05, size * 0.05, size * 0.9, size * 0.9);
		context.fillStyle = ink;
		context.textAlign = 'center';
		context.textBaseline = 'middle';
		context.font = `bold ${size * 0.15}px sans-serif`;
		const header = poster ? ['TRAVEL BY RAIL', 'TOWN MARKET', 'SCENIC LINE'][sign.value]
			: sign.target === 'EXIT' ? `EXIT T${String(sign.tunnelNumber).padStart(2, '0')}` : sign.target;
		context.fillText(header, size / 2, size * 0.33, size * 0.84);
		context.font = `bold ${size * (poster ? 0.12 : 0.29)}px sans-serif`;
		context.fillText(poster ? ['EXPLORE MORE', 'THIS WEEKEND', 'TAKE THE TRAIN'][sign.value] : label, size / 2, size * 0.65, size * 0.88);
		return;
	}
	if (sign.kind === 'speed') {
		context.fillStyle = '#ffffff';
		context.beginPath();
		context.arc(size / 2, size / 2, size * 0.47, 0, Math.PI * 2);
		context.fill();
		context.lineWidth = size * 0.1;
		context.strokeStyle = '#c8202a';
		context.beginPath();
		context.arc(size / 2, size / 2, size * 0.4, 0, Math.PI * 2);
		context.stroke();
	} else {
		context.fillStyle = '#f4f1e6';
		context.fillRect(size * 0.08, size * 0.2, size * 0.84, size * 0.6);
		context.lineWidth = size * 0.05;
		context.strokeStyle = '#1d2327';
		context.strokeRect(size * 0.1, size * 0.22, size * 0.8, size * 0.56);
	}
	context.fillStyle = '#15191c';
	context.textAlign = 'center';
	context.textBaseline = 'middle';
	const fontSize = Math.round(size * (label.length > 2 ? 0.3 : 0.38));
	context.font = `bold ${fontSize}px sans-serif`;
	context.fillText(label, size / 2, size / 2 + size * 0.02);
	if (sign.kind === 'km') {
		context.font = `bold ${size * 0.095}px sans-serif`;
		context.fillText('KM POST', size / 2, size * 0.72);
	}
}

// Fixed spectator groups at platform ends and level crossings, stable for a given route.
export function spectatorSpots(stations = [], crossings = [], routeLength = Infinity) {
	const spots = [];
	stations.forEach((station, index) => {
		for (const end of [-1, 1]) {
			const along = station.platform
				? (end < 0 ? station.platform.start + 8 : station.platform.end - 8)
				: station.distance + end * 92;
			if (along < 0 || along > routeLength) continue;
			const seed = index * 31 + (end > 0 ? 7 : 3);
			spots.push({ along, lateral: (hash01(seed) < 0.5 ? -1 : 1) * 4.6, platform: true, count: 2 + Math.floor(hash01(seed + 1) * 3), seed });
		}
	});
	crossings.forEach(crossing => {
		const seed = 9001 + crossing.seed * 13;
		const side = hash01(seed) < 0.5 ? -1 : 1;
		spots.push({ along: crossing.along + (hash01(seed + 2) - 0.5) * 6, lateral: side * 7.5, platform: false, count: 2 + Math.floor(hash01(seed + 1) * 4), seed });
	});
	return spots;
}

// Person `index` within a spot: small sideways and along-track spread, with a stable colour.
export function spectatorLayout(spot, index) {
	const seed = spot.seed * 17 + index;
	return {
		along: (index - (spot.count - 1) / 2) * 0.85 + (hash01(seed) - 0.5) * 0.5,
		lateral: (hash01(seed + 1) - 0.5) * 0.9,
		height: 0.92 + hash01(seed + 2) * 0.18,
		colour: Math.floor(hash01(seed + 3) * 4),
		waver: hash01(seed + 4) < 0.75,
		phase: hash01(seed + 5) * Math.PI * 2
	};
}

// Arm angle in radians: resting by the side, raised and swinging while the train is close.
export function waveAngle(time, distanceToTrain, phase = 0, waver = true) {
	const rest = 0.12;
	if (!waver) return rest;
	const closeness = Math.max(0, 1 - Math.abs(distanceToTrain) / WAVE_RANGE_METRES);
	if (closeness <= 0) return rest;
	const raise = Math.min(1, closeness * 2.2);
	return rest + raise * (2.35 + Math.sin(time * 7 + phase) * 0.4);
}
