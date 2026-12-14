// Shared shader patches for built-in materials: valley-hugging height fog with a sun-side tint,
// and wind sway for foliage. Uniform objects are shared so one update reaches every material.
export function createMaterialEffects(THREE) {
	const uniforms = {
		uTime: { value: 0 },
		uWind: { value: 0.25 },
		uWindDirection: { value: new THREE.Vector2(0.8, 0.6) },
		uTrainPosition: { value: new THREE.Vector3(0, -1e5, 0) },
		uTrainGust: { value: 0 },
		uSnowCoverage: { value: 0 },
		uHeightFogDensity: { value: 0 },
		uHeightFogFalloff: { value: 0.045 },
		uFogBase: { value: 0 },
		uFogSunDirection: { value: new THREE.Vector3(0, 1, 0) },
		uFogSunColor: { value: new THREE.Color(1, 0.82, 0.62) },
		uFogSunStrength: { value: 0 }
	};

	const fogVertexPars = /* glsl */`
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorld;
#endif`;

	const fogVertex = /* glsl */`
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vec4 fogWorldPosition = vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		fogWorldPosition = instanceMatrix * fogWorldPosition;
	#endif
	vFogWorld = ( modelMatrix * fogWorldPosition ).xyz;
#endif`;

	const fogFragmentPars = /* glsl */`
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorld;
	uniform float uHeightFogDensity;
	uniform float uHeightFogFalloff;
	uniform float uFogBase;
	uniform vec3 uFogSunDirection;
	uniform vec3 uFogSunColor;
	uniform float uFogSunStrength;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`;

	// Exponential height fog integrated along the view ray, combined with the scene's distance fog.
	const fogFragment = /* glsl */`
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	vec3 fogRay = vFogWorld - cameraPosition;
	float fogRayLength = max( length( fogRay ), 0.001 );
	float fogStartHeight = max( cameraPosition.y - uFogBase, 0.0 );
	float fogEndHeight = max( vFogWorld.y - uFogBase, 0.0 );
	float fogRise = fogEndHeight - fogStartHeight;
	float fogStart = exp( - uHeightFogFalloff * fogStartHeight );
	float fogColumn = abs( fogRise ) > 0.01
		? ( fogStart - exp( - uHeightFogFalloff * fogEndHeight ) ) / ( uHeightFogFalloff * fogRise )
		: fogStart;
	fogFactor = max( fogFactor, 1.0 - exp( - uHeightFogDensity * fogRayLength * fogColumn ) );
	float fogSun = pow( max( dot( fogRay / fogRayLength, uFogSunDirection ), 0.0 ), 6.0 ) * uFogSunStrength;
	gl_FragColor.rgb = mix( gl_FragColor.rgb, mix( fogColor, uFogSunColor, fogSun ), fogFactor );
#endif`;

	// Sideways drift proportional to height above the instance base; the scenery groups are unrotated.
	const swayVertex = /* glsl */`
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	vec3 swayBase = instanceMatrix[ 3 ].xyz;
#else
	vec3 swayBase = vec3( 0.0 );
#endif
float swayHeight = max( mvPosition.y - swayBase.y, 0.0 );
vec3 swayWorld = ( modelMatrix * vec4( swayBase, 1.0 ) ).xyz;
float swayPhase = uTime * 1.6 + swayWorld.x * 0.13 + swayWorld.z * 0.09;
float swayGust = uTrainGust * ( 1.0 - smoothstep( 6.0, 45.0, distance( swayWorld.xz, uTrainPosition.xz ) ) );
float swayAmount = ( 0.2 + uWind ) * ( sin( swayPhase ) + 0.35 * sin( swayPhase * 2.3 + 1.7 ) )
	+ swayGust * sin( uTime * 7.0 + swayWorld.x * 0.5 );
mvPosition.xz += uWindDirection * swayAmount * swayHeight * uSwayScale;
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`;

	function install(material, sway, snow) {
		const previous = material.userData.effectsBase ?? material.onBeforeCompile;
		const previousKey = material.userData.effectsKeyBase ?? material.customProgramCacheKey;
		material.userData.effectsBase = previous;
		material.userData.effectsKeyBase = previousKey;
		material.userData.effectsSway = sway;
		material.userData.effectsSnow = snow;
		const swayUniform = { value: sway };
		material.onBeforeCompile = (shader, renderer) => {
			previous.call(material, shader, renderer);
			Object.assign(shader.uniforms, uniforms, { uSwayScale: swayUniform });
			shader.vertexShader = shader.vertexShader
				.replace('#include <fog_pars_vertex>', fogVertexPars)
				.replace('#include <fog_vertex>', fogVertex);
			shader.fragmentShader = shader.fragmentShader
				.replace('#include <fog_pars_fragment>', fogFragmentPars)
				.replace('#include <fog_fragment>', fogFragment);
			if (snow) {
				shader.fragmentShader = shader.fragmentShader
					.replace('#include <common>', '#include <common>\nuniform float uSnowCoverage;')
					.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec3 snowNormal = inverseTransformDirection( normal, viewMatrix );
float snowMask = smoothstep( 0.25, 0.85, snowNormal.y ) * uSnowCoverage;
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.82, 0.89, 0.94 ), snowMask );`);
			}
			if (sway > 0) {
				shader.vertexShader = shader.vertexShader
					.replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWind;
uniform vec2 uWindDirection;
uniform vec3 uTrainPosition;
uniform float uTrainGust;
uniform float uSwayScale;`)
					.replace('#include <project_vertex>', swayVertex);
			}
		};
		// three.js caches programs by onBeforeCompile.toString() unless a key is supplied.
		material.customProgramCacheKey = () => `fx-fog-sway${sway > 0 ? 1 : 0}-snow${snow ? 1 : 0}|${previousKey.call(material)}`;
		material.needsUpdate = true;
	}

	function patch(material, { sway = 0, snow = false } = {}) {
		if (!material || material.isShaderMaterial || material.fog === false) return material;
		if (material.userData.effectsSway === sway && material.userData.effectsSnow === snow) return material;
		install(material, sway, snow);
		return material;
	}

	function patchScene(root) {
		root.traverse(object => {
			if (!object.isMesh) return;
			for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
				if (material && material.userData.effectsSway === undefined) patch(material);
			}
		});
	}

	return { uniforms, patch, patchScene };
}
