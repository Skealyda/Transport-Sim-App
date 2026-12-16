import pambanCoast from './pambanCoastData.js';

const ROWS_PER_DEGREE = 250;
const LONGITUDE_SCALE = 10000;
const ROW_COUNT = 180 * ROWS_PER_DEGREE;

export function decodeOceanMask(bytes) {
	let cursor = 0;
	function read() {
		let value = 0;
		for (let shift = 0; shift < 28 && cursor < bytes.length; shift += 7) {
			const byte = bytes[cursor++];
			value |= (byte & 127) << shift;
			if (byte < 128) return value;
		}
		throw new Error('Invalid ocean mask data');
	}
	const rows = Array.from({ length: ROW_COUNT }, () => {
		const count = read();
		if (count % 2 || count > 10000) throw new Error('Invalid ocean mask scanline');
		const edges = new Int32Array(count);
		let x = 0;
		for (let i = 0; i < count; i++) edges[i] = x += read();
		return edges;
	});
	if (cursor !== bytes.length) throw new Error('Unexpected trailing ocean mask data');
	return (lat, lng) => {
		if (lat >= pambanCoast.south && lat < pambanCoast.north &&
			lng >= pambanCoast.west && lng < pambanCoast.east) {
			const row = pambanCoast.rows[Math.floor((lat - pambanCoast.south) * pambanCoast.rowsPerDegree)];
			const x = lng * pambanCoast.longitudeScale;
			let low = 1, high = row.length;
			while (low < high) {
				const middle = (low + high) >>> 1;
				if (row[middle] <= x) low = middle + 1;
				else high = middle;
			}
			return Boolean(row[0] ^ ((low - 1) & 1));
		}
		const edges = rows[Math.floor((lat + 90) * ROWS_PER_DEGREE)];
		if (!edges) return false;
		const x = (((lng + 180) % 360 + 360) % 360) * LONGITUDE_SCALE;
		let low = 0, high = edges.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (edges[middle] <= x) low = middle + 1;
			else high = middle;
		}
		return low % 2 !== 0;
	};
}

let maskRequest;
export function loadOceanMask() {
	maskRequest ||= (async () => {
		const response = await fetch(new URL('../../../assets/ocean-mask.bin', import.meta.url));
		if (!response.ok || !response.body) throw new Error(`Ocean coastline HTTP ${response.status}`);
		const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
		return decodeOceanMask(new Uint8Array(await new Response(stream).arrayBuffer()));
	})().catch(error => {
		maskRequest = null;
		throw error;
	});
	return maskRequest;
}

export function findOceanSpans(path, isOcean) {
	const spans = [];
	let previous = 0;
	let start = wetAt(0) ? 0 : null;
	function wetAt(distance) {
		const point = path.pointAt(distance);
		return isOcean(point.lat, point.lng);
	}
	const steps = Math.ceil(path.length / 45);
	for (let i = 1; i <= steps; i++) {
		const distance = path.length * i / steps;
		const wet = wetAt(distance);
		if (wet !== (start !== null)) {
			let low = previous, high = distance;
			for (let j = 0; j < 8; j++) {
				const middle = (low + high) / 2;
				if (wetAt(middle) === wet) high = middle;
				else low = middle;
			}
			if (wet) start = (low + high) / 2;
			else {
				spans.push({ start, end: (low + high) / 2 });
				start = null;
			}
		}
		previous = distance;
	}
	if (start !== null) spans.push({ start, end: path.length });
	return spans;
}
