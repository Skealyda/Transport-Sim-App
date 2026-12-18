// Builds assets/regional-atlas-v1.bin, the offline regional atlas used by js/modules/three-d/regionalAtlas.js.
// Raw sources are downloaded once into .cache/regional-atlas/ (gitignored) and never committed.
// Usage: node scripts/build-regional-atlas.mjs [--offline] [--concurrency=6]
// Provenance, licences and the full class mapping are documented in assets/regional-atlas-v1.LICENSE.md.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import AdmZip from 'adm-zip';
import { fromUrl } from 'geotiff';
import { PNG } from 'pngjs';
import * as shapefile from 'shapefile';
import { decodeOceanMask } from '../js/modules/three-d/oceanMask.js';
import { ATLAS_BOUNDS, LAND_COVER, REGIONAL_ZONES, decodeRegionalAtlas } from '../js/modules/three-d/regionalAtlas.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE = join(ROOT, '.cache', 'regional-atlas');
const OUTPUT = join(ROOT, 'assets', 'regional-atlas-v1.bin');
const OFFLINE = process.argv.includes('--offline');
const CONCURRENCY = Number(process.argv.find(arg => arg.startsWith('--concurrency='))?.split('=')[1]) || 6;

const SOURCES = {
	ecoregions: 'https://storage.googleapis.com/teow2016/Ecoregions2017.zip',
	worldCoverGrid: 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/esa_worldcover_grid.geojson',
	worldCoverTile: tile => `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${tile}_Map.tif`,
	terrarium: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
	places: 'https://naciscdn.org/naturalearth/10m/cultural/ne_10m_populated_places_simple.zip',
	oceanMask: join(ROOT, 'assets', 'ocean-mask.bin')
};

// Format v1 (see regionalAtlas.js for the byte layout).
const VERSION = 1;
const HEADER_BYTES = 36;
const { west: WEST, east: EAST, south: SOUTH, north: NORTH } = ATLAS_BOUNDS;
const ZONE_PER_DEG = 20; // 0.05 degree zone cells
const COVER_PER_DEG = 40; // 0.025 degree cover cells
const SUB_PER_DEG = 80; // 0.0125 degree analysis sub-cells for water/sea proximity (not stored)
const ZONE_COLS = (EAST - WEST) * ZONE_PER_DEG, ZONE_ROWS = (NORTH - SOUTH) * ZONE_PER_DEG;
const COVER_COLS = (EAST - WEST) * COVER_PER_DEG, COVER_ROWS = (NORTH - SOUTH) * COVER_PER_DEG;
const SUB_COLS = (EAST - WEST) * SUB_PER_DEG, SUB_ROWS = (NORTH - SOUTH) * SUB_PER_DEG;
const COVER_CELLS = COVER_COLS * COVER_ROWS, ZONE_CELLS = ZONE_COLS * ZONE_ROWS, SUB_CELLS = SUB_COLS * SUB_ROWS;

// ESA WorldCover COG overview level 5 is 1125 px per 3 degree tile (~0.00267 deg, ~290 m): the overview
// closest to the 0.025 deg cover cell that still gives ~88 majority samples per cover cell.
const WORLD_COVER_LEVEL = 5;
const WORLD_COVER_SIZE = 1125;
const WC_PX_PER_DEG = WORLD_COVER_SIZE / 3;
const TERRARIUM_ZOOM = 7;
const OCEAN_SAMPLES = 3; // per sub-cell axis

const COVER = Object.fromEntries(LAND_COVER.map((id, index) => [id, index]));
const ZONE = Object.fromEntries(REGIONAL_ZONES.map((id, index) => [id, index + 1]));
const WORLD_COVER_CLASSES = {
	10: COVER.tree, 20: COVER.shrub, 30: COVER.grass, 40: COVER.crop, 50: COVER.built, 60: COVER.bare,
	70: COVER.snow, 80: COVER.water, 90: COVER.wetland, 95: COVER.mangrove, 100: COVER.moss
};

// RESOLVE Ecoregions 2017 ECO_NAME -> regional zone. "himalaya" ecoregions get the elevation rules below;
// "plateau" marks cold high deserts/steppes that stay alpine down to PLATEAU_ALPINE_M.
const ECOREGION_ZONES = {
	// Arid west: Thar and the surrounding deserts, xeric woodlands and salt flats.
	'Thar desert': 'thar',
	'Aravalli west thorn scrub forests': 'thar', // "Northwestern thorn scrub forests" in WWF 2001
	'Indus Valley desert': 'thar',
	'Baluchistan xeric woodlands': 'thar',
	'Rann of Kutch seasonal salt marsh': 'thar',
	'Registan-North Pakistan sandy desert': 'thar',
	'South Iran Nubo-Sindian desert and semi-desert': 'thar',
	'Central Persian desert basins': 'thar',
	'Kuh Rud and Eastern Iran montane woodlands': 'thar',
	'Afghan Mountains semi-desert': 'thar',
	'Central Afghan Mountains xeric woodlands': 'thar',
	'Paropamisus xeric woodlands': 'thar',
	'Badghyz and Karabil semi-desert': 'thar',
	'Central Asian southern desert': 'thar',
	'Central Asian riparian woodlands': 'thar',
	'Taklimakan desert': 'thar',
	'Tarim Basin deciduous forests and steppe': 'thar',
	'Qaidam Basin semi-desert': 'thar',
	'Alashan Plateau semi-desert': 'thar',
	// Indo-Gangetic plains.
	'Upper Gangetic Plains moist deciduous forests': 'gangetic',
	'Lower Gangetic Plains moist deciduous forests': 'gangetic',
	'Terai-Duar savanna and grasslands': 'gangetic',
	// Peninsular plateau and its dry/moist deciduous forests.
	'Deccan thorn scrub forests': 'deccan',
	'Central Deccan Plateau dry deciduous forests': 'deccan',
	'South Deccan Plateau dry deciduous forests': 'deccan',
	'North Deccan dry deciduous forests': 'deccan', // "Northern dry deciduous forests" in WWF 2001
	'East Deccan moist deciduous forests': 'deccan', // includes the former "Eastern highlands moist deciduous forests"
	'East Deccan dry-evergreen forests': 'deccan',
	'Narmada Valley dry deciduous forests': 'deccan',
	'Khathiar-Gir dry deciduous forests': 'deccan',
	'Chhota-Nagpur dry deciduous forests': 'deccan',
	'Orissa semi-evergreen forests': 'deccan',
	'Sri Lanka dry-zone dry evergreen forests': 'deccan',
	// Western Ghats, Sri Lankan wet zone and other tropical evergreen rain forests.
	'Malabar Coast moist forests': 'ghats',
	'North Western Ghats moist deciduous forests': 'ghats',
	'North Western Ghats montane rain forests': 'ghats',
	'South Western Ghats moist deciduous forests': 'ghats',
	'South Western Ghats montane rain forests': 'ghats',
	'Sri Lanka lowland rain forests': 'ghats',
	'Sri Lanka montane rain forests': 'ghats',
	'Andaman Islands rain forests': 'ghats',
	'Nicobar Islands rain forests': 'ghats',
	'Sumatran lowland rain forests': 'ghats',
	'Sumatran montane rain forests': 'ghats',
	'Sumatran tropical pine forests': 'ghats',
	'Sumatran freshwater swamp forests': 'ghats',
	// Himalayan and other mountain forests.
	'Himalayan subtropical pine forests': 'foothill',
	'Himalayan subtropical broadleaf forests': 'foothill',
	'Western Himalayan broadleaf forests': 'foothill',
	'Western Himalayan subalpine conifer forests': 'foothill',
	'Eastern Himalayan broadleaf forests': 'foothill',
	'Eastern Himalayan subalpine conifer forests': 'foothill',
	'Northeast Himalayan subalpine conifer forests': 'foothill',
	'East Afghan montane conifer forests': 'foothill',
	'Gissaro-Alai open woodlands': 'foothill',
	'Kopet Dag woodlands and forest steppe': 'foothill',
	'Hengduan Mountains subalpine conifer forests': 'foothill',
	'Nujiang Langcang Gorge alpine conifer and mixed forests': 'foothill',
	'Northern Triangle temperate forests': 'foothill',
	// High mountains, plateaus and glaciers.
	'Western Himalayan alpine shrub and meadows': 'alpine',
	'Eastern Himalayan alpine shrub and meadows': 'alpine',
	'Northwestern Himalayan alpine shrub and meadows': 'alpine',
	'Karakoram-West Tibetan Plateau alpine steppe': 'alpine',
	'Central Tibetan Plateau alpine steppe': 'alpine',
	'Tibetan Plateau alpine shrublands and meadows': 'alpine',
	'North Tibetan Plateau-Kunlun Mountains alpine desert': 'alpine',
	'Southeast Tibet shrublands and meadows': 'alpine',
	'Yarlung Zanbo arid steppe': 'alpine',
	'Pamir alpine desert and tundra': 'alpine',
	'Hindu Kush alpine meadow': 'alpine',
	'Ghorat-Hazarajat alpine meadow': 'alpine',
	'Sulaiman Range alpine meadows': 'alpine',
	'Alai-Western Tian Shan steppe': 'alpine',
	'Qilian Mountains subalpine meadows': 'alpine',
	'Rock and Ice': 'alpine',
	// North-east India, Myanmar and the Indochina margin.
	'Brahmaputra Valley semi-evergreen forests': 'northeast',
	'Meghalaya subtropical forests': 'northeast',
	'Mizoram-Manipur-Kachin rain forests': 'northeast',
	'Northeast India-Myanmar pine forests': 'northeast',
	'Chin Hills-Arakan Yoma montane forests': 'northeast',
	'Myanmar coastal rain forests': 'northeast',
	'Irrawaddy dry forests': 'northeast',
	'Irrawaddy moist deciduous forests': 'northeast',
	'Kayah-Karen montane rain forests': 'northeast',
	'Northern Triangle subtropical forests': 'northeast',
	'Northern Indochina subtropical forests': 'northeast',
	'South China-Vietnam subtropical evergreen forests': 'northeast',
	'Tenasserim-South Thailand semi-evergreen rain forests': 'northeast',
	// River deltas and mangroves.
	'Sundarbans mangroves': 'delta',
	'Sundarbans freshwater swamp forests': 'delta',
	'Godavari-Krishna mangroves': 'delta',
	'Indus River Delta-Arabian Sea mangroves': 'delta',
	'Myanmar Coast mangroves': 'delta',
	'Sunda Shelf mangroves': 'delta',
	'Irrawaddy freshwater swamp forests': 'delta', // the Irrawaddy delta, analogous to the Sundarbans swamp forests
	// Coral atolls.
	'Maldives-Lakshadweep-Chagos Archipelago tropical moist forests': 'coastal'
};
const HIMALAYAN_ECOREGIONS = new Set([
	'Himalayan subtropical pine forests', 'Himalayan subtropical broadleaf forests',
	'Western Himalayan broadleaf forests', 'Western Himalayan subalpine conifer forests',
	'Eastern Himalayan broadleaf forests', 'Eastern Himalayan subalpine conifer forests',
	'Northeast Himalayan subalpine conifer forests', 'Hengduan Mountains subalpine conifer forests',
	'Nujiang Langcang Gorge alpine conifer and mixed forests',
	'Western Himalayan alpine shrub and meadows', 'Eastern Himalayan alpine shrub and meadows',
	'Northwestern Himalayan alpine shrub and meadows', 'Karakoram-West Tibetan Plateau alpine steppe',
	'Central Tibetan Plateau alpine steppe', 'Tibetan Plateau alpine shrublands and meadows',
	'North Tibetan Plateau-Kunlun Mountains alpine desert', 'Southeast Tibet shrublands and meadows',
	'Yarlung Zanbo arid steppe', 'Rock and Ice'
]);
const PLATEAU_ECOREGIONS = new Set([
	'Karakoram-West Tibetan Plateau alpine steppe', 'Central Tibetan Plateau alpine steppe',
	'Tibetan Plateau alpine shrublands and meadows', 'North Tibetan Plateau-Kunlun Mountains alpine desert',
	'Yarlung Zanbo arid steppe', 'Rock and Ice'
]);
const ALPINE_M = 3500; // any ecoregion
const PLATEAU_ALPINE_M = 2500; // cold plateau deserts (Ladakh, Tibet)
const FOOTHILL_M = 500; // Himalayan ecoregions between this and alpine become foothill
const COASTAL_KM = 15;
const COASTAL_MAX_LAT = 23.5;
const MANGROVE_DELTA_SHARE = 0.25;
const ELEVATION_BANDS_M = [300, 1000, 2500, 4000];

function log(...args) { console.log(`[atlas ${(performance.now() / 1000).toFixed(1)}s]`, ...args); }
const sha256 = data => createHash('sha256').update(data).digest('hex');

async function download(url, path) {
	if (existsSync(path)) return readFileSync(path);
	if (OFFLINE) throw new Error(`Missing cached source ${path} (--offline)`);
	mkdirSync(dirname(path), { recursive: true });
	for (let attempt = 1; ; attempt++) {
		try {
			const response = await fetch(url);
			if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
			const data = Buffer.from(await response.arrayBuffer());
			writeFileSync(`${path}.part`, data);
			renameSync(`${path}.part`, path);
			return data;
		} catch (error) {
			if (attempt >= 4) throw error;
			await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
		}
	}
}

async function pool(items, worker) {
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
		while (next < items.length) {
			const index = next++;
			await worker(items[index], index);
		}
	}));
}

function zipEntry(zip, suffix) {
	const entry = zip.getEntries().find(item => item.entryName.endsWith(suffix));
	if (!entry) throw new Error(`Missing ${suffix} in archive`);
	return entry.getData();
}

// ---------------------------------------------------------------------------------------------
// ESA WorldCover: per cover-cell class histograms and per sub-cell water counts.
async function loadWorldCoverTile(tile) {
	const path = join(CACHE, 'worldcover', `${tile}_L${WORLD_COVER_LEVEL}.u8.gz`);
	if (existsSync(path)) return gunzipSync(readFileSync(path));
	if (OFFLINE) throw new Error(`Missing cached WorldCover tile ${tile} (--offline)`);
	for (let attempt = 1; ; attempt++) {
		try {
			const tiff = await fromUrl(SOURCES.worldCoverTile(tile));
			const image = await tiff.getImage(WORLD_COVER_LEVEL);
			if (image.getWidth() !== WORLD_COVER_SIZE || image.getHeight() !== WORLD_COVER_SIZE)
				throw new Error(`Unexpected WorldCover overview size for ${tile}`);
			const [band] = await image.readRasters();
			const raster = Buffer.from(band.buffer, band.byteOffset, band.byteLength);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(`${path}.part`, gzipSync(raster, { level: 6 }));
			renameSync(`${path}.part`, path);
			return raster;
		} catch (error) {
			if (attempt >= 4) throw error;
			await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
		}
	}
}

async function accumulateWorldCover() {
	const grid = JSON.parse((await download(SOURCES.worldCoverGrid, join(CACHE, 'esa_worldcover_grid.geojson'))).toString('utf8'));
	const tiles = grid.features.map(feature => feature.properties.ll_tile).filter(tile => {
		const lat = (tile[0] === 'S' ? -1 : 1) * Number(tile.slice(1, 3));
		const lon = (tile[3] === 'W' ? -1 : 1) * Number(tile.slice(4, 7));
		return lat + 3 > SOUTH && lat < NORTH && lon + 3 > WEST && lon < EAST;
	}).sort();
	log(`WorldCover: ${tiles.length} tiles intersect the atlas`);
	const counts = new Uint8Array(COVER_CELLS * LAND_COVER.length);
	const subValid = new Uint8Array(SUB_CELLS);
	const subWater = new Uint8Array(SUB_CELLS);
	const span = (NORTH - SOUTH) * WC_PX_PER_DEG, width = (EAST - WEST) * WC_PX_PER_DEG;
	const coverCol = new Int32Array(WORLD_COVER_SIZE), subCol = new Int32Array(WORLD_COVER_SIZE);
	// Pure counting, so the result never depends on download order.
	function accumulate(tile, raster) {
		const lat0 = Number(tile.slice(1, 3)), lon0 = Number(tile.slice(4, 7));
		const colBase = (lon0 - WEST) * WC_PX_PER_DEG, rowBase = (NORTH - (lat0 + 3)) * WC_PX_PER_DEG;
		for (let i = 0; i < WORLD_COVER_SIZE; i++) {
			const gc = colBase + i;
			// Pixel centre (gc + 0.5) / WC_PX_PER_DEG, in exact integer arithmetic.
			coverCol[i] = gc < 0 || gc >= width ? -1 : Math.floor((2 * gc + 1) * COVER_PER_DEG / (2 * WC_PX_PER_DEG));
			subCol[i] = gc < 0 || gc >= width ? -1 : Math.floor((2 * gc + 1) * SUB_PER_DEG / (2 * WC_PX_PER_DEG));
		}
		for (let j = 0; j < WORLD_COVER_SIZE; j++) {
			const gr = rowBase + j;
			if (gr < 0 || gr >= span) continue;
			const coverRow = Math.floor((2 * gr + 1) * COVER_PER_DEG / (2 * WC_PX_PER_DEG)) * COVER_COLS;
			const subRow = Math.floor((2 * gr + 1) * SUB_PER_DEG / (2 * WC_PX_PER_DEG)) * SUB_COLS;
			for (let i = 0; i < WORLD_COVER_SIZE; i++) {
				if (coverCol[i] < 0) continue;
				const cls = WORLD_COVER_CLASSES[raster[j * WORLD_COVER_SIZE + i]];
				if (!cls) continue;
				counts[(coverRow + coverCol[i]) * LAND_COVER.length + cls]++;
				const sub = subRow + subCol[i];
				subValid[sub]++;
				if (cls === COVER.water) subWater[sub]++;
			}
		}
	}
	let loaded = 0;
	await pool(tiles, async tile => {
		accumulate(tile, await loadWorldCoverTile(tile));
		if (++loaded % 20 === 0) log(`WorldCover: ${loaded}/${tiles.length} tiles`);
	});
	return { counts, subValid, subWater, tiles };
}

// ---------------------------------------------------------------------------------------------
// Natural Earth ocean (via the committed assets/ocean-mask.bin): sea samples per sub-cell.
function sampleSea() {
	const isOcean = decodeOceanMask(gunzipSync(readFileSync(SOURCES.oceanMask)));
	const sea = new Uint8Array(SUB_CELLS);
	const step = 1 / (SUB_PER_DEG * OCEAN_SAMPLES);
	for (let row = 0; row < SUB_ROWS; row++) {
		for (let a = 0; a < OCEAN_SAMPLES; a++) {
			const lat = NORTH - (row * OCEAN_SAMPLES + a + 0.5) * step;
			for (let col = 0; col < SUB_COLS; col++) {
				let wet = 0;
				for (let b = 0; b < OCEAN_SAMPLES; b++) if (isOcean(lat, WEST + (col * OCEAN_SAMPLES + b + 0.5) * step)) wet++;
				sea[row * SUB_COLS + col] += wet;
			}
		}
	}
	return sea;
}

// ---------------------------------------------------------------------------------------------
// AWS Terrain Tiles (Terrarium): mean elevation per cover cell from 3x3 bilinear samples.
async function elevationPerCoverCell() {
	const scale = 2 ** TERRARIUM_ZOOM;
	const tileX = lng => (lng + 180) / 360 * scale;
	const tileY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * scale;
	const x0 = Math.floor(tileX(WEST)), x1 = Math.floor(tileX(EAST));
	const y0 = Math.floor(tileY(NORTH)), y1 = Math.floor(tileY(SOUTH));
	const columns = x1 - x0 + 1, rows = y1 - y0 + 1;
	const width = columns * 256, height = rows * 256;
	const mosaic = new Float32Array(width * height);
	const jobs = [];
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push([x, y]);
	log(`Terrarium: ${jobs.length} z${TERRARIUM_ZOOM} tiles`);
	await pool(jobs, async ([x, y]) => {
		const data = await download(SOURCES.terrarium(TERRARIUM_ZOOM, x, y), join(CACHE, 'terrarium', `${TERRARIUM_ZOOM}`, `${x}`, `${y}.png`));
		const png = PNG.sync.read(data);
		if (png.width !== 256 || png.height !== 256) throw new Error(`Unexpected Terrarium tile size ${x}/${y}`);
		const ox = (x - x0) * 256, oy = (y - y0) * 256;
		for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
			const p = (j * 256 + i) * 4;
			mosaic[(oy + j) * width + ox + i] = png.data[p] * 256 + png.data[p + 1] + png.data[p + 2] / 256 - 32768;
		}
	});
	const sample = (lat, lng) => {
		const px = Math.min(width - 1, Math.max(0, (tileX(lng) - x0) * 256 - 0.5));
		const py = Math.min(height - 1, Math.max(0, (tileY(lat) - y0) * 256 - 0.5));
		const ix = Math.min(width - 2, Math.floor(px)), iy = Math.min(height - 2, Math.floor(py));
		const fx = px - ix, fy = py - iy;
		const i = iy * width + ix;
		return (mosaic[i] * (1 - fx) + mosaic[i + 1] * fx) * (1 - fy) + (mosaic[i + width] * (1 - fx) + mosaic[i + width + 1] * fx) * fy;
	};
	const elevation = new Float32Array(COVER_CELLS);
	const cell = 1 / COVER_PER_DEG;
	for (let row = 0; row < COVER_ROWS; row++) for (let col = 0; col < COVER_COLS; col++) {
		let sum = 0;
		for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++)
			sum += sample(NORTH - (row + (a + 0.5) / 3) * cell, WEST + (col + (b + 0.5) / 3) * cell);
		elevation[row * COVER_COLS + col] = sum / 9;
	}
	return elevation;
}

// ---------------------------------------------------------------------------------------------
// RESOLVE Ecoregions 2017: ecoregion index at every cover-cell centre (even-odd scanline fill).
async function rasterizeEcoregions() {
	const zip = new AdmZip(await download(SOURCES.ecoregions, join(CACHE, 'Ecoregions2017.zip')));
	const source = await shapefile.open(zipEntry(zip, '.shp'), zipEntry(zip, '.dbf'));
	const features = [];
	for (let result = await source.read(); !result.done; result = await source.read()) {
		const { geometry, properties } = result.value;
		if (!geometry) continue;
		const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const polygon of polygons) for (const ring of polygon) for (const [x, y] of ring) {
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
		if (maxX < WEST || minX > EAST || maxY < SOUTH || minY > NORTH) continue;
		features.push({ name: properties.ECO_NAME, polygons });
	}
	const names = [...new Set(features.map(feature => feature.name))].sort();
	if (names.length > 255) throw new Error('Too many ecoregions for a u8 grid');
	const ecoregion = new Uint8Array(COVER_CELLS);
	const cell = 1 / COVER_PER_DEG;
	for (const feature of features) {
		const id = names.indexOf(feature.name) + 1;
		const crossings = Array.from({ length: COVER_ROWS }, () => []);
		for (const polygon of feature.polygons) for (const ring of polygon) {
			for (let i = 1; i < ring.length; i++) {
				const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
				if (ay === by) continue;
				const yMin = Math.min(ay, by), yMax = Math.max(ay, by);
				// Rows whose centre latitude lies in [yMin, yMax).
				const start = Math.max(0, Math.floor((NORTH - yMax) * COVER_PER_DEG - 0.5) + 1);
				const end = Math.min(COVER_ROWS - 1, Math.floor((NORTH - yMin) * COVER_PER_DEG - 0.5));
				for (let row = start; row <= end; row++) {
					const lat = NORTH - (row + 0.5) * cell;
					if (lat < yMin || lat >= yMax) continue;
					crossings[row].push(ax + (lat - ay) * (bx - ax) / (by - ay));
				}
			}
		}
		crossings.forEach((xs, row) => {
			if (!xs.length) return;
			if (xs.length % 2) throw new Error(`Open ring in ${feature.name}`);
			xs.sort((a, b) => a - b);
			for (let i = 0; i < xs.length; i += 2) {
				const from = Math.max(0, Math.ceil((xs[i] - WEST) * COVER_PER_DEG - 0.5));
				const to = Math.min(COVER_COLS, Math.ceil((xs[i + 1] - WEST) * COVER_PER_DEG - 0.5));
				ecoregion.fill(id, row * COVER_COLS + from, row * COVER_COLS + Math.max(from, to));
			}
		});
	}
	return { ecoregion, names };
}

async function loadPlaces() {
	const zip = new AdmZip(await download(SOURCES.places, join(CACHE, 'ne_10m_populated_places_simple.zip')));
	const source = await shapefile.open(zipEntry(zip, '.shp'), zipEntry(zip, '.dbf'));
	const places = [];
	for (let result = await source.read(); !result.done; result = await source.read()) {
		const { properties: p, geometry } = result.value;
		const [lng, lat] = geometry.coordinates;
		if (lat >= SOUTH && lat <= NORTH && lng >= WEST && lng <= EAST) places.push({ name: p.name, pop: p.pop_max || 0, lat, lng });
	}
	return { places, version: zipEntry(zip, 'VERSION.txt').toString('utf8').trim() };
}

// ---------------------------------------------------------------------------------------------
function coverCellLatitude(row) { return NORTH - (row + 0.5) / COVER_PER_DEG; }

function classify({ counts, subValid, subWater, sea, elevation, ecoregion, names, places }) {
	const classes = LAND_COVER.length;
	const cover = new Uint8Array(COVER_CELLS);
	const attributes = new Uint8Array(COVER_CELLS);
	const total = new Uint16Array(COVER_CELLS);
	const seaShare = new Float32Array(COVER_CELLS);
	const subSea = new Uint8Array(SUB_CELLS);
	const subWet = new Uint8Array(SUB_CELLS);
	const seaThreshold = Math.ceil(OCEAN_SAMPLES * OCEAN_SAMPLES / 2);
	for (let i = 0; i < SUB_CELLS; i++) {
		subSea[i] = sea[i] >= seaThreshold ? 1 : 0;
		subWet[i] = subSea[i] || (subValid[i] > 0 && subWater[i] / subValid[i] >= 0.3) ? 1 : 0;
	}

	// Land cover majority; cells without WorldCover data fall back to the ocean mask.
	for (let row = 0; row < COVER_ROWS; row++) for (let col = 0; col < COVER_COLS; col++) {
		const c = row * COVER_COLS + col;
		let sum = 0, best = 0, bestCount = 0;
		for (let k = 1; k < classes; k++) {
			const n = counts[c * classes + k];
			sum += n;
			if (n > bestCount) { best = k; bestCount = n; }
		}
		total[c] = sum;
		const s = (row * 2) * SUB_COLS + col * 2;
		seaShare[c] = (sea[s] + sea[s + 1] + sea[s + SUB_COLS] + sea[s + SUB_COLS + 1]) / (4 * OCEAN_SAMPLES * OCEAN_SAMPLES);
		cover[c] = sum >= 8 ? best : seaShare[c] >= 0.5 ? COVER.water : sum ? best : COVER.none;
	}

	// Settlement from WorldCover built-up share, refined (upgrade only) by Natural Earth populated places.
	const builtShare = c => total[c] ? counts[c * classes + COVER.built] / total[c] : 0;
	const settlement = new Uint8Array(COVER_CELLS);
	for (let row = 0; row < COVER_ROWS; row++) for (let col = 0; col < COVER_COLS; col++) {
		const c = row * COVER_COLS + col;
		let built = 0, all = 0;
		for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
			const r = row + dr, k = col + dc;
			if (r < 0 || r >= COVER_ROWS || k < 0 || k >= COVER_COLS) continue;
			built += counts[(r * COVER_COLS + k) * classes + COVER.built];
			all += total[r * COVER_COLS + k];
		}
		const share = builtShare(c), around = all ? built / all : 0;
		// Villages: a visible built-up share, or any built-up sample inside a densely settled neighbourhood.
		settlement[c] = share >= 0.45 && around >= 0.3 ? 3 : share >= 0.2 || (share >= 0.1 && around >= 0.12) ? 2 :
			share >= 0.02 || (share > 0 && around >= 0.01) ? 1 : 0;
	}
	for (const place of [...places].sort((a, b) => a.lat - b.lat || a.lng - b.lng || a.pop - b.pop)) {
		const radiusKm = place.pop >= 5e6 ? 10 : place.pop >= 1e6 ? 6 : place.pop >= 3e5 ? 4 : place.pop >= 1e5 ? 3 : 2;
		const kmLat = 111.32, kmLng = 111.32 * Math.cos(place.lat * Math.PI / 180);
		const rowSpan = Math.ceil(radiusKm / kmLat * COVER_PER_DEG) + 1, colSpan = Math.ceil(radiusKm / kmLng * COVER_PER_DEG) + 1;
		const centreRow = Math.floor((NORTH - place.lat) * COVER_PER_DEG), centreCol = Math.floor((place.lng - WEST) * COVER_PER_DEG);
		for (let row = centreRow - rowSpan; row <= centreRow + rowSpan; row++) for (let col = centreCol - colSpan; col <= centreCol + colSpan; col++) {
			if (row < 0 || row >= COVER_ROWS || col < 0 || col >= COVER_COLS) continue;
			const dy = (coverCellLatitude(row) - place.lat) * kmLat;
			const dx = (WEST + (col + 0.5) / COVER_PER_DEG - place.lng) * kmLng;
			if (dx * dx + dy * dy > radiusKm * radiusKm) continue;
			const c = row * COVER_COLS + col, share = builtShare(c);
			let level = share > 0 ? 1 : 0;
			if (place.pop >= 1e5 && share >= 0.08) level = 2;
			if (place.pop >= 1e6 && share >= 0.25) level = 3;
			if (level > settlement[c]) settlement[c] = level;
		}
	}

	// Elevation band, near-water and coastal flags (sub-cells within one ~1.4 km ring of the cell).
	for (let row = 0; row < COVER_ROWS; row++) for (let col = 0; col < COVER_COLS; col++) {
		const c = row * COVER_COLS + col;
		let band = 0;
		while (band < ELEVATION_BANDS_M.length && elevation[c] >= ELEVATION_BANDS_M[band]) band++;
		let nearWater = total[c] > 0 && counts[c * classes + COVER.water] / total[c] >= 0.04;
		let coastal = seaShare[c] > 0;
		for (let r = row * 2 - 1; r <= row * 2 + 2; r++) for (let k = col * 2 - 1; k <= col * 2 + 2; k++) {
			if (r < 0 || r >= SUB_ROWS || k < 0 || k >= SUB_COLS) continue;
			if (subWet[r * SUB_COLS + k]) nearWater = true;
			if (subSea[r * SUB_COLS + k]) coastal = true;
		}
		if (coastal) nearWater = true;
		attributes[c] = band | settlement[c] << 3 | (nearWater ? 32 : 0) | (coastal ? 64 : 0);
	}

	// Zones: ecoregion mapping + elevation rules per cover cell, plurality per zone cell.
	const ecoZone = names.map(name => {
		const zone = ECOREGION_ZONES[name];
		return zone ? ZONE[zone] : 0;
	});
	const unmapped = new Set();
	const coverZone = new Uint8Array(COVER_CELLS);
	for (let c = 0; c < COVER_CELLS; c++) {
		if (!ecoregion[c]) continue;
		const name = names[ecoregion[c] - 1];
		let zone = ecoZone[ecoregion[c] - 1];
		if (!zone) { unmapped.add(name); continue; }
		const metres = elevation[c];
		if (metres >= ALPINE_M) zone = ZONE.alpine;
		else if (HIMALAYAN_ECOREGIONS.has(name)) {
			if (PLATEAU_ECOREGIONS.has(name) && metres >= PLATEAU_ALPINE_M) zone = ZONE.alpine;
			else if (metres >= FOOTHILL_M) zone = ZONE.foothill;
		}
		coverZone[c] = zone;
	}
	if (unmapped.size) throw new Error(`Unmapped ecoregions inside the atlas: ${[...unmapped].sort().join(', ')}`);

	const zones = new Uint8Array(ZONE_CELLS);
	const needsZone = new Uint8Array(ZONE_CELLS);
	const mangroveShare = new Float32Array(ZONE_CELLS);
	const tally = new Uint8Array(REGIONAL_ZONES.length + 1);
	for (let row = 0; row < ZONE_ROWS; row++) for (let col = 0; col < ZONE_COLS; col++) {
		const z = row * ZONE_COLS + col;
		tally.fill(0);
		let mangrove = 0, all = 0;
		for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
			const c = (row * 2 + a) * COVER_COLS + col * 2 + b;
			tally[coverZone[c]]++;
			const isSea = (cover[c] === COVER.water || cover[c] === COVER.none) && seaShare[c] >= 0.5;
			if (!isSea) needsZone[z] = 1;
			mangrove += counts[c * classes + COVER.mangrove];
			all += total[c];
		}
		let best = 0;
		for (let zone = 1; zone < tally.length; zone++) if (tally[zone] > (best ? tally[best] : 0)) best = zone;
		zones[z] = best;
		mangroveShare[z] = all ? mangrove / all : 0;
	}

	// Fill land cells the polygons missed (coastline/islands mismatch) from the nearest zoned cell.
	const queue = new Int32Array(ZONE_CELLS);
	let head = 0, tail = 0;
	for (let z = 0; z < ZONE_CELLS; z++) if (zones[z]) queue[tail++] = z;
	while (head < tail) {
		const z = queue[head++], row = Math.floor(z / ZONE_COLS), col = z % ZONE_COLS;
		for (const [dr, dc] of [[-1, 0], [0, -1], [0, 1], [1, 0]]) {
			const r = row + dr, k = col + dc;
			if (r < 0 || r >= ZONE_ROWS || k < 0 || k >= ZONE_COLS) continue;
			const n = r * ZONE_COLS + k;
			if (zones[n]) continue;
			zones[n] = zones[z];
			queue[tail++] = n;
		}
	}

	// Coastal palms belt: land within COASTAL_KM of the open sea south of COASTAL_MAX_LAT.
	const subCell = 1 / SUB_PER_DEG;
	const radius = Math.ceil(COASTAL_KM / (111.32 * subCell * Math.cos(COASTAL_MAX_LAT * Math.PI / 180))) + 1;
	for (let row = 0; row < ZONE_ROWS; row++) {
		const lat = NORTH - (row + 0.5) / ZONE_PER_DEG;
		if (lat >= COASTAL_MAX_LAT) continue;
		const kmLat = 111.32 * subCell, kmLng = kmLat * Math.cos(lat * Math.PI / 180);
		const offsets = [];
		for (let dr = -radius; dr < radius; dr++) for (let dc = -radius; dc < radius; dc++) {
			const dy = (dr + 0.5) * kmLat, dx = (dc + 0.5) * kmLng;
			if (dx * dx + dy * dy <= COASTAL_KM * COASTAL_KM) offsets.push(dr, dc);
		}
		const subRow = row * 4 + 2;
		for (let col = 0; col < ZONE_COLS; col++) {
			const z = row * ZONE_COLS + col;
			if (!needsZone[z] || zones[z] === ZONE.delta) continue;
			const subCol = col * 4 + 2;
			let nearSea = false;
			for (let i = 0; i < offsets.length && !nearSea; i += 2) {
				const r = subRow + offsets[i], k = subCol + offsets[i + 1];
				if (r >= 0 && r < SUB_ROWS && k >= 0 && k < SUB_COLS && subSea[r * SUB_COLS + k]) nearSea = true;
			}
			if (nearSea) zones[z] = mangroveShare[z] >= MANGROVE_DELTA_SHARE ? ZONE.delta : ZONE.coastal;
		}
	}
	for (let z = 0; z < ZONE_CELLS; z++) if (!needsZone[z]) zones[z] = 0;
	return { zones, cover, attributes };
}

function encode({ zones, cover, attributes }) {
	const bytes = new Uint8Array(HEADER_BYTES + ZONE_CELLS + 2 * COVER_CELLS);
	const view = new DataView(bytes.buffer);
	bytes.set([0x52, 0x41, 0x54, 0x4c], 0); // 'RATL'
	view.setUint16(4, VERSION, true);
	view.setUint16(6, HEADER_BYTES, true);
	[WEST, EAST, SOUTH, NORTH].forEach((value, i) => view.setInt32(8 + i * 4, Math.round(value * 1e6), true));
	view.setUint16(24, ZONE_COLS, true);
	view.setUint16(26, ZONE_ROWS, true);
	view.setUint16(28, COVER_COLS, true);
	view.setUint16(30, COVER_ROWS, true);
	view.setUint8(32, REGIONAL_ZONES.length);
	view.setUint8(33, LAND_COVER.length);
	bytes.set(zones, HEADER_BYTES);
	bytes.set(cover, HEADER_BYTES + ZONE_CELLS);
	bytes.set(attributes, HEADER_BYTES + ZONE_CELLS + COVER_CELLS);
	const gz = gzipSync(bytes, { level: 9, memLevel: 9 });
	gz[9] = 255; // gzip OS byte "unknown": identical output on every platform
	return { bytes, gz };
}

function histogram(values, labels, offset = 0) {
	const counts = new Array(labels.length + offset).fill(0);
	for (const value of values) counts[value]++;
	return Object.fromEntries(counts.map((count, i) => [i < offset ? 'none' : labels[i - offset], count]).filter(([, count]) => count));
}

async function main() {
	mkdirSync(CACHE, { recursive: true });
	const [worldCover, elevation, { ecoregion, names }, { places, version: placesVersion }] = await Promise.all([
		accumulateWorldCover(), elevationPerCoverCell(), rasterizeEcoregions(), loadPlaces()
	]);
	log(`Ecoregions inside the atlas: ${names.length}; Natural Earth places: ${places.length} (v${placesVersion})`);
	const sea = sampleSea();
	log('Ocean mask sampled');
	const atlas = classify({ ...worldCover, sea, elevation, ecoregion, names, places });
	const { bytes, gz } = encode(atlas);
	decodeRegionalAtlas(bytes);
	writeFileSync(OUTPUT, gz);
	log(`Wrote ${OUTPUT}: raw ${bytes.length} bytes, gzip ${gz.length} bytes`);
	log(`raw sha256 ${sha256(bytes)}`);
	log(`gzip sha256 ${sha256(gz)}`);
	log('zones', JSON.stringify(histogram(atlas.zones, REGIONAL_ZONES, 1)));
	log('cover', JSON.stringify(histogram(atlas.cover, LAND_COVER)));
	log('settlement', JSON.stringify(histogram(atlas.attributes.map(a => a >> 3 & 3), ['0', '1', '2', '3'])));
	for (const file of ['Ecoregions2017.zip', 'ne_10m_populated_places_simple.zip', 'esa_worldcover_grid.geojson'])
		log(`source ${file} sha256 ${sha256(readFileSync(join(CACHE, file)))} (${statSync(join(CACHE, file)).size} bytes)`);
	log(`source WorldCover overview level ${WORLD_COVER_LEVEL}: ${worldCover.tiles.length} tiles`);
}

await main();
