// Reusable trackbed dust: a ring buffer of points that rise, spread and fade.
export const DUST_MIN_SPEED_KMH = 30;

export function shouldRaiseDust(speedKmh, weatherKey, wetness, underground) {
	if (underground || speedKmh < DUST_MIN_SPEED_KMH || wetness > 0.15) return false;
	return !/rain|drizzle|shower|thunder|snow|sleet|fog|mist/i.test(String(weatherKey || ''));
}

// Particles per second for one emitter at the given speed.
export function dustEmissionRate(speedKmh) {
	if (speedKmh < DUST_MIN_SPEED_KMH) return 0;
	return Math.min(70, 8 + (speedKmh - DUST_MIN_SPEED_KMH) * 0.45);
}

export function createDustEmitter(THREE, capacity = 420) {
	const positions = new Float32Array(capacity * 3);
	const velocities = new Float32Array(capacity * 3);
	const ages = new Float32Array(capacity).fill(1);
	const lifetimes = new Float32Array(capacity).fill(1);
	const sizes = new Float32Array(capacity);
	const geometry = new THREE.BufferGeometry();
	const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
	const ageAttribute = new THREE.BufferAttribute(ages, 1).setUsage(THREE.DynamicDrawUsage);
	const sizeAttribute = new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage);
	geometry.setAttribute('position', positionAttribute);
	geometry.setAttribute('age', ageAttribute);
	geometry.setAttribute('size', sizeAttribute);
	const material = new THREE.ShaderMaterial({
		uniforms: {
			uColor: { value: new THREE.Color(0xc8ad84) },
			uLight: { value: 1 },
			uPixelScale: { value: 400 }
		},
		vertexShader: `
			attribute float age;
			attribute float size;
			uniform float uPixelScale;
			varying float vAge;
			void main() {
				vAge = age;
				vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
				gl_PointSize = age >= 1.0 ? 0.0 : size * ( 0.6 + age * 2.4 ) * uPixelScale / max( 1.0, -mvPosition.z );
				gl_Position = projectionMatrix * mvPosition;
			}
		`,
		fragmentShader: `
			uniform vec3 uColor;
			uniform float uLight;
			varying float vAge;
			void main() {
				vec2 centre = gl_PointCoord - 0.5;
				float falloff = 1.0 - smoothstep( 0.18, 0.5, length( centre ) );
				float alpha = falloff * ( 1.0 - vAge ) * smoothstep( 0.0, 0.08, vAge ) * 0.34;
				if ( alpha < 0.004 ) discard;
				gl_FragColor = vec4( uColor * uLight, alpha );
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}
		`,
		transparent: true,
		depthWrite: false,
		fog: false
	});
	const points = new THREE.Points(geometry, material);
	points.frustumCulled = false;
	points.renderOrder = 2;
	let next = 0, alive = 0;
	let pending = 0;

	function emit(x, y, z, spreadX, spreadZ, driftX, driftZ, seed) {
		const index = next;
		next = (next + 1) % capacity;
		const jitter = (offset) => {
			const value = Math.sin(seed * 12.9898 + offset * 78.233) * 43758.5453;
			return value - Math.floor(value) - 0.5;
		};
		positions[index * 3] = x + jitter(1) * spreadX;
		positions[index * 3 + 1] = y + 0.15 + Math.abs(jitter(2)) * 0.4;
		positions[index * 3 + 2] = z + jitter(3) * spreadZ;
		velocities[index * 3] = driftX + jitter(4) * 1.4;
		velocities[index * 3 + 1] = 0.35 + Math.abs(jitter(5)) * 0.9;
		velocities[index * 3 + 2] = driftZ + jitter(6) * 1.4;
		ages[index] = 0;
		lifetimes[index] = 2.2 + Math.abs(jitter(7)) * 2.6;
		sizes[index] = 1.4 + Math.abs(jitter(8)) * 1.6;
	}

	// sources: [{x, y, z, driftX, driftZ}] in scene units; rate is particles per second per source.
	function update(delta, sources, rate, colour, light, pixelScale) {
		material.uniforms.uPixelScale.value = pixelScale;
		material.uniforms.uLight.value = light;
		if (colour !== undefined) material.uniforms.uColor.value.set(colour);
		pending += rate * delta * sources.length;
		let seed = performance.now() * 0.001;
		while (pending >= 1 && sources.length) {
			const source = sources[Math.floor(pending) % sources.length];
			emit(source.x, source.y, source.z, 2.4, 2.4, source.driftX, source.driftZ, seed += 1.37);
			pending -= 1;
		}
		alive = 0;
		for (let i = 0; i < capacity; i++) {
			if (ages[i] >= 1) continue;
			ages[i] = Math.min(1, ages[i] + delta / lifetimes[i]);
			const drag = Math.max(0, 1 - delta * 0.9);
			velocities[i * 3] *= drag;
			velocities[i * 3 + 1] *= drag;
			velocities[i * 3 + 2] *= drag;
			positions[i * 3] += velocities[i * 3] * delta;
			positions[i * 3 + 1] += velocities[i * 3 + 1] * delta;
			positions[i * 3 + 2] += velocities[i * 3 + 2] * delta;
			if (ages[i] < 1) alive++;
		}
		positionAttribute.needsUpdate = true;
		ageAttribute.needsUpdate = true;
		sizeAttribute.needsUpdate = true;
		points.visible = alive > 0;
	}

	// Keeps live particles in place when the scene origin is moved.
	function shift(dx, dy, dz) {
		for (let i = 0; i < capacity; i++) {
			positions[i * 3] += dx;
			positions[i * 3 + 1] += dy;
			positions[i * 3 + 2] += dz;
		}
		positionAttribute.needsUpdate = true;
	}

	function clear() {
		ages.fill(1);
		pending = 0;
		alive = 0;
		ageAttribute.needsUpdate = true;
		points.visible = false;
	}

	function dispose() {
		geometry.dispose();
		material.dispose();
	}

	return { points, update, shift, clear, dispose, get alive() { return alive; } };
}
