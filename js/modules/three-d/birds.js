// Small distant flocks: one instanced two-triangle bird, wings flapped in the vertex shader.
const FLOCKS = Object.freeze([
	{ birds: 9, radius: 260, height: 85, speed: 0.045, phase: 0.4 },
	{ birds: 7, radius: 410, height: 120, speed: -0.032, phase: 2.3 },
	{ birds: 11, radius: 190, height: 70, speed: 0.055, phase: 4.1 },
	{ birds: 6, radius: 340, height: 140, speed: -0.04, phase: 5.4 }
]);

export function birdCount() {
	return FLOCKS.reduce((sum, flock) => sum + flock.birds, 0);
}

// Loose V formation behind the leader, in metres along (back) and across the flight direction.
export function formationOffset(index) {
	if (index === 0) return { back: 0, across: 0, rise: 0 };
	const rank = Math.ceil(index / 2);
	const side = index % 2 ? 1 : -1;
	return { back: rank * 3.2 + (index % 3) * 0.6, across: side * rank * 2.6, rise: ((index * 7) % 5 - 2) * 0.35 };
}

export function createBirds(THREE) {
	const geometry = new THREE.BufferGeometry();
	// Nose at +z; each wing is one triangle whose outer tip flaps.
	geometry.setAttribute('position', new THREE.Float32BufferAttribute([
		0, 0, 0.45, -1, 0, -0.15, 0, 0, -0.35,
		0, 0, 0.45, 0, 0, -0.35, 1, 0, -0.15
	], 3));
	geometry.computeVertexNormals();
	const uniforms = { uTime: { value: 0 } };
	const material = new THREE.MeshBasicMaterial({ color: 0x23262a, side: THREE.DoubleSide });
	material.onBeforeCompile = shader => {
		shader.uniforms.uTime = uniforms.uTime;
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nuniform float uTime;')
			.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
	float birdPhase = instanceMatrix[ 3 ].x * 0.37 + instanceMatrix[ 3 ].z * 0.21;
#else
	float birdPhase = 0.0;
#endif
	transformed.y += sin( uTime * 9.0 + birdPhase ) * abs( position.x ) * 0.6;`);
	};
	material.customProgramCacheKey = () => 'transport-birds';
	const total = birdCount();
	const mesh = new THREE.InstancedMesh(geometry, material, total);
	mesh.frustumCulled = false;
	mesh.visible = false;
	const matrix = new THREE.Matrix4();
	const position = new THREE.Vector3();
	const quaternion = new THREE.Quaternion();
	const scale = new THREE.Vector3(0.85, 0.85, 0.85);
	const up = new THREE.Vector3(0, 1, 0);
	const forwardAxis = new THREE.Vector3(0, 0, 1);
	const bankQuaternion = new THREE.Quaternion();

	function update(time, center, groundY, visible, density = 1) {
		mesh.visible = visible;
		if (!visible) {
			mesh.count = 0;
			return;
		}
		uniforms.uTime.value = time;
		const safeDensity = Number.isFinite(density) ? Math.max(0, Math.min(1, density)) : 1;
		const targetCount = Math.floor(total * safeDensity);
		let index = 0;
		for (const flock of FLOCKS) {
			if (index >= targetCount) break;
			const angle = flock.phase + time * flock.speed;
			const heading = angle + Math.sign(flock.speed) * Math.PI / 2;
			const forwardX = Math.cos(heading), forwardZ = Math.sin(heading);
			const leadX = center.x + Math.cos(angle) * flock.radius;
			const leadZ = center.z + Math.sin(angle) * flock.radius;
			bankQuaternion.setFromAxisAngle(forwardAxis, Math.sign(flock.speed) * 0.22);
			for (let bird = 0; bird < flock.birds; bird++) {
				if (index >= targetCount) break;
				const offset = formationOffset(bird);
				const wobble = Math.sin(time * 0.7 + bird * 1.9) * 0.8;
				position.set(
					leadX - forwardX * offset.back - forwardZ * (offset.across + wobble),
					groundY + flock.height + offset.rise + Math.sin(time * 0.5 + bird) * 0.6,
					leadZ - forwardZ * offset.back + forwardX * (offset.across + wobble)
				);
				quaternion.setFromAxisAngle(up, Math.atan2(forwardX, forwardZ));
				quaternion.multiply(bankQuaternion);
				mesh.setMatrixAt(index++, matrix.compose(position, quaternion, scale));
			}
		}
		mesh.count = index;
		mesh.instanceMatrix.needsUpdate = true;
	}

	function dispose() {
		geometry.dispose();
		material.dispose();
		mesh.dispose();
	}

	return { mesh, uniforms, update, dispose };
}
