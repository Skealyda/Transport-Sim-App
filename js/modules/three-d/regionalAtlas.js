// Offline regional atlas for the Indian subcontinent (see assets/regional-atlas-v1.LICENSE.md).
// Binary layout (little-endian, gzip-compressed on disk), built by scripts/build-regional-atlas.mjs:
//   0  'RATL' magic            4  u16 version            6  u16 header bytes
//   8  i32 west/east/south/north in micro-degrees      24  u16 zone cols, zone rows
//  28  u16 cover cols, cover rows                      32  u8 zone count, u8 cover class count, u16 reserved
//  then: zone plane (u8 per cell, 0 = none, else REGIONAL_ZONES index + 1),
//        cover plane (u8 LAND_COVER index), attribute plane
//        (bits 0-2 elevation band, bits 3-4 settlement, bit 5 near water, bit 6 coastal).
// Every plane is row-major with row 0 at the north edge and column 0 at the west edge.

export const ATLAS_BOUNDS = Object.freeze({ west: 60, east: 98, south: 5, north: 38 });
export const REGIONAL_ZONES = Object.freeze(['thar', 'gangetic', 'deccan', 'ghats', 'foothill', 'alpine', 'northeast', 'coastal', 'delta']);
export const LAND_COVER = Object.freeze(['none', 'tree', 'shrub', 'grass', 'crop', 'built', 'bare', 'snow', 'water', 'wetland', 'mangrove', 'moss']);

const MAGIC = 0x4c544152; // 'RATL' read as little-endian u32
const VERSION = 1;
const HEADER_BYTES = 36;
const MICRO = 1e6;
const zoneScratch = new Float64Array(REGIONAL_ZONES.length + 1);

export function decodeRegionalAtlas(input) {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (bytes.length < HEADER_BYTES) throw new Error('Regional atlas is truncated');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(0, true) !== MAGIC) throw new Error('Invalid regional atlas magic');
	const version = view.getUint16(4, true);
	if (version !== VERSION) throw new Error(`Unsupported regional atlas version ${version}`);
	const headerBytes = view.getUint16(6, true);
	const west = view.getInt32(8, true) / MICRO, east = view.getInt32(12, true) / MICRO;
	const south = view.getInt32(16, true) / MICRO, north = view.getInt32(20, true) / MICRO;
	const zoneCols = view.getUint16(24, true), zoneRows = view.getUint16(26, true);
	const coverCols = view.getUint16(28, true), coverRows = view.getUint16(30, true);
	if (view.getUint8(32) !== REGIONAL_ZONES.length || view.getUint8(33) !== LAND_COVER.length)
		throw new Error('Regional atlas class tables do not match this build');
	if (headerBytes < HEADER_BYTES || !(east > west) || !(north > south) || !zoneCols || !zoneRows || !coverCols || !coverRows)
		throw new Error('Invalid regional atlas header');
	const zoneCells = zoneCols * zoneRows, coverCells = coverCols * coverRows;
	if (bytes.length !== headerBytes + zoneCells + 2 * coverCells) throw new Error('Regional atlas size mismatch');
	const zones = bytes.subarray(headerBytes, headerBytes + zoneCells);
	const cover = bytes.subarray(headerBytes + zoneCells, headerBytes + zoneCells + coverCells);
	const attributes = bytes.subarray(headerBytes + zoneCells + coverCells);
	for (let i = 0; i < zoneCells; i++) if (zones[i] > REGIONAL_ZONES.length) throw new Error('Invalid regional atlas zone');
	for (let i = 0; i < coverCells; i++) if (cover[i] >= LAND_COVER.length || (attributes[i] & 7) > 4) throw new Error('Invalid regional atlas cell');

	const zoneColScale = zoneCols / (east - west), zoneRowScale = zoneRows / (north - south);
	const coverColScale = coverCols / (east - west), coverRowScale = coverRows / (north - south);
	const inside = (lat, lng) => lat >= south && lat <= north && lng >= west && lng <= east;
	const clampIndex = (value, size) => value < 0 ? 0 : value >= size ? size - 1 : value;

	return Object.freeze({
		version,
		bounds: Object.freeze({ west, east, south, north }),
		zoneCols, zoneRows, coverCols, coverRows,
		zoneCellDegrees: (east - west) / zoneCols,
		coverCellDegrees: (east - west) / coverCols,
		inside,
		sample(lat, lng) {
			if (!inside(lat, lng)) return null;
			const zone = zones[clampIndex(Math.floor((north - lat) * zoneRowScale), zoneRows) * zoneCols +
				clampIndex(Math.floor((lng - west) * zoneColScale), zoneCols)];
			const index = clampIndex(Math.floor((north - lat) * coverRowScale), coverRows) * coverCols +
				clampIndex(Math.floor((lng - west) * coverColScale), coverCols);
			const attribute = attributes[index];
			return {
				zone: zone ? REGIONAL_ZONES[zone - 1] : null,
				cover: LAND_COVER[cover[index]],
				elevationBand: attribute & 7,
				settlement: (attribute >> 3) & 3,
				nearWater: (attribute & 32) !== 0,
				coastal: (attribute & 64) !== 0
			};
		},
		zoneWeights(lat, lng) {
			if (!inside(lat, lng)) return [];
			const x = (lng - west) * zoneColScale - 0.5, y = (north - lat) * zoneRowScale - 0.5;
			const col = Math.floor(x), row = Math.floor(y);
			const tx = x - col, ty = y - row;
			const left = clampIndex(col, zoneCols), right = clampIndex(col + 1, zoneCols);
			const top = clampIndex(row, zoneRows) * zoneCols, bottom = clampIndex(row + 1, zoneRows) * zoneCols;
			zoneScratch.fill(0);
			zoneScratch[zones[top + left]] += (1 - tx) * (1 - ty);
			zoneScratch[zones[top + right]] += tx * (1 - ty);
			zoneScratch[zones[bottom + left]] += (1 - tx) * ty;
			zoneScratch[zones[bottom + right]] += tx * ty;
			let total = 0;
			for (let zone = 1; zone < zoneScratch.length; zone++) total += zoneScratch[zone];
			const weights = [];
			if (!(total > 0)) return weights;
			for (let zone = 1; zone < zoneScratch.length; zone++)
				if (zoneScratch[zone] > 0) weights.push({ zone: REGIONAL_ZONES[zone - 1], weight: zoneScratch[zone] / total });
			return weights.sort((a, b) => b.weight - a.weight);
		}
	});
}

let atlas = null;
let atlasRequest = null;

async function fetchAtlas(fetchImpl) {
	const response = await fetchImpl(new URL('../../../assets/regional-atlas-v1.bin', import.meta.url));
	if (!response?.ok) throw new Error(`Regional atlas HTTP ${response?.status}`);
	let bytes = new Uint8Array(await response.arrayBuffer());
	// A host that serves the file with Content-Encoding: gzip hands back the inflated payload already.
	if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
		const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
		bytes = new Uint8Array(await new Response(stream).arrayBuffer());
	}
	return decodeRegionalAtlas(bytes);
}

export async function loadRegionalAtlas({ fetchImpl = globalThis.fetch } = {}) {
	if (atlas) return atlas;
	atlasRequest ||= (async () => {
		try {
			atlas = await fetchAtlas(fetchImpl);
			return atlas;
		} catch {
			atlasRequest = null;
			return null;
		}
	})();
	return atlasRequest;
}

export function getRegionalAtlas() {
	return atlas;
}
