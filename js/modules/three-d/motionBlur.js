export function highSpeedDetail(speedKmh, active = false) {
	const speed = Math.max(0, Number(speedKmh) || 0);
	return active ? speed > 550 : speed >= 650;
}

export function speedBlurStrength(speedKmh, reducedMotion = false) {
	if (reducedMotion) return 0;
	const t = Math.max(0, Math.min(1, ((Number(speedKmh) || 0) - 500) / 500));
	return t * t * (3 - 2 * t);
}

// One low-resolution colour target, no frame history, bloom or velocity buffers.
export function createSpeedBlur(THREE, renderer) {
	const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
	const material = new THREE.ShaderMaterial({
		uniforms: { tScene: { value: target.texture }, uStrength: { value: 0 }, uCab: { value: 0 } },
		vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
		fragmentShader: `uniform sampler2D tScene; uniform float uStrength; uniform float uCab; varying vec2 vUv;
			void main(){
				vec4 color=texture2D(tScene,vUv);
				float windshield=mix(1.0,smoothstep(0.48,0.62,vUv.y),uCab);
				vec2 stepUv=(vUv-vec2(0.5,0.57))*uStrength*0.018*windshield;
				if(windshield>0.001){
					color=(color*2.0
						+texture2D(tScene,clamp(vUv-stepUv,0.0,1.0))
						+texture2D(tScene,clamp(vUv-stepUv*2.0,0.0,1.0))
						+texture2D(tScene,clamp(vUv+stepUv,0.0,1.0))
						+texture2D(tScene,clamp(vUv+stepUv*2.0,0.0,1.0)))/6.0;
				}
				gl_FragColor=color;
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
		render(scene, camera, strength, cab) {
			const width = renderer.domElement.width, height = renderer.domElement.height;
			if (target.width !== width || target.height !== height) target.setSize(width, height);
			material.uniforms.uStrength.value = strength;
			material.uniforms.uCab.value = cab ? 1 : 0;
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
