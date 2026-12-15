export const TUNNEL_LENGTHS = {
	short: [3000, 4000],
	standard: [3000, 6000],
	long: [4000, 6000]
};

export const FLYOVER_LENGTHS = {
	short: { minimum: 400, maximum: 1000 },
	standard: { minimum: 620, sampleMinimum: 700, maximum: 2800 },
	long: { minimum: 2000, maximum: 4000 }
};

const FREQUENCIES = ['off', 'low', 'standard', 'high'];
const lengthPreset = (presets, value) => typeof value === 'string' && Object.hasOwn(presets, value) ? value : 'standard';

export function normalizeRailScenery(settings) {
	const { tunnelFrequency, tunnelLength, flyoverFrequency, flyoverLength } = settings || {};
	return {
		tunnelFrequency: FREQUENCIES.includes(tunnelFrequency) ? tunnelFrequency : 'standard',
		tunnelLength: lengthPreset(TUNNEL_LENGTHS, tunnelLength),
		flyoverFrequency: FREQUENCIES.includes(flyoverFrequency) ? flyoverFrequency : 'standard',
		flyoverLength: lengthPreset(FLYOVER_LENGTHS, flyoverLength)
	};
}
