// Low-poly mountain ranges drawn as a backdrop ring that follows the camera. Real ranges sit 4–15 km
// away; the ring is shrunk to fit inside the camera far plane while keeping the same angular size.
const LAYERS = Object.freeze([
	{ near: 12000, far: 15000, peak: 2600, haze: 0.66 },
	{ near: 8000, far: 10000, peak: 1700, haze: 0.46 },
	{ near: 4000, far: 6000, peak: 900, haze: 0.26 }
]);
const SEGMENTS = 144;

function hashSeed(seed) {
	let value = seed | 0;
	return () => {
		value = (Math.imul(value, 1664525) + 1013904223) | 0;
		return (value >>> 0) / 4294967296;
	};
}

// Periodic ridge noise so the ring closes without a seam.
export function ridgeHeights(seed, count = SEGMENTS) {
	const random = hashSeed(seed);
	const octaves = [2, 3, 5, 8, 13, 21, 34].map((frequency, i) => ({
		frequency, phase: random() * Math.PI * 2, amplitude: 1 / Math.pow(1.55, i)
	}));
	const total = octaves.reduce((sum, octave) => sum + octave.amplitude, 0);
	return Array.from({ length: count }, (_, index) => {
		const angle = index / count * Math.PI * 2;
		let value = 0;
		for (const octave of octaves) value += octave.amplitude * (1 - Math.abs(Math.sin(octave.frequency * angle / 2 + octave.phase)));
		return Math.pow(value / total, 1.7);
	});
}

export function createMountainRange(THREE) {
	const uniforms = {
		uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
		uSunColor: { value: new THREE.Color(1, 1, 1) },
		uAmbient: { value: new THREE.Color(0.4, 0.45, 0.5) },
		uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) },
		uBody: { value: new THREE.Color(0.3, 0.38, 0.45) },
		uSnow: { value: new THREE.Color(0.95, 0.97, 1) },
		uSnowLine: { value: 0.6 },
		uHazeBoost: { value: 0 }
	};
	const material = new THREE.ShaderMaterial({
		uniforms,
		vertexShader: /* glsl */`
			attribute float aHaze;
			attribute float aHeight;
			varying vec3 vWorld;
			varying float vHaze;
			varying float vHeight;
			void main() {
				vec4 world = modelMatrix * vec4( position, 1.0 );
				vWorld = world.xyz;
				vHaze = aHaze;
				vHeight = aHeight;
				gl_Position = projectionMatrix * viewMatrix * world;
			}`,
		fragmentShader: /* glsl */`
			uniform vec3 uSunDirection;
			uniform vec3 uSunColor;
			uniform vec3 uAmbient;
			uniform vec3 uHorizon;
			uniform vec3 uBody;
			uniform vec3 uSnow;
			uniform float uSnowLine;
			uniform float uHazeBoost;
			varying vec3 vWorld;
			varying float vHaze;
			varying float vHeight;
			void main() {
				vec3 normal = normalize( cross( dFdx( vWorld ), dFdy( vWorld ) ) );
				if ( dot( normal, cameraPosition - vWorld ) < 0.0 ) normal = - normal;
				float diffuse = max( dot( normal, normalize( uSunDirection ) ), 0.0 );
				float edge = 0.035 * sin( vWorld.x * 0.21 + vWorld.z * 0.17 );
				float snow = smoothstep( uSnowLine, uSnowLine + 0.05, vHeight + edge );
				vec3 surface = mix( uBody, uSnow, snow );
				vec3 colour = surface * ( uAmbient + uSunColor * diffuse );
				float haze = clamp( vHaze + uHazeBoost + ( 1.0 - clamp( vHeight, 0.0, 1.0 ) ) * 0.2, 0.0, 0.96 );
				gl_FragColor = vec4( mix( colour, uHorizon, haze ), 1.0 );
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
		fog: false,
		depthWrite: false
	});
	const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
	mesh.frustumCulled = false;
	mesh.renderOrder = -1.2;
	mesh.visible = false;
	let scale = 0.07;

	// Layers are written far to near so nearer ridges paint over farther ones without depth writes.
	function rebuild({ seed = 1, heightScale = 1, far = 2000 } = {}) {
		scale = 0.7 * far / LAYERS[0].far;
		const positions = [], haze = [], heights = [];
		LAYERS.forEach((layer, layerIndex) => {
			const ridge = ridgeHeights(seed * 7 + layerIndex * 131);
			const random = hashSeed(seed * 13 + layerIndex);
			const radii = ridge.map(() => (layer.near + random() * (layer.far - layer.near)) * scale);
			const peaks = ridge.map(value => (0.12 + value * 0.88) * layer.peak * heightScale * scale);
			const vertex = (index, radiusFactor, height, relative) => {
				const i = index % SEGMENTS;
				const angle = i / SEGMENTS * Math.PI * 2;
				const radius = radii[i] * radiusFactor;
				positions.push(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
				haze.push(layer.haze);
				heights.push(relative);
			};
			for (let i = 0; i < SEGMENTS; i++) {
				const next = i + 1;
				const base = -0.18 * layer.peak * scale;
				const midA = peaks[i] * (0.42 + 0.16 * Math.sin(i * 2.7 + layerIndex));
				const midB = peaks[next % SEGMENTS] * (0.42 + 0.16 * Math.sin(next * 2.7 + layerIndex));
				const relA = peaks[i] / (layer.peak * heightScale * scale);
				const relB = peaks[next % SEGMENTS] / (layer.peak * heightScale * scale);
				const quad = (a0, a1, b0, b1) => {
					vertex(i, a0[0], a0[1], a0[2]); vertex(i, a1[0], a1[1], a1[2]); vertex(next, b1[0], b1[1], b1[2]);
					vertex(i, a0[0], a0[1], a0[2]); vertex(next, b1[0], b1[1], b1[2]); vertex(next, b0[0], b0[1], b0[2]);
				};
				quad([0.94, base, 0], [0.975, midA, relA * 0.45], [0.94, base, 0], [0.975, midB, relB * 0.45]);
				quad([0.975, midA, relA * 0.45], [1, peaks[i], relA], [0.975, midB, relB * 0.45], [1, peaks[next % SEGMENTS], relB]);
			}
		});
		mesh.geometry.dispose();
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('aHaze', new THREE.Float32BufferAttribute(haze, 1));
		geometry.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
		mesh.geometry = geometry;
	}

	// The ring keeps camera x/z; its base sits where the ground would appear from the camera height.
	function follow(camera) {
		mesh.position.set(camera.position.x, camera.position.y * (1 - scale), camera.position.z);
	}

	function dispose() {
		mesh.geometry.dispose();
		material.dispose();
	}

	return { mesh, uniforms, rebuild, follow, dispose, get scale() { return scale; } };
}
