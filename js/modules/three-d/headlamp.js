const technologies = {
	led: { colour: 0xe8f5ff, output: 1, spread: 1 },
	halogen: { colour: 0xffd4a2, output: 0.77, spread: 1.13 },
	neon: { colour: 0xb2e7ff, output: 0.66, spread: 1.24 }
};

const beams = {
	low: { reach: 95, spread: 0.28, pitch: 0.063, candela: 4200, penumbra: 0.52 },
	high: { reach: 230, spread: 0.15, pitch: 0.018, candela: 19600, penumbra: 0.43 }
};

export const HEADLAMP_Y = 2.28;
export const HEADLAMP_Z = -8.84;
// The beam is projected from the driver's eye point so it starts at the cab camera.
export const CAB_EYE = Object.freeze({ x: 0, y: 3.7, z: -7 });

export function normalizeHeadlamp(setting) {
	const { type, beam, intensity } = setting ?? {};
	const level = Number(intensity ?? 100);
	return {
		type: Object.hasOwn(technologies, type) ? type : 'led',
		beam: Object.hasOwn(beams, beam) ? beam : 'low',
		intensity: Number.isFinite(level) ? Math.round(Math.min(100, Math.max(0, level))) : 100
	};
}

export function headlampOptics(setting) {
	const { type, beam, intensity } = normalizeHeadlamp(setting);
	const { colour, output, spread } = technologies[type];
	const optics = beams[beam];
	return { colour, reach: optics.reach, angle: optics.spread * spread, pitch: optics.pitch,
		intensity: optics.candela * output * intensity / 100, penumbra: optics.penumbra, beam };
}

export function createHeadlampPattern(THREE, beam) {
	const size = 64;
	const data = new Uint8Array(size * size * 4);
	for (let row = 0; row < size; row++) {
		for (let column = 0; column < size; column++) {
			const x = (column + 0.5) * 2 / size - 1;
			const y = (row + 0.5) * 2 / size - 1;
			const dipped = beam === 'low';
			const cutoff = dipped ? 1 - THREE.MathUtils.smoothstep(y, 0.20, 0.29) : 1;
			const hotY = dipped ? y + 0.05 : y;
			const hotspot = Math.exp(-x * x * 2.5 - hotY * hotY * (dipped ? 12 : 4.5));
			const value = Math.round(255 * cutoff * (0.32 + 0.68 * hotspot));
			const index = (row * size + column) * 4;
			data.set([value, value, value, 255], index);
		}
	}
	const texture = new THREE.DataTexture(data, size, size);
	texture.minFilter = THREE.LinearFilter;
	texture.magFilter = THREE.LinearFilter;
	texture.needsUpdate = true;
	return texture;
}

export function createHeadlampHaze(THREE) {
	const geometry = new THREE.CylinderGeometry(0, 1, 1, 32, 1, true);
	geometry.translate(0, -0.5, 0);
	geometry.rotateX(Math.PI / 2);
	const material = new THREE.ShaderMaterial({
		transparent: true, depthWrite: false, side: THREE.BackSide,
		uniforms: { tint: { value: new THREE.Color() }, density: { value: 0 } },
		vertexShader: `
			varying vec3 vNormal;
			varying vec3 vView;
			varying float vAlong;
			void main() {
				vec4 view = modelViewMatrix * vec4(position, 1.0);
				vView = -view.xyz;
				vNormal = normalize(normalMatrix * normal);
				vAlong = -position.z;
				gl_Position = projectionMatrix * view;
			}`,
		fragmentShader: `
			uniform vec3 tint;
			uniform float density;
			varying vec3 vNormal;
			varying vec3 vView;
			varying float vAlong;
			void main() {
				float edge = abs(dot(normalize(vNormal), normalize(vView)));
				float fade = smoothstep(0.03, 0.16, vAlong) * (1.0 - smoothstep(0.18, 1.0, vAlong));
				gl_FragColor = vec4(tint, density * fade * smoothstep(0.0, 0.55, edge));
				#include <colorspace_fragment>
			}`
	});
	const mesh = new THREE.Mesh(geometry, material);
	mesh.userData.ownedMaterial = true;
	return mesh;
}
