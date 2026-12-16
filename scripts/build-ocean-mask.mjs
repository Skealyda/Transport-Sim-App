import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

// Natural Earth 1:10m ocean GeoJSON, v5.1.2 (public domain).
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node scripts/build-ocean-mask.mjs ne_10m_ocean.geojson ocean-mask.bin');
const rowsPerDegree = 250;
const longitudeScale = 10000;
const rows = Array.from({ length: 180 * rowsPerDegree }, () => []);
const source = JSON.parse(readFileSync(input, 'utf8'));
for (const { geometry } of source.features) {
	if (geometry.type !== 'MultiPolygon') throw new Error('Expected Natural Earth MultiPolygon geometry');
	for (const rings of geometry.coordinates) for (const ring of rings) {
		for (let i = 1; i < ring.length; i++) {
			let [x0, y0] = ring[i - 1], [x1, y1] = ring[i];
			if (y0 === y1) continue;
			if (y0 > y1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
			const start = Math.max(0, Math.ceil((y0 + 90) * rowsPerDegree - 0.5));
			const end = Math.min(rows.length, Math.ceil((y1 + 90) * rowsPerDegree - 0.5));
			for (let row = start; row < end; row++) {
				const t = ((row + 0.5) / rowsPerDegree - 90 - y0) / (y1 - y0);
				rows[row].push(Math.round((x0 + (x1 - x0) * t + 180) * longitudeScale));
			}
		}
	}
}
const data = [];
function append(value) {
	while (value >= 128) {
		data.push((value & 127) | 128);
		value >>>= 7;
	}
	data.push(value);
}
for (const row of rows) {
	row.sort((a, b) => a - b);
	if (row.length % 2 !== 0) throw new Error('Ocean scanline does not close');
	append(row.length);
	let previous = 0;
	for (const edge of row) { append(edge - previous); previous = edge; }
}
writeFileSync(output, gzipSync(Uint8Array.from(data), { level: 9 }));
