import { readFileSync, writeFileSync } from 'node:fs';

const [input, output, southArg, westArg, northArg, eastArg] = process.argv.slice(2);
const [south, west, north, east] = [southArg, westArg, northArg, eastArg].map(Number);
if (!input || !output || ![south, west, north, east].every(Number.isFinite) || south >= north || west >= east) {
	throw new Error('Usage: node scripts/build-coastal-overlay.mjs overpass.json output.js south west north east');
}
const { elements } = JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
if (!Array.isArray(elements)) throw new Error('Expected Overpass coastline elements');
const rowsPerDegree = 10000;
const longitudeScale = 1000000;
const rowCount = Math.round((north - south) * rowsPerDegree);
const rows = [];
for (let row = 0; row < rowCount; row++) {
	const lat = south + (row + 0.5) / rowsPerDegree;
	const crossings = [];
	for (const { geometry } of elements) {
		if (!Array.isArray(geometry)) throw new Error('Coastline way is missing geometry');
		for (let i = 1; i < geometry.length; i++) {
			const a = geometry[i - 1], b = geometry[i];
			if ((a.lat <= lat && lat < b.lat) || (b.lat <= lat && lat < a.lat)) {
				const lng = a.lon + (lat - a.lat) * (b.lon - a.lon) / (b.lat - a.lat);
				if (lng > west && lng < east) crossings.push({ lng, waterAfter: b.lat > a.lat });
			}
		}
	}
	crossings.sort((a, b) => a.lng - b.lng);
	if (!crossings.length) throw new Error(`No coastline crosses overlay row ${row}; reduce or split the coverage`);
	let water = !crossings[0].waterAfter;
	const values = [Number(water)];
	for (const crossing of crossings) {
		if (crossing.waterAfter === water) throw new Error(`Incomplete or inconsistent coastline in row ${row}`);
		water = crossing.waterAfter;
		values.push(Math.round(crossing.lng * longitudeScale));
	}
	rows.push(values);
}
const overlay = { south, west, north, east, rowsPerDegree, longitudeScale, rows };
writeFileSync(output, `// Generated from OpenStreetMap coastline data; see README.md.\nexport default ${JSON.stringify(overlay)};\n`);
