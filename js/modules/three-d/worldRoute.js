import { calculateDistance } from '../utils.js';
import { platformSpan } from '../railPlatform.js';
import { FLYOVER_LENGTHS, normalizeRailScenery, TUNNEL_LENGTHS } from './railScenerySettings.js';
import { createRoutePath } from './routePath.js';
import { trainCarLength, trainCarOffset } from './trainModel.js';
import { findOceanSpans } from './oceanMask.js';

const STATION_DEPTH = 28;
const RAMP_LENGTH = 900;
const TUNNEL_COVER_DEPTH = 8.5;
const MIN_SURFACE_GAP = 160;
const COAST_APPROACH = 550;
const SEA_CLEARANCE = 14;

const depthOnRamp = fraction => STATION_DEPTH * (1 - fraction * fraction * (3 - 2 * fraction));

function coverInset() {
	let low = 0, high = 1;
	for (let i = 0; i < 32; i++) {
		const middle = (low + high) / 2;
		if (depthOnRamp(middle) > TUNNEL_COVER_DEPTH) low = middle;
		else high = middle;
	}
	return RAMP_LENGTH * (low + high) / 2;
}

const COVER_INSET = coverInset();
const OPEN_RAMP = RAMP_LENGTH - COVER_INSET;

function routeRandom(path) {
	const anchor = path.pointAt(0);
	const seed = (Math.round(anchor.lat * 1e5) ^ Math.imul(Math.round(anchor.lng * 1e5), 73856093)) | 0;
	return slot => {
		let hash = Math.imul(seed ^ slot, 0x45d9f3b);
		hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
		return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
	};
}

function tunnelLayout(path, stations, random, { tunnelFrequency, tunnelLength }) {
	if (tunnelFrequency === 'off') return [];
	const [minimum, maximum] = TUNNEL_LENGTHS[tunnelLength];
	const lengthFor = slot => minimum + random(slot) * (maximum - minimum);
	const tunnels = [];
	const occasional = [];
	const infill = [];
	function add(start, end) {
		const surfaceStart = start === 0 ? 0 : start - OPEN_RAMP;
		const surfaceEnd = end === path.length ? path.length : end + OPEN_RAMP;
		if (end - start < minimum || surfaceStart < 0 || surfaceEnd > path.length) return;
		if (tunnels.some(section => surfaceStart < section.surfaceEnd + MIN_SURFACE_GAP &&
			surfaceEnd > section.surfaceStart - MIN_SURFACE_GAP)) return;
		const startFlat = start === 0 ? 0 : start + COVER_INSET;
		const endFlat = end === path.length ? end : end - COVER_INSET;
		if (stations.some(({ platform }) => platform.end > surfaceStart && platform.start < surfaceEnd &&
			(start > 0 && platform.start < startFlat || end < path.length && platform.end > endFlat))) return;
		const section = { start, end, surfaceStart, surfaceEnd, startFlat, endFlat };
		tunnels.push(section);
		return section;
	}
	function consider(start, end, roll, low, standard, high) {
		if (roll <= standard) {
			const section = add(start, end);
			if (section && roll <= low) occasional.push(section);
		} else if (tunnelFrequency === 'high' && roll <= high) {
			infill.push([start, end]);
		}
	}
	const stationAtStart = stations[0]?.distance === 0;
	const stationAtEnd = stations.at(-1)?.distance === path.length;
	const roomForBoth = path.length >= 2 * (minimum + OPEN_RAMP) + MIN_SURFACE_GAP;
	const terminalCap = stationAtStart && stationAtEnd && roomForBoth
		? (path.length - MIN_SURFACE_GAP) / 2 - OPEN_RAMP : path.length - OPEN_RAMP;
	if (stationAtStart) consider(0, Math.min(terminalCap, lengthFor(1)), random(3), 0.5, 1, 1);
	if (stationAtEnd) consider(path.length - Math.min(terminalCap, lengthFor(2)), path.length, random(4), 0.5, 1, 1);
	for (const station of stations) {
		if (station.distance === 0 || station.distance === path.length) continue;
		const slot = station.index * 4 + 30;
		const length = lengthFor(slot + 1);
		const start = station.distance - length * (0.4 + random(slot + 2) * 0.2);
		consider(start, start + length, random(slot), 0.25, 0.5, 0.85);
	}
	for (let block = 0; block * 11000 < path.length; block++) {
		const slot = block * 4 + 100001;
		const start = block * 11000 + 1000 + random(slot + 1) * 3600;
		consider(start, start + lengthFor(slot + 2), random(slot), 0.22, 0.55, 0.9);
	}
	// Denser settings fill gaps without displacing standard tunnels.
	infill.forEach(([start, end]) => add(start, end));
	return (tunnelFrequency === 'low' ? occasional : tunnels).sort((a, b) => a.start - b.start);
}

function elevatedLayout(path, stations, tunnels, random, { flyoverFrequency, flyoverLength }) {
	const blocked = [{ start: 0, end: 100 }, { start: path.length - 100, end: path.length },
		...stations.map(({ platform }) => ({ start: platform.start - 20, end: platform.end + 20 })),
		...tunnels.map(tunnel => ({ start: tunnel.surfaceStart - 45, end: tunnel.surfaceEnd + 45 }))]
		.sort((a, b) => a.start - b.start);
	const elevated = [];
	const standard = FLYOVER_LENGTHS.standard;
	const flyover = flyoverFrequency === 'off' ? standard : FLYOVER_LENGTHS[flyoverLength];
	function fillGap(from, gapEnd, slot, frequent, sections) {
		let start = from + (frequent ? 25 : 45) + random(slot++) * (frequent ? 100 : 260);
		while (gapEnd - start >= Math.min(standard.minimum, flyover.minimum)) {
			const lengthRoll = random(slot++);
			const kind = random(slot++) < 0.27 ? 'bridge' : 'flyover';
			const { minimum, sampleMinimum = minimum, maximum } = kind === 'bridge' ? standard : flyover;
			const span = Math.min(gapEnd - start, sampleMinimum + lengthRoll * (maximum - sampleMinimum));
			const height = Math.min(7 + random(slot++) * 6, Math.min(380, span / 3) * 0.035);
			const spacingRoll = random(slot++);
			const skipFlyover = flyoverFrequency === 'off' || (flyoverFrequency === 'low' && random(slot ^ 0x5ca1) >= 0.45);
			if (span >= minimum && (kind === 'bridge' || !skipFlyover)) {
				sections?.push({ start, end: start + span, kind, height });
			}
			start += span + (frequent ? 80 : 180) + spacingRoll * (frequent ? 170 : 550);
		}
		return slot;
	}
	let cursor = 0;
	let slot = 400001;
	for (const obstacle of blocked) {
		const gapEnd = Math.min(path.length, obstacle.start);
		if (flyoverFrequency === 'high') {
			fillGap(cursor, gapEnd, slot, true, elevated);
			// Keep each gap's random sequence independent of the extra spans in earlier gaps.
			slot = fillGap(cursor, gapEnd, slot, false);
		} else {
			slot = fillGap(cursor, gapEnd, slot, false, elevated);
		}
		cursor = Math.max(cursor, obstacle.end);
	}
	return elevated;
}

export function createWorldRoute(route, smoothRoute, manual, coachCount = 10, railScenery, geography = {}) {
	if (!Array.isArray(route) || route.length < 2) throw new Error('A route with at least two points is required.');
	const smooth = !manual && Array.isArray(smoothRoute) && smoothRoute.length > 2;
	const source = smooth ? smoothRoute : route.map(point => point.latlng || point);
	const points = [];
	const metadata = [];
	for (const point of source) {
		const lng = point.lng ?? point.lon;
		const lat = point.lat;
		if (!Number.isFinite(lng) || !Number.isFinite(lat)) throw new Error('The route contains invalid coordinates.');
		const last = points[points.length - 1];
		if (last && calculateDistance(last, { lng, lat }) * 1000 < 0.01) continue;
		points.push({ lng, lat });
		metadata.push(point);
	}
	const path = createRoutePath(points);
	if (!path) throw new Error('The route needs two distinct points.');

	const boundaries = route.map((point, index) => {
		if (index === 0) return 0;
		if (index === route.length - 1) return path.length;
		if (!smooth) {
			let distance = 0;
			for (let i = 1; i <= index; i++) {
				distance += calculateDistance(route[i - 1].latlng || route[i - 1], route[i].latlng || route[i]) * 1000;
			}
			return distance;
		}
		const vertex = metadata.findIndex(item => item.originalIndex >= index);
		if (vertex < 0) throw new Error('The smooth route does not identify every route segment.');
		return path.cumulative[vertex];
	});

	const lastCar = Math.max(10, coachCount) - 1;
	const span = platformSpan(trainCarLength(0) / 2, trainCarOffset(lastCar) + trainCarLength(lastCar) / 2, 190, 5);
	const platformOverrun = 40;
	const stations = route.flatMap((point, index) => {
		if (point.type === 'dummy' || (point.type === 'waypoint' && !(point.placeName || point.name)?.trim())) return [];
		const distance = boundaries[index];
		return [{ distance, name: point.placeName || point.name || `Station ${index + 1}`, index,
			platform: { start: distance + span.start, end: distance + Math.max(span.end, platformOverrun) } }];
	});
	const segments = route.map(() => []);
	if (smooth) metadata.forEach((point, vertex) => {
		if (Number.isInteger(point.originalIndex) && segments[point.originalIndex] && Number.isFinite(point.originalProgress)) {
			segments[point.originalIndex].push({ progress: point.originalProgress, distance: path.cumulative[vertex] });
		}
	});
	const random = routeRandom(path);
	const scenery = normalizeRailScenery(railScenery);
	const stoppingStations = stations.filter(station => route[station.index].type !== 'waypoint');
	const ocean = geography.isOcean ? findOceanSpans(path, geography.isOcean).map(span => ({
		...span, kind: 'flyover', marine: true
	})) : [];
	const overlapsOcean = (start, end) => ocean.some(span => start < span.end + COAST_APPROACH && end > span.start - COAST_APPROACH);
	const tunnels = tunnelLayout(path, stoppingStations, random, scenery)
		.filter(section => !overlapsOcean(section.surfaceStart, section.surfaceEnd));
	const elevated = elevatedLayout(path, stations, tunnels, random, scenery)
		.filter(section => !overlapsOcean(section.start, section.end));
	const surfaceHeightAt = distance => geography.heightAt?.(distance) ?? 0;

	function marineAt(distance) {
		if (!ocean.length) return null;
		let low = 0, high = ocean.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (ocean[middle].end < distance) low = middle + 1;
			else high = middle;
		}
		const previous = ocean[low - 1], next = ocean[low];
		const behind = previous ? distance - previous.end : Infinity;
		const ahead = next ? Math.max(0, next.start - distance) : Infinity;
		return Math.min(behind, ahead) < COAST_APPROACH ? (behind < ahead ? previous : next) : null;
	}
	function sectionAt(distance) {
		let low = 0, high = tunnels.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (tunnels[middle].surfaceEnd < distance) low = middle + 1;
			else high = middle;
		}
		const section = tunnels[low];
		return section?.surfaceStart <= distance ? section : null;
	}

	function structureHeightAt(distance) {
		distance = Math.max(0, Math.min(path.length, distance));
		const section = sectionAt(distance);
		if (!section) {
			const viaduct = elevatedAt(distance);
			if (!viaduct) return 0;
			if (viaduct.marine) {
				const gap = Math.max(0, viaduct.start - distance, distance - viaduct.end);
				const t = 1 - gap / COAST_APPROACH;
				return Math.max(0, SEA_CLEARANCE - surfaceHeightAt(distance)) * t * t * (3 - 2 * t);
			}
			const ramp = Math.min(380, (viaduct.end - viaduct.start) / 3);
			const t = Math.min(1, (distance - viaduct.start) / ramp, (viaduct.end - distance) / ramp);
			return viaduct.height * t * t * (3 - 2 * t);
		}
		const offset = Math.max(section.startFlat - distance, distance - section.endFlat, 0);
		const depth = depthOnRamp(Math.min(1, offset / RAMP_LENGTH));
		return depth > 1e-8 ? -depth : 0;
	}

	function heightAt(distance) {
		return surfaceHeightAt(distance) + structureHeightAt(distance);
	}

	function elevatedAt(distance) {
		const marine = marineAt(Math.max(0, Math.min(path.length, distance)));
		if (marine) return marine;
		let low = 0, high = elevated.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (elevated[middle].end < distance) low = middle + 1;
			else high = middle;
		}
		const section = elevated[low];
		return section?.start <= distance ? section : null;
	}

	const portals = [];
	for (const section of tunnels) {
		if (section.start > 0) portals.push({ distance: section.surfaceStart, direction: 1, coverDistance: section.start });
		if (section.end < path.length) portals.push({ distance: section.surfaceEnd, direction: -1, coverDistance: section.end });
	}

	function distanceAt(index, progress) {
		const segment = Math.max(0, Math.min(boundaries.length - 1, Number.isFinite(index) ? index : 0));
		if (segment === boundaries.length - 1) return path.length;
		const fraction = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
		if (!smooth) return boundaries[segment] + (boundaries[segment + 1] - boundaries[segment]) * fraction;
		const samples = segments[segment];
		if (!samples.length) return boundaries[segment] + (boundaries[segment + 1] - boundaries[segment]) * fraction;
		let low = 0;
		let high = samples.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (samples[middle].progress < fraction) low = middle + 1;
			else high = middle;
		}
		if (low === 0) return boundaries[segment];
		const previous = samples[low - 1];
		const next = samples[low] || { progress: 1, distance: boundaries[segment + 1] };
		const span = next.progress - previous.progress;
		const ratio = span > 0 ? (fraction - previous.progress) / span : 0;
		return previous.distance + (next.distance - previous.distance) * Math.max(0, Math.min(1, ratio));
	}

	function isTunnelAt(distance) {
		const position = Math.max(0, Math.min(path.length, distance));
		const section = sectionAt(position);
		return !!section && position >= section.start && position <= section.end;
	}

	function tunnelBlendAt(distance) {
		const position = Math.max(0, Math.min(path.length, distance));
		const nearest = portals.reduce((gap, portal) => Math.min(gap, Math.abs(position - portal.coverDistance)), Infinity);
		const signedDistance = isTunnelAt(position) ? nearest : -nearest;
		const t = Math.max(0, Math.min(1, (signedDistance + 45) / 110));
		return t * t * (3 - 2 * t);
	}

	return { path, stations, portals, tunnels, elevated, ocean, elevatedAt, boundaries, heightAt, surfaceHeightAt,
		structureHeightAt, distanceAt, isTunnelAt, tunnelBlendAt,
		isRampAt: distance => structureHeightAt(distance) < -0.05 && !isTunnelAt(distance),
		gradeAt: distance => (heightAt(distance + 1) - heightAt(distance - 1)) / 2 };
}
