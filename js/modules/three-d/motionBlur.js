export function highSpeedDetail(speedKmh, active = false) {
	const speed = Math.max(0, Number(speedKmh) || 0);
	return active ? speed > 550 : speed >= 650;
}

export function speedBlurStrength(speedKmh, reducedMotion = false) {
	if (reducedMotion) return 0;
	const t = Math.max(0, Math.min(1, ((Number(speedKmh) || 0) - 120) / 600));
	return t * t * (3 - 2 * t);
}

export function normalizeMotionBlur(value) {
	return ['off', 'low', 'normal', 'strong'].includes(value) ? value : 'normal';
}

export function configuredMotionBlur(speedKmh, reducedMotion, setting) {
	const scale = { off: 0, low: 0.5, normal: 1, strong: 1.5 }[normalizeMotionBlur(setting)];
	return speedBlurStrength(speedKmh, reducedMotion) * scale;
}

// View-space velocity drives both the radial and lateral components.
export const SPEED_BLUR_GLSL = `
	uniform vec3 uBlurFlow;
	float windshieldMask(vec2 uv, float cab) {
		return mix(1.0, smoothstep(0.42, 0.63, uv.y), cab);
	}
	vec4 speedBlur(sampler2D image, vec2 uv, float strength, float cab) {
		vec4 source = texture2D(image, uv);
		float mask = windshieldMask(uv, cab);
		if (strength < 0.001 || mask < 0.001) return source;
		vec2 centre = uv - 0.5;
		vec2 sweep = (centre * -uBlurFlow.z - uBlurFlow.xy * 0.45) * strength * mask * 0.075;
		vec4 colour = source * 4.0;
		float total = 4.0;
		for (int i = 1; i <= 6; i++) {
			float t = float(i) / 6.0;
			vec2 sampleUv = uv - sweep * t;
			float valid = step(0.0, sampleUv.x) * step(sampleUv.x, 1.0)
				* step(0.0, sampleUv.y) * step(sampleUv.y, 1.0);
			float weight = (2.0 - t) * valid * windshieldMask(sampleUv, cab);
			colour += textureLod(image, clamp(sampleUv, 0.0, 1.0), 0.0) * weight;
			total += weight;
		}
		return colour / total;
	}
`;

// One colour target, no frame history, bloom or velocity buffers.
export function createSpeedBlur(THREE, renderer) {
	const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
	const material = new THREE.ShaderMaterial({
		uniforms: { tScene: { value: target.texture }, uStrength: { value: 0 }, uCab: { value: 0 }, uBlurFlow: { value: new THREE.Vector3() } },
		vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
		fragmentShader: `uniform sampler2D tScene; uniform float uStrength; uniform float uCab; varying vec2 vUv;
			${SPEED_BLUR_GLSL}
			void main(){
				gl_FragColor=speedBlur(tScene,vUv,uStrength,uCab);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
		depthTest: false,
		depthWrite: false
	});
	const geometry = new THREE.PlaneGeometry(2, 2);
	const screen = new THREE.Scene();
	screen.add(new THREE.Mesh(geometry, material));
	const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	return {
		render(scene, camera, strength, cab, flow) {
			const width = renderer.domElement.width, height = renderer.domElement.height;
			if (target.width !== width || target.height !== height) target.setSize(width, height);
			material.uniforms.uStrength.value = strength;
			material.uniforms.uCab.value = cab ? 1 : 0;
			material.uniforms.uBlurFlow.value.copy(flow);
			const previous = renderer.getRenderTarget();
			try {
				renderer.setRenderTarget(target);
				renderer.render(scene, camera);
			} finally {
				renderer.setRenderTarget(previous);
			}
			renderer.render(screen, screenCamera);
		},
		dispose() { target.dispose(); geometry.dispose(); material.dispose(); }
	};
}
