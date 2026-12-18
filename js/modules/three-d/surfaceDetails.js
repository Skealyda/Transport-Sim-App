const MASK_SIZE = 256;

export function createSurfaceDetails(THREE) {
	const pixels = new Uint8Array(MASK_SIZE ** 2);
	const texture = new THREE.DataTexture(pixels, MASK_SIZE, MASK_SIZE, THREE.RedFormat);
	texture.minFilter = texture.magFilter = THREE.LinearFilter;
	texture.needsUpdate = true;
	const uniforms = {
		uCoastMask: { value: texture },
		uCoastArea: { value: new THREE.Vector4(0, 0, 1, 0) },
		uSurfaceOrigin: { value: new THREE.Vector2() },
		uGrassDetail: { value: 0 },
		uTerrainDetail: { value: 0 },
		uGroundWetness: { value: 0 },
		uWaveTime: { value: 0 },
		uWaveWind: { value: 0 },
		uWaterSky: { value: new THREE.Color() }
	};
	const noise = /* glsl */`
float grassHash(vec2 p) {
	p = fract(p * vec2(0.1031, 0.1030));
	p += dot(p, p.yx + 33.33);
	return fract((p.x + p.y) * p.x);
}
float grassNoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(grassHash(i), grassHash(i + vec2(1, 0)), f.x),
		mix(grassHash(i + vec2(0, 1)), grassHash(i + 1.0), f.x), f.y) - 0.5;
}`;
	const waves = /* glsl */`
float waveHash(vec2 p) {
	p = fract(p * vec2(0.1031, 0.1030));
	p += dot(p, p.yx + 33.33);
	return fract((p.x + p.y) * p.x);
}
float waveNoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(waveHash(i), waveHash(i + vec2(1, 0)), f.x),
		mix(waveHash(i + vec2(0, 1)), waveHash(i + 1.0), f.x), f.y);
}
vec2 waveSlope(vec2 p, float angle, float wavelength, float speed, float strength) {
	vec2 direction = vec2(cos(angle), sin(angle));
	float phase = dot(p, direction) * (6.283185 / wavelength) - uWaveTime * speed;
	float antialias = 1.0 - smoothstep(0.35, 1.6, fwidth(phase));
	// Sharper crests than a pure sine, like wind-driven water.
	float crest = cos(phase) * (0.75 + 0.25 * sin(phase));
	return direction * crest * strength * antialias;
}`;
	function patch(material, kind) {
		const water = kind === 'water' || kind === 'ocean';
		const ocean = kind === 'ocean';
		const grass = kind === 'grass' || kind === 'terrain';
		const crop = kind === 'crop' || kind === 'soil';
		// Terrain is shaped down to a seabed at the coast, so it relies on depth rather than the coarse mask.
		const keepUnderSea = water || kind === 'terrain';
		material.customProgramCacheKey = () => `geographic-surface-${kind}`;
		material.onBeforeCompile = shader => {
			Object.assign(shader.uniforms, uniforms);
			shader.vertexShader = shader.vertexShader
				.replace('#include <common>', '#include <common>\nvarying vec2 vSurfaceXZ;')
				.replace('#include <project_vertex>', /* glsl */`
					#include <project_vertex>
					vec4 surfacePosition = vec4(transformed, 1.0);
					#ifdef USE_INSTANCING
						surfacePosition = instanceMatrix * surfacePosition;
					#endif
					vSurfaceXZ = (modelMatrix * surfacePosition).xz;
				`);
			shader.fragmentShader = shader.fragmentShader.replace('#include <common>', /* glsl */`
				#include <common>
				varying vec2 vSurfaceXZ;
				uniform sampler2D uCoastMask;
				uniform vec4 uCoastArea;
				uniform vec2 uSurfaceOrigin;
				uniform float uGrassDetail, uTerrainDetail, uGroundWetness, uWaveTime, uWaveWind;
				uniform vec3 uWaterSky;
				${grass || crop ? noise : ''}
				${water ? waves : ''}
			`).replace('#include <color_fragment>', /* glsl */`
				#include <color_fragment>
				vec2 coastUV = (vSurfaceXZ - uCoastArea.xy) * uCoastArea.z;
				${ocean ? 'coastUV = clamp(coastUV, vec2(0.002), vec2(0.998));' : ''}
				bool inCoastArea = all(greaterThanEqual(coastUV, vec2(0))) && all(lessThanEqual(coastUV, vec2(1)));
				float seaMask = inCoastArea ? texture2D(uCoastMask, coastUV).r * uCoastArea.w : 0.0;
				${ocean ? 'if (seaMask < 0.5) discard;' : keepUnderSea ? '' : 'if (seaMask >= 0.5) discard;'}
				${grass ? /* glsl */`
					vec2 grassPoint = vSurfaceXZ + uSurfaceOrigin;
					float grassDetail = ${kind === 'terrain' ? 'uTerrainDetail' : 'uGrassDetail'};
					if (grassDetail > 0.0) {
						float patches = grassNoise(grassPoint * 0.035) * 0.28 + grassNoise(grassPoint * 0.22) * 0.16;
						float footprint = max(length(dFdx(grassPoint)), length(dFdy(grassPoint)));
						vec2 blade = vec2(grassPoint.x + 0.52 * grassPoint.y, grassPoint.y);
						float blades = grassNoise(blade * vec2(16.0, 5.0)) * (1.0 - smoothstep(0.025, 0.4, footprint));
						float soil = smoothstep(0.07, 0.38, grassNoise(grassPoint * 0.16));
						diffuseColor.rgb *= 1.0 + grassDetail * (patches + blades * 0.44 - soil * 0.13 - uGroundWetness * 0.16);
						diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.13, 0.87, 0.64), grassDetail * soil * 0.65);
					}` : ''}
				${crop ? /* glsl */`
					vec2 p = vSurfaceXZ + uSurfaceOrigin;
					float swath = grassNoise(p * 0.085);
					float detail = 1.0 - smoothstep(0.12, 0.9, max(length(dFdx(p)), length(dFdy(p))));
					float rowPhase = dot(p, vec2(0.61, 0.41)) * 6.283185;
					float rows = cos(rowPhase + 0.7 * swath) * 0.17 * detail;
					diffuseColor.rgb *= 1.0 + swath * 0.24 + ${kind === 'crop' ? 'rows' : 'rows * 0.55'} - uGroundWetness * 0.2;
				` : ''}
				${ocean ? /* glsl */`
					const float coastStep = 1.5 / ${MASK_SIZE}.0;
					float around = (texture2D(uCoastMask, coastUV + vec2(coastStep, 0)).r
						+ texture2D(uCoastMask, coastUV - vec2(coastStep, 0)).r
						+ texture2D(uCoastMask, coastUV + vec2(0, coastStep)).r
						+ texture2D(uCoastMask, coastUV - vec2(0, coastStep)).r) * 0.25;
					diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.27, 0.24), (1.0 - around) * 0.8);
				` : ''}
			`);
			if (water) shader.fragmentShader = shader.fragmentShader
				.replace('#include <normal_fragment_maps>', /* glsl */`
					#include <normal_fragment_maps>
					vec2 wave = vSurfaceXZ + uSurfaceOrigin;
					// Slow noise varies wave groups so the surface never reads as regular stripes.
					vec2 drift = vec2(waveNoise(wave * 0.011 + uWaveTime * 0.02), waveNoise(wave * 0.013 - 3.7)) - 0.5;
					vec2 warped = wave + drift * ${ocean ? '38.0' : '9.0'};
					float groups = 0.55 + 0.9 * waveNoise(wave * ${ocean ? '0.018' : '0.06'} + uWaveTime * 0.05);
					float scale = ${ocean ? '1.0' : '0.3'};
					vec2 slope = (waveSlope(warped, 0.62, 33.0 * scale, 0.9, 0.13)
						+ waveSlope(warped, 1.37, 17.3 * scale, 1.3, 0.12)
						+ waveSlope(warped, -0.41, 9.7 * scale, 1.8, 0.11)) * groups
						+ waveSlope(warped, 2.21, 5.3 * scale, 2.5, 0.1)
						+ waveSlope(warped, 0.17, 2.9 * scale, 3.4, 0.08)
						+ waveSlope(warped, -1.13, 1.6 * scale, 4.6, 0.07)
						+ waveSlope(warped, 0.93, 0.83, 6.1, 0.05);
					float viewDistance = length(vViewPosition);
					slope *= (0.45 + uWaveWind) / (1.0 + viewDistance / 420.0);
					vec3 worldRipple = normalize(vec3(-slope.x, 1.0, -slope.y));
					normal = normalize(normal + mat3(viewMatrix) * (worldRipple - vec3(0, 1, 0)));
					float waterFresnel = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 5.0);
					${ocean ? 'diffuseColor.rgb += vec3(0.15, 0.23, 0.22) * smoothstep(0.24, 0.42, length(slope)) * (1.0 - around);' : ''}
				`)
				.replace('#include <opaque_fragment>', /* glsl */`
					outgoingLight += uWaterSky * (0.025 + 0.59 * waterFresnel);
					#include <opaque_fragment>
				`);
		};
	}

	function updateMask(center, size, isOcean) {
		const scale = Math.max(0.001, Math.cos(center.lat * Math.PI / 180)) * 111195;
		let waterPixels = 0;
		for (let row = 0; row < MASK_SIZE; row++) {
			const lat = center.lat - ((row + 0.5) / MASK_SIZE - 0.5) * size / 111195;
			for (let col = 0; col < MASK_SIZE; col++) {
				const lng = center.lng + ((col + 0.5) / MASK_SIZE - 0.5) * size / scale;
				const wet = isOcean(lat, lng);
				pixels[row * MASK_SIZE + col] = wet ? 255 : 0;
				if (wet) waterPixels++;
			}
		}
		texture.needsUpdate = true;
		uniforms.uCoastArea.value.w = Number(waterPixels > 0);
		return waterPixels;
	}
	return { uniforms, patch, updateMask, dispose: () => texture.dispose() };
}
