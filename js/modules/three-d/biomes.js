import { SPECIES } from './treeModels.js';

export const BIOME_IDS = Object.freeze(['pine', 'autumn', 'desert', 'bamboo', 'savanna', 'snow', 'moor', 'coast', 'jungle', 'city']);
export const DEFAULT_BIOME_CHUNK_KM = 25;

const S = SPECIES;

export const BIOMES = Object.freeze({
	pine: Object.freeze({
		id: 'pine', label: 'Pine Woods', season: null,
		ground: { base: 0x5e8c47, patches: [0x6c9a50, 0x527f40, 0x7c9e57, 0x4a763c, 0x86a660], grass: 0x5b8a45, grassLight: 0x8aa65a, soil: 0x7d6142, rock: 0x7e8079, hill: 0x5b8549, underlay: 0x4a3f33, farmland: 0xbfa75e, cropland: 0x7da649 },
		sky: { zenith: 0x2f6fbf, horizon: 0xcfe1e8, overcastZenith: 0x5d7380, overcastHorizon: 0x9aabb3 },
		treeMix: [[S.tallPine, 46], [S.conifer, 26], [S.birch, 12], [S.broadleaf, 10], [S.tallBroadleaf, 6]],
		treeDensity: 1.25, plantations: 0.55, bambooBands: 0,
		groundCover: { tufts: [0x5d8f45, 0x6f9c4f, 0x4f7f3d, 0x7aa255], flowers: [0xf4f1e6, 0xf2d24a, 0x9a72c9], density: 0.85, flowerShare: 0.12 },
		rocks: [0x85877f, 0x777a72, 0x6d6f69, 0x908f86], rockDensity: 0.7,
		mountains: { body: 0x4f6274, snowLine: 0.6, scale: 1.1 },
		boundary: 'stone', farms: 0.3, castles: 0.035, dust: 0x9a8a70
	}),
	autumn: Object.freeze({
		id: 'autumn', label: 'Autumn Woods', season: 'autumn',
		ground: { base: 0x7f9449, patches: [0x8f9c50, 0x6f8a42, 0xa39a52, 0x768c45, 0xb09650], grass: 0x7a8f45, grassLight: 0xa7a457, soil: 0x86613d, rock: 0x85837a, hill: 0x80904b, underlay: 0x4c3e30, farmland: 0xc79f55, cropland: 0x9aa04c },
		sky: { zenith: 0x3a78c0, horizon: 0xe2e0d4, overcastZenith: 0x66717a, overcastHorizon: 0xa8aca8 },
		treeMix: [[S.broadleaf, 34], [S.tallBroadleaf, 24], [S.birch, 20], [S.conifer, 12], [S.tallPine, 10]],
		treeDensity: 1.15, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0x8a9448, 0x9c9a50, 0x7a8a42, 0xa88f48], flowers: [0xf4f1e6, 0xf2c94a, 0x8f68b8], density: 0.8, flowerShare: 0.08 },
		rocks: [0x8a887e, 0x7a786f, 0x6f6c64], rockDensity: 0.55,
		mountains: { body: 0x5f6570, snowLine: 0.72, scale: 0.9 },
		boundary: 'mixed', farms: 0.45, castles: 0.05, dust: 0x9a8668
	}),
	desert: Object.freeze({
		id: 'desert', label: 'Desert Canyon', season: 'summer',
		ground: { base: 0xd2a76a, patches: [0xdcb57a, 0xc8995c, 0xe2c08a, 0xbf8e55, 0xd8ae70], grass: 0xcfa165, grassLight: 0xe0bd85, soil: 0xb8794a, rock: 0xa65a35, hill: 0xc08a55, underlay: 0x8a5a38, farmland: 0xc9a466, cropland: 0x9a9a55 },
		sky: { zenith: 0x3d7fc4, horizon: 0xeadcc4, overcastZenith: 0x7a7f84, overcastHorizon: 0xbcb2a2 },
		treeMix: [[S.scrub, 56], [S.cactus, 38], [S.palm, 6]],
		treeDensity: 0.4, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0xa89a5e, 0xb8a868, 0x9a8f58], flowers: [0xf2d24a, 0xf4f1e6], density: 0.18, flowerShare: 0.05 },
		rocks: [0xa8562f, 0xb86a3c, 0x8f4a2c, 0xc07a48], rockDensity: 1.25,
		mountains: { body: 0xa4664a, snowLine: 2, scale: 0.75 },
		boundary: 'fence', farms: 0.06, castles: 0, dust: 0xcaa16a
	}),
	bamboo: Object.freeze({
		id: 'bamboo', label: 'Bamboo', season: 'summer',
		ground: { base: 0x5f9a45, patches: [0x6aa64d, 0x548c3e, 0x78ad55, 0x4c823a, 0x86b35c], grass: 0x5a9443, grassLight: 0x86b05a, soil: 0x7d5f3e, rock: 0x7a7d72, hill: 0x5a8f47, underlay: 0x463a2e, farmland: 0x9fae5a, cropland: 0x6fae4a },
		sky: { zenith: 0x3a82c8, horizon: 0xd7e6e0, overcastZenith: 0x617680, overcastHorizon: 0xa1b0ae },
		treeMix: [[S.broadleaf, 34], [S.tallBroadleaf, 20], [S.blossom, 12], [S.palm, 8], [S.conifer, 8]],
		treeDensity: 1, plantations: 0, bambooBands: 0.65,
		groundCover: { tufts: [0x5d9a45, 0x6fae4f, 0x4f8a3d], flowers: [0xf4f1e6, 0xf2d24a, 0xc77ac0], density: 0.9, flowerShare: 0.1 },
		rocks: [0x7f8279, 0x6d7069, 0x8a8c82], rockDensity: 0.5,
		mountains: { body: 0x4d6a66, snowLine: 0.85, scale: 0.85 },
		boundary: 'none', farms: 0.25, castles: 0.02, dust: 0x8f7d62
	}),
	savanna: Object.freeze({
		id: 'savanna', label: 'Savanna', season: 'summer',
		ground: { base: 0xb7a45a, patches: [0xc4b066, 0xa8964f, 0xcfbc72, 0x9c8c48, 0xbfa95e], grass: 0xb09d55, grassLight: 0xcdb96c, soil: 0xa86a3f, rock: 0x9a5a3a, hill: 0xa99a55, underlay: 0x6f4a30, farmland: 0xc9a85e, cropland: 0x8fa04c },
		sky: { zenith: 0x3c80c6, horizon: 0xe6dcc8, overcastZenith: 0x737b80, overcastHorizon: 0xb4ae9f },
		treeMix: [[S.acacia, 56], [S.scrub, 30], [S.broadleaf, 8], [S.palm, 6]],
		treeDensity: 0.5, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0xbfa860, 0xa8964f, 0xc9b46a, 0x9a8a48], flowers: [0xf2d24a, 0xf4f1e6], density: 0.75, flowerShare: 0.04 },
		rocks: [0x9a5a3a, 0xa8673f, 0x86503a, 0x8a7a68], rockDensity: 0.8,
		mountains: { body: 0x7f7464, snowLine: 2, scale: 0.7 },
		boundary: 'fence', farms: 0.15, castles: 0, dust: 0xb58a5c
	}),
	snow: Object.freeze({
		id: 'snow', label: 'Snow', season: 'winter',
		ground: { base: 0xe4ebef, patches: [0xf1f5f7, 0xd6e0e6, 0xeaf0f3, 0xcfd9e0, 0xf6f8f9], grass: 0xdfe7ec, grassLight: 0xf3f6f8, soil: 0x9a9690, rock: 0x6f7479, hill: 0xd9e2e8, underlay: 0x5a554f, farmland: 0xe8edf0, cropland: 0xdde5ea },
		sky: { zenith: 0x5a8cc4, horizon: 0xe2eaf0, overcastZenith: 0x7d8a94, overcastHorizon: 0xc4ccd2 },
		treeMix: [[S.conifer, 44], [S.tallPine, 40], [S.birch, 16]],
		treeDensity: 1.05, plantations: 0.3, bambooBands: 0,
		groundCover: { tufts: [0xa89f80, 0x968e72, 0xb8b090], flowers: [], density: 0.12, flowerShare: 0 },
		rocks: [0x6f7479, 0x5f6469, 0x7d8287], rockDensity: 0.8,
		mountains: { body: 0x6a7c90, snowLine: 0.18, scale: 1.15 },
		boundary: 'fence', farms: 0.2, castles: 0.02, dust: 0xe8eef2
	}),
	moor: Object.freeze({
		id: 'moor', label: 'Moor', season: null,
		ground: { base: 0x7d8752, patches: [0x8a7f5a, 0x6f7f4a, 0x8f8a5c, 0x7a6a62, 0x94905e], grass: 0x77844e, grassLight: 0x989560, soil: 0x6f5a42, rock: 0x8c8d86, hill: 0x77824f, underlay: 0x4a4035, farmland: 0xa6a060, cropland: 0x7f9a4f },
		sky: { zenith: 0x4f7aa8, horizon: 0xd2d9dc, overcastZenith: 0x667078, overcastHorizon: 0xa5abae },
		treeMix: [[S.scrub, 40], [S.birch, 22], [S.conifer, 22], [S.broadleaf, 16]],
		treeDensity: 0.38, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0x7f8a50, 0x8f8a56, 0x6f7a48], flowers: [0x9a5f9a, 0xb07ab0, 0xf2d24a, 0xf4f1e6], density: 0.9, flowerShare: 0.22 },
		rocks: [0x8c8d86, 0x7a7b75, 0x9a9a92], rockDensity: 1.1,
		mountains: { body: 0x5a6570, snowLine: 0.8, scale: 0.6 },
		boundary: 'stone', farms: 0.35, castles: 0.12, dust: 0x8a7f66
	}),
	jungle: Object.freeze({
		id: 'jungle', label: 'Jungle', season: 'summer',
		ground: { base: 0x345a30, patches: [0x426b35, 0x30552b, 0x52773b], grass: 0x365f30, grassLight: 0x66864a, soil: 0x624733, rock: 0x637264, hill: 0x3d6837, underlay: 0x382c25, farmland: 0x798a46, cropland: 0x527f38 },
		sky: { zenith: 0x397fa7, horizon: 0xb9d1bd, overcastZenith: 0x52695e, overcastHorizon: 0x8da799 },
		treeMix: [[S.tallBroadleaf, 48], [S.broadleaf, 30], [S.palm, 22]],
		treeDensity: 3.4, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0x3e7334, 0x518642, 0x2d602a], flowers: [0xe4a552, 0xce758e], density: 1, flowerShare: 0.06 },
		rocks: [0x637264, 0x536358, 0x748071], rockDensity: 0.4,
		mountains: { body: 0x42665d, snowLine: 2, scale: 0.85 },
		boundary: 'none', farms: 0, castles: 0, dust: 0x7e7456
	}),
	city: Object.freeze({
		id: 'city', label: 'City', season: null,
		ground: { base: 0x777d75, patches: [0x81877e, 0x697568, 0x94938a], grass: 0x697e52, grassLight: 0x8b9a6e, soil: 0x807568, rock: 0x858a8c, hill: 0x697b60, underlay: 0x494642, farmland: 0x87877b, cropland: 0x7a8d60 },
		sky: { zenith: 0x477cad, horizon: 0xd1dce3, overcastZenith: 0x647480, overcastHorizon: 0xa9b5bf },
		treeMix: [[S.broadleaf, 70], [S.birch, 30]],
		treeDensity: 0.16, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0x6c8b52, 0x7f995c], flowers: [], density: 0.12, flowerShare: 0 },
		rocks: [0x858a8c, 0x747b80, 0x94999c], rockDensity: 0.1,
		mountains: { body: 0x697a8b, snowLine: 0.9, scale: 0.6 },
		boundary: 'none', farms: 0, castles: 0, dust: 0x9a9389
	}),
	coast: Object.freeze({
		id: 'coast', label: 'Coast', season: null,
		ground: { base: 0x79a852, patches: [0x86b35c, 0x6c9a48, 0x95b866, 0x5f8f42, 0xb5b070], grass: 0x74a24e, grassLight: 0xa6b964, soil: 0xcfb57f, rock: 0x9a958a, hill: 0x77a04f, underlay: 0x6a5a42, farmland: 0xc7ad62, cropland: 0x8aae4f },
		sky: { zenith: 0x2a86d6, horizon: 0xd6ecf3, overcastZenith: 0x5f7887, overcastHorizon: 0x9fb2bc },
		treeMix: [[S.palm, 40], [S.broadleaf, 22], [S.scrub, 20], [S.conifer, 10], [S.blossom, 8]],
		treeDensity: 0.6, plantations: 0, bambooBands: 0,
		groundCover: { tufts: [0x7aa852, 0x8cb45a, 0x6c9a48], flowers: [0xf4f1e6, 0xf2d24a, 0x8f74d0, 0xe05a5a], density: 0.75, flowerShare: 0.14 },
		rocks: [0xa09a8e, 0x8f8a80, 0xb0a998], rockDensity: 0.7,
		mountains: { body: 0x5f7488, snowLine: 1.2, scale: 0.6 },
		boundary: 'stone', farms: 0.25, castles: 0.06, dust: 0xb59f78
	})
});

const FOLIAGE = Object.freeze({
	deciduous: {
		spring: [0x86b84f, 0x9cc45a, 0x74a947, 0xa9cf6a, 0x6a9e44],
		summer: [0x4e8f45, 0x5f9b48, 0x3f7f3c, 0x6fa24c, 0x2e6b40, 0x76a84c],
		autumn: [0xd9a23a, 0xc4552d, 0xe07b2a, 0xb8332a, 0xe8b94a, 0x8a9a3c, 0x5d8a3f, 0xcf6f2a, 0x6f9440],
		winter: [0x8a7a5a, 0x7d6f52, 0x9a8a66, 0x6f6a4f]
	},
	evergreen: { all: [0x2e6b40, 0x2a5f3a, 0x37734a, 0x245536, 0x3f7a45] },
	pine: { all: [0x2f5a35, 0x36633b, 0x284f30, 0x3d6b3f, 0x325f36] },
	blossom: { spring: [0xf2b8c6, 0xf7d4dc, 0xe892aa, 0xfbe9ee, 0xf4c4d0] },
	birch: {
		spring: [0xb5d36a, 0xa6c85c, 0xc2da78],
		summer: [0x9fbf4f, 0xb5c95a, 0x8db544, 0xa8c45e],
		autumn: [0xe8c440, 0xdcb33a, 0xf0d35a, 0xc9a23a],
		winter: [0xb7a77a, 0xa89a72]
	},
	palm: { all: [0x5f944c, 0x6fa152, 0x4f8442, 0x78a858] },
	acacia: { all: [0x6f8a3a, 0x7d9442, 0x5f7a36, 0x8a9a4a] },
	bamboo: { all: [0x7fae4e, 0x8fbf55, 0x6a9e45, 0x9ec45f] },
	cactus: { all: [0x4f7f4a, 0x5a8a50, 0x466f45, 0x5f8f55] },
	scrub: { all: [0x7d8a62, 0x8a9468, 0x6e7c58, 0x939a70] }
});

const SEASONS = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];

// [south, north, west, east] in degrees.
const REGIONS = {
	moor: [[49.8, 61, -11, 2], [-56, -40, -76, -63]],
	desert: [[15, 30, -17, 60], [25, 32, 50, 62], [23, 30, 62, 75], [31, 37.5, -117, -105], [37.5, 42, -120, -112],
		[23, 31, -115, -103], [-31, -19, 118, 146], [-30, -17, -72, -68], [-29, -17, 12, 26], [36, 46, 76, 112]],
	coast: [[30, 44.5, -10, 37], [32, 40, -125, -119], [-38, -30, -74, -70], [-35, -32, 17, 23], [-39, -31, 113, 153]],
	bamboo: [[-10, 36, 97, 142], [21, 28, 88, 97]],
	savanna: [[-25, 15, -18, 52], [6, 31, 68, 88], [-19, -10, 120, 150], [-22, -5, -60, -40], [5, 10, -72, -62]]
};

function inRegion(lat, lng, boxes) {
	return boxes.some(([south, north, west, east]) => lat >= south && lat <= north && lng >= west && lng <= east);
}

export function normalizeBiomeSetting(value) {
	return value === 'random' || BIOME_IDS.includes(value) ? value : 'auto';
}

export function normalizeBiomeChunkKm(value) {
	const number = Number(value);
	return Number.isFinite(number) && number > 0 ? Math.max(1, Math.min(100, number)) : DEFAULT_BIOME_CHUNK_KM;
}

// Adjacent chunks differ without retaining a route-sized array or using mutable random state.
export function biomeAtDistance(point, distance = 0, chunkKm = DEFAULT_BIOME_CHUNK_KM) {
	const chunk = Math.floor(Math.max(0, Number(distance) || 0) / (normalizeBiomeChunkKm(chunkKm) * 1000));
	const seed = Math.round((point?.lat || 0) * 10000) ^ Math.imul(Math.round((point?.lng || 0) * 10000), 73856093);
	const rotation = Math.floor(hash01(seed) * BIOME_IDS.length);
	const strides = [1, 3, 7, 9];
	const stride = strides[Math.floor(hash01(seed + 31) * strides.length)];
	return BIOME_IDS[(rotation + (chunk % BIOME_IDS.length) * stride) % BIOME_IDS.length];
}

export function seasonFor(date, lat) {
	if (Math.abs(lat) < 23.5) return 'summer';
	const month = date.getUTCMonth();
	return SEASONS[lat < 0 ? (month + 6) % 12 : month];
}

export function selectBiome(point, date, setting = 'auto', distance = 0, chunkKm = DEFAULT_BIOME_CHUNK_KM) {
	const chosen = normalizeBiomeSetting(setting);
	if (chosen === 'random') return biomeAtDistance(point, distance, chunkKm);
	if (chosen !== 'auto') return chosen;
	const lat = Number.isFinite(point?.lat) ? point.lat : 0;
	const lng = Number.isFinite(point?.lng) ? point.lng : 0;
	const latitude = Math.abs(lat);
	const season = seasonFor(date, lat);
	if (latitude >= 62) return 'snow';
	if (inRegion(lat, lng, REGIONS.moor)) return 'moor';
	if (latitude >= 47 && season === 'winter') return 'snow';
	if (inRegion(lat, lng, REGIONS.desert)) return 'desert';
	if (inRegion(lat, lng, REGIONS.coast)) return 'coast';
	if (inRegion(lat, lng, REGIONS.bamboo)) return 'bamboo';
	if (inRegion(lat, lng, REGIONS.savanna)) return 'savanna';
	if (latitude < 23.5) return 'coast';
	return season === 'autumn' ? 'autumn' : 'pine';
}

export function resolveBiome(point, date, setting = 'auto', distance = 0, chunkKm = DEFAULT_BIOME_CHUNK_KM) {
	const biome = BIOMES[selectBiome(point, date, setting, distance, chunkKm)];
	const lat = Number.isFinite(point?.lat) ? point.lat : 0;
	return { biome, season: biome.season || seasonFor(date, lat) };
}

export function resolveRouteBiome(path, date, setting, distance, chunkKm, mappedCategories = []) {
	const automatic = normalizeBiomeSetting(setting) === 'auto';
	const point = path.pointAt(normalizeBiomeSetting(setting) === 'random' ? 0 : distance);
	const urban = automatic && mappedCategories.includes('urban') &&
		!mappedCategories.some(category => ['water', 'forest', 'farmland'].includes(category));
	const mapped = urban ? 'city'
		: automatic && mappedCategories.includes('conifer_forest') ? 'pine'
			: automatic && mappedCategories.includes('heath') ? 'moor'
				: automatic && mappedCategories.includes('sand') ? 'desert' : setting;
	return resolveBiome(point, date, mapped, distance, chunkKm);
}

// Spring adds blossom trees wherever the theme already grows broadleaves.
export function treeMixFor(biome, season) {
	const mix = biome.treeMix.map(([species, weight]) => [species, weight]);
	if (season === 'spring' && !mix.some(([species]) => species === S.blossom)) {
		const broadleaf = mix.find(([species]) => species === S.broadleaf);
		if (broadleaf) {
			const moved = Math.round(broadleaf[1] * 0.45);
			broadleaf[1] -= moved;
			mix.push([S.blossom, moved]);
		}
	}
	return mix;
}

export function pickSpecies(mix, value) {
	const total = mix.reduce((sum, [, weight]) => sum + weight, 0);
	let threshold = Math.max(0, Math.min(0.999999, value)) * total;
	for (const [species, weight] of mix) {
		threshold -= weight;
		if (threshold < 0) return species;
	}
	return mix[mix.length - 1][0];
}

export function foliagePalette(foliage, season) {
	const entry = FOLIAGE[foliage] || FOLIAGE.deciduous;
	if (entry.all) return entry.all;
	if (foliage === 'blossom' && !entry[season]) return FOLIAGE.deciduous[season] || FOLIAGE.deciduous.summer;
	return entry[season] || entry.summer;
}

function hash01(seed) {
	let value = Math.imul((seed | 0) ^ 0x5bd1e995, 0x27d4eb2d);
	value = Math.imul(value ^ (value >>> 15), 0x85ebca6b);
	return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}

// Picks a palette colour, then nudges brightness and warmth so neighbouring trees never match exactly.
export function variedColour(palette, seed, amount = 1) {
	if (!palette.length) return 0xffffff;
	const base = palette[Math.floor(hash01(seed) * palette.length) % palette.length];
	const shade = 1 + (hash01(seed + 101) - 0.5) * 0.2 * amount;
	const warm = (hash01(seed + 211) - 0.5) * 0.1 * amount;
	const channel = (value, factor) => Math.max(0, Math.min(255, Math.round(value * factor)));
	const r = channel((base >> 16) & 255, shade * (1 + warm));
	const g = channel((base >> 8) & 255, shade);
	const b = channel(base & 255, shade * (1 - warm));
	return (r << 16) | (g << 8) | b;
}
