import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const FULLSCREEN_VERTEX = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }';

// Radial light shafts towards the projected sun, read from the linear HDR scene before tone mapping.
const SunRayShader = {
	name: 'TransportSunRayShader',
	defines: { SAMPLES: 28 },
	uniforms: {
		tDiffuse: { value: null },
		uSun: { value: null },
		uStrength: { value: 0 },
		uThreshold: { value: 0.95 },
		uTint: { value: null },
		uAspect: { value: 1 }
	},
	vertexShader: FULLSCREEN_VERTEX,
	fragmentShader: `
		uniform sampler2D tDiffuse;
		uniform vec2 uSun;
		uniform float uStrength;
		uniform float uThreshold;
		uniform vec3 uTint;
		uniform float uAspect;
		varying vec2 vUv;
		void main() {
			vec4 base = texture2D( tDiffuse, vUv );
			vec2 delta = ( uSun - vUv ) * ( 0.92 / float( SAMPLES ) );
			vec2 uv = vUv;
			float decay = 1.0;
			vec3 rays = vec3( 0.0 );
			for ( int i = 0; i < SAMPLES; i ++ ) {
				uv += delta;
				vec3 sampleColor = texture2D( tDiffuse, clamp( uv, 0.0, 1.0 ) ).rgb;
				float luminance = dot( sampleColor, vec3( 0.2126, 0.7152, 0.0722 ) );
				rays += min( sampleColor, vec3( 4.0 ) ) * smoothstep( uThreshold, uThreshold + 0.7, luminance ) * decay;
				decay *= 0.95;
			}
			vec2 fromSun = ( vUv - uSun ) * vec2( uAspect, 1.0 );
			float reach = 1.0 - smoothstep( 0.0, 1.1, length( fromSun ) );
			gl_FragColor = vec4( base.rgb + rays * uTint * ( uStrength * reach / float( SAMPLES ) ), base.a );
		}
	`
};

// Film-like grade in display space: gentle S-curve, warm highlights, cool shadows and a light vignette.
const GradeShader = {
	name: 'TransportGradeShader',
	uniforms: {
		tDiffuse: { value: null },
		uSaturation: { value: 1.06 },
		uContrast: { value: 0.22 },
		uWarmth: { value: 1 },
		uVignette: { value: 0.18 },
		uMotionBlur: { value: 0 },
		uCab: { value: 0 },
		uAspect: { value: 1 }
	},
	vertexShader: FULLSCREEN_VERTEX,
	fragmentShader: `
		uniform sampler2D tDiffuse;
		uniform float uSaturation;
		uniform float uContrast;
		uniform float uWarmth;
		uniform float uVignette;
		uniform float uAspect;
		uniform float uMotionBlur;
		uniform float uCab;
		varying vec2 vUv;
		void main() {
			vec4 source = texture2D( tDiffuse, vUv );
			float windshield = mix( 1.0, smoothstep( 0.48, 0.62, vUv.y ), uCab );
			vec2 blurStep = ( vUv - vec2( 0.5, 0.57 ) ) * uMotionBlur * 0.018 * windshield;
			if ( uMotionBlur > 0.001 && windshield > 0.001 ) {
				source = ( source * 2.0
					+ texture2D( tDiffuse, clamp( vUv - blurStep, 0.0, 1.0 ) )
					+ texture2D( tDiffuse, clamp( vUv - blurStep * 2.0, 0.0, 1.0 ) )
					+ texture2D( tDiffuse, clamp( vUv + blurStep, 0.0, 1.0 ) )
					+ texture2D( tDiffuse, clamp( vUv + blurStep * 2.0, 0.0, 1.0 ) ) ) / 6.0;
			}
			vec3 color = clamp( source.rgb, 0.0, 1.0 );
			float luminance = dot( color, vec3( 0.299, 0.587, 0.114 ) );
			color = mix( vec3( luminance ), color, uSaturation );
			color = mix( color, color * color * ( 3.0 - 2.0 * color ), uContrast );
			color += vec3( 0.026, 0.011, -0.018 ) * luminance * uWarmth;
			color += vec3( -0.008, 0.004, 0.018 ) * ( 1.0 - luminance ) * uWarmth;
			vec2 centre = ( vUv - 0.5 ) * vec2( uAspect, 1.0 );
			color *= 1.0 - uVignette * smoothstep( 0.32, 1.05, length( centre ) * 1.25 );
			gl_FragColor = vec4( clamp( color, 0.0, 1.0 ), source.a );
		}
	`
};

export function createPostProcessing(THREE, renderer, scene, camera, { width, height, pixelRatio }) {
	const target = new THREE.WebGLRenderTarget(Math.max(1, width * pixelRatio), Math.max(1, height * pixelRatio), {
		type: THREE.HalfFloatType,
		samples: 4
	});
	const composer = new EffectComposer(renderer, target);
	composer.setPixelRatio(pixelRatio);
	composer.setSize(width, height);
	const sceneInfo = { calls: 0, triangles: 0 };
	const renderPass = new RenderPass(scene, camera);
	const renderScene = renderPass.render.bind(renderPass);
	renderPass.render = (...args) => {
		renderScene(...args);
		sceneInfo.calls = renderer.info.render.calls;
		sceneInfo.triangles = renderer.info.render.triangles;
	};
	const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.22, 0.45, 0.9);
	const sunRays = new ShaderPass(SunRayShader);
	sunRays.uniforms.uSun.value = new THREE.Vector2(0.5, 0.5);
	sunRays.uniforms.uTint.value = new THREE.Color(1, 0.78, 0.52);
	sunRays.enabled = false;
	const output = new OutputPass();
	const grade = new ShaderPass(GradeShader);
	[renderPass, bloom, sunRays, output, grade].forEach(pass => composer.addPass(pass));

	function setSize(nextWidth, nextHeight) {
		composer.setSize(nextWidth, nextHeight);
		const aspect = nextWidth / Math.max(1, nextHeight);
		sunRays.uniforms.uAspect.value = aspect;
		grade.uniforms.uAspect.value = aspect;
	}
	setSize(width, height);

	// sun: {x, y} in 0..1 screen UV, or null when behind the camera.
	function update({ daylight = 1, sunset = 0, lowSun = 0, sun = null, overcast = false, tunnelBlend = 0, cab = false, motionBlur = 0, highSpeed = false }) {
		const night = 1 - daylight;
		bloom.strength = THREE.MathUtils.lerp(0.12 + night * 0.08 + sunset * 0.06, 0.06, tunnelBlend) * (cab ? 0.5 : 1);
		bloom.radius = 0.25 + sunset * 0.1;
		bloom.threshold = 1.15;
		bloom.enabled = !highSpeed;
		const onScreen = !!sun && sun.x > -0.35 && sun.x < 1.35 && sun.y > -0.35 && sun.y < 1.35;
		const strength = overcast ? 0 : (1 - tunnelBlend) * lowSun * daylight * (onScreen ? 1 : 0);
		sunRays.enabled = strength > 0.02 && !highSpeed;
		if (sunRays.enabled) {
			sunRays.uniforms.uSun.value.set(sun.x, sun.y);
			sunRays.uniforms.uStrength.value = strength * 1.6;
		}
		grade.uniforms.uWarmth.value = 0.75 + sunset * 0.8;
		grade.uniforms.uSaturation.value = overcast ? 1.02 : 1.07;
		grade.uniforms.uContrast.value = THREE.MathUtils.lerp(0.22, 0.1, tunnelBlend);
		grade.uniforms.uVignette.value = cab ? 0.06 : 0.14;
		grade.uniforms.uMotionBlur.value = motionBlur;
		grade.uniforms.uCab.value = cab ? 1 : 0;
	}

	function render(delta) {
		sceneInfo.calls = 0;
		sceneInfo.triangles = 0;
		composer.render(delta);
		return {
			sceneCalls: sceneInfo.calls,
			sceneTriangles: sceneInfo.triangles,
			postCalls: Math.max(0, renderer.info.render.calls - sceneInfo.calls)
		};
	}

	function dispose() {
		[renderPass, bloom, sunRays, output, grade].forEach(pass => pass.dispose?.());
		composer.dispose();
	}

	return {
		update,
		render,
		setSize,
		setPixelRatio: ratio => composer.setPixelRatio(ratio),
		dispose,
		get sunRaysEnabled() { return sunRays.enabled; }
	};
}
