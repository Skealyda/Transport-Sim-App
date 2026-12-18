const METRES_PER_DEGREE = 111195;
const CELL_SIZE = 320;
const ROUTE_INDEX_MARGIN = 180;
export const TERRAIN_UPDATE_METRES = 1000;
const wrapLongitude = value => value >= -180 && value < 180 ? value : ((value + 540) % 360) - 180;
export const normalizeGrassPattern = value => ['natural', 'soft', 'off'].includes(value) ? value : 'natural';
export const normalizeTerrainDetail = value => ['auto', 'low', 'high'].includes(value) ? value : 'auto';

// Grid distance (metres) from each vertex to the nearest vertex of the opposite kind, via a two-pass chamfer.
function chamferDistances(wet, stride, step, toWet) {
	const rows = wet.length / stride;
	const distances = new Float32Array(wet.length).fill(Infinity);
	for (let i = 0; i < wet.length; i++) if (Boolean(wet[i]) === toWet) distances[i] = 0;
	const diagonal = step * Math.SQRT2;
	const relax = (i, j, cost) => { if (distances[j] + cost < distances[i]) distances[i] = distances[j] + cost; };
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < stride; column++) {
			const i = row * stride + column;
			if (column > 0) relax(i, i - 1, step);
			if (row > 0) {
				relax(i, i - stride, step);
				if (column > 0) relax(i, i - stride - 1, diagonal);
				if (column < stride - 1) relax(i, i - stride + 1, diagonal);
			}
		}
	}
	for (let row = rows - 1; row >= 0; row--) {
		for (let column = stride - 1; column >= 0; column--) {
			const i = row * stride + column;
			if (column < stride - 1) relax(i, i + 1, step);
			if (row < rows - 1) {
				relax(i, i + stride, step);
				if (column < stride - 1) relax(i, i + stride + 1, diagonal);
				if (column > 0) relax(i, i + stride - 1, diagonal);
			}
		}
	}
	return distances;
}

// Lowers land into a shore slope and sea vertices into a seabed so terrain meets sea level (y = 0) at the coast.
export function shapeCoastline(heights, wet, stride, step) {
	if (!wet.some(Boolean)) return heights;
	const toSea = chamferDistances(wet, stride, step, true);
	const toLand = wet.every(Boolean) ? null : chamferDistances(wet, stride, step, false);
	for (let i = 0; i < heights.length; i++) {
		heights[i] = wet[i]
			? Math.min(heights[i], -1.5 - Math.min(38, (toLand ? toLand[i] : Infinity) * 0.04))
			: Math.min(heights[i], 0.35 + Math.max(0, toSea[i] - step * 0.5) * 0.16);
	}
	return heights;
}

function hash(x, z, seed) {
	let value = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
	value = Math.imul(value ^ (value >>> 13), 1274126177);
	return ((value ^ (value >>> 16)) >>> 0) / 4294967295 * 2 - 1;
}

function smoothstep(value) {
	return value * value * (3 - 2 * value);
}

function valueNoise(x, z, seed) {
	const x0 = Math.floor(x), z0 = Math.floor(z);
	const tx = smoothstep(x - x0), tz = smoothstep(z - z0);
	const top = hash(x0, z0, seed) * (1 - tx) + hash(x0 + 1, z0, seed) * tx;
	const bottom = hash(x0, z0 + 1, seed) * (1 - tx) + hash(x0 + 1, z0 + 1, seed) * tx;
	return top * (1 - tz) + bottom * tz;
}

function cellKey(x, z) {
	return `${x}:${z}`;
}

function insertSegment(index, segment) {
	const minX = Math.floor((Math.min(segment.ax, segment.bx) - ROUTE_INDEX_MARGIN) / CELL_SIZE);
	const maxX = Math.floor((Math.max(segment.ax, segment.bx) + ROUTE_INDEX_MARGIN) / CELL_SIZE);
	const minZ = Math.floor((Math.min(segment.az, segment.bz) - ROUTE_INDEX_MARGIN) / CELL_SIZE);
	const maxZ = Math.floor((Math.max(segment.az, segment.bz) + ROUTE_INDEX_MARGIN) / CELL_SIZE);
	for (let z = minZ; z <= maxZ; z++) {
		for (let x = minX; x <= maxX; x++) {
			const key = cellKey(x, z);
			const bucket = index.get(key) || [];
			bucket.push(segment);
			index.set(key, bucket);
		}
	}
}

export function createTerrainField(path, reliefAt = () => 1, stations = []) {
	const anchor = path.vertices[0];
	const longitudeScale = Math.cos(anchor.lat * Math.PI / 180) * METRES_PER_DEGREE;
	const routeIndex = new Map();
	const elevations = new Map();
	const railSamples = new Map();
	// Real DEM ({ heightAt(lat, lng), hasDataAt, size }) and the shared engineered route profile
	// ({ altitudeAt(distance) }) take precedence over coarse grids and procedural relief.
	let dem = null;
	let railProfile = null;
	const hasMeasurements = () => elevations.size > 0 || (dem?.size || 0) > 0;

	function toWorld(point) {
		return {
			x: wrapLongitude(point.lng - anchor.lng) * longitudeScale,
			z: -(point.lat - anchor.lat) * METRES_PER_DEGREE
		};
	}

	function fromWorld(x, z) {
		return {
			lng: wrapLongitude(anchor.lng + x / longitudeScale),
			lat: anchor.lat - z / METRES_PER_DEGREE
		};
	}

	for (let i = 0; i < path.vertices.length - 1; i++) {
		const start = toWorld(path.vertices[i]);
		const end = toWorld(path.vertices[i + 1]);
		const startDistance = path.cumulative[i];
		const endDistance = path.cumulative[i + 1];
		const length = endDistance - startDistance;
		const pieces = Math.max(1, Math.ceil(length / CELL_SIZE));
		for (let piece = 0; piece < pieces; piece++) {
			const from = piece / pieces, to = (piece + 1) / pieces;
			const segment = {
				ax: start.x + (end.x - start.x) * from,
				az: start.z + (end.z - start.z) * from,
				bx: start.x + (end.x - start.x) * to,
				bz: start.z + (end.z - start.z) * to,
				fromDistance: startDistance + length * from,
				toDistance: startDistance + length * to
			};
			insertSegment(routeIndex, segment);
		}
	}

	function nearestRouteAt(x, z) {
		const candidates = routeIndex.get(cellKey(Math.floor(x / CELL_SIZE), Math.floor(z / CELL_SIZE)));
		if (!candidates) return { routeOffset: Infinity, routeDistance: Infinity };
		let nearest = Infinity;
		let routeDistance = Infinity;
		for (const segment of candidates) {
			const dx = segment.bx - segment.ax;
			const dz = segment.bz - segment.az;
			const lengthSquared = dx * dx + dz * dz;
			const fraction = lengthSquared
				? Math.max(0, Math.min(1, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSquared))
				: 0;
			const distance = Math.hypot(x - segment.ax - dx * fraction, z - segment.az - dz * fraction);
			if (distance < nearest) {
				nearest = distance;
				routeDistance = segment.fromDistance + (segment.toDistance - segment.fromDistance) * fraction;
			}
		}
		return { routeOffset: nearest, routeDistance };
	}

	function sample(x, z) {
		const { routeOffset, routeDistance } = nearestRouteAt(x, z);
		const broad = valueNoise(x / 1450, z / 1450, 1);
		const rolling = valueNoise(x / 590, z / 590, 2);
		const local = valueNoise(x / 230, z / 230, 3);
		const detail = valueNoise(x / 82, z / 82, 4);
		const height = Math.max(0, Math.min(72, 24 + broad * 23 + rolling * 13 + local * 6 + detail * 2));
		const blend = smoothstep(Math.max(0, Math.min(1, (routeOffset - 18) / 222)));
		const variation = rolling * 0.5 + broad * 0.5;
		const rail = Number.isFinite(routeDistance) ? railHeightAt(routeDistance) : 0;
		const procedural = rail + height * reliefAt(routeDistance, x, z);
		const measured = hasMeasurements() ? measuredAt(fromWorld(x, z), procedural) : procedural;
		return { height: rail + (measured - rail) * blend, routeOffset, routeDistance, variation };
	}

	function measuredAt(point, fallback = 0) {
		const direct = dem ? dem.heightAt(point.lat, point.lng) : null;
		if (direct !== null) return direct;
		let total = 0, weights = 0, strongest = 0;
		for (const sampler of elevations.values()) {
			const weight = sampler.weight(point);
			if (weight <= 0) continue;
			const height = sampler(point);
			if (height === null) continue;
			total += height * weight;
			weights += weight;
			strongest = Math.max(strongest, weight);
		}
		if (!weights) return fallback;
		return fallback === null ? total / weights : total / weights * strongest + fallback * (1 - strongest);
	}

	function elevationAlong(distance) {
		const step = 100;
		const value = Math.max(0, Math.min(path.length, distance)) / step;
		const index = Math.floor(value);
		function knot(i) {
			if (!railSamples.has(i)) {
				const at = i * step;
				railSamples.set(i, (
					measuredAt(path.pointAt(at - step)) +
					measuredAt(path.pointAt(at)) * 2 +
					measuredAt(path.pointAt(at + step))
				) / 4);
			}
			return railSamples.get(i);
		}
		const a = knot(index - 1), b = knot(index), c = knot(index + 1), d = knot(index + 2);
		const t = value - index;
		return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
	}

	function surfaceAlong(distance) {
		return railProfile ? railProfile.altitudeAt(Math.max(0, Math.min(path.length, distance))) : elevationAlong(distance);
	}

	function railHeightAt(distance) {
		if (!railProfile && !hasMeasurements()) return 0;
		const height = surfaceAlong(distance);
		let low = 0, high = stations.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (stations[middle].platform.end < distance) low = middle + 1;
			else high = middle;
		}
		const previous = stations[low - 1], next = stations[low];
		const behind = previous ? distance - previous.platform.end : Infinity;
		const ahead = next ? Math.max(0, next.platform.start - distance) : Infinity;
		const gap = Math.min(behind, ahead);
		if (gap >= 180) return height;
		const weight = smoothstep(1 - gap / 180);
		return height + (surfaceAlong((behind < ahead ? previous : next).distance) - height) * weight;
	}

	return {
		anchor,
		toWorld,
		fromWorld,
		eastScaleAt: latitude => longitudeScale / (METRES_PER_DEGREE * Math.max(0.001, Math.cos(latitude * Math.PI / 180))),
		sample,
		railHeightAt,
		hasElevationAt: (point, minimumWeight = 0) => {
			if (dem?.hasDataAt(point.lat, point.lng)) return true;
			for (const sampler of elevations.values()) {
				const weight = sampler.weight(point);
				if (weight > 0 && weight >= minimumWeight && sampler(point) !== null) return true;
			}
			return false;
		},
		setDemSource(source) {
			dem = source || null;
			railSamples.clear();
		},
		// Only pass a profile measured along this same path (identical distances).
		setRailProfile(profile) {
			railProfile = profile && typeof profile.altitudeAt === 'function' ? profile : null;
		},
		get hasRailProfile() { return !!railProfile; },
		setElevationGrid(grid) {
			if (grid) {
				const key = `${grid.lat}:${grid.lng}`;
				elevations.delete(key);
				elevations.set(key, createElevationSampler(grid));
				if (elevations.size > 6) elevations.delete(elevations.keys().next().value);
			} else elevations.clear();
			railSamples.clear();
		},
		heightAtPoint(point) {
			const position = toWorld(point);
			return sample(position.x, position.z).height;
		}
	};
}

export function createElevationSampler(grid) {
	if (!grid || !Number.isInteger(grid.size) || grid.size < 2 || !Number.isFinite(grid.lat) ||
		!Number.isFinite(grid.lng) || !(grid.spacing > 0) || !(grid.longitudeSpacing > 0) ||
		!Array.isArray(grid.elevations) || grid.elevations.length !== grid.size ** 2 ||
		!grid.elevations.every(value => value === null || Number.isFinite(value))) throw new Error('Invalid elevation grid');
	const half = (grid.size - 1) / 2;
	const snap = value => Math.abs(value - Math.round(value)) < 1e-8 ? Math.round(value) : value;
	const coordinates = point => ({
		column: snap(wrapLongitude(point.lng - grid.lng) / grid.longitudeSpacing + half),
		row: snap((point.lat - grid.lat) / grid.spacing + half)
	});
	const sample = point => {
		const { column, row } = coordinates(point);
		if (column < 0 || row < 0 || column > grid.size - 1 || row > grid.size - 1) return null;
		const x = Math.min(grid.size - 2, Math.floor(column)), y = Math.min(grid.size - 2, Math.floor(row));
		const u = column - x, v = row - y;
		const offset = y * grid.size + x;
		const a = grid.elevations[offset], b = grid.elevations[offset + 1];
		const c = grid.elevations[offset + grid.size], d = grid.elevations[offset + grid.size + 1];
		if (a !== null && b !== null && c !== null && d !== null) {
			return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
		}
		const values = [a, b, c, d];
		const weights = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
		let total = 0, weight = 0;
		for (let i = 0; i < 4; i++) {
			if (values[i] === null) continue;
			total += values[i] * weights[i];
			weight += weights[i];
		}
		return weight ? total / weight : null;
	};
	sample.weight = point => {
		const { column, row } = coordinates(point);
		const margin = Math.min(column, row, grid.size - 1 - column, grid.size - 1 - row);
		return smoothstep(Math.max(0, Math.min(1, margin)));
	};
	return sample;
}
