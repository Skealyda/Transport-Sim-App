const METRES_PER_DEGREE = 111195;
const CELL_SIZE = 320;
const ROUTE_INDEX_MARGIN = 180;
const wrapLongitude = value => ((value + 540) % 360) - 180;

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

export function createTerrainField(path, reliefAt = () => 1) {
	const anchor = path.vertices[0];
	const longitudeScale = Math.cos(anchor.lat * Math.PI / 180) * METRES_PER_DEGREE;
	const routeIndex = new Map();
	let elevation = null;
	let reference = null;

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
		if (!elevation || !Number.isFinite(reference)) {
			return { height: height * blend * reliefAt(routeDistance, x, z), routeOffset, routeDistance, variation };
		}
		const point = fromWorld(x, z);
		const pointElevation = elevation(point);
		const measured = Number.isFinite(pointElevation) ? (pointElevation - reference) * blend : null;
		const weight = measured === null ? 0 : elevation.weight(point);
		const procedural = weight < 1 ? height * blend * reliefAt(routeDistance, x, z) : 0;
		return { height: procedural * (1 - weight) + (measured ?? 0) * weight,
			routeOffset, routeDistance, variation };
	}

	return {
		anchor,
		toWorld,
		fromWorld,
		sample,
		setElevationGrid(grid, point) {
			elevation = grid ? createElevationSampler(grid) : null;
			reference = elevation?.(point || { lat: grid.lat, lng: grid.lng }) ?? null;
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
		!grid.elevations.every(Number.isFinite)) throw new Error('Invalid elevation grid');
	const half = (grid.size - 1) / 2;
	const coordinates = point => ({
		column: (point.lng - grid.lng) / grid.longitudeSpacing + half,
		row: (point.lat - grid.lat) / grid.spacing + half
	});
	const sample = point => {
		const { column, row } = coordinates(point);
		if (column < 0 || row < 0 || column > grid.size - 1 || row > grid.size - 1) return null;
		const x = Math.min(grid.size - 2, Math.floor(column)), y = Math.min(grid.size - 2, Math.floor(row));
		const u = column - x, v = row - y;
		const at = (dx, dy) => grid.elevations[(y + dy) * grid.size + x + dx];
		return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) +
			(at(0, 1) * (1 - u) + at(1, 1) * u) * v;
	};
	sample.weight = point => {
		const { column, row } = coordinates(point);
		const margin = Math.min(column, row, grid.size - 1 - column, grid.size - 1 - row);
		return smoothstep(Math.max(0, Math.min(1, margin)));
	};
	return sample;
}
