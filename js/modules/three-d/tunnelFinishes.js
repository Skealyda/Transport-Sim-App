// Profile offsets are shoulder height, crown half-width, ceiling height and roughness.
export const TUNNEL_STYLES = [
	{ name: 'Jointed concrete', profile: [0, 0, 0, 0] },
	{ name: 'Red-brick vault', profile: [-0.54, -1.45, 0.65, 0] },
	{ name: 'Layered rock', profile: [0.7, -0.65, 0.35, 0.22], natural: true },
	{ name: 'Segmental bore', profile: [-1.0, -2.0, 0.8, 0] },
	{ name: 'Stone-block arch', profile: [-0.65, -1.2, 0.45, 0] },
	{ name: 'Bolted shotcrete', profile: [0.45, -0.3, 0.25, 0.08] },
	{ name: 'Corrugated steel', profile: [-0.8, -1.8, 0.3, 0] },
	{ name: 'Tiled metro bore', profile: [0.9, 0.8, -0.2, 0] },
	{ name: 'Board-formed concrete', profile: [0.25, 0.25, -0.1, 0] },
	{ name: 'Fractured basalt', profile: [0.4, -0.85, 0.7, 0.36], natural: true },
	{ name: 'Pale limestone', profile: [1.0, -0.35, 0.55, 0.24], natural: true },
	{ name: 'Cut-and-cover box', profile: [1.8, 1.65, -0.5, 0] },
	{ name: 'Enamel service panels', profile: [0.45, 0.65, -0.2, 0] }
];

export function patchTunnelFinish(shader) {
	shader.vertexShader = `attribute vec2 tunnelFinish;
		varying vec2 vTunnelFinish;\n${shader.vertexShader}`.replace('#include <begin_vertex>',
		'#include <begin_vertex>\n vTunnelFinish = tunnelFinish;');
	shader.fragmentShader = `varying vec2 vTunnelFinish;
		float tone(vec2 cell) {
			return fract(sin(dot(mod(cell, 1024.0), vec2(91.17, 47.31))) * 4375.86);
		}
		float grain(vec2 p) {
			vec2 i = floor(p);
			vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(p));
			return mix(mix(tone(i), tone(i + vec2(1, 0)), f.x),
				mix(tone(i + vec2(0, 1)), tone(i + 1.0), f.x), f.y);
		}
		float ribs(float p, float width, float footprint) {
			return 1.0 - smoothstep(width * 0.4, width + footprint, abs(fract(p + 0.5) - 0.5));
		}
		vec3 blocks(vec2 p, vec2 footprint, vec2 size, float stagger, vec3 dark, vec3 light, vec3 mortar) {
			vec2 box = p / size;
			box.x += stagger * mod(floor(box.y), 2.0);
			vec2 pixel = footprint / size;
			float edge = max(ribs(box.x, 0.04, pixel.x), ribs(box.y, 0.055, pixel.y));
			vec3 finish = mix(mix(dark, light, tone(floor(box))), mortar, edge);
			return mix(finish, mix(dark, light, 0.5), smoothstep(0.3, 0.85, max(pixel.x, pixel.y)));
		}
		vec3 liningStyle(float kind, vec2 p, vec2 pixel) {
			if (kind < 0.5) return mix(vec3(1.02, 1.05, 1.07), vec3(0.56, 0.61, 0.63),
				ribs(p.x / 5.0, 0.007, pixel.x * 0.1));
			if (kind < 1.5) return blocks(p, pixel, vec2(0.62, 0.25), 0.5,
				vec3(0.55, 0.25, 0.15), vec3(1.02, 0.57, 0.37), vec3(0.44, 0.37, 0.31));
			if (kind < 2.5) {
				float strata = p.y * 2.6 + p.x * 0.22 + 0.8 * sin(p.x * 0.49) + 0.24 * sin(p.x * 2.1 + p.y * 1.2);
				return mix(vec3(0.31, 0.32, 0.31), vec3(1.04, 0.87, 0.63),
					0.53 + 0.27 * sin(strata) + 0.13 * sin(strata * 2.4 + p.x * 0.71));
			}
			if (kind < 3.5) return blocks(p.yx, pixel.yx, vec2(3.1, 1.8), 0.5,
				vec3(0.67, 0.77, 0.84), vec3(0.83, 0.93, 1.04), vec3(0.32, 0.41, 0.48));
			if (kind < 4.5) return blocks(p + vec2(0.07 * sin(p.y * 2.7), 0.025 * sin(p.x * 3.0)), pixel,
				vec2(1.1, 0.55), 0.5, vec3(0.52, 0.45, 0.35), vec3(1.05, 0.94, 0.77), vec3(0.30, 0.29, 0.26));
			if (kind < 5.5) {
				float pin = 1.0 - smoothstep(0.020, 0.037 + max(pixel.x, pixel.y) * 0.3,
					length(fract(p / 1.6) - 0.5));
				return vec3(0.85, 0.86, 0.82) * (0.72 + grain(p * 4.0) * 0.35 - pin * 0.40);
			}
			if (kind < 6.5) {
				float rib = sin(p.x * 22.0) * (1.0 - smoothstep(0.12, 0.25, pixel.x));
				float seam = ribs(p.x / 3.2, 0.016, pixel.x * 0.14);
				return vec3(0.63, 0.83, 0.88) * (0.88 + 0.28 * rib - 0.26 * seam);
			}
			if (kind < 7.5) {
				float band = step(1.2, p.y) * step(p.y, 2.0) + step(26.0, p.y) * step(p.y, 26.8);
				vec3 tile = mix(vec3(1.18, 1.14, 0.99), vec3(0.26, 0.65, 0.61), band);
				return blocks(p, pixel, vec2(0.53, 0.35), 0.0, tile * 0.82, tile, vec3(0.41, 0.48, 0.46));
			}
			if (kind < 8.5) {
				float board = ribs(p.y / 0.48, 0.026, pixel.y * 0.35);
				return vec3(0.99, 0.85, 0.69) * (0.80 + 0.26 * grain(p * vec2(0.32, 13.0)) - board * 0.23);
			}
			if (kind < 9.5) {
				vec2 fracture = vec2(p.x + p.y * 0.44 + 0.42 * grain(p), p.y - p.x * 0.2);
				return blocks(fracture, pixel, vec2(0.81, 0.66), 0.5,
					vec3(0.20, 0.24, 0.32), vec3(0.53, 0.55, 0.62), vec3(0.16, 0.19, 0.24));
			}
			if (kind < 10.5) {
				float bed = p.y * 1.35 + sin(p.x * 0.59) * 0.80 + grain(p * 0.65) * 0.35;
				return vec3(1.14, 1.01, 0.78) * (0.69 + grain(p * 2.6) * 0.34 - 0.30 * ribs(bed, 0.047, pixel.y * 0.3));
			}
			if (kind < 11.5) return vec3(1.02, 1.04, 0.96) * (1.0 - 0.26 * ribs(p.x / 4.2, 0.05, pixel.x * 0.12)
				- 0.12 * ribs(p.y / 2.7, 0.016, pixel.y * 0.14));
			return blocks(p, pixel, vec2(2.4, 1.4), 0.0,
				vec3(0.36, 0.63, 0.78), vec3(0.54, 0.76, 0.97), vec3(0.25, 0.33, 0.44));
		}\n${shader.fragmentShader}`
		.replace('#include <map_fragment>', `#include <map_fragment>
			vec2 lining = vec2(vMapUv.y * 9.0, vMapUv.x * 6.0);
			vec2 pixel = fwidth(lining);
			vec3 finishTint = vec3(0.67, 0.65, 0.60);
			if (lining.y < 28.0) {
				if (vTunnelFinish.y >= 1.0) finishTint = liningStyle(vTunnelFinish.x, lining, pixel);
				else {
					finishTint = liningStyle(0.0, lining, pixel);
					if (vTunnelFinish.y > 0.0) finishTint = mix(finishTint, liningStyle(vTunnelFinish.x, lining, pixel), vTunnelFinish.y);
				}
			}
			diffuseColor.rgb *= finishTint;`)
		.replace('#include <emissivemap_fragment>',
			'#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor * finishTint;');
}
