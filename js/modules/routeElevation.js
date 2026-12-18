// ====================================
// ROUTE ELEVATION — one smoothed altitude/grade profile shared by the 2D map and 3D view
// ====================================
// Ground heights come from the DEM (terrainElevation.js). The vehicle path is smoothed
// the way real alignments are engineered (cuttings, fills and vertical curves), then
// limited to a realistic ruling grade. Grade and vertical curvature drive the G-meter.

import state from './state.js';
import { calculateDistance } from './utils.js';
import { createRoutePath } from './three-d/routePath.js';
import { createDemSource, getDemSource } from './terrainElevation.js';

export const PROFILE_STEP_METRES = 25;
const GRAVITY = 9.81;

// window: smoothing support (m); maxGrade: ruling grade; finish: vertical-curve easing (m).
export const ELEVATION_PROFILES = Object.freeze({
	rail: Object.freeze({ kind: 'rail', window: 400, maxGrade: 0.04, finish: 240 }),
	road: Object.freeze({ kind: 'road', window: 140, maxGrade: 0.15, finish: 60 }),
	hyperloop: Object.freeze({ kind: 'hyperloop', window: 3000, maxGrade: 0.02, finish: 1500 })
});

export function elevationProfileKind(routeType, mode) {
	if (mode === 'flight' || routeType === 'air' || routeType === 'flight') return null;
	if (routeType === 'hyperloop' || mode === 'hyperloop') return 'hyperloop';
	if (routeType === 'road' || mode === 'car') return 'road';
	return 'rail';
}

function boxSmooth(values, radius) {
	const count = values.length;
	if (radius < 1 || count < 3) return Float64Array.from(values);
	const prefix = new Float64Array(count + 1);
	for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + values[i];
	const out = new Float64Array(count);
	for (let i = 0; i < count; i++) {
		// Shrinking symmetric window at the ends keeps the route endpoints unbiased.
		const r = Math.min(radius, i, count - 1 - i);
		out[i] = (prefix[i + r + 1] - prefix[i - r]) / (2 * r + 1);
	}
	return out;
}

// Forward and backward Lipschitz envelopes, averaged: the result never exceeds the grade
// limit and, unlike a one-sided clamp, does not shift climbs downstream.
function limitGrade(values, maxStep) {
	const count = values.length;
	const forward = Float64Array.from(values);
	const backward = Float64Array.from(values);
	for (let i = 1; i < count; i++) {
		forward[i] = Math.max(forward[i - 1] - maxStep, Math.min(forward[i - 1] + maxStep, forward[i]));
	}
	for (let i = count - 2; i >= 0; i--) {
		backward[i] = Math.max(backward[i + 1] - maxStep, Math.min(backward[i + 1] + maxStep, backward[i]));
	}
	const out = new Float64Array(count);
	for (let i = 0; i < count; i++) out[i] = (forward[i] + backward[i]) / 2;
	return out;
}

// Stations and route ends sit level on their measured ground for `half` samples either side.
// Anchor heights are first made mutually reachable within the ruling grade; the profile is then
// clamped between the steepest climbs and descents from every platform, which keeps it within
// the ruling grade.
function pinAnchors(values, ground, known, anchors, maxStep, half) {
	const count = values.length;
	const points = [...new Set([0, count - 1, ...anchors.map(index => Math.round(index))])]
		.filter(index => index >= 0 && index < count && known[index]).sort((a, b) => a - b);
	if (!points.length) return values;
	const heights = points.map(index => ground[index]);
	const gap = k => maxStep * Math.max(0, points[k] - points[k - 1] - 2 * half);
	const forward = heights.slice(), backward = heights.slice();
	for (let k = 1; k < points.length; k++) {
		forward[k] = Math.max(forward[k - 1] - gap(k), Math.min(forward[k - 1] + gap(k), forward[k]));
	}
	for (let k = points.length - 2; k >= 0; k--) {
		backward[k] = Math.max(backward[k + 1] - gap(k + 1), Math.min(backward[k + 1] + gap(k + 1), backward[k]));
	}
	const lower = new Float64Array(count).fill(-Infinity), upper = new Float64Array(count).fill(Infinity);
	points.forEach((index, k) => {
		const height = (forward[k] + backward[k]) / 2;
		for (let i = Math.max(0, index - half); i <= Math.min(count - 1, index + half); i++) {
			lower[i] = Math.max(lower[i], height);
			upper[i] = Math.min(upper[i], height);
		}
	});
	for (let i = 1; i < count; i++) {
		lower[i] = Math.max(lower[i], lower[i - 1] - maxStep);
		upper[i] = Math.min(upper[i], upper[i - 1] + maxStep);
	}
	for (let i = count - 2; i >= 0; i--) {
		lower[i] = Math.max(lower[i], lower[i + 1] - maxStep);
		upper[i] = Math.min(upper[i], upper[i + 1] + maxStep);
	}
	const out = new Float64Array(count);
	for (let i = 0; i < count; i++) out[i] = Math.max(lower[i], Math.min(upper[i], values[i]));
	return out;
}

function fillGaps(values, known) {
	const count = values.length;
	let previous = -1;
	for (let i = 0; i < count; i++) {
		if (!known[i]) continue;
		if (previous < 0) {
			for (let j = 0; j < i; j++) values[j] = values[i];
		} else if (i - previous > 1) {
			for (let j = previous + 1; j < i; j++) {
				values[j] = values[previous] + (values[i] - values[previous]) * (j - previous) / (i - previous);
			}
		}
		previous = i;
	}
	if (previous < 0) return false;
	for (let j = previous + 1; j < count; j++) values[j] = values[previous];
	return true;
}

export function createProfileSamples(path, step = PROFILE_STEP_METRES) {
	const count = Math.max(2, Math.ceil(path.length / step) + 1);
	const spacing = path.length / (count - 1);
	const lat = new Float64Array(count), lng = new Float64Array(count);
	for (let i = 0; i < count; i++) {
		const point = path.pointAt(i * spacing);
		lat[i] = point.lat;
		lng[i] = point.lng;
	}
	return { count, spacing, length: path.length, lat, lng, ground: new Float32Array(count), known: new Uint8Array(count), measured: 0 };
}

// Fills unknown samples from a synchronous height lookup; returns how many became known.
export function fillProfileSamples(samples, heightAt) {
	let added = 0;
	for (let i = 0; i < samples.count; i++) {
		if (samples.known[i]) continue;
		const height = heightAt({ lat: samples.lat[i], lng: samples.lng[i] });
		if (!Number.isFinite(height)) continue;
		samples.ground[i] = height;
		samples.known[i] = 1;
		added++;
	}
	samples.measured += added;
	return added;
}

// `anchors` are route distances (m) of stops whose altitude must match the ground; the route
// ends are always anchored.
export function profileFromSamples(samples, kind = 'rail', anchors = []) {
	const settings = ELEVATION_PROFILES[kind] || ELEVATION_PROFILES.rail;
	const { count, spacing, length } = samples;
	const ground = Float64Array.from(samples.ground);
	if (!fillGaps(ground, samples.known)) return null;
	const radius = Math.round(settings.window / 4 / spacing);
	let altitude = boxSmooth(boxSmooth(ground, radius), radius);
	altitude = limitGrade(altitude, settings.maxGrade * spacing);
	altitude = pinAnchors(altitude, ground, samples.known, anchors.map(distance => distance / spacing),
		settings.maxGrade * spacing, Math.round(Math.max(100, settings.finish / 2) / spacing));
	altitude = boxSmooth(altitude, Math.round(settings.finish / 2 / spacing));
	const grade = new Float32Array(count), curvature = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const a = altitude[Math.max(0, i - 1)], c = altitude[Math.min(count - 1, i + 1)];
		const span = (Math.min(count - 1, i + 1) - Math.max(0, i - 1)) * spacing;
		grade[i] = span > 0 ? (c - a) / span : 0;
		if (i > 0 && i < count - 1) {
			const second = (altitude[i + 1] - 2 * altitude[i] + altitude[i - 1]) / (spacing * spacing);
			curvature[i] = second / (1 + grade[i] * grade[i]) ** 1.5;
		}
	}
	let minimum = Infinity, maximum = -Infinity, ascent = 0, descent = 0;
	for (let i = 0; i < count; i++) {
		minimum = Math.min(minimum, altitude[i]);
		maximum = Math.max(maximum, altitude[i]);
		if (i) {
			const change = altitude[i] - altitude[i - 1];
			if (change > 0) ascent += change;
			else descent -= change;
		}
	}
	const altitudes = Float32Array.from(altitude);
	const groundOut = Float32Array.from(ground);
	const interpolate = (values, distance) => {
		const position = Math.max(0, Math.min(count - 1, (Number.isFinite(distance) ? distance : 0) / spacing));
		const index = Math.min(count - 2, Math.floor(position));
		const t = position - index;
		return values[index] + (values[index + 1] - values[index]) * t;
	};
	return {
		kind: settings.kind, length, spacing, count,
		coverage: samples.measured / count,
		minAltitude: minimum, maxAltitude: maximum, ascent, descent,
		altitudes, grades: grade, curvatures: curvature, ground: groundOut,
		altitudeAt: distance => interpolate(altitudes, distance),
		groundAt: distance => interpolate(groundOut, distance),
		gradeAt: distance => interpolate(grade, distance),
		curvatureAt: distance => interpolate(curvature, distance),
		measuredAt: distance => {
			const index = Math.round(Math.max(0, Math.min(count - 1, distance / spacing)));
			return samples.known[index] === 1;
		}
	};
}

export function buildElevationProfile(path, heightAt, { kind = 'rail', step = PROFILE_STEP_METRES, anchors = [] } = {}) {
	if (!path || !(path.length > 0)) return null;
	const samples = createProfileSamples(path, step);
	fillProfileSamples(samples, heightAt);
	return profileFromSamples(samples, kind, anchors);
}

/**
 * Felt (specific-force) accelerations on a slope, in g. θ is the track pitch.
 * longitudinal = a/g + sin θ   (climbing presses you back into the seat)
 * vertical     = cos θ + v²κ/g (sags press you down, crests lighten you)
 */
export function terrainGForces(speedMs, accelerationMs2, grade, curvature) {
	const pitch = Math.atan(Number.isFinite(grade) ? grade : 0);
	const v = Number.isFinite(speedMs) ? speedMs : 0;
	return {
		pitch,
		longitudinal: (Number.isFinite(accelerationMs2) ? accelerationMs2 : 0) / GRAVITY + Math.sin(pitch),
		vertical: Math.cos(pitch) + v * v * (Number.isFinite(curvature) ? curvature : 0) / GRAVITY
	};
}

// Same vertex source and de-duplication as createWorldRoute, so 2D and 3D distances agree.
export function createRouteDistanceIndex(route, smoothRoute, manual = false) {
	if (!Array.isArray(route) || route.length < 2) return null;
	const smooth = !manual && Array.isArray(smoothRoute) && smoothRoute.length > 2;
	const source = smooth ? smoothRoute : route.map(point => point.latlng || point);
	const points = [], metadata = [];
	for (const point of source) {
		const lng = point?.lng ?? point?.lon;
		const lat = point?.lat;
		if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
		points.push({ lng, lat });
		metadata.push(point);
	}
	const path = createRoutePath(points);
	if (!path) return null;
	const vertexDistance = [];
	let vertex = 0;
	for (let i = 0; i < points.length && vertex < path.vertices.length; i++) {
		const candidate = path.vertices[vertex];
		if (candidate.lat === points[i].lat && candidate.lng === points[i].lng) {
			vertexDistance.push({ originalIndex: metadata[i].originalIndex, distance: path.cumulative[vertex] });
			vertex++;
		}
	}
	const boundaries = [];
	let running = 0, cursor = 0;
	for (let index = 0; index < route.length; index++) {
		if (index > 0) running += calculateDistance(route[index - 1].latlng || route[index - 1], route[index].latlng || route[index]) * 1000;
		if (index === 0) boundaries.push(0);
		else if (index === route.length - 1) boundaries.push(path.length);
		else if (smooth) {
			while (cursor < vertexDistance.length && !(vertexDistance[cursor].originalIndex >= index)) cursor++;
			boundaries.push(cursor < vertexDistance.length ? vertexDistance[cursor].distance : Math.min(path.length, running));
		} else boundaries.push(Math.min(path.length, running));
	}
	for (let i = 1; i < boundaries.length; i++) boundaries[i] = Math.max(boundaries[i], boundaries[i - 1]);
	return {
		path, boundaries, smooth,
		distanceAt(index, progress) {
			const segment = Math.max(0, Math.min(boundaries.length - 1, Number.isFinite(index) ? Math.floor(index) : 0));
			if (segment >= boundaries.length - 1) return path.length;
			const fraction = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
			return boundaries[segment] + (boundaries[segment + 1] - boundaries[segment]) * fraction;
		}
	};
}

// ---------- Shared app service ----------

const listeners = new Set();
let active = null;
let demUnsubscribe = null;
let profileSource = null;

// The whole-route scan decodes tiles into its own small cache so it never evicts the tiles
// the 3D view keeps around the vehicle; samples keep their heights once filled.
function profileDem() {
	profileSource ||= createDemSource({ capacity: 24 });
	return profileSource;
}

function fillFromAnySource(samples) {
	const shared = getDemSource(), own = profileDem();
	return fillProfileSamples(samples, point => own.heightAt(point.lat, point.lng) ?? shared.heightAt(point.lat, point.lng));
}

function routeIsManual() {
	return !!state.manualControlState?.isManualMode && !state.manualUsesSmoothRoute;
}

function enabled() {
	return state.world3dEnvironment?.realElevation !== false;
}

function notify() {
	for (const listener of listeners) {
		try { listener(active?.profile || null); } catch (error) { console.warn('Route elevation listener failed', error); }
	}
}

function publish(job) {
	if (active !== job) return;
	const profile = profileFromSamples(job.samples, job.kind, job.anchors);
	if (profile) {
		profile.route = job.route;
		profile.smoothRoute = job.smoothRoute;
		profile.manual = job.manual;
		profile.index = job.index;
	}
	job.profile = profile;
	notify();
}

async function loadJob(job) {
	const dem = profileDem();
	const { samples, index } = job;
	const near = Math.max(0, Math.min(samples.count - 1,
		Math.round(index.distanceAt(state.index, state.progress) / samples.spacing)));
	// Nearest tiles first, then ahead of the vehicle, then behind it.
	const order = [];
	const reach = Math.ceil(4000 / samples.spacing);
	for (let i = Math.max(0, near - reach); i <= Math.min(samples.count - 1, near + reach); i++) order.push(i);
	for (let i = near + reach + 1; i < samples.count; i++) order.push(i);
	for (let i = near - reach - 1; i >= 0; i--) order.push(i);
	const batchSize = Math.max(40, Math.round(10000 / samples.spacing));
	const batch = [];
	const flush = async () => {
		if (!batch.length) return;
		await dem.ensureAlong(batch.splice(0), { concurrency: 3 });
		if (active !== job) return;
		if (fillFromAnySource(samples) && samples.measured) publish(job);
	};
	for (const i of order) {
		if (active !== job) return;
		batch.push({ lat: samples.lat[i], lng: samples.lng[i] });
		if (batch.length >= batchSize) await flush();
	}
	await flush();
	job.complete = true;
	job.loadedAt = Date.now();
}

function retryIncomplete(job) {
	if (!job?.complete || job.samples.measured >= job.samples.count || Date.now() - job.loadedAt < 60_000 ||
		globalThis.navigator?.onLine === false) return;
	job.complete = false;
	loadJob(job).catch(error => console.warn('Route elevation unavailable:', error?.message || error));
}

function vehicleKind() {
	return elevationProfileKind(state.currentRouteType, state.activeVehicleMode);
}

let attempt = null;

function startJob(route, smoothRoute, manual, kind) {
	const previous = active;
	active = null;
	if (previous) notify();
	const index = createRouteDistanceIndex(route, smoothRoute, manual);
	if (!index) return;
	// Stops (not dummy points or routing waypoints), as in the 3D world's stopping stations.
	const anchors = route.flatMap((point, i) => point?.type === 'dummy' || point?.type === 'waypoint' ? [] : [index.boundaries[i]]);
	const job = { route, smoothRoute, manual, kind, index, anchors, samples: createProfileSamples(index.path), profile: null, complete: false };
	active = job;
	if (!demUnsubscribe) {
		// Tiles the 3D view loads near the vehicle complete a partial profile immediately.
		demUnsubscribe = getDemSource().subscribe(() => {
			const current = active;
			if (!current || !current.complete) return;
			if (fillFromAnySource(current.samples)) publish(current);
		});
	}
	fillFromAnySource(job.samples);
	if (job.samples.measured) publish(job);
	loadJob(job).catch(error => console.warn('Route elevation unavailable:', error?.message || error));
}

function currentJob() {
	const route = state.route, smoothRoute = state.smoothRoute, manual = routeIsManual();
	const kind = enabled() ? vehicleKind() : null;
	if (attempt && attempt.route === route && attempt.smoothRoute === smoothRoute &&
		attempt.manual === manual && attempt.kind === kind) {
		retryIncomplete(active);
		return active;
	}
	attempt = { route, smoothRoute, manual, kind };
	if (kind && Array.isArray(route) && route.length > 1) startJob(route, smoothRoute, manual, kind);
	else if (active) { active = null; notify(); }
	return active;
}

/** The current route's profile (null until any elevation is known or when disabled). */
export function getRouteElevationProfile() {
	return currentJob()?.profile || null;
}

/** Altitude (m), grade (rise/run) and vertical curvature (1/m) at a route position. */
export function routeElevationAt(index = state.index, progress = state.progress) {
	const job = currentJob();
	if (!job?.profile) return null;
	const distance = job.index.distanceAt(index, progress);
	const profile = job.profile;
	return {
		distance,
		altitude: profile.altitudeAt(distance),
		ground: profile.groundAt(distance),
		grade: profile.gradeAt(distance),
		curvature: profile.curvatureAt(distance),
		measured: profile.measuredAt(distance),
		coverage: profile.coverage,
		kind: profile.kind
	};
}

export function subscribeRouteElevation(listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function refreshRouteElevation() {
	attempt = null;
	return currentJob();
}
