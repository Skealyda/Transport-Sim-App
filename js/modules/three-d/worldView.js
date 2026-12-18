import { createWorldRoute } from './worldRoute.js';
import { generateCorridorSceneryRange, generateMappedWoodTrees } from './scenery.js';
import { createTunnelLining, nearestTunnelLampDistances, tunnelAccessLadders, tunnelLampDistance, tunnelLightingBand, tunnelFixture, tunnelFinish, tunnelLightFade, tunnelProfile, tunnelRockPockets, tunnelSigns, tunnelWorkerMotion, tunnelWorkSpots, platformGap } from './tunnel.js';
import { patchTunnelFinish, TUNNEL_STYLES } from './tunnelFinishes.js';
export { nearestTunnelLampDistances, tunnelLampDistance, tunnelLightingBand } from './tunnel.js';
import { pointInPolygon } from './geoScenery.js';
import { createTreeModels, SPECIES, TREE_SPECIES } from './treeModels.js';
import { createHillField } from './hills.js';
import { createTerrainField, normalizeGrassPattern, normalizeTerrainDetail, shapeCoastline, TERRAIN_UPDATE_METRES } from './terrain.js';
import { weatherVisuals, WORLD_WEATHER_LABELS } from './worldWeather.js';
import { createSurfaceDetails } from './surfaceDetails.js';
import { showWorldNotice } from './worldNotices.js';
import { createCabControls } from './cabControls.js';
import { createFramePacer } from '../framePacing.js';
import { createProceduralTrain, disposeProceduralTrain, trainCarOffset } from './trainModel.js';
import { keepStableFeatureAtDensity, normalizeGraphicsOverrides, normalizeRenderDistance, readGraphicsTelemetry, resolveGraphicsQuality } from '../graphicsQuality.js';
import { BIOMES, foliagePalette, normalizeBiomeChunkKm, normalizeBiomeSetting, resolveBiome, resolveRouteBiome, selectRegionalTheme, variedColour } from './biomes.js';
import { getRegionalAtlas, loadRegionalAtlas } from './regionalAtlas.js';
import { createBuildingKits, kitForOsmBuilding, kitTint } from './buildingModels.js';
import { celestialToScene, lunarDirection, moonIllumination } from './celestial.js';
import { createMaterialEffects } from './materialEffects.js';
import { createMountainRange } from './mountains.js';
import { createGroundCoverModels, generateGroundCover, groundCoverCells } from './groundCover.js';
import { boundaryVariation, createRockGeometries, fieldBoundaryLayout, keepRockCandidate, rockCluster, slopeAt, STEEP_SLOPE } from './outcrops.js';
import { createBirds } from './birds.js';
import { ACTOR_ANIMATION_INTERVAL_MS, ACTOR_ANIMATION_RANGE_METRES, ACTOR_CAPACITY, actorCaps, actorMotion, createActorModels, generateActors } from './actors.js';
import { createDustEmitter, dustEmissionRate, shouldRaiseDust } from './dust.js';
import { drawSignFace, spectatorLayout, spectatorSpots, stationBays, stationLightFixtures, waveAngle } from './trackside.js';
import { CAB_EYE, createHeadlampHaze, createHeadlampPattern, headlampOptics } from './headlamp.js';
import { createStreamingQueue } from './streaming.js';
import { createSpeedBlur, highSpeedDetail, configuredMotionBlur } from './motionBlur.js';
import { offsetPosition } from './pose.js';
import { getDemSource } from '../terrainElevation.js';
import { getRouteElevationProfile } from '../routeElevation.js';

const DEG = Math.PI / 180;
const METRES = 111195;
const SCENERY_CHUNK_METRES = 320;
const COAST_AREA_SIZE = 6200;

function featureSeed(feature) {
	return Number.isFinite(feature.seed) ? feature.seed
		: (Math.round((feature.lat || 0) * 1e5) * 73856093) ^ (Math.round((feature.lng || 0) * 1e5) * 19349663);
}

function local(point, origin) {
	const longitude = ((point.lng - origin.lng + 540) % 360) - 180;
	return { x: longitude * Math.cos(origin.lat * DEG) * METRES, z: -(point.lat - origin.lat) * METRES };
}

// Approximate solar direction from UTC and position, independent of the device time zone.
export function solarDirection(date, lat, lng) {
	const start = Date.UTC(date.getUTCFullYear(), 0, 0);
	const day = (date.getTime() - start) / 86400000;
	const declination = 23.44 * DEG * Math.sin(2 * Math.PI * (day - 81) / 365.24);
	const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
	const hourAngle = (utcHours + lng / 15 - 12) * 15 * DEG;
	const latitude = lat * DEG;
	return {
		east: -Math.cos(declination) * Math.sin(hourAngle),
		north: Math.cos(latitude) * Math.sin(declination) - Math.sin(latitude) * Math.cos(declination) * Math.cos(hourAngle),
		up: Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle)
	};
}

export function solarElevation(date, lat, lng) {
	return Math.asin(Math.max(-1, Math.min(1, solarDirection(date, lat, lng).up)));
}

export function resolveEnvironmentDate(date, longitude, setting = {}) {
	if (setting.timeMode !== 'custom') return new Date(date);
	const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(setting.customTime || '');
	if (!match) return new Date(date);
	const result = new Date(date);
	const solarMinutes = Number(match[1]) * 60 + Number(match[2]) - longitude / 15 * 60;
	const utcDay = Date.UTC(result.getUTCFullYear(), result.getUTCMonth(), result.getUTCDate());
	return new Date(utcDay + solarMinutes * 60000);
}

export function resolveEnvironmentWeather(automaticCondition, setting = {}) {
	return setting.weather && setting.weather !== 'live'
		? WORLD_WEATHER_LABELS[setting.weather] || setting.weather
		: automaticCondition;
}

const WET_WEATHER = /rain|drizzle|shower|thunder|storm/i;

export function isWetWeather(weatherKey) {
	return WET_WEATHER.test(String(weatherKey || ''));
}

// 0 at midday and in full night, 1 while the sun sits just above or on the horizon.
export function sunsetStrength(elevation, overcast = false) {
	const smooth = (edge0, edge1, value) => {
		const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
		return t * t * (3 - 2 * t);
	};
	return (1 - smooth(0.03, 0.38, elevation)) * smooth(-0.14, -0.02, elevation) * (overcast ? 0.35 : 1);
}

// Height-fog density per metre at the fog base: thick in fog, light haze on clear days, extra mist at low sun.
export function heightFogDensity(weatherKey, lowSun = 0, underground = false) {
	if (underground) return 0;
	const weather = String(weatherKey || '');
	const base = /fog|mist/i.test(weather) ? 0.0035 : /haze/i.test(weather) ? 0.0017
		: /rain|drizzle|shower|thunder|storm|cloud|overcast|snow/i.test(weather) ? 0.0012 : 0.0004;
	return base + Math.max(0, Math.min(1, lowSun)) * 0.0009;
}

// Sway strength from live wind (km/h), with storms adding gusts; unknown wind gives a light breeze.
export function windStrength(windSpeed, weatherKey) {
	const kmh = Number(windSpeed);
	const base = Number.isFinite(kmh) ? kmh / 35 : 0.25;
	const weather = String(weatherKey || '');
	const storm = /thunder|storm|squall/i.test(weather) ? 0.5 : WET_WEATHER.test(weather) ? 0.2 : 0;
	return Math.max(0, Math.min(1.4, base + storm));
}

export function createWorldView(THREE, container, state, onError, cabActions, isOcean) {
	const cabAssistButton = document.getElementById('world3dAssist');
	const renderer = new THREE.WebGLRenderer({ antialias: !state.isMobileDevice, powerPreference: 'high-performance' });
	function currentGraphicsConfig(quality = state.graphicsQuality || 'balanced') {
		return resolveGraphicsQuality(quality, {
			devicePixelRatio: window.devicePixelRatio || 1,
			mobile: !!state.isMobileDevice,
			performanceMode: !!state.performanceModeEnabled,
			viewportWidth: window.innerWidth,
			renderDistance: state.world3dEnvironment?.renderDistance,
			graphicsOverrides: state.world3dEnvironment?.graphicsOverrides
		});
	}
	let graphics = currentGraphicsConfig();
	renderer.setPixelRatio(graphics.pixelRatio);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
	renderer.shadowMap.enabled = graphics.shadows;
	renderer.shadowMap.type = THREE.PCFSoftShadowMap;
	renderer.setClearColor(0xbcdcee);
	container.appendChild(renderer.domElement);
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0xbcdcee);
	scene.fog = new THREE.Fog(0xbcdcee, graphics.fogNear, graphics.fogFar);
	const camera = new THREE.PerspectiveCamera(57, 1, 0.1, graphics.maxViewDistance);
	const skyUniforms = {
		zenith: { value: new THREE.Color(0x3f83cf) },
		horizon: { value: new THREE.Color(0xdcebe8) },
		sunDirection: { value: new THREE.Vector3(0, 1, 0) },
		sunIntensity: { value: 1 },
		sunset: { value: 0 },
		sunsetOrange: { value: new THREE.Color(0xff7a32) },
		sunsetPink: { value: new THREE.Color(0xe98aa6) },
		glowIntensity: { value: 0 },
		cloudCover: { value: 0.22 },
		cloudDrift: { value: 0 },
		cloudDetail: { value: 1 },
		cloudLight: { value: 1 }
	};
	// Gradient sky with a warm sunrise/sunset band hugging the horizon near the sun and a wide soft glow.
	const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.ShaderMaterial({
		uniforms: skyUniforms,
		vertexShader: 'varying vec3 vDirection; void main(){ vDirection=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
		fragmentShader: `uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDirection; uniform float sunIntensity;
			uniform float sunset; uniform vec3 sunsetOrange; uniform vec3 sunsetPink; uniform float glowIntensity;
			uniform float cloudCover, cloudDrift, cloudDetail, cloudLight;
			varying vec3 vDirection;
			float cloudHash(vec2 p) {
				p = fract(p * vec2(0.1031, 0.1030));
				p += dot(p, p.yx + 33.33);
				return fract((p.x + p.y) * p.x);
			}
			float cloudNoise(vec2 p) {
				vec2 i=floor(p), f=fract(p);
				f=f*f*(3.0-2.0*f);
				return mix(mix(cloudHash(i),cloudHash(i+vec2(1,0)),f.x),
					mix(cloudHash(i+vec2(0,1)),cloudHash(i+1.0),f.x),f.y);
			}
			void main(){
				vec3 d=normalize(vDirection);
				vec3 s=normalize(sunDirection);
				float h=smoothstep(-0.08,0.7,d.y);
				vec3 color=mix(horizon,zenith,h);
				float facing=max(dot(d,s),0.0);
				float band=sunset*(1.0-smoothstep(-0.05,0.45,d.y))*(0.25+0.75*facing*facing);
				vec3 warm=mix(sunsetOrange,sunsetPink,smoothstep(0.03,0.32,d.y));
				color=mix(color,warm,clamp(band,0.0,0.92));
				color+=vec3(1.0,0.7,0.42)*pow(facing,8.0)*glowIntensity;
				color+=vec3(1.0,0.83,0.55)*pow(facing,384.0)*sunIntensity;
				if (d.y > 0.025) {
					vec2 p=d.xz/(d.y+0.20)*3.2+vec2(cloudDrift,cloudDrift*0.27);
					float broad=cloudNoise(p);
					float body=broad*0.63+cloudNoise(p*2.35+13.0)*0.27;
					if (cloudDetail > 0.8) body+=cloudNoise(p*5.7-8.0)*0.10;
					else body+=0.05;
					float edge=mix(0.79,0.20,cloudCover);
					float opacity=smoothstep(edge,edge+0.16,body);
					float wisps=smoothstep(0.53,0.84,cloudNoise(p*vec2(0.65,1.8)+26.0))*0.27*cloudCover;
					float lightEdge=clamp(0.60+facing*0.25+(broad-body),0.0,1.0);
					vec3 cloud=mix(vec3(0.17,0.21,0.27),vec3(0.94,0.96,1.0),lightEdge*cloudLight);
					cloud=mix(cloud,warm,sunset*facing*0.44);
					color=mix(color,cloud,max(opacity,wisps)*smoothstep(0.025,0.16,d.y)*cloudLight);
				}
				gl_FragColor=vec4(color,1.0);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
		side: THREE.BackSide,
		depthWrite: false,
		fog: false
	}));
	sky.frustumCulled = false;
	sky.renderOrder = -2;
	scene.add(sky);
	// Fixed star field in equatorial coordinates, rotated each frame to the observer's sidereal time.
	const starCount = 1400;
	const starPositions = new Float32Array(starCount * 3);
	const starColours = new Float32Array(starCount * 3);
	let starSeed = 977;
	const starRandom = () => {
		starSeed = (Math.imul(starSeed, 1664525) + 1013904223) >>> 0;
		return starSeed / 4294967296;
	};
	for (let i = 0; i < starCount; i++) {
		const z = starRandom() * 2 - 1;
		const angle = starRandom() * Math.PI * 2;
		const ring = Math.sqrt(1 - z * z);
		starPositions.set([ring * Math.cos(angle), ring * Math.sin(angle), z], i * 3);
		const brightness = 0.28 + Math.pow(starRandom(), 3) * 0.72;
		const tint = starRandom();
		starColours.set([brightness * (tint > 0.8 ? 1 : 0.86), brightness * 0.92, brightness * (tint < 0.3 ? 0.78 : 1)], i * 3);
	}
	const starGeometry = new THREE.BufferGeometry();
	starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
	starGeometry.setAttribute('color', new THREE.BufferAttribute(starColours, 3));
	// Additive and opaque-pass so terrain and mountains drawn later cover the stars.
	const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({
		size: state.isMobileDevice ? 2.6 : 2.1, sizeAttenuation: false, vertexColors: true, color: 0x000000,
		blending: THREE.AdditiveBlending, depthWrite: false, fog: false
	}));
	stars.frustumCulled = false;
	stars.matrixAutoUpdate = false;
	stars.renderOrder = -1.9;
	stars.visible = false;
	scene.add(stars);
	const moonUniforms = {
		uSunLocal: { value: new THREE.Vector3(0, 0, 1) },
		uBrightness: { value: 0 },
		uColor: { value: new THREE.Color(0xf4f1e4) }
	};
	const moon = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
		uniforms: moonUniforms,
		vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
		fragmentShader: `uniform vec3 uSunLocal; uniform float uBrightness; uniform vec3 uColor; varying vec2 vUv;
			void main(){
				vec2 p=(vUv-0.5)*2.0;
				float r=dot(p,p);
				if(r>1.0) discard;
				vec3 n=vec3(p,sqrt(1.0-r));
				float lit=smoothstep(-0.06,0.12,dot(n,normalize(uSunLocal)));
				float mare=0.88+0.12*sin(p.x*7.0+1.3)*sin(p.y*5.0-0.4);
				float edge=1.0-smoothstep(0.9,1.0,r);
				vec3 color=uColor*mare*mix(0.035,1.0,lit)*uBrightness*edge;
				gl_FragColor=vec4(color,1.0);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		fog: false
	}));
	moon.frustumCulled = false;
	moon.renderOrder = -1.5;
	moon.visible = false;
	scene.add(moon);
	const mountains = createMountainRange(THREE);
	scene.add(mountains.mesh);
	const ambient = new THREE.HemisphereLight(0xdfeeff, 0x7c8d52, 1.4);
	scene.add(ambient);
	const sun = new THREE.DirectionalLight(0xffe2a8, 2.2);
	sun.position.set(-80, 160, -120);
	sun.castShadow = renderer.shadowMap.enabled;
	sun.shadow.mapSize.set(graphics.shadowMapSize, graphics.shadowMapSize);
	Object.assign(sun.shadow.camera, { left: -100, right: 100, top: 100, bottom: -100, near: 1, far: 500 });
	sun.shadow.camera.updateProjectionMatrix();
	sun.shadow.bias = -0.0004;
	scene.add(sun);
	scene.add(sun.target);
	const tunnelLights = Array.from({ length: 3 }, () => {
		const light = new THREE.PointLight(0xe7d9bb, 0, 55, 2);
		light.castShadow = false;
		scene.add(light);
		return light;
	});
	const headlight = new THREE.SpotLight(0xe8f5ff, 0);
	const headlampPatterns = { low: createHeadlampPattern(THREE, 'low'), high: createHeadlampPattern(THREE, 'high') };
	const headlampHaze = createHeadlampHaze(THREE);
	const beamDirection = new THREE.Vector3();
	const forwardAxis = new THREE.Vector3(0, 0, -1);
	scene.add(headlight, headlight.target, headlampHaze);
	// Dim blue moonlight; it stays in the scene at zero intensity so lighting never forces a recompile.
	const moonLight = new THREE.DirectionalLight(0x9db8ff, 0);
	moonLight.castShadow = false;
	scene.add(moonLight, moonLight.target);
	// Clean saturated meadow with soft colour patches instead of pixel noise; repainted per landscape theme.
	const grassCanvas = document.createElement('canvas');
	grassCanvas.width = 256;
	grassCanvas.height = 256;
	const grassContext = grassCanvas.getContext('2d');
	const hexColour = value => `#${value.toString(16).padStart(6, '0')}`;
	function paintGrass(base, patches) {
		let grassSeed = 193;
		const grassRandom = () => {
			grassSeed = (Math.imul(grassSeed, 1664525) + 1013904223) >>> 0;
			return grassSeed / 4294967296;
		};
		grassContext.globalAlpha = 1;
		grassContext.fillStyle = hexColour(base);
		grassContext.fillRect(0, 0, 256, 256);
		if (normalizeGrassPattern(state.world3dEnvironment?.grassPattern) === 'off') return;
		grassContext.globalAlpha = 0.45;
		for (let i = 0; i < 110; i++) {
			const x = grassRandom() * 256;
			const y = grassRandom() * 256;
			const radius = 10 + grassRandom() * 34;
			const squash = 0.5 + grassRandom() * 0.55;
			const tilt = grassRandom() * Math.PI;
			grassContext.fillStyle = hexColour(patches[i % patches.length]);
			for (const wrapX of [-256, 0, 256]) {
				for (const wrapY of [-256, 0, 256]) {
					grassContext.beginPath();
					grassContext.ellipse(x + wrapX, y + wrapY, radius, radius * squash, tilt, 0, Math.PI * 2);
					grassContext.fill();
				}
			}
		}
		grassContext.globalAlpha = 1;
	}
	paintGrass(0x6ea351, [0x7fb257, 0x639a47, 0x8aac5e, 0x5d9343, 0x96b260]);
	const grassTexture = new THREE.CanvasTexture(grassCanvas);
	grassTexture.colorSpace = THREE.SRGBColorSpace;
	grassTexture.wrapS = grassTexture.wrapT = THREE.RepeatWrapping;
	grassTexture.repeat.set(26, 26);
	const concreteCanvas = document.createElement('canvas');
	concreteCanvas.width = concreteCanvas.height = 128;
	const concreteContext = concreteCanvas.getContext('2d');
	concreteContext.fillStyle = '#d4d4cd';
	concreteContext.fillRect(0, 0, 128, 128);
	concreteContext.fillStyle = '#c4c6bf';
	concreteContext.fillRect(0, 0, 128, 2);
	concreteContext.fillRect(0, 63, 128, 2);
	concreteContext.fillRect(0, 0, 2, 64);
	concreteContext.fillRect(64, 64, 2, 64);
	let concreteSeed = 317;
	for (let i = 0; i < 1200; i++) {
		concreteSeed = (Math.imul(concreteSeed, 1664525) + 1013904223) >>> 0;
		concreteContext.fillStyle = i % 2 ? '#c9cac3' : '#dcddd5';
		concreteContext.fillRect(concreteSeed & 127, (concreteSeed >>> 8) & 127, 1, 1);
	}
	concreteContext.globalAlpha = 0.16;
	for (let i = 0; i < 22; i++) {
		concreteSeed = (Math.imul(concreteSeed, 1664525) + 1013904223) >>> 0;
		concreteContext.fillStyle = i % 3 ? '#626a61' : '#f1ecdb';
		concreteContext.fillRect(concreteSeed & 127, 0, 1 + (concreteSeed % 5), 18 + ((concreteSeed >>> 8) % 110));
	}
	concreteContext.globalAlpha = 1;
	const concreteTexture = new THREE.CanvasTexture(concreteCanvas);
	concreteTexture.colorSpace = THREE.SRGBColorSpace;
	concreteTexture.wrapS = concreteTexture.wrapT = THREE.RepeatWrapping;
	let satelliteTexture = null;
	let satelliteScenery = null;
	// White birch bark with short dark horizontal marks.
	const birchCanvas = document.createElement('canvas');
	birchCanvas.width = 64;
	birchCanvas.height = 128;
	const birchContext = birchCanvas.getContext('2d');
	birchContext.fillStyle = '#ebe9e1';
	birchContext.fillRect(0, 0, 64, 128);
	let birchSeed = 421;
	const birchRandom = () => {
		birchSeed = (Math.imul(birchSeed, 1664525) + 1013904223) >>> 0;
		return birchSeed / 4294967296;
	};
	for (let i = 0; i < 46; i++) {
		birchContext.fillStyle = i % 3 ? '#2d2925' : '#5b554d';
		const width = 5 + birchRandom() * 20;
		const x = birchRandom() * 64;
		const y = birchRandom() * 128;
		const height = 1.5 + birchRandom() * 2.5;
		birchContext.fillRect(x, y, width, height);
		if (x + width > 64) birchContext.fillRect(x - 64, y, width, height);
	}
	const birchTexture = new THREE.CanvasTexture(birchCanvas);
	birchTexture.colorSpace = THREE.SRGBColorSpace;
	birchTexture.wrapS = birchTexture.wrapT = THREE.RepeatWrapping;

	const materials = {
		grass: new THREE.MeshStandardMaterial({ map: grassTexture, color: 0xffffff, roughness: 1 }),
		ballast: new THREE.MeshStandardMaterial({ color: 0x6e675a, roughness: 1 }),
		rail: new THREE.MeshStandardMaterial({ color: 0xb7bdbe, metalness: 0.55, roughness: 0.5 }),
		sleeper: new THREE.MeshStandardMaterial({ color: 0x51483c, roughness: 0.95 }),
		trunk: new THREE.MeshLambertMaterial({ color: 0x6b4e33 }),
		// Leaf materials stay white so each instance's own colour shows unchanged.
		leaf: new THREE.MeshLambertMaterial({ color: 0xffffff }),
		palmLeaf: new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
		cactus: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
		birchBark: new THREE.MeshLambertMaterial({ color: 0xffffff, map: birchTexture }),
		bamboo: new THREE.MeshLambertMaterial({ color: 0x86a54d }),
		groundCover: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
		rock: new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.93 }),
		building: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }),
		stoneWall: new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.96 }),
		fence: new THREE.MeshLambertMaterial({ color: 0x86684a }),
		road: new THREE.MeshStandardMaterial({ color: 0x55544f, roughness: 0.9 }),
		spectator: new THREE.MeshLambertMaterial({ color: 0xffffff }),
		wall: new THREE.MeshLambertMaterial({ color: 0xe7dec2 }),
		roof: new THREE.MeshLambertMaterial({ color: 0x9c5a40 }),
		tunnel: new THREE.MeshLambertMaterial({ color: 0x90999a, map: concreteTexture, side: THREE.DoubleSide }),
		tunnelLining: new THREE.MeshLambertMaterial({ color: 0xb4bbb7, map: concreteTexture, vertexColors: true, emissive: 0x718078, side: THREE.DoubleSide }),
		stationAccent: new THREE.MeshLambertMaterial({ color: 0x245e75, emissive: 0x15313b }),
		stationColumn: new THREE.MeshLambertMaterial({ color: 0xe4ded0, emissive: 0x49463b }),
		stationPaving: new THREE.MeshLambertMaterial({ color: 0xa6b1b3, emissive: 0x383e40 }),
		stationGlass: new THREE.MeshLambertMaterial({ color: 0x467782, emissive: 0x172f34 }),
		stationLamp: new THREE.MeshBasicMaterial({ color: 0xffedce }),
		platform: new THREE.MeshLambertMaterial({ color: 0xbfc4bf, emissive: 0x44443b }),
		edge: new THREE.MeshBasicMaterial({ color: 0xe6c64f }),
		lamp: new THREE.MeshBasicMaterial({ color: 0xdcd8c7 }),
		water: new THREE.MeshStandardMaterial({ color: 0x327487, roughness: 0.26, side: THREE.DoubleSide }),
		ocean: new THREE.MeshStandardMaterial({ color: 0x16465b, roughness: 0.2 }),
		farmland: new THREE.MeshLambertMaterial({ color: 0xbfa75e, side: THREE.DoubleSide }),
		cropland: new THREE.MeshLambertMaterial({ color: 0x7da649, side: THREE.DoubleSide }),
		furrow: new THREE.MeshLambertMaterial({ color: 0x97854e }),
		hill: new THREE.MeshLambertMaterial({ color: 0x6f9c59, flatShading: true }),
		terrain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }),
		window: new THREE.MeshStandardMaterial({ color: 0x243b4a, roughness: 0.25, metalness: 0.2 }),
		dark: new THREE.MeshLambertMaterial({ color: 0x303a3e }),
		white: new THREE.MeshLambertMaterial({ color: 0xe4ded0 })
	};
	materials.tunnelLining.onBeforeCompile = patchTunnelFinish;
	const surfaceDetails = createSurfaceDetails(THREE);
	surfaceDetails.patch(materials.grass, 'grass');
	surfaceDetails.patch(materials.terrain, 'terrain');
	surfaceDetails.patch(materials.farmland, 'soil');
	surfaceDetails.patch(materials.cropland, 'crop');
	surfaceDetails.patch(materials.water, 'water');
	surfaceDetails.patch(materials.ocean, 'ocean');
	// Shared shader patches: valley height fog with a sun-side tint, plus wind sway for plants.
	const effects = createMaterialEffects(THREE);
	const SWAY = { trunk: 0.012, leaf: 0.012, birchBark: 0.012, palmLeaf: 0.016, bamboo: 0.016, groundCover: 0.35 };
	const snowSurfaces = new Set(['leaf', 'palmLeaf', 'rock', 'building', 'stoneWall', 'roof', 'hill']);
	for (const [name, material] of Object.entries(materials)) effects.patch(material, { sway: SWAY[name] || 0, snow: snowSurfaces.has(name) });
	// Rain darkens these surfaces and lowers their roughness; base values are kept to restore dry weather.
	const wetSurfaces = [[materials.grass, 0.55], [materials.terrain, 0.55], [materials.ballast, 0.42],
		[materials.sleeper, 0.5], [materials.rail, 0.22], [materials.road, 0.35]]
		.map(([material, wetRoughness]) => ({ material, wetRoughness, colour: material.color.clone(), roughness: material.roughness }));
	let appliedWetness = 0;
	// Draw-call telemetry covers only the visible frame, not reflection-map or post-processing passes.
	renderer.info.autoReset = false;
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), materials.grass);
	// Opaque earth beneath the surface so portal cuttings show soil instead of sky.
	const underlay = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), new THREE.MeshLambertMaterial({ color: 0x4f463a }));
	const groundSnow = new THREE.Mesh(
		new THREE.PlaneGeometry(5000, 5000),
		new THREE.MeshStandardMaterial({ color: 0xeaf5fa, transparent: true, opacity: 0, roughness: 0.96, depthWrite: false })
	);
	const terrain = new THREE.Mesh(new THREE.BufferGeometry(), materials.terrain);
	const terrainSnow = new THREE.Mesh(new THREE.BufferGeometry(), groundSnow.material);
	const ocean = new THREE.Mesh(new THREE.PlaneGeometry(COAST_AREA_SIZE * 4, COAST_AREA_SIZE * 4), materials.ocean);
	ocean.rotation.x = -Math.PI / 2;
	ocean.visible = false;
	ocean.receiveShadow = true;
	surfaceDetails.patch(groundSnow.material, 'land');
	surfaceDetails.patch(underlay.material, 'land');
	const treeModels = createTreeModels(THREE);
	const distantTreeModels = createTreeModels(THREE, { lowDetail: true });
	const buildingKits = createBuildingKits(THREE);
	const rockGeometries = createRockGeometries(THREE, 2);
	const groundCoverModels = createGroundCoverModels(THREE);
	const GROUND_COVER_CAPACITY = 1100;
	const groundCoverMeshes = Object.fromEntries(Object.entries(groundCoverModels).map(([kind, geometry]) => {
		const mesh = new THREE.InstancedMesh(geometry, materials.groundCover, GROUND_COVER_CAPACITY);
		mesh.count = 0;
		mesh.frustumCulled = false;
		mesh.receiveShadow = true;
		mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		mesh.setColorAt(0, new THREE.Color(1, 1, 1));
		return [kind, mesh];
	}));
	const groundCoverLayer = new THREE.Group();
	groundCoverLayer.add(...Object.values(groundCoverMeshes));
	scene.add(groundCoverLayer);
	const birds = createBirds(THREE);
	scene.add(birds.mesh);
	// Illustrative livestock and villagers: one shared figure per kind, tinted per instance.
	const actorModels = createActorModels(THREE);
	const actorMeshes = Object.fromEntries(Object.entries(actorModels).map(([kind, geometry]) => {
		const person = kind === 'person' || kind === 'personSkin';
		const mesh = new THREE.InstancedMesh(geometry, materials.building, person ? ACTOR_CAPACITY.people : ACTOR_CAPACITY.animals);
		mesh.count = 0;
		mesh.visible = false;
		mesh.receiveShadow = true;
		mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		mesh.setColorAt(0, new THREE.Color(1, 1, 1));
		return [kind, mesh];
	}));
	const actorLayer = new THREE.Group();
	actorLayer.add(...Object.values(actorMeshes));
	scene.add(actorLayer);
	const actorCellCache = new Map();
	let actorCacheRevision = -1;
	let actorLayoutDistance = null;
	let placedActors = [];
	let actorAnimationAt = 0;
	const dust = createDustEmitter(THREE);
	scene.add(dust.points);
	function mergedBoxes(parts) {
		const positions = [], normals = [];
		const matrix = new THREE.Matrix4();
		for (const [sx, sy, sz, x, y, z, roll = 0] of parts) {
			const geometry = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed();
			geometry.applyMatrix4(matrix.makeRotationZ(roll).setPosition(x, y, z));
			positions.push(...geometry.attributes.position.array);
			normals.push(...geometry.attributes.normal.array);
			geometry.dispose();
		}
		const merged = new THREE.BufferGeometry();
		merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
		merged.computeBoundingSphere();
		return merged;
	}
	// Shared unit pieces for instanced trackside dressing; instances scale them to metres.
	const unitBox = new THREE.BoxGeometry(1, 1, 1);
	const shrubGeometry = new THREE.IcosahedronGeometry(1, 1);
	const fencePostGeometry = new THREE.BoxGeometry(0.13, 1.2, 0.13).translate(0, 0.55, 0);
	const fenceRailGeometry = mergedBoxes([[1, 0.08, 0.05, 0, 0.5, 0], [1, 0.08, 0.05, 0, 0.95, 0]]);
	const gateGeometry = mergedBoxes([
		[0.1, 1.25, 0.1, -1.8, 0.62, 0], [0.1, 1.25, 0.1, 1.8, 0.62, 0],
		[3.5, 0.07, 0.05, 0, 0.3, 0], [3.5, 0.07, 0.05, 0, 0.62, 0], [3.5, 0.07, 0.05, 0, 0.95, 0], [3.5, 0.07, 0.05, 0, 1.2, 0],
		[3.6, 0.07, 0.05, 0, 0.75, 0, 0.252]
	]);
	const wellRim = new THREE.TorusGeometry(0.94, 0.21, 6, 14).rotateX(-Math.PI / 2).translate(0, 0.50, 0);
	const wellShaft = new THREE.CylinderGeometry(0.74, 0.74, 0.12, 14).translate(0, 0.27, 0);
	const sharedSceneryGeometries = [unitBox, shrubGeometry, fencePostGeometry, fenceRailGeometry, gateGeometry, wellRim, wellShaft];
	const yAxis = new THREE.Vector3(0, 1, 0);
	const xAxis = new THREE.Vector3(1, 0, 0);
	const zAxis = new THREE.Vector3(0, 0, 1);
	const yawQuaternion = angle => new THREE.Quaternion().setFromAxisAngle(yAxis, angle);
	const stoneLow = new THREE.Color(0x8b8a82);
	const stoneHigh = new THREE.Color(0xa9a79c);
	const scratchPosition = new THREE.Vector3();
	const scratchQuaternion = new THREE.Quaternion();
	const blurFlow = new THREE.Vector3();
	const scratchTurn = new THREE.Quaternion();
	const scratchScale = new THREE.Vector3();
	const scratchColour = new THREE.Color();
	ground.rotation.x = -Math.PI / 2;
	ground.position.y = -0.12;
	ground.receiveShadow = true;
	underlay.rotation.x = -Math.PI / 2;
	underlay.position.y = -32;
	groundSnow.rotation.x = -Math.PI / 2;
	groundSnow.position.y = -0.085;
	groundSnow.receiveShadow = true;
	terrain.receiveShadow = true;
	terrain.visible = false;
	terrainSnow.position.y = 0.035;
	terrainSnow.receiveShadow = true;
	terrainSnow.visible = false;
	scene.add(ground, groundSnow, terrain, terrainSnow, underlay, ocean);
	const hills = new THREE.Group();
	const hillInstances = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 9, 6), materials.hill, 49);
	hillInstances.count = 0;
	hills.add(hillInstances);
	scene.add(hills);

	let world = null;
	let hillField = null;
	let terrainField = null;
	let routeSnapshot = null;
	let scenery = null;
	const streaming = createStreamingQueue();
	let sceneryBuild = null;
	let sceneryRevision = 0;
	let renderedSceneryRevision = -1;
	let terrainRevision = 0;
	let renderedTerrainRevision = -1;
	let elevationApplied = { enabled: null, profile: null, demRevision: -1 };
	let elevationSyncAt = 0;
	let terrainBuildKey = '';
	let scenerySettingKey = '';
	let highSpeed = false;
	let motionBlur = 0;
	let directMotionBlur = null;
	let sceneDate = new Date();
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
	const sceneryCellCache = new Map();
	let train = null;
	let origin = null;
	let cell = null;
	let terrainCell = null;
	let terrainCenter = null;
	let terrainStyle = false;
	let terrainOpeningCount = 0;
	let mode = 'cab';
	let doorOpening = 0;
	let zoom = 1;
	let cabFov = 57;
	let passengerFov = 68;
	let raf = 0;
	let disposed = false;
	let trainKey = '';
	let frameCount = 0;
	let lastTimestamp = 0;
	let frameAverage = 16.7;
	let fpsStart = 0;
	let fpsFrames = 0;
	let qualityScale = graphics.pixelRatio;
	let lastPerformanceMode = !!state.performanceModeEnabled;
	let lastGraphicsQuality = state.graphicsQuality || 'balanced';
	let lastGraphicsOverrideKey = JSON.stringify(normalizeGraphicsOverrides(state.world3dEnvironment?.graphicsOverrides));
	let viewRangeSetting = normalizeRenderDistance(state.world3dEnvironment?.renderDistance);
	const corridorAhead = () => viewRangeSetting === 'auto' ? 1000 : Math.round(graphics.maxViewDistance * 0.74);
	let lastAdaptiveChangeAt = 0;
	let adaptiveReductions = 0;
	let geoScenery = null;
	let mappedCoverage = null;
	const elevationGrids = new Map();
	let coastCenter = null;
	let coastCell = null;
	let grassPattern = '';
	let terrainDetail = 'auto';
	const mappedBiomeCells = new Map();
	const terrainReliefCells = new Map();
	let orbitYaw = 0;
	let orbitPitch = 0;
	let passengerYaw = 0;
	let passengerPitch = 0;
	let pointer = null;
	const frameReady = createFramePacer();
	let weatherKey = '';
	let atmosphere = weatherVisuals(weatherKey);
	let environmentTime = 0;
	let groundOpeningCount = 0;
	let snowDepth = 0;
	let wetness = 0;
	let biomeKey = '';
	let theme = { biome: BIOMES.pine, season: 'summer' };
	let mountainKey = '';
	let groundCoverKey = '';
	const groundCoverCache = new Map();
	let groundCoverCount = 0;
	let rockCount = 0;
	let spectators = [];
	let spectatorLayoutState = null;
	let spectatorMeshes = null;
	let activeCrossings = [];
	let originTerrain = { x: 0, z: 0 };
	let envTarget = null;
	let envUpdatedAt = -Infinity;
	let envActive = false;
	let pmremGenerator = null;
	let envScene = null;
	let postProcessing = null;
	let postProcessingPending = false;
	let postProcessingFailed = false;
	let postInfo = null;
	let effectsTime = 0;
	const skyColor = new THREE.Color();
	const warmHorizon = new THREE.Color();
	const sunsetSunColour = new THREE.Color(0xff9a5c);
	const sunDirection = new THREE.Vector3(0, 1, 0);
	const moonDirection = new THREE.Vector3();
	const starMatrix = new THREE.Matrix3();
	const starScale = new THREE.Vector3();
	const cameraGoalPosition = new THREE.Vector3();
	const cameraGoalTarget = new THREE.Vector3();
	const smoothedCameraPosition = new THREE.Vector3();
	const smoothedCameraTarget = new THREE.Vector3();
	let cameraPoseReady = false;
	let tunnelBlend = 0;
	const precipGeometry = new THREE.BufferGeometry();
	const precipPositions = new Float32Array(700 * 3);
	for (let i = 0; i < precipPositions.length; i += 3) {
		precipPositions[i] = Math.sin(i * 19.7) * 42;
		precipPositions[i + 1] = (i * 13.7) % 35;
		precipPositions[i + 2] = Math.cos(i * 11.3) * 42;
	}
	precipGeometry.setAttribute('position', new THREE.BufferAttribute(precipPositions, 3));
	const precipitation = new THREE.Points(precipGeometry, new THREE.PointsMaterial({ color: 0xddeeff, size: 0.18, transparent: true, opacity: 0.7, depthWrite: false }));
	precipitation.visible = false;
	scene.add(precipitation);
	const cab = new THREE.Group();
	camera.add(cab);
	scene.add(camera);
	const cabControls = createCabControls(THREE, camera, renderer.domElement, state, cabActions, { flatDashboard: true });
	const passengerBodyGeometry = new THREE.CylinderGeometry(0.21, 0.17, 0.56, 8);
	const passengerHeadGeometry = new THREE.SphereGeometry(0.135, 10, 7);
	const passengerLimbGeometry = new THREE.CapsuleGeometry(0.08, 0.38, 3, 5);
	const passengerBodyMaterials = [0x2563a6, 0x9b3f52, 0xd28a31, 0x47724b]
		.map(color => new THREE.MeshLambertMaterial({ color }));
	const passengerHeadMaterial = new THREE.MeshLambertMaterial({ color: 0xc98e69 });
	passengerBodyMaterials.forEach(material => effects.patch(material));
	effects.patch(passengerHeadMaterial);
	const passengerAnimations = [];
	const pendingPassengerFlows = [];
	// Trackside spectators reuse the passenger figure; arms pivot at the shoulder so they can wave.
	const SPECTATOR_CAPACITY = 120;
	const spectatorColours = [0x2563a6, 0x9b3f52, 0xd28a31, 0x47724b, 0xff841e].map(hex => new THREE.Color(hex));
	const spectatorArmGeometry = new THREE.CapsuleGeometry(0.06, 0.42, 3, 5).translate(0, -0.22, 0);
	function createSpectatorMeshes() {
		const make = (geometry, material, capacity) => {
			const mesh = new THREE.InstancedMesh(geometry, material, capacity);
			mesh.count = 0;
			mesh.visible = false;
			mesh.frustumCulled = false;
			mesh.userData.sharedGeometry = true;
			return mesh;
		};
		const body = make(passengerBodyGeometry, materials.spectator, SPECTATOR_CAPACITY);
		const head = make(passengerHeadGeometry, passengerHeadMaterial, SPECTATOR_CAPACITY);
		const arms = make(spectatorArmGeometry, materials.spectator, SPECTATOR_CAPACITY * 2);
		const lowerBody = make(unitBox, materials.dark, SPECTATOR_CAPACITY * 4);
		const reflectiveBands = make(unitBox, materials.edge, SPECTATOR_CAPACITY * 2);
		const helmets = make(passengerHeadGeometry, materials.edge, SPECTATOR_CAPACITY);
		const headlamps = make(unitBox, materials.lamp, SPECTATOR_CAPACITY);
		body.setColorAt(0, spectatorColours[0]);
		arms.setColorAt(0, spectatorColours[0]);
		const group = new THREE.Group();
		group.add(body, head, arms, lowerBody, reflectiveBands, helmets, headlamps);
		for (const mesh of group.children) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		scene.add(group);
		return { group, body, head, arms, lowerBody, reflectiveBands, helmets, headlamps };
	}
	spectatorMeshes = createSpectatorMeshes();

	function applyGraphicsQuality(quality = state.graphicsQuality || 'balanced') {
		graphics = currentGraphicsConfig(quality);
		state.graphicsQualityConfig = graphics;
		lastGraphicsOverrideKey = JSON.stringify(normalizeGraphicsOverrides(state.world3dEnvironment?.graphicsOverrides));
		qualityScale = graphics.pixelRatio;
		lastAdaptiveChangeAt = performance.now();
		adaptiveReductions = 0;
		renderer.setPixelRatio(qualityScale);
		renderer.shadowMap.enabled = graphics.shadows;
		camera.far = graphics.maxViewDistance;
		sky.scale.setScalar(graphics.maxViewDistance * 0.82);
		camera.updateProjectionMatrix();
		scene.fog.near = graphics.fogNear;
		scene.fog.far = graphics.fogFar;
		sun.castShadow = graphics.shadows;
		if (sun.shadow.mapSize.width !== graphics.shadowMapSize) {
			sun.shadow.mapSize.set(graphics.shadowMapSize, graphics.shadowMapSize);
			sun.shadow.map?.dispose();
			sun.shadow.map = null;
		}
		grassTexture.anisotropy = Math.min(graphics.maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
		satelliteTexture && (satelliteTexture.anisotropy = grassTexture.anisotropy);
		if (!graphics.postProcessing) releasePostProcessing();
		else postProcessing?.setPixelRatio(qualityScale);
		groundCoverKey = '';
		cell = null;
		terrainCell = null;
		sceneryRevision++;
		terrainRevision++;
		sceneryCellCache.clear();
	}
	applyGraphicsQuality();

	function box(parent, width, height, length, material, x, y, z) {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, length), material);
		mesh.receiveShadow = true;
		mesh.position.set(x, y, z);
		parent.add(mesh);
		return mesh;
	}

	const cabLeftFrame = box(cab, 1, 1, 0.06, materials.dark, 0, 0, -2.1);
	const cabRightFrame = box(cab, 1, 1, 0.06, materials.dark, 0, 0, -2.1);
	const cabTopFrame = box(cab, 1, 1, 0.06, materials.dark, 0, 0, -2.1);
	function fitCabFrame() {
		const halfHeight = 2.1 * Math.tan(camera.fov * DEG / 2);
		const halfWidth = halfHeight * camera.aspect;
		for (const [frame, side] of [[cabLeftFrame, -1], [cabRightFrame, 1]]) {
			frame.position.x = side * halfWidth;
			frame.scale.set(0.025, halfHeight * 2, 1);
		}
		cabTopFrame.position.y = halfHeight;
		cabTopFrame.scale.set(halfWidth * 2, 0.025, 1);
	}
	cab.visible = false;

	function disposeGroup(group) {
		if (!group) return;
		scene.remove(group);
		if (group.userData.proceduralTrain) {
			disposeProceduralTrain(group);
			return;
		}
		group.traverse(object => {
			if (object.isInstancedMesh) object.dispose();
			if (object.geometry && !object.userData.sharedGeometry) object.geometry.dispose();
			if (object.userData.ownedMaterial) {
				object.material.map?.dispose();
				object.material.dispose();
			}
		});
	}

	function rebuildTrain() {
		disposeGroup(train);
		const count = Math.max(1, state.trainCoaches?.length || 1);
		train = createProceduralTrain(THREE, count, window.trainColors || {});
		scene.add(train);
	}

	const instanceMatrix = new THREE.Matrix4();
	function setInstance(mesh, index, position, quaternion, scale) {
		mesh.setMatrixAt(index, instanceMatrix.compose(position, quaternion, scale));
	}

	const shadowCasters = new Set([materials.trunk, materials.leaf, materials.palmLeaf, materials.cactus, materials.birchBark,
		materials.bamboo, materials.rock, materials.building, materials.stoneWall, materials.wall, materials.tunnel]);
	const shadowReceivers = new Set([materials.ballast, materials.sleeper, materials.tunnel, materials.tunnelLining,
		materials.rock, materials.building, materials.stoneWall, materials.road]);
	const instanceColour = new THREE.Color();

	// Transforms may carry `colour` (hex or Color) for per-instance tints; pass useColours=false to ignore it.
	function addInstances(group, geometry, material, transforms, sharedGeometry = false, useColours = true) {
		if (!transforms.length) {
			if (!sharedGeometry) geometry.dispose();
			return;
		}
		const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
		mesh.userData.sharedGeometry = sharedGeometry;
		mesh.castShadow = shadowCasters.has(material);
		mesh.receiveShadow = shadowReceivers.has(material);
		transforms.forEach((transform, index) => {
			setInstance(mesh, index, transform.position, transform.quaternion, transform.scale);
			if (useColours && transform.colour !== undefined) {
				mesh.setColorAt(index, transform.colour.isColor ? transform.colour : instanceColour.setHex(transform.colour));
			}
		});
		mesh.instanceMatrix.needsUpdate = true;
		if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		group.add(mesh);
		return mesh;
	}

	function transformAt(distance, yOffset = 0) {
		const pose = world.path.poseAt(distance, 2);
		const point = local(pose, origin);
		const h0 = world.heightAt(distance - 2);
		const h1 = world.heightAt(distance + 2);
		const rotation = new THREE.Euler(Math.atan2(h1 - h0, 4), -pose.bearing * DEG, 0, 'YXZ');
		return {
			position: new THREE.Vector3(point.x, world.heightAt(distance) + yOffset, point.z),
			quaternion: new THREE.Quaternion().setFromEuler(rotation),
			scale: new THREE.Vector3(1, 1, 1)
		};
	}

	function addStation(group, station) {
		const pose = world.path.poseAt(station.distance);
		const point = local(pose, origin);
		const stationGroup = new THREE.Group();
		stationGroup.userData.stationIndex = station.index;
		stationGroup.position.set(point.x, world.heightAt(station.distance), point.z);
		stationGroup.rotation.y = -pose.bearing * DEG;
		const parts = new Map();
		const underground = world.isTunnelAt(station.distance);
		const front = station.distance - station.platform.end;
		const rear = station.distance - station.platform.start;
		const span = rear - front;
		const chunks = Math.ceil(span / 9);
		const segment = span / chunks;
		const bays = stationBays(span, underground);
		const inverse = stationGroup.quaternion.clone().invert();
		const poses = new Map();
		function stationPart(x, y, z, scale, yaw = 0) {
			if (!poses.has(z)) {
				const along = station.distance - z;
				const sample = world.path.poseAt(along, 3);
				const point = local(sample, origin);
				const position = new THREE.Vector3(point.x, world.heightAt(along), point.z)
					.sub(stationGroup.position).applyQuaternion(inverse);
				const rotation = yawQuaternion(-sample.bearing * DEG).premultiply(inverse);
				poses.set(z, { position, rotation });
			}
			const { position, rotation } = poses.get(z);
			return { position: new THREE.Vector3(x, y, 0).applyQuaternion(rotation).add(position),
				quaternion: rotation.clone().multiply(yawQuaternion(yaw)), scale };
		}
		function stationBox(width, height, length, material, x, y, z, yaw = 0, pitch = 0) {
			if (!parts.has(material)) parts.set(material, []);
			const part = stationPart(x, y, z, new THREE.Vector3(width, height, length), yaw);
			if (pitch) part.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(xAxis, pitch));
			parts.get(material).push(part);
		}
		for (const side of [-1, 1]) {
			for (let index = 0; index < chunks; index++) {
				const z = front + (index + 0.5) * segment;
				const length = segment + 0.22;
				stationBox(5.3, 1, length, materials.platform, side * 4.65, 0.5, z);
				stationBox(4.21, 0.045, length, materials.stationPaving, side * 4.9, 1.01, z);
				stationBox(5.02, 0.014, 0.025, materials.stationColumn, side * 4.74, 1.039, z + segment * 0.49);
				stationBox(0.10, 0.025, length, materials.stationColumn, side * 2.16, 1.02, z);
				stationBox(0.38, 0.025, length, materials.edge, side * 2.50, 1.02, z);
				for (let stud = 0.3; stud < segment; stud += 0.72) {
					for (const strip of [2.39, 2.59]) {
						stationBox(0.055, 0.012, 0.08, materials.stationAccent, side * strip, 1.039, z - segment / 2 + stud);
					}
				}
				stationBox(2.02, 0.20, length, materials.stationColumn, side * 4.31, 4.94, z);
				stationBox(0.12, 0.36, length, materials.stationAccent, side * 3.32, 4.91, z);
				stationBox(0.065, 0.038, length, materials.stationLamp, side * 3.40, 4.73, z);
				if (underground) {
					stationBox(0.28, 4.12, length, materials.stationColumn, side * 7.60, 3.06, z);
					stationBox(0.06, 0.22, length, materials.stationAccent, side * 7.43, 3.17, z);
					stationBox(0.08, 0.24, length, materials.dark, side * 7.43, 1.12, z);
					stationBox(0.07, 1.35, length - 0.08, materials.stationPaving, side * 7.42, 1.94, z);
					stationBox(0.07, 3.92, 0.08, materials.stationAccent, side * 7.43, 3.04, z + segment * 0.49);
				}
			}
			for (const { along } of stationLightFixtures(station)) {
				const z = station.distance - along;
				stationBox(0.68, 0.11, 3.8, materials.dark, side * 4.90, 4.80, z);
				stationBox(0.49, 0.055, 3.58, materials.stationLamp, side * 4.90, 4.71, z);
			}
			for (const { at, kind } of bays) {
				const z = front + at;
				if (kind !== 'stairs') {
					stationBox(0.24, 3.82, 0.24, materials.stationColumn, side * 5.18, 2.92, z - 3.4);
					stationBox(0.36, 0.17, 0.36, materials.stationAccent, side * 5.18, 1.14, z - 3.4);
				}
				if (kind === 'stairs') {
					const rise = 0.17, tread = 0.29, count = 15, run = tread * count;
					const baseY = 1.035, midX = side * 6.12;
					for (let step = 0; step < count; step++) {
						const y = baseY + (step + 1) * rise;
						const stairZ = z + run / 2 - (step + 0.5) * tread;
						stationBox(1.73, (step + 1) * rise, tread + 0.008, materials.stationColumn, midX, (y + baseY) / 2, stairZ);
						stationBox(1.70, 0.024, 0.05, materials.dark, midX, y + 0.012, stairZ + tread * 0.35);
					}
					const landingY = baseY + count * rise;
					stationBox(1.96, 0.21, 3.0, materials.stationAccent, midX, landingY - 0.1, z - run / 2 - 1.50);
					for (const x of [midX - 0.89, midX + 0.89]) {
						for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
							stationBox(0.065, 0.98, 0.065, materials.rail, x, baseY + fraction * count * rise + 0.49, z + (0.5 - fraction) * run);
						}
						stationBox(0.075, 0.075, Math.hypot(run, count * rise), materials.rail,
							x, baseY + count * rise / 2 + 0.98, z, 0, Math.atan2(count * rise, run));
						stationBox(0.065, 0.98, 0.065, materials.rail, x, landingY + 0.49, z - run / 2 - 2.9);
						if (Math.abs(x) < Math.abs(midX)) {
							stationBox(0.075, 0.075, 2.9, materials.rail, x, landingY + 0.98, z - run / 2 - 1.45);
						}
					}
					const hallZ = z - run / 2 - 1.5;
					stationBox(0.57, 0.21, 2.23, materials.stationAccent, side * 7.27, landingY - 0.1, hallZ);
					stationBox(0.26, 2.26, 2.20, materials.stationAccent, side * 7.51, landingY + 1.13, hallZ);
					stationBox(0.07, 2.02, 1.56, materials.dark, side * 7.36, landingY + 1.01, hallZ);
					stationBox(0.13, 0.09, 1.58, materials.stationLamp, side * 7.28, landingY + 2.05, hallZ);
					stationBox(1.94, 0.93, 0.13, materials.stationGlass, midX, landingY + 0.48, z - run / 2 - 2.96);
					stationBox(1.75, 0.05, 0.095, materials.stationLamp, midX, landingY + 0.94, z - run / 2 - 2.88);
				}
				if (kind === 'seat' || kind === 'shelter') {
					stationBox(0.52, 0.10, 2.7, materials.dark, side * 6.42, 1.48, z);
					stationBox(0.08, 0.44, 2.7, materials.stationAccent, side * 6.68, 1.73, z);
					for (const end of [-1, 1]) {
						stationBox(0.39, 0.43, 0.08, materials.dark, side * 6.42, 1.22, z + end);
						if (kind === 'shelter') stationBox(0.18, 2.75, 0.18, materials.stationColumn, side * 7, 2.38, z + end * 2.1);
					}
					if (kind === 'shelter') stationBox(2.4, 0.16, 5, materials.stationAccent, side * 6.2, 3.8, z);
				}
				if (kind === 'lift') {
					const x = side * 7.25;
					stationBox(0.38, 2.64, 2.6, materials.dark, x, 2.32, z);
					stationBox(0.49, 0.16, 2.54, materials.stationColumn, x, 3.58, z);
					for (const door of [-1, 1]) {
						stationBox(0.12, 2.32, 0.93, materials.stationColumn, side * 7.04, 2.18, z + door * 0.48);
						stationBox(0.22, 2.46, 0.15, materials.dark, side * 7.02, 2.23, z + door * 1.04);
					}
					stationBox(0.10, 0.29, 0.18, materials.dark, side * 7.02, 2.19, z + 1.19);
					stationBox(0.035, 0.055, 0.055, materials.stationLamp, side * 6.96, 2.22, z + 1.19);
					stationBox(0.40, 0.035, 1.9, materials.stationColumn, side * 6.96, 1.03, z);
					stationBox(0.40, 0.024, 1.62, materials.edge, side * 6.64, 1.025, z);
				}
			}
			for (const { at, kind } of bays) if (kind === 'name') {
				const yaw = -side * (at < 10 ? Math.PI / 4 : Math.PI / 2);
				const z = front + at;
				stationBox(3.36, 0.82, 0.20, materials.dark, side * 4.75, 3.4, z, yaw);
				stationBox(3.23, 0.035, 0.22, materials.stationLamp, side * 4.75, 3.02, z, yaw);
				stationBox(0.15, 1.05, 0.15, materials.rail, side * 4.75, 4.25, z);
			}
		}
		for (const [material, transforms] of parts) {
			addInstances(stationGroup, new THREE.BoxGeometry(1, 1, 1), material, transforms).receiveShadow = true;
		}
		const canvas = document.createElement('canvas');
		canvas.width = 1024;
		canvas.height = 320;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = '#102a40';
		ctx.fillRect(0, 0, canvas.width, 160);
		ctx.fillStyle = '#3eaaa0';
		ctx.fillRect(0, 147, canvas.width, 13);
		ctx.fillRect(32, 7, 9, 128);
		ctx.fillStyle = '#ffffff';
		ctx.font = '700 74px system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(station.name, 530, 92, 917);
		ctx.font = '600 24px system-ui, sans-serif';
		ctx.fillStyle = '#9ee7da';
		ctx.fillText('RAILWAY STATION', 530, 32, 917);
		ctx.fillStyle = '#253641';
		ctx.fillRect(0, 160, canvas.width, 160);
		ctx.fillStyle = '#fefcf0';
		ctx.font = 'bold 100px sans-serif';
		ctx.fillText('LIFT  |  UP / DOWN', 512, 242);
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		const signMaterial = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
		const positions = [], uvs = [];
		const corner = new THREE.Vector3();
		for (const side of [-1, 1]) {
			for (const { at, kind } of bays) {
				if (kind !== 'name' && kind !== 'lift') continue;
				const lift = kind === 'lift';
				const yaw = -side * (!lift && at < 10 ? Math.PI / 4 : Math.PI / 2);
				const { position, quaternion } = stationPart(side * (lift ? 7.03 : 4.75),
					lift ? 3.78 : 3.4, front + at, null, yaw);
				const width = lift ? 2.54 : 3.19, height = lift ? 0.25 : 0.67;
				for (const face of lift ? [1] : [1, -1]) {
					for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
						corner.set(face * (u - 0.5) * width, (v - 0.5) * height, lift ? 0 : face * 0.104).applyQuaternion(quaternion).add(position);
						positions.push(corner.x, corner.y, corner.z);
						uvs.push(u, (v + (lift ? 0 : 1)) / 2);
					}
				}
			}
		}
		const signGeometry = new THREE.BufferGeometry();
		signGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		signGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
		const signs = new THREE.Mesh(signGeometry, signMaterial);
		signs.userData.ownedMaterial = true;
		stationGroup.add(signs);
		group.add(stationGroup);
	}

	function animatePassengerFlow({ stopIndex, boarded = 0, alighted = 0 }) {
		const stationGroup = scenery?.children.find(child => child.userData.stationIndex === stopIndex);
		if (!stationGroup) {
			pendingPassengerFlows.push({ flow: { stopIndex, boarded, alighted }, expiresAt: performance.now() + 5000 });
			return;
		}
		const distance = world.distanceAt(state.index, state.progress);
		const station = world.stations.find(item => item.index === stopIndex);
		if (!train || !station || Math.abs(distance - station.distance) > 85) return;
		stationGroup.updateWorldMatrix(true, false);
		const doors = train.children.flatMap((car, index) => {
			const center = distance - trainCarOffset(index);
			const t = transformAt(center);
			return (car.userData.doors || []).flatMap(({ side, z }) => {
				if (platformGap(center - z, station) > -1) return [];
				const point = (x, y, shift = 0) => stationGroup.worldToLocal(
					new THREE.Vector3(side * x, y, z + shift).applyQuaternion(t.quaternion).add(t.position));
				const threshold = point(2.15, 1);
				return [{ threshold, inside: point(0.65, 1.28), waiting: point(4.5, 1, (z < 0 ? -1 : 1) * 1.4) }];
			});
		});
		if (!doors.length) return;
		const now = performance.now();
		const alighting = Math.min(10, Math.max(0, Math.floor(alighted)));
		const addPeople = (count, entering) => {
			const visibleCount = Math.min(10, Math.max(0, Math.floor(count)));
			for (let i = 0; i < visibleCount; i++) {
				const lane = i % doors.length;
				const { waiting, threshold, inside } = doors[lane];
				const person = new THREE.Group();
				const jacket = passengerBodyMaterials[(i + (entering ? 0 : 1)) % passengerBodyMaterials.length];
				const mesh = (geometry, material, y, parent) => {
					const part = new THREE.Mesh(geometry, material);
					part.userData.sharedGeometry = true;
					part.position.y = y;
					parent.add(part);
					return part;
				};
				const body = mesh(passengerBodyGeometry, jacket, 1.12, person);
				body.scale.set(1, 1, 0.68);
				mesh(passengerHeadGeometry, passengerHeadMaterial, 1.54, person);
				const arms = [], legs = [];
				for (const side of [-1, 1]) {
					const arm = new THREE.Group(), leg = new THREE.Group();
					arm.position.set(side * 0.22, 1.33, 0);
					leg.position.set(side * 0.10, 0.76, 0);
					mesh(passengerLimbGeometry, jacket, -0.23, arm).scale.set(0.73, 1, 0.73);
					mesh(passengerLimbGeometry, materials.dark, -0.34, leg).scale.y = 1.28;
					const shoe = mesh(unitBox, materials.dark, -0.704, leg);
					shoe.position.z = 0.045;
					shoe.scale.set(0.16, 0.10, 0.28);
					person.add(arm, leg);
					arms.push(arm);
					legs.push(leg);
				}
				const points = entering ? [waiting, threshold, inside] : [inside, threshold, waiting];
				const end = entering ? inside : waiting.clone().add(new THREE.Vector3(0, 0, i % 2 ? 0.8 : -0.8));
				const path = [points[0], points[1], end];
				const split = path[0].distanceTo(path[1]) / (path[0].distanceTo(path[1]) + path[1].distanceTo(path[2]));
				const outgoing = Math.max(0, Math.ceil((alighting - lane) / doors.length));
				const duration = 2700 + (i % 3) * 160;
				const delay = 290 + (Math.floor(i / doors.length) + (entering ? outgoing : 0)) * 3000;
				person.visible = false;
				stationGroup.add(person);
				passengerAnimations.push({ person, stationGroup, arms, legs, path, split, distance, startedAt: now + delay, duration });
			}
		};
		addPeople(boarded, true);
		addPeople(alighted, false);
	}

	function flushPendingPassengerFlows() {
		const now = performance.now();
		for (const pending of pendingPassengerFlows.splice(0)) {
			if (pending.expiresAt <= now) continue;
			const stationGroup = scenery?.children.find(child => child.userData.stationIndex === pending.flow.stopIndex);
			if (stationGroup) animatePassengerFlow(pending.flow);
			else pendingPassengerFlows.push(pending);
		}
	}

	function updatePassengerAnimations(timestamp, distance) {
		for (let i = passengerAnimations.length - 1; i >= 0; i--) {
			const animation = passengerAnimations[i];
			const { person, path, split, arms, legs } = animation;
			const progress = (timestamp - animation.startedAt) / animation.duration;
			if (progress >= 1 || !state.manualControlState?.doorsOpen || Math.abs(distance - animation.distance) > 0.75) {
				animation.stationGroup.remove(animation.person);
				passengerAnimations.splice(i, 1);
				continue;
			}
			if (progress < 0) continue;
			person.visible = true;
			const first = progress < split;
			const [from, to] = first ? [path[0], path[1]] : [path[1], path[2]];
			person.position.lerpVectors(from, to, first ? progress / split : (progress - split) / (1 - split));
			const yaw = Math.atan2(to.x - from.x, to.z - from.z);
			person.rotation.y += Math.atan2(Math.sin(yaw - person.rotation.y), Math.cos(yaw - person.rotation.y)) * 0.3;
			const swing = Math.sin(progress * animation.duration * 0.009);
			person.position.y += Math.abs(swing) * 0.045;
			for (let limb = 0; limb < 2; limb++) {
				const phase = limb ? swing : -swing;
				arms[limb].rotation.x = phase * 0.38;
				legs[limb].rotation.x = -phase * 0.56;
			}
		}
	}

	function addPortal(group, portal) {
		const transform = transformAt(portal.coverDistance);
		const frame = new THREE.Group();
		frame.position.copy(transform.position);
		frame.quaternion.copy(transform.quaternion);
		const outline = new THREE.Shape();
		outline.moveTo(-12, -0.05);
		for (const [x, y] of tunnelProfile(portal.coverDistance, world.stations)) outline.lineTo(x * 0.997, y - 0.02);
		outline.lineTo(12, -0.05);
		outline.lineTo(12, 8.8);
		outline.lineTo(-12, 8.8);
		outline.closePath();
		frame.add(new THREE.Mesh(new THREE.ShapeGeometry(outline), materials.tunnel));
		for (const side of [-1, 1]) {
			box(frame, 1.4, 0.2, 1.6, materials.dark, side * 8, 0.6, 0);
			const wing = box(frame, 0.55, 7.6, 7.5, materials.wall,
				side * 9.8, 3.8, -portal.direction * 3.1);
			wing.rotation.y = side * -portal.direction * 0.18;
			box(frame, 0.22, 0.32, 7.5, materials.stationAccent,
				side * 7.55, 0.65, -portal.direction * 3.1);
		}
		box(frame, 24, 0.65, 1.6, materials.tunnel, 0, 8.6, 0);
		box(frame, 4, 0.18, 0.08, materials.edge, 0, 7.55, portal.direction * 0.68);
		frame.userData.portal = true;
		group.add(frame);
	}

	function portalOpeningPolygons(distance, reference, range, halfWidth = 9.5) {
		return world.portals.flatMap(portal => {
			if (Math.abs(portal.distance - distance) > range) return [];
			const start = Math.max(0, Math.min(world.path.length, portal.distance - portal.direction * 8));
			const end = Math.max(0, Math.min(world.path.length, portal.coverDistance + portal.direction * 16));
			if (Math.abs(end - start) < 1) return [];
			const left = [], right = [];
			const count = Math.ceil(Math.abs(end - start) / 20);
			for (let i = 0; i <= count; i++) {
				const pose = world.path.poseAt(start + (end - start) * i / count, 3);
				const point = local(pose, reference);
				const angle = pose.bearing * DEG;
				const dx = Math.cos(angle) * halfWidth, dz = Math.sin(angle) * halfWidth;
				left.push({ x: point.x + dx, z: point.z + dz });
				right.push({ x: point.x - dx, z: point.z - dz });
			}
			const points = [...left, ...right.reverse()];
			return [{
				points,
				minX: Math.min(...points.map(point => point.x)),
				maxX: Math.max(...points.map(point => point.x)),
				minZ: Math.min(...points.map(point => point.z)),
				maxZ: Math.max(...points.map(point => point.z))
			}];
		});
	}

	function pointInOpening(x, z, openings) {
		for (const opening of openings) {
			if (x < opening.minX || x > opening.maxX || z < opening.minZ || z > opening.maxZ) continue;
			let inside = false;
			for (let i = 0, j = opening.points.length - 1; i < opening.points.length; j = i++) {
				const a = opening.points[i], b = opening.points[j];
				if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
			}
			if (inside) return true;
		}
		return false;
	}

	function* makeTerrainGeometry(center, openings) {
		const size = 5000;
		const segments = terrainSegments();
		const stride = segments + 1;
		const centerWorld = terrainField.toWorld(center);
		const eastScale = terrainField.eastScaleAt(center.lat);
		const positions = new Float32Array(stride * stride * 3);
		const uvs = new Float32Array(stride * stride * 2);
		const colors = new Float32Array(stride * stride * 3);
		const indices = [];
		const wet = new Uint8Array(isOcean ? stride * stride : 0);
		const paletteCache = new Map();
		function coloursAt(along) {
			const current = Number.isFinite(along) ? themeAt(along) : theme;
			const key = `${current.biome.id}:${current.season}`;
			if (!paletteCache.has(key)) {
				const palette = current.biome.ground;
				paletteCache.set(key, { grass: new THREE.Color(palette.grass), grassLight: new THREE.Color(palette.grassLight),
					soil: new THREE.Color(palette.soil), rock: new THREE.Color(palette.rock) });
			}
			return paletteCache.get(key);
		}
		const color = new THREE.Color();
		for (let row = 0; row <= segments; row++) {
			const z = (row / segments - 0.5) * size;
			for (let column = 0; column <= segments; column++) {
				const x = (column / segments - 0.5) * size;
				const index = row * stride + column;
				const offset = index * 3;
				const sample = terrainField.sample(centerWorld.x + x * eastScale, centerWorld.z + z);
				const { grass, grassLight, soil, rock } = coloursAt(sample.routeDistance);
				positions[offset] = x;
				positions[offset + 1] = -0.12 + sample.height;
				positions[offset + 2] = z;
				uvs[index * 2] = column / segments;
				uvs[index * 2 + 1] = row / segments;
				const variation = Math.max(0, Math.min(1, 0.5 + sample.variation * 0.9));
				color.copy(grass).lerp(grassLight, variation);
				if (Number.isFinite(sample.routeOffset)) {
					const shoulder = 1 - Math.max(0, Math.min(1, (sample.routeOffset - 5) / 20));
					color.lerp(soil, shoulder * 0.5);
				}
				if (sample.routeDistance !== Infinity) {
					const relief = sample.height - terrainField.railHeightAt(sample.routeDistance);
					if (relief > 64) color.lerp(rock, Math.min(0.78, (relief - 64) / 32));
				}
				colors[offset] = color.r;
				colors[offset + 1] = color.g;
				colors[offset + 2] = color.b;
				if (isOcean) {
					const point = terrainField.fromWorld(centerWorld.x + x * eastScale, centerWorld.z + z);
					wet[index] = isOcean(point.lat, point.lng) ? 1 : 0;
				}
			}
			yield;
		}
		if (isOcean && wet.some(Boolean)) {
			const heights = new Float32Array(stride * stride);
			for (let i = 0; i < heights.length; i++) heights[i] = positions[i * 3 + 1];
			shapeCoastline(heights, wet, stride, size / segments);
			const sand = new THREE.Color(0xcdbb8c), seabed = new THREE.Color(0x4d5a4f);
			for (let i = 0; i < heights.length; i++) {
				const shore = 1 - Math.max(0, Math.min(1, (heights[i] - 1.2) / 2.4));
				if (wet[i] || shore > 0 && heights[i] < positions[i * 3 + 1] - 0.01) {
					color.setRGB(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]).lerp(wet[i] ? seabed : sand, wet[i] ? 0.8 : shore * 0.85);
					colors[i * 3] = color.r;
					colors[i * 3 + 1] = color.g;
					colors[i * 3 + 2] = color.b;
				}
				positions[i * 3 + 1] = heights[i];
			}
			yield;
		}
		for (let row = 0; row < segments; row++) {
			const z0 = (row / segments - 0.5) * size;
			const z1 = ((row + 1) / segments - 0.5) * size;
			for (let column = 0; column < segments; column++) {
				const x0 = (column / segments - 0.5) * size;
				const x1 = ((column + 1) / segments - 0.5) * size;
				if (pointInOpening((x0 + x1) / 2, (z0 + z1) / 2, openings) ||
					pointInOpening(x0, z0, openings) || pointInOpening(x1, z0, openings) ||
					pointInOpening(x0, z1, openings) || pointInOpening(x1, z1, openings)) continue;
				const a = row * stride + column;
				const b = a + 1;
				const c = a + stride;
				const d = c + 1;
				indices.push(a, c, b, b, c, d);
			}
			if (row % 8 === 0) yield;
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
		geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
		geometry.setIndex(indices);
		geometry.computeVertexNormals();
		geometry.computeBoundingBox();
		geometry.computeBoundingSphere();
		return geometry;
	}

	function terrainSegments() {
		if (terrainDetail === 'low') return 96;
		if (terrainDetail === 'high' && !graphics.performanceCapped) return 256;
		return graphics.sceneDetail < 0.8 ? 128 : 192;
	}

	function rebuildGround(distance) {
		const shape = new THREE.Shape();
		shape.moveTo(-2500, -2500);
		shape.lineTo(2500, -2500);
		shape.lineTo(2500, 2500);
		shape.lineTo(-2500, 2500);
		shape.closePath();
		const openings = portalOpeningPolygons(distance, origin, 1300);
		for (const opening of openings) {
			const hole = new THREE.Path();
			opening.points.forEach((point, index) => {
				if (index === 0) hole.moveTo(point.x, -point.z);
				else hole.lineTo(point.x, -point.z);
			});
			hole.closePath();
			shape.holes.push(hole);
		}
		const geometry = new THREE.ShapeGeometry(shape);
		groundOpeningCount = shape.holes.length;
		const uv = geometry.attributes.uv;
		for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 5000 + 0.5, uv.getY(i) / 5000 + 0.5);
		if (groundSnow.geometry !== ground.geometry) groundSnow.geometry.dispose();
		ground.geometry.dispose();
		ground.geometry = geometry;
		// Snow uses the same cut surface rather than bridging the open tunnel portals.
		groundSnow.geometry = geometry;
	}

	function* rebuildTerrain(distance, revision) {
		if (!terrainField) return;
		const nextCell = Math.floor(distance / TERRAIN_UPDATE_METRES);
		const centerDistance = Math.min(world.path.length, (nextCell + 0.5) * TERRAIN_UPDATE_METRES);
		const routeCenter = terrainField.toWorld(world.path.pointAt(centerDistance));
		const gridStep = 5000 / terrainSegments();
		const center = terrainField.fromWorld(
			Math.round(routeCenter.x / gridStep) * gridStep,
			Math.round(routeCenter.z / gridStep) * gridStep
		);
		const openings = portalOpeningPolygons(centerDistance, center, 3420);
		const geometry = yield* makeTerrainGeometry(center, openings);
		terrainCenter = center;
		terrainOpeningCount = openings.length;
		if (terrainSnow.geometry !== terrain.geometry) terrainSnow.geometry.dispose();
		terrain.geometry.dispose();
		terrain.geometry = geometry;
		terrainSnow.geometry = geometry;
		terrainCell = nextCell;
		renderedTerrainRevision = revision;
	}

	function pushKit(kits, kit, transform) {
		if (!kits.has(kit)) kits.set(kit, []);
		kits.get(kit).push(transform);
	}

	// Oriented footprint from the longest polygon edge, so kits line up with mapped walls.
	function footprintFrame(coords) {
		let angle = 0, longest = 0;
		for (let i = 0; i < coords.length; i++) {
			const a = coords[i], b = coords[(i + 1) % coords.length];
			const length = Math.hypot(b.x - a.x, b.z - a.z);
			if (length > longest) { longest = length; angle = Math.atan2(b.z - a.z, b.x - a.x); }
		}
		const ux = Math.cos(angle), uz = Math.sin(angle);
		let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
		for (const point of coords) {
			const u = point.x * ux + point.z * uz, v = -point.x * uz + point.z * ux;
			uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
			vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
		}
		const u = (uMin + uMax) / 2, v = (vMin + vMax) / 2;
		return { x: u * ux - v * uz, z: u * uz + v * ux, yaw: -angle, width: uMax - uMin, depth: vMax - vMin };
	}

	function* addMappedFeatures(group, kits) {
		if (!geoScenery) return;
		let mappedCount = 0;
		let mappedFields = 0;
		const mappedRoads = [];
		const mappedWaterways = [];
		const wells = [], farmSites = [];
		for (const record of geoScenery.records) {
			yield;
			if (record.well && wells.length < 48) {
				const projected = local(record.well, origin);
				if (Math.hypot(projected.x, projected.z) < corridorAhead() + 200) wells.push(record.well);
			}
			for (const line of record.lines) {
				const waterway = !!record.waterwayType;
				const parts = waterway ? mappedWaterways : mappedRoads;
				for (let i = 1; i < line.length && parts.length < 1200; i++) {
					const a = local(line[i - 1], origin), b = local(line[i], origin);
					const length = Math.hypot(b.x - a.x, b.z - a.z);
					const range = corridorAhead() + 200;
					if (Math.min(a.x, b.x) > range || Math.max(a.x, b.x) < -range ||
						Math.min(a.z, b.z) > range || Math.max(a.z, b.z) < -range) continue;
					const steps = Math.min(512, Math.max(1, Math.ceil(length / 35)));
					for (let step = 0; step < steps && parts.length < 1200; step++) {
						if (step % 40 === 0) yield;
						const t = (step + 0.5) / steps;
						const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
						if (Math.abs(x) > range || Math.abs(z) > range) continue;
						const width = waterway ? Math.min(80, record.widthMetres || (record.waterwayType === 'stream' ? 3 : 12))
							: /^(motorway|trunk)$/.test(record.roadType) ? 13
							: /^(primary|secondary)$/.test(record.roadType) ? 9 : 6;
						parts.push({ position: new THREE.Vector3(x, localGround(x, z) + (waterway ? 0.3 : 0.08), z),
							quaternion: yawQuaternion(Math.atan2(b.x - a.x, b.z - a.z)),
							scale: new THREE.Vector3(width, 0.12, length / steps + 0.2) });
					}
				}
			}
			const kind = record.categories.includes('building') ? 'building'
				: record.categories.includes('water') ? 'water'
					: record.categories.includes('farmland') ? 'cropland' : null;
			if (!kind || (kind === 'building' && graphics.buildingMode === 'off')) continue;
			for (const polygon of record.polygons) {
				const coords = polygon.outer.map(point => local(point, origin));
				let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
				for (const point of coords) {
					minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
					minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
				}
				const range = corridorAhead() + 200;
				if (minX > range || maxX < -range || minZ > range || maxZ < -range) continue;
				if (kind === 'cropland' && farmSites.length < 32 && Math.min(maxX - minX, maxZ - minZ) > 18 &&
					(featureSeed(polygon.outer[0]) >>> 0) % 4 === 0) farmSites.push(polygon);
				if (kind === 'building') {
					let start = Infinity, end = -Infinity, nearTrack = false;
					for (const point of polygon.outer) {
						const projected = world.path.project(point);
						start = Math.min(start, projected.distance);
						end = Math.max(end, projected.distance);
						if (projected.error < 12) { nearTrack = true; break; }
					}
					if (nearTrack) continue;
					start = Math.max(0, start);
					end = Math.min(world.path.length, end);
					let crossesTrack = false;
					for (let d = start; d <= end; d += 10) {
						if (pointInPolygon(world.path.pointAt(d), polygon)) { crossesTrack = true; break; }
					}
					if (crossesTrack) continue;
				}
				const terrainOffset = terrainStyle && polygon.outer.length
					? terrainField.heightAtPoint(polygon.outer[Math.floor(polygon.outer.length / 2)]) - 0.12
					: 0;
				const height = Math.min(180, record.heightMetres || (record.levels ? record.levels * 3 : 6));
				if (kind === 'building') {
					const frame = footprintFrame(coords);
					const width = Math.max(4, frame.width), depth = Math.max(4, frame.depth);
					const kit = graphics.buildingMode === 'simplified' ? 'simple'
						: kitForOsmBuilding({ buildingType: record.buildingType, historic: record.historic, height, footprint: width * depth });
					const anchor = polygon.outer[0];
					pushKit(kits, kit, {
						position: new THREE.Vector3(frame.x, terrainOffset - 0.03, frame.z),
						quaternion: yawQuaternion(frame.yaw),
						scale: new THREE.Vector3(width, height, depth),
						colour: kitTint(kit, Math.round(anchor.lat * 1e5) ^ Math.round(anchor.lng * 1e5))
					});
					mappedCount++;
					continue;
				}
				const shape = new THREE.Shape();
				coords.forEach((point, index) => {
					if (index === 0) shape.moveTo(point.x, -point.z);
					else shape.lineTo(point.x, -point.z);
				});
				for (const hole of polygon.holes) {
					const path = new THREE.Path();
					hole.forEach((point, index) => {
						const projected = local(point, origin);
						if (index === 0) path.moveTo(projected.x, -projected.z);
						else path.lineTo(projected.x, -projected.z);
					});
					shape.holes.push(path);
				}
				let geometry = new THREE.ShapeGeometry(shape);
				if (terrainStyle && (kind === 'water' || kind === 'cropland')) {
					const source = geometry.toNonIndexed();
					const positions = source.getAttribute('position');
					const vertices = [];
					const triangleBudget = kind === 'water' ? 8192 : 512;
					const maxDivisions = Math.max(1, Math.min(16, Math.floor(Math.sqrt(triangleBudget / (positions.count / 3)))));
					for (let i = 0; i < positions.count; i += 3) {
						if (i % 48 === 0) yield;
						const points = [0, 1, 2].map(n => ({ x: positions.getX(i + n), y: positions.getY(i + n) }));
						const longest = Math.max(...points.map((point, n) =>
							Math.hypot(point.x - points[(n + 1) % 3].x, point.y - points[(n + 1) % 3].y)));
						const divisions = Math.min(maxDivisions, Math.max(1, Math.ceil(longest / 35)));
						const vertex = (u, v) => {
							const x = points[0].x + (points[1].x - points[0].x) * u + (points[2].x - points[0].x) * v;
							const y = points[0].y + (points[1].y - points[0].y) * u + (points[2].y - points[0].y) * v;
							vertices.push(x, y, localGround(x, -y) + (kind === 'water' ? 1 : 0.026));
						};
						for (let row = 0; row < divisions; row++) {
							for (let col = 0; col < divisions - row; col++) {
								const u = col / divisions, v = row / divisions, d = 1 / divisions;
								vertex(u, v); vertex(u + d, v); vertex(u, v + d);
								if (col + row < divisions - 1) {
									vertex(u + d, v); vertex(u + d, v + d); vertex(u, v + d);
								}
							}
						}
					}
					source.dispose();
					geometry.dispose();
					geometry = new THREE.BufferGeometry();
					geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
					geometry.computeVertexNormals();
				}
				const mesh = new THREE.Mesh(geometry, materials[kind]);
				mesh.castShadow = false;
				mesh.receiveShadow = true;
				mesh.rotation.x = -Math.PI / 2;
				mesh.position.y = terrainStyle ? 0 : kind === 'water' ? 0.01 : 0.005;
				mesh.userData.mappedFeature = kind === 'cropland' ? 'farmland' : kind;
				group.add(mesh);
				mappedCount++;
				if (kind === 'cropland') mappedFields++;
			}
		}
		if (mappedRoads.length) addInstances(group, unitBox, materials.road, mappedRoads, true);
		if (mappedWaterways.length) addInstances(group, unitBox, materials.water, mappedWaterways, true);
		group.userData.mappedFeatureCount = mappedCount + mappedWaterways.length;
		group.userData.mappedFieldCount = mappedFields;
		group.userData.mappedRoadCount = mappedRoads.length;
		group.userData.mappedWaterwayCount = mappedWaterways.length;
		group.userData.mappedRoadPositions = mappedRoads.map(road => road.position);
		group.userData.ruralBarriers = [...mappedRoads, ...mappedWaterways];
		group.userData.wells = wells;
		group.userData.farmSites = farmSites;
	}

	function updateSatelliteMapping() {
		if (!satelliteTexture || !satelliteScenery || !origin) return;
		const span = satelliteScenery.canvas.width * satelliteScenery.metresPerPixel;
		const offset = local(origin, satelliteScenery.center);
		satelliteTexture.repeat.set(5000 / span, 5000 / span);
		satelliteTexture.offset.set(
			0.5 + (offset.x - 2500) / span,
			0.5 + (-offset.z - 2500) / span
		);
		satelliteTexture.needsUpdate = true;
	}

	const oceanAt = point => isOcean?.(point.lat, point.lng) === true;

	function localGround(x, z) {
		return terrainStyle ? terrainField.sample(originTerrain.x + x * terrainField.eastScaleAt(origin.lat),
			originTerrain.z + z).height - 0.12 : -0.12;
	}

	function inCutting(along, offset) {
		return world.structureHeightAt(along) < -0.05 && offset < (terrainStyle ? 19 : 10.5);
	}

	function* addThemedTrees(list, nearCrossing) {
		const buckets = TREE_SPECIES.map(() => []);
		const distantBuckets = TREE_SPECIES.map(() => []);
		const distance = world.distanceAt(state.index, state.progress);
		const shrubs = [];
		for (let index = 0; index < list.length; index++) {
			if (index % 32 === 0) yield;
			const tree = list[index];
			if (!keepStableFeatureAtDensity(featureSeed(tree), graphics.treeDensity)) continue;
			const kind = geoScenery?.classify(tree).category;
			if (kind && kind !== 'forest') continue;
			if (inMappedCoverage(tree) && kind !== 'forest') continue;
			if (inCutting(tree.along, tree.offset) || (tree.offset < 24 && nearCrossing(tree.along, 5))) continue;
			const p = local(tree, origin);
			const y = terrainStyle ? terrainField.heightAtPoint(tree) - 0.12 : -0.1;
			const position = new THREE.Vector3(p.x, y, p.z);
			const angle = (Math.sin(tree.lat * 1263.1 + tree.lng * 831.7) * 43758.5453) % (2 * Math.PI);
			const quaternion = yawQuaternion(angle);
			const spec = TREE_SPECIES[tree.species];
			const treeTheme = themeAt(tree.along);
			const colour = variedColour(foliagePalette(spec.foliage, treeTheme.season), tree.seed);
			const spread = tree.height * tree.width;
			const near = !highSpeed && Math.hypot(tree.along - distance, tree.offset) < (graphics.sceneDetail < 0.9 || treeTheme.biome.id === 'jungle' ? 100 : 180);
			(near ? buckets : distantBuckets)[tree.species].push({ position, quaternion, scale: new THREE.Vector3(spread, tree.height, spread), colour });
			if (tree.species === SPECIES.tallBroadleaf) {
				shrubs.push({
					position: position.clone().add(new THREE.Vector3(4, 0.45, -3)), quaternion,
					scale: new THREE.Vector3(1.7, 0.8, 1.4), colour: scratchColour.setHex(colour).multiplyScalar(0.72).getHex()
				});
			}
		}
		let count = 0;
		for (let index = 0; index < TREE_SPECIES.length; index++) {
			const spec = TREE_SPECIES[index];
			const model = treeModels[index];
			if (model.bark) addInstances(scenery, model.bark, materials[spec.bark], buckets[index], true, false);
			addInstances(scenery, model.leaves, materials[spec.leaves], buckets[index], true);
			yield;
			const distant = distantTreeModels[index];
			if (distant.bark) addInstances(scenery, distant.bark, materials[spec.bark], distantBuckets[index], true, false);
			addInstances(scenery, distant.leaves, materials[spec.leaves], distantBuckets[index], true);
			count += buckets[index].length + distantBuckets[index].length;
			yield;
		}
		addInstances(scenery, shrubGeometry, materials.leaf, shrubs, true);
		scenery.userData.treeCount = count;
	}

	function rockTransform(x, y, z, part, palette) {
		const height = part.size * part.squash;
		return {
			position: new THREE.Vector3(x, y - height * 0.25, z),
			quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(part.tilt, part.yaw, part.tilt * 0.6)),
			scale: new THREE.Vector3(part.size, height, part.size * 0.85),
			colour: palette[Math.floor(part.colour * palette.length) % palette.length]
		};
	}

	// Outcrops grow where the ground is steep; cuttings get rubble at the wall foot and boulders on the lip.
	function* addRocks(candidates, distance) {
		const buckets = rockGeometries.map(() => []);
		const palette = theme.biome.rocks;
		const terrainHeight = (x, z) => terrainField.sample(x, z).height;
		for (let index = 0; index < candidates.length; index++) {
			if (index % 24 === 0) yield;
			const candidate = candidates[index];
			const category = geoScenery?.classify(candidate).category;
			if (category && category !== 'forest' && category !== 'grass') continue;
			const p = local(candidate, origin);
			const at = terrainStyle ? terrainField.toWorld(candidate) : null;
			const slope = at ? slopeAt(terrainHeight, at.x, at.z, 2) : 0;
			if (!keepRockCandidate(slope, candidate.seed)) continue;
			for (const part of rockCluster(candidate, slope >= STEEP_SLOPE)) {
				const y = at ? terrainHeight(at.x + part.dx, at.z + part.dz) - 0.12 : -0.12;
				buckets[part.variant % buckets.length].push(rockTransform(p.x + part.dx, y, p.z + part.dz, part, palette));
			}
		}
		for (const portal of world.portals) {
			yield;
			if (Math.abs(portal.distance - distance) > 1100) continue;
			const from = Math.min(portal.distance, portal.coverDistance);
			const to = Math.max(portal.distance, portal.coverDistance);
			for (let d = Math.ceil(from / 10) * 10; d <= to; d += 10) {
				if (world.isTunnelAt(d) || world.structureHeightAt(d) > -1.5) continue;
				const pose = world.path.poseAt(d, 2);
				const point = local(pose, origin);
				const yaw = yawQuaternion(-pose.bearing * DEG);
				const trackY = world.heightAt(d);
				for (const side of [-1, 1]) {
					const seed = Math.round(d) * 7 + (side > 0 ? 3 : 1);
					for (const part of rockCluster({ seed, size: 0.45 }, false)) {
						const lateral = side * Math.min(7.3, Math.max(6.5, 6.9 + part.dx * 0.3));
						const offset = new THREE.Vector3(lateral, 0, part.dz).applyQuaternion(yaw);
						buckets[part.variant % buckets.length].push(rockTransform(point.x + offset.x, trackY, point.z + offset.z, part, palette));
					}
					if (Math.round(d) % 20 !== 0) continue;
					for (const part of rockCluster({ seed: seed + 5, size: 1.1 }, true)) {
						const offset = new THREE.Vector3(side * (terrainStyle ? 21 : 12.5) + part.dx, 0, part.dz).applyQuaternion(yaw);
						const x = point.x + offset.x, z = point.z + offset.z;
						buckets[part.variant % buckets.length].push(rockTransform(x, localGround(x, z), z, part, palette));
					}
				}
			}
		}
		rockCount = 0;
		buckets.forEach((transforms, index) => {
			addInstances(scenery, rockGeometries[index], materials.rock, transforms, true);
			rockCount += transforms.length;
		});
	}

	function* addThemedBuildings(list, kits) {
		scenery.userData.regionalBuildingCount = 0;
		if (graphics.buildingMode === 'off') return;
		for (let index = 0; index < list.length; index++) {
			if (index % 32 === 0) yield;
			const building = list[index];
			// Simplified keeps dwellings as plain masses and drops small stalls and shrines.
			if (building.detail && graphics.buildingMode === 'simplified') continue;
			if (!keepStableFeatureAtDensity(featureSeed(building), graphics.buildingDensity)) continue;
			if (inMappedCoverage(building)) continue;
			const kind = geoScenery?.classify(building).category;
			if (kind && kind !== 'urban') continue;
			if (building.regional) scenery.userData.regionalBuildingCount++;
			const p = local(building, origin);
			const y = terrainStyle ? terrainField.heightAtPoint(building) - 0.15 : -0.15;
			pushKit(kits, graphics.buildingMode === 'simplified' ? 'simple' : building.kit, {
				position: new THREE.Vector3(p.x, y, p.z),
				// Turn the kit's +z (front door and windows) towards the line.
				quaternion: yawQuaternion(-building.bearing * DEG - building.side * Math.PI / 2 + (building.turn || 0)),
				scale: new THREE.Vector3(building.width, building.height, building.depth),
				colour: kitTint(building.kit, Math.round(building.along * 13) + building.side)
			});
		}
	}

	function inMappedCoverage(item) {
		return !!mappedCoverage && item.along >= mappedCoverage.start && item.along <= mappedCoverage.end &&
			(Number.isFinite(item.offset) ? item.offset : world.path.project(item).error) < 320;
	}

	function addBoundaryPiece(lists, kind, position, quaternion, length, seed) {
		const variation = boundaryVariation(seed);
		const tilted = quaternion.clone().multiply(scratchTurn.setFromEuler(new THREE.Euler(variation.lean, 0, variation.tilt)));
		if (kind === 'stone') {
			const height = 0.85 * variation.height;
			lists.walls.push({
				position: position.clone().add(new THREE.Vector3(0, height / 2 - 0.08, 0)), quaternion: tilted,
				scale: new THREE.Vector3(length + 0.06, height, 0.55),
				colour: new THREE.Color().lerpColors(stoneLow, stoneHigh, variation.shade)
			});
			return;
		}
		const start = new THREE.Vector3(-length / 2, 0, 0).applyQuaternion(quaternion);
		lists.posts.push({ position: position.clone().add(start), quaternion: tilted, scale: new THREE.Vector3(1, variation.height, 1) });
		lists.rails.push({ position: position.clone(), quaternion: tilted, scale: new THREE.Vector3(length, variation.height, 1) });
	}

	// Regional crop hints reuse the field batches: tinted slabs, with paddy bunds and terrace lips in the
	// furrow batch and clipped tea rows in one shared hedge batch, so crops add no per-field draw calls.
	const CROP_TINTS = Object.freeze({ paddy: 0xa8e0c0, wheat: 0xf4ecb0, stubble: 0xf2dfb4, millet: 0xead29c, barley: 0xf2eabc, terrace: 0xd4ecaa, tea: 0xa08c70 });
	function addCropField(field, p, y, q, parts, furrows, teaRows) {
		const at = (x, dy, z) => new THREE.Vector3(x, dy, z).applyQuaternion(q).add(new THREE.Vector3(p.x, y, p.z));
		const colour = CROP_TINTS[field.crop] ?? 0xffffff;
		const halfWidth = field.width / 2, halfDepth = field.depth / 2;
		if (field.crop === 'terrace') {
			// Stepped strips follow the local ground; thick slabs show a riser on the downhill side.
			const strips = 6, step = field.width / strips;
			for (let strip = 0; strip < strips; strip++) {
				const x = -halfWidth + (strip + 0.5) * step;
				const centre = at(x, 0, 0);
				const top = terrainStyle ? localGround(centre.x, centre.z) + 0.1 : y + 0.01;
				parts[1].push({ position: new THREE.Vector3(centre.x, top - 1.5, centre.z), quaternion: q, scale: new THREE.Vector3(step - 0.4, 3, field.depth), colour });
				const lip = at(x + step / 2 - 0.3, 0, 0);
				furrows.push({ position: new THREE.Vector3(lip.x, top + 0.1, lip.z), quaternion: q, scale: new THREE.Vector3(0.45, 0.25, field.depth) });
			}
			return;
		}
		parts[field.variant].push({ position: at(0, 0, 0), quaternion: q, scale: new THREE.Vector3(field.width, 0.02, field.depth), colour });
		if (field.crop === 'paddy') {
			for (let row = -2; row <= 2; row++) furrows.push({ position: at(row * halfWidth / 2, 0.07, 0), quaternion: q, scale: new THREE.Vector3(0.7, 0.14, field.depth) });
			for (const z of [-halfDepth, 0, halfDepth]) furrows.push({ position: at(0, 0.07, z), quaternion: q, scale: new THREE.Vector3(field.width, 0.14, 0.7) });
			return;
		}
		if (field.crop === 'tea') {
			for (let x = -halfWidth + 1.5; x < halfWidth - 1; x += 2.6) {
				const row = at(x, 0.42, 0);
				if (terrainStyle) row.y = localGround(row.x, row.z) + 0.42;
				teaRows.push({ position: row, quaternion: q, scale: new THREE.Vector3(1.25, 0.95, field.depth - 3), colour: 0x3f6f2e });
			}
			return;
		}
		for (let row = -4; row <= 4; row++) furrows.push({ position: at(row * 9, 0.035, 0), quaternion: q, scale: new THREE.Vector3(0.35, 0.02, field.depth - 1) });
	}

	function* addFields(list, distance, boundaries) {
		const parts = [[], []], furrows = [], teaRows = [];
		const wells = [], grazingSites = [];
		const barriers = scenery.userData.ruralBarriers || [];
		const groundSite = (point, clearance, mapped = false) => {
			const { x, z } = local(point, origin);
			const projected = world.path.project(point);
			if (oceanAt(point) || projected.error < clearance ||
				barriers.some(({ position, scale }) => Math.hypot(x - position.x, z - position.z) < Math.hypot(scale.x, scale.z) / 2 + 2)) return null;
			if (!mapped && geoScenery?.classify(point).categories.some(category => ['water', 'building', 'urban'].includes(category))) return null;
			return { x, z, along: projected.distance, offset: projected.error };
		};
		const wellTransform = (point, mapped) => {
			const site = groundSite(point, 12, mapped);
			if (!site) return null;
			const { x, z } = site;
			return { position: new THREE.Vector3(x, localGround(x, z) + 0.12, z),
				quaternion: yawQuaternion(0), scale: new THREE.Vector3(1, 1, 1) };
		};
		for (const point of scenery.userData.wells || []) {
			yield;
			const well = wellTransform(point, true);
			if (well) wells.push(well);
		}
		scenery.userData.mappedWellCount = wells.length;
		const addGrazingSite = point => {
			const site = groundSite(point, 25);
			if (!site || !themeAt(site.along).biome.livestock?.kinds.includes('cow')) return false;
			grazingSites.push({ ...point, along: site.along, offset: site.offset, seed: featureSeed(point) });
			return true;
		};
		for (const polygon of scenery.userData.farmSites || []) {
			yield;
			const anchor = polygon.outer[0];
			const seed = featureSeed(anchor) >>> 0;
			const bearing = seed % 360;
			let placed = 0;
			for (let i = 0; i < 12 && placed < 2 && grazingSites.length < 42; i++) {
				const point = offsetPosition(anchor.lng, anchor.lat, bearing + i * 137.5, 6 + i * 2.8);
				if (pointInPolygon(point, polygon) && addGrazingSite(point)) placed++;
			}
		}
		for (const field of list) {
			yield;
			if (geoScenery?.classify(field).category) continue;
			const p = local(field, origin);
			const q = yawQuaternion(-field.bearing * DEG);
			const y = terrainStyle ? terrainField.heightAtPoint(field) - 0.115 : 0.005;
			if (field.crop) addCropField(field, p, y, q, parts, furrows, teaRows);
			else {
				parts[field.variant].push({ position: new THREE.Vector3(p.x, y, p.z), quaternion: q, scale: new THREE.Vector3(field.width, 0.02, field.depth) });
				for (let row = -4; row <= 4; row++) {
					const offset = new THREE.Vector3(row * 9, 0.035, 0).applyQuaternion(q);
					furrows.push({ position: new THREE.Vector3(p.x, y, p.z).add(offset), quaternion: q, scale: new THREE.Vector3(0.35, 0.02, field.depth - 1) });
				}
			}
			if (field.along >= distance - 200 && field.along <= distance + 900 && field.crop) {
				const seed = featureSeed(field) >>> 0;
				const edge = offsetPosition(field.lng, field.lat, field.bearing + 90, field.width * 0.4);
				if (seed % 5 === 0 && wells.length < 56 &&
					!(scenery.userData.wells || []).some(point => {
						const other = local(point, edge);
						return Math.hypot(other.x, other.z) < 70;
					})) {
					const well = wellTransform(edge);
					if (well) wells.push(well);
				}
				if (seed % 4 === 0 && grazingSites.length < 41) {
					addGrazingSite(edge);
					addGrazingSite(offsetPosition(edge.lng, edge.lat, field.bearing, 5));
				}
			}
			if (!field.boundary || field.along < distance - 200 || field.along > distance + 700) continue;
			const layout = fieldBoundaryLayout(field.width, field.depth, field.gate, field.boundary === 'stone' ? 4 : 3.5, Math.round(field.along));
			const centre = new THREE.Vector3(p.x, y + 0.01, p.z);
			for (const segment of layout.segments) {
				addBoundaryPiece(boundaries, field.boundary, centre.clone().add(new THREE.Vector3(segment.x, 0, segment.z).applyQuaternion(q)),
					q.clone().multiply(yawQuaternion(segment.yaw)), segment.length, segment.seed);
			}
			for (const gate of layout.gates) {
				boundaries.gates.push({
					position: centre.clone().add(new THREE.Vector3(gate.x, 0, gate.z).applyQuaternion(q)),
					quaternion: q.clone().multiply(yawQuaternion(gate.yaw)), scale: new THREE.Vector3(1, 1, 1)
				});
			}
		}
		addInstances(scenery, unitBox, materials.farmland, parts[0], true);
		addInstances(scenery, unitBox, materials.cropland, parts[1], true);
		addInstances(scenery, unitBox, materials.furrow, furrows, true);
		addInstances(scenery, unitBox, materials.leaf, teaRows, true);
		addInstances(scenery, wellRim, materials.stationColumn, wells, true);
		addInstances(scenery, wellShaft, materials.dark, wells, true);
		scenery.userData.illustrativeWellCount = wells.length - scenery.userData.mappedWellCount;
		scenery.userData.grazingSites = grazingSites;
	}

	// Walls or fences about 9 m either side of the line, broken at crossings, cuttings and stations.
	function* addTracksideBoundary(distance, nearCrossing, boundaries) {
		const style = theme.biome.boundary;
		if (style === 'none') return;
		const step = 2.5;
		const blocked = new Map();
		const isBlocked = along => {
			const block = Math.floor(along / 20);
			if (!blocked.has(block)) {
				const category = geoScenery?.classify(world.path.pointAt(block * 20 + 10)).category;
				blocked.set(block, category === 'water' || category === 'building');
			}
			return blocked.get(block);
		};
		const first = Math.max(0, Math.ceil((distance - 120) / step));
		const last = Math.floor(Math.min(world.path.length, distance + 600) / step);
		for (let index = first; index <= last; index++) {
			if (index % 16 === 0) yield;
			const d = index * step;
			if (world.structureHeightAt(d - 4) < -0.05 || world.structureHeightAt(d + 4) < -0.05 ||
				world.elevatedAt(d)?.marine || nearCrossing(d, 8) || isBlocked(d)) continue;
			const kind = style === 'mixed' ? (Math.floor(d / 400) % 2 ? 'stone' : 'fence') : style;
			const pose = world.path.poseAt(d, 2);
			const point = local(pose, origin);
			const along = yawQuaternion(-pose.bearing * DEG + Math.PI / 2);
			const right = new THREE.Vector3(1, 0, 0).applyQuaternion(yawQuaternion(-pose.bearing * DEG));
			for (const side of [-1, 1]) {
				const position = new THREE.Vector3(point.x, -0.12, point.z).addScaledVector(right, side * 9);
				if (index % 140 === 70 + side * 20) {
					boundaries.gates.push({ position, quaternion: along, scale: new THREE.Vector3(1, 1, 1) });
					continue;
				}
				addBoundaryPiece(boundaries, kind, position, along, step, index * 2 + (side > 0 ? 1 : 0));
			}
		}
	}

	function addCrossings(crossings) {
		const roads = [], posts = [], boards = [];
		for (const crossing of crossings) {
			const pose = world.path.poseAt(crossing.along, 2);
			const point = local(pose, origin);
			const yaw = yawQuaternion(-pose.bearing * DEG);
			const baseHeight = world.heightAt(crossing.along);
			const at = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(yaw)
				.add(new THREE.Vector3(point.x, baseHeight, point.z));
			roads.push({ position: at(0, 0.27, 0), quaternion: yaw, scale: new THREE.Vector3(6.4, 0.12, 5) });
			for (const side of [-1, 1]) {
				// Approach ramps fall from rail height to the ground over 17 m.
				roads.push({
					position: at(side * 11.7, 0.06, 0), quaternion: yaw.clone().multiply(scratchTurn.setFromAxisAngle(zAxis, -side * 0.0223)),
					scale: new THREE.Vector3(17.2, 0.1, 5)
				});
				const base = at(side * 4.4, 0, side * 3.4);
				posts.push({ position: base.clone().add(new THREE.Vector3(0, 1.2, 0)), quaternion: yaw, scale: new THREE.Vector3(0.12, 2.5, 0.12) });
				for (const lean of [-1, 1]) {
					boards.push({
						position: base.clone().add(new THREE.Vector3(0, 2.3, 0)),
						quaternion: yaw.clone().multiply(scratchTurn.setFromAxisAngle(xAxis, lean * Math.PI / 4)),
						scale: new THREE.Vector3(0.05, 0.2, 1.3)
					});
				}
			}
		}
		addInstances(scenery, unitBox, materials.road, roads, true);
		addInstances(scenery, unitBox, materials.dark, posts, true);
		addInstances(scenery, unitBox, materials.white, boards, true);
	}

	// All trackside notices share one local atlas and one mesh.
	function addSigns(list) {
		const faces = new Map();
		const accepted = [];
		for (const sign of list) {
			const key = `${sign.kind}:${sign.tunnelNumber || ''}:${sign.value}`;
			if (!faces.has(key)) {
				faces.set(key, { cell: faces.size, sign });
			}
			accepted.push({ sign, cell: faces.get(key).cell });
		}
		scenery.userData.signCount = accepted.length;
		if (!accepted.length) return;
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		const rows = Math.ceil(faces.size / 4);
		canvas.height = rows * 128;
		const context = canvas.getContext('2d');
		if (!context) return;
		for (const { cell, sign } of faces.values()) {
			context.save();
			context.translate((cell % 4) * 128, Math.floor(cell / 4) * 128);
			drawSignFace(context, 128, sign);
			context.restore();
		}
		const positions = [], normals = [], uvs = [], hardware = [];
		for (const { sign, cell } of accepted) {
			const pose = world.path.poseAt(sign.along, 2);
			const point = local(pose, origin);
			const yaw = yawQuaternion(-pose.bearing * DEG);
			const tunnel = sign.kind === 'tunnel';
			const poster = sign.kind === 'poster';
			const lateral = sign.side * (tunnel ? 6.81 : poster ? 12 : 4.2);
			const base = new THREE.Vector3(lateral, 0, 0).applyQuaternion(yaw).add(new THREE.Vector3(point.x, world.heightAt(sign.along), point.z));
			if (poster) base.y = localGround(base.x, base.z);
			const centre = base.clone().add(new THREE.Vector3(0, tunnel ? 3.70 : poster ? 1.65 : 2.55, 0));
			const halfWidth = tunnel ? 0.90 : poster ? 0.65 : 0.45;
			const halfHeight = tunnel ? 0.50 : poster ? 0.48 : 0.45;
			// The face looks back down the line (+z in the track frame) towards approaching trains.
			const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(yaw);
			const u0 = (cell % 4) / 4, u1 = u0 + 0.25;
			const v1 = 1 - Math.floor(cell / 4) / rows, v0 = v1 - 1 / rows;
			for (const [x, y, u, v] of [[-halfWidth, -halfHeight, u0, v0], [halfWidth, -halfHeight, u1, v0], [halfWidth, halfHeight, u1, v1], [-halfWidth, -halfHeight, u0, v0], [halfWidth, halfHeight, u1, v1], [-halfWidth, halfHeight, u0, v1]]) {
				const corner = new THREE.Vector3(x, y, 0.035).applyQuaternion(yaw).add(centre);
				positions.push(corner.x, corner.y, corner.z);
				normals.push(normal.x, normal.y, normal.z);
				uvs.push(u, v);
			}
			const mountHeight = poster ? 0.7 : 1.1;
			if (tunnel) {
				hardware.push({ position: centre.clone().add(new THREE.Vector3(sign.side * 0.72, 0, -0.15).applyQuaternion(yaw)),
					quaternion: yaw, scale: new THREE.Vector3(0.53, 0.15, 0.25) });
			} else {
				hardware.push({ position: base.clone().add(new THREE.Vector3(0, mountHeight, 0)), quaternion: yaw,
					scale: new THREE.Vector3(0.09, mountHeight * 2, 0.09) });
			}
			hardware.push({
				position: centre, quaternion: yaw,
				scale: tunnel || poster ? new THREE.Vector3(halfWidth * 2 + 0.1, halfHeight * 2 + 0.1, 0.06)
					: sign.kind === 'speed' ? new THREE.Vector3(0.58, 0.58, 0.05) : new THREE.Vector3(0.74, 0.52, 0.05)
			});
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
		geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
		geometry.computeBoundingSphere();
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
		const faceMesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 }));
		faceMesh.userData.ownedMaterial = true;
		faceMesh.userData.trackSigns = true;
		scenery.add(faceMesh);
		addInstances(scenery, unitBox, materials.dark, hardware, true);
	}

	function serviceAreaClear({ along }) {
		return along >= 12 && along + 12 <= world.path.length &&
			world.isTunnelAt(along - 12) && world.isTunnelAt(along + 12) &&
			!world.stations.some(station => platformGap(along, station) < 30) &&
			!world.portals.some(portal => Math.abs(portal.coverDistance - along) < 55);
	}

	function poseSpectator(person, index, stride = 0) {
		const { body, head, lowerBody, reflectiveBands, helmets, headlamps } = spectatorMeshes;
		const h = person.height;
		const bob = Math.abs(stride) * 0.035;
		const attach = (x, y, z) => scratchPosition.set(x * h, y * h, z * h).applyQuaternion(person.yaw).add(person.position);
		setInstance(body, index, attach(0, 1.10 + bob, 0), person.yaw, scratchScale.set(h, h, h * 0.69));
		setInstance(head, index, attach(0, 1.51 + bob, 0), person.yaw, scratchScale.setScalar(h));
		for (const side of [-1, 1]) {
			const foot = index * 4 + (side + 1);
			const step = side * stride;
			const swing = person.walking ? step * 0.26 : side * (0.03 + 0.05 * Math.sin(person.phase));
			const lift = Math.max(0, step) * 0.075;
			scratchQuaternion.copy(person.yaw).multiply(scratchTurn.setFromAxisAngle(xAxis, -step * 0.32));
			setInstance(lowerBody, foot, attach(side * 0.101, 0.445 + lift * 0.5, swing * (person.walking ? 0.48 : 1)),
				scratchQuaternion, scratchScale.set(0.165, 0.72, 0.17).multiplyScalar(h));
			setInstance(lowerBody, foot + 1, attach(side * 0.101, 0.07 + lift, swing + 0.055), person.yaw,
				scratchScale.set(0.175, 0.14, 0.29).multiplyScalar(h));
		}
		if (!person.worker) return;
		setInstance(helmets, index, attach(0, 1.62 + bob, 0), person.yaw, scratchScale.set(1.23, 0.62, 1.19).multiplyScalar(h));
		for (let band = 0; band < 2; band++) {
			setInstance(reflectiveBands, index * 2 + band, attach(0, 1.03 + bob + band * 0.16, 0), person.yaw,
				scratchScale.set(0.37 + band * 0.015, 0.032, 0.245).multiplyScalar(h));
		}
		if (person.headlampIndex >= 0) {
			setInstance(headlamps, person.headlampIndex, attach(0, 1.62 + bob, 0.16), person.yaw,
				scratchScale.set(0.113, 0.064, 0.060).multiplyScalar(h));
		}
	}

	function layoutSpectators(distance, crossings, crews) {
		spectatorLayoutState = { distance, crossings, crews };
		spectators = [];
		let headlampCount = 0;
		for (const { side, members } of crews) {
			for (const member of members) {
				if (spectators.length >= SPECTATOR_CAPACITY) break;
				const t = transformAt(member.along);
				const position = t.position.clone().add(new THREE.Vector3(side * 6.65, 0.35, 0).applyQuaternion(t.quaternion));
				const yaw = t.quaternion.clone().multiply(yawQuaternion(side * Math.PI / 2));
				spectators.push({ ...member, side, position, yaw, height: 0.94 + Math.abs(Math.sin(member.phase)) * 0.10,
					headlampIndex: member.headlamp ? headlampCount++ : -1, colour: 4, worker: true });
			}
		}
		const workerCount = spectators.length;
		const spots = spectatorSpots(world.stations, crossings, world.path.length)
			.filter(spot => Math.abs(spot.along - distance) < 1100);
		for (const spot of spots) {
			const crowdCount = Math.floor(spot.count * graphics.peopleDensity);
			for (let i = 0; i < crowdCount && spectators.length < SPECTATOR_CAPACITY; i++) {
				const person = spectatorLayout(spot, i);
				const along = spot.along + person.along;
				const pose = world.path.poseAt(along, 2);
				const point = local(pose, origin);
				const trackYaw = yawQuaternion(-pose.bearing * DEG);
				const lateral = spot.lateral + person.lateral;
				const position = new THREE.Vector3(lateral, 0, 0).applyQuaternion(trackYaw).add(new THREE.Vector3(point.x, 0, point.z));
				const yaw = trackYaw.multiply(yawQuaternion(-Math.sign(lateral) * (Math.PI / 2 - 0.24 * Math.sin(person.phase))));
				position.y = spot.platform ? world.heightAt(along) + 1 : localGround(position.x, position.z);
				spectators.push({ position, yaw, along, height: person.height, colour: person.colour, waver: person.waver, phase: person.phase });
			}
		}
		const { group, body, head, arms, lowerBody, reflectiveBands, helmets, headlamps } = spectatorMeshes;
		spectators.forEach((person, index) => {
			poseSpectator(person, index);
			body.setColorAt(index, spectatorColours[person.colour]);
			arms.setColorAt(index * 2, spectatorColours[person.colour]);
			arms.setColorAt(index * 2 + 1, spectatorColours[person.colour]);
		});
		body.count = head.count = spectators.length;
		arms.count = spectators.length * 2;
		lowerBody.count = spectators.length * 4;
		reflectiveBands.count = workerCount * 2;
		helmets.count = workerCount;
		headlamps.count = headlampCount;
		for (const mesh of group.children) {
			mesh.visible = mesh.count > 0;
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		}
		updateSpectators(effectsTime, distance);
	}

	function updateSpectators(time, trainDistance) {
		if (!spectators.length) return;
		const { group, arms } = spectatorMeshes;
		let moved = false;
		spectators.forEach((person, index) => {
			const angle = waveAngle(time, person.along - trainDistance, person.phase, person.waver);
			const h = person.height;
			let stride = 0;
			if (person.walking && Math.abs(person.along - trainDistance) < 180) {
				const motion = tunnelWorkerMotion(person, time);
				const t = transformAt(motion.along);
				person.position.set(person.side * 6.58, 0.35, 0).applyQuaternion(t.quaternion).add(t.position);
				person.yaw.copy(t.quaternion).multiply(scratchTurn.setFromAxisAngle(yAxis, motion.forward ? Math.PI : 0));
				stride = motion.stride;
				poseSpectator(person, index, stride);
				moved = true;
			}
			scratchScale.setScalar(h);
			for (const shoulder of [-1, 1]) {
				const reach = person.walking ? -shoulder * stride * 0.37 : person.worker
					? (shoulder > 0 ? 1.37 + 0.21 * Math.sin(time * 3.4 + person.phase) : 0.82)
					: shoulder > 0 ? angle * 0.75 : 0.09;
				scratchQuaternion.copy(person.yaw).multiply(scratchTurn.setFromAxisAngle(xAxis, -reach))
					.multiply(scratchTurn.setFromAxisAngle(zAxis, shoulder * (person.worker ? 0.12 : angle * 0.24)));
				scratchPosition.set(shoulder * 0.225 * h, 1.31 * h, 0).applyQuaternion(person.yaw).add(person.position);
				setInstance(arms, index * 2 + (shoulder > 0 ? 1 : 0), scratchPosition, scratchQuaternion, scratchScale);
			}
		});
		arms.instanceMatrix.needsUpdate = true;
		if (moved) for (const mesh of group.children) mesh.instanceMatrix.needsUpdate = true;
	}

	// Repaint shared materials for the landscape currently outside the cab.
	function applyTheme(next) {
		theme = next;
		const palette = next.biome.ground;
		paintGrass(palette.base, palette.patches);
		grassTexture.needsUpdate = true;
		materials.hill.color.setHex(palette.hill);
		underlay.material.color.setHex(palette.underlay);
		materials.farmland.color.setHex(palette.farmland);
		materials.cropland.color.setHex(palette.cropland);
		materials.furrow.color.setHex(palette.farmland).multiplyScalar(0.78);
		ambient.groundColor.setHex(palette.grass);
		mountainKey = '';
		groundCoverKey = '';
		groundCoverCache.clear();
		cell = null;
		terrainCell = null;
		terrainRevision++;
	}

	function themeAt(distance) {
		const environment = state.world3dEnvironment;
		let categories;
		if (geoScenery && normalizeBiomeSetting(environment?.biome) === 'auto') {
			const index = Math.floor(distance / 80);
			if (!mappedBiomeCells.has(index)) {
				if (mappedBiomeCells.size >= 256) mappedBiomeCells.delete(mappedBiomeCells.keys().next().value);
				const point = world.path.poseAt(index * 80 + 40, 2);
				const categories = geoScenery.classify(point).categories;
				if (!categories.length) {
					for (const side of [-1, 1]) {
						const nearby = geoScenery.classify(offsetPosition(point.lng, point.lat, point.bearing + side * 90, 60)).categories;
						for (const category of nearby) if (!categories.includes(category)) categories.push(category);
					}
				}
				mappedBiomeCells.set(index, categories);
			}
			categories = mappedBiomeCells.get(index);
		}
		return resolveRouteBiome(world.path, sceneDate, environment?.biome, distance, environment?.biomeChunkKm, categories, getRegionalAtlas());
	}

	function terrainRelief(distance, x, z) {
		if (normalizeBiomeSetting(state.world3dEnvironment?.biome) !== 'auto') return 1;
		const key = Number.isFinite(distance) ? `route:${Math.floor(distance / 160)}` : `${Math.floor(x / 400)}:${Math.floor(z / 400)}`;
		if (!terrainReliefCells.has(key)) {
			if (terrainReliefCells.size >= 512) terrainReliefCells.delete(terrainReliefCells.keys().next().value);
			let biome;
			if (Number.isFinite(distance)) biome = themeAt(Math.floor(distance / 160) * 160 + 80).biome;
			else {
				const point = terrainField.fromWorld(Math.floor(x / 400) * 400 + 200, Math.floor(z / 400) * 400 + 200);
				biome = (selectRegionalTheme(point, sceneDate, getRegionalAtlas()) || resolveBiome(point, sceneDate)).biome;
			}
			// Procedural relief only; real elevation replaces it wherever DEM tiles are loaded.
			const scales = { city: 0.3, coast: 0.5, savanna: 0.75, desert: 0.65, moor: 0.85, snow: 1.15,
				thar: 0.55, gangetic: 0.25, deccan: 0.8, ghats: 1.25, foothill: 1.3, alpine: 1.2, northeast: 1, coastal: 0.45, delta: 0.15 };
			terrainReliefCells.set(key, scales[biome.id] ?? 1);
		}
		return terrainReliefCells.get(key);
	}

	// Tufts and flowers within about 80 m of the train, regenerated per 80 m cell so they never shuffle.
	function updateGroundCover(distance, underground) {
		const density = highSpeed || grassPattern === 'off' ? 0 : graphics.groundCoverDensity || 0;
		const hidden = underground || density <= 0 || !origin;
		groundCoverLayer.visible = !hidden;
		if (hidden) {
			groundCoverCount = 0;
			return;
		}
		const cells = groundCoverCells(distance, 100);
		const key = `${cells.join(',')}|${origin.lat}|${origin.lng}|${theme.biome.id}|${density}|${grassPattern}|${terrainStyle}`;
		if (key === groundCoverKey) return;
		groundCoverKey = key;
		const wanted = new Set(cells.map(index => `${index}:${density}`));
		for (const cached of groundCoverCache.keys()) if (!wanted.has(cached)) groundCoverCache.delete(cached);
		const counts = { tuft3: 0, tuft5: 0, flower: 0, reed: 0 };
		for (const index of cells) {
			const cacheKey = `${index}:${density}`;
			if (!groundCoverCache.has(cacheKey)) {
				const cellTheme = themeAt(index * 80 + 40);
				const wetland = cellTheme.biome.wetland
					? { wetland: cellTheme.biome.wetland, cover: cellTheme.cover, nearWater: cellTheme.nearWater } : null;
				groundCoverCache.set(cacheKey, generateGroundCover(world.path, index, cellTheme.biome.groundCover, density, wetland));
			}
			for (const item of groundCoverCache.get(cacheKey)) {
				if (Math.abs(item.along - distance) > 100 || inCutting(item.along, item.offset) || oceanAt(item)) continue;
				if (item.offset < 21 && activeCrossings.some(crossing => Math.abs(crossing.along - item.along) < 3.2)) continue;
				const mesh = groundCoverMeshes[item.kind];
				const slot = counts[item.kind];
				if (!mesh || slot >= GROUND_COVER_CAPACITY) continue;
				const p = local(item, origin);
				const y = terrainStyle ? terrainField.heightAtPoint(item) - 0.12 : -0.12;
				scratchQuaternion.setFromAxisAngle(yAxis, item.yaw);
				setInstance(mesh, slot, scratchPosition.set(p.x, y, p.z), scratchQuaternion, scratchScale.setScalar(item.scale));
				mesh.setColorAt(slot, scratchColour.setHex(item.colour));
				counts[item.kind] = slot + 1;
			}
		}
		groundCoverCount = 0;
		for (const [kind, mesh] of Object.entries(groundCoverMeshes)) {
			mesh.count = counts[kind] || 0;
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
			groundCoverCount += mesh.count;
		}
	}

	const actorTier = () => graphics.performanceCapped ? 'performance' : graphics.quality;

	function keepRegionalAnchor(building) {
		if (graphics.buildingMode === 'off' || (graphics.buildingMode === 'simplified' && building.detail)) return false;
		if (!keepStableFeatureAtDensity(featureSeed(building), graphics.buildingDensity)) return false;
		if (inMappedCoverage(building) || oceanAt(building)) return false;
		const kind = geoScenery?.classify(building).category;
		return !kind || kind === 'urban';
	}

	function poseActor(entry, time) {
		const { actor, position } = entry;
		const motion = time === null ? null : actorMotion(actor, time);
		scratchQuaternion.setFromAxisAngle(yAxis, actor.yaw + (motion?.yaw || 0));
		if (motion?.pitch) scratchQuaternion.multiply(scratchTurn.setFromAxisAngle(xAxis, motion.pitch));
		scratchPosition.copy(position);
		scratchPosition.y += motion?.lift || 0;
		scratchScale.setScalar(actor.scale);
		setInstance(actorMeshes[actor.kind], entry.slot, scratchPosition, scratchQuaternion, scratchScale);
		if (entry.skin >= 0) setInstance(actorMeshes.personSkin, entry.skin, scratchPosition, scratchQuaternion, scratchScale);
	}

	// Livestock and villagers are laid out when scenery commits or the Animals & birds / People
	// overrides change, outside scenery streaming. Density 0 skips generation entirely.
	function layoutActors(distance) {
		actorLayoutDistance = distance;
		placedActors = [];
		if (actorCacheRevision !== renderedSceneryRevision) {
			actorCellCache.clear();
			actorCacheRevision = renderedSceneryRevision;
		}
		const counts = Object.fromEntries(Object.keys(actorMeshes).map(kind => [kind, 0]));
		const animalDensity = graphics.birdDensity || 0, peopleDensity = graphics.peopleDensity || 0;
		if (world && origin && (animalDensity > 0 || peopleDensity > 0)) {
			const start = Math.max(0, distance - 250);
			const end = Math.min(world.path.length, distance + Math.min(1000, corridorAhead()));
			const first = Math.floor(start / 80), last = Math.floor(end / 80);
			for (const index of actorCellCache.keys()) if (index < first || index > last) actorCellCache.delete(index);
			const roads = scenery?.userData.mappedRoadPositions || [];
			const nearRoad = item => {
				if (item.offset < 22 && activeCrossings.some(crossing => Math.abs(crossing.along - item.along) < 4)) return true;
				if (!roads.length) return false;
				const p = local(item, origin);
				return roads.some(road => Math.hypot(road.x - p.x, road.z - p.z) < 9);
			};
			const { animals, people } = generateActors(world.path, start, end, themeAt, {
				classify: geoScenery ? point => geoScenery.classify(point) : null,
				isWater: oceanAt, isRoad: nearRoad, isBlocked: item => inCutting(item.along, item.offset),
				keepAnchor: keepRegionalAnchor,
				stations: world.stations.filter(station => !world.isTunnelAt(station.distance)),
				sparse: highSpeed || graphics.sceneDetail < 0.9, cache: actorCellCache,
				animalDensity, peopleDensity, tier: actorTier(), near: distance,
				grazingSites: scenery?.userData.grazingSites
			});
			for (const actor of [...animals, ...people]) {
				const p = local(actor, origin);
				const y = terrainStyle ? terrainField.heightAtPoint(actor) - 0.1 : -0.1;
				const entry = { actor, position: new THREE.Vector3(p.x, y, p.z), slot: counts[actor.kind]++,
					skin: actor.kind === 'person' ? counts.personSkin++ : -1 };
				placedActors.push(entry);
				poseActor(entry, null);
				actorMeshes[actor.kind].setColorAt(entry.slot, scratchColour.setHex(actor.colour));
				if (entry.skin >= 0) actorMeshes.personSkin.setColorAt(entry.skin, scratchColour.setHex(actor.skin));
			}
		}
		for (const [kind, mesh] of Object.entries(actorMeshes)) {
			mesh.count = counts[kind];
			mesh.visible = mesh.count > 0;
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
			if (mesh.count) mesh.computeBoundingSphere();
		}
	}

	// Shared idle motion near the train at ≤10 Hz; skipped on Performance or with no actors.
	function updateActors(timestamp, distance) {
		if (!placedActors.length || !actorCaps(actorTier()).animate) return;
		if (timestamp - actorAnimationAt < ACTOR_ANIMATION_INTERVAL_MS) return;
		actorAnimationAt = timestamp;
		const time = timestamp / 1000;
		let moved = false;
		for (const entry of placedActors) {
			if (Math.abs(entry.actor.along - distance) > ACTOR_ANIMATION_RANGE_METRES) continue;
			poseActor(entry, time);
			moved = true;
		}
		if (moved) for (const mesh of actorLayer.children) if (mesh.count) mesh.instanceMatrix.needsUpdate = true;
	}

	function* rebuildScenery(distance, build) {
		build.phase = 'track';
		const rails = [], railBases = [], ballast = [], sleepers = [], cutWalls = [], cutFloors = [], fixtures = [], poles = [], wires = [];
		const tunnelRibs = [], tunnelServices = [], cuttingShoulders = [], tunnelRocks = [];
		const spans = [], railings = [], bridgeFrames = [];
		const refugeSide = d => d % 256 === 0 ? 1 : -1;
		const hasRefuge = d => d % 128 === 0 && world.elevatedAt(d)?.kind === 'flyover'
			&& world.structureHeightAt(d) > 4;
		const details = new Map();
		const detailPart = (name, material, t, x, y, z, width, height, length) => {
			if (!details.has(name)) details.set(name, new Map());
			const batches = details.get(name);
			if (!batches.has(material)) batches.set(material, []);
			batches.get(material).push({
				position: t.position.clone().add(new THREE.Vector3(x, y, z).applyQuaternion(t.quaternion)),
				quaternion: t.quaternion,
				scale: new THREE.Vector3(width, height, length)
			});
		};
		const rearExtent = Math.max(220, (state.trainCoaches?.length || 1) * 23 + 80);
		const sparse = highSpeed || graphics.sceneDetail < 0.9;
		const routeStep = sparse ? 12 : 8;
		const sectionLength = routeStep + 0.15;
		const start = Math.floor((distance - rearExtent) / routeStep) * routeStep;
		const ahead = corridorAhead();
		const end = Math.min(world.path.length + 100, distance + ahead - 100);
		for (let d = start; d <= end; d += routeStep) {
			if (Math.round((d - start) / routeStep) % 12 === 0) yield;
			const t = transformAt(d, 0.06);
			ballast.push({ ...t, scale: new THREE.Vector3(4.5, 0.22, sectionLength) });
			for (const side of [-1, 1]) {
				const offset = new THREE.Vector3(side * 0.838, 0.25, 0).applyQuaternion(t.quaternion);
				rails.push({ ...t, position: t.position.clone().add(offset), scale: new THREE.Vector3(0.1, 0.14, sectionLength) });
				railBases.push({ ...t, position: t.position.clone().add(offset).add(new THREE.Vector3(0, -0.07, 0)), scale: new THREE.Vector3(0.22, 0.045, sectionLength) });
			}

			const height = world.structureHeightAt(d);
			const covered = world.isTunnelAt(d);
			const elevation = world.elevatedAt(d);
			if (elevation && (height > 0.08 || elevation.marine && d >= elevation.start && d <= elevation.end)) {
				const at = (x, y) => t.position.clone().add(new THREE.Vector3(x, y, 0).applyQuaternion(t.quaternion));
				spans.push({ ...t, position: at(0, -0.5), scale: new THREE.Vector3(5.5, 0.88, sectionLength) });
				for (const side of [-1, 1]) {
					if (elevation.kind === 'flyover') {
						detailPart('flyover-girders', materials.tunnel, t, side * 1.42, -1.07, 0, 0.78, 0.66, sectionLength);
						detailPart('flyover-girders', materials.dark, t, side * 1.42, -1.42, 0, 0.98, 0.12, sectionLength);
						detailPart('flyover-walkways', materials.tunnel, t, side * 3.26, -0.16, 0, 1.28, 0.28, sectionLength);
						const refuge = Math.round(d / 128) * 128;
						const half = sectionLength / 2;
						const slot = d - refuge;
						const opening = refuge >= Math.max(0, start) && refuge < end &&
							hasRefuge(refuge) && refugeSide(refuge) === side && Math.abs(slot) < half + 2.12;
						const guards = opening
							? [[-half, Math.min(half, slot - 2.12)], [Math.max(-half, slot + 2.12), half]]
							: [[-half, half]];
						for (const [from, to] of guards) {
							if (to <= from) continue;
							for (const y of [0.13, 0.59, 1.06]) {
								detailPart('flyover-walkways', y < 0.2 ? materials.tunnel : materials.dark,
									t, side * 3.83, y, (from + to) / 2, 0.095, y < 0.2 ? 0.3 : 0.065, to - from);
							}
							for (const z of [-routeStep / 3, 0, routeStep / 3]) {
								if (z >= from && z <= to) detailPart('flyover-walkways', materials.dark, t, side * 3.82, 0.54, z, 0.073, 1.12, 0.073);
							}
						}
					} else {
						railings.push({ ...t, position: at(side * 2.67, 0.55), scale: new THREE.Vector3(0.17, 0.35, sectionLength) });
					}
					if (elevation.kind === 'bridge' && height > 3) {
						const angle = Math.atan2(2.6, routeStep) * (Math.round(d / routeStep) % 2 ? 1 : -1);
						bridgeFrames.push({ ...t, position: at(side * 2.56, 1.8),
							quaternion: t.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(xAxis, angle)),
							scale: new THREE.Vector3(0.23, 0.23, Math.hypot(routeStep, 2.6) + 0.12) });
						bridgeFrames.push({ ...t, position: at(side * 2.56, 3.1), scale: new THREE.Vector3(0.23, 0.23, sectionLength) });
					}
				}
			}
			if (height < 0 && !covered) {
				const floorOffset = new THREE.Vector3(0, -0.18, 0).applyQuaternion(t.quaternion);
				cutFloors.push({ ...t, position: t.position.clone().add(floorOffset), scale: new THREE.Vector3(20, 0.2, sectionLength) });
				const wallHeight = Math.max(0.1, -height);
				const yaw = yawQuaternion(-world.path.poseAt(d, 2).bearing * DEG);
				for (const side of [-1, 1]) {
					const offset = new THREE.Vector3(side * 8, wallHeight / 2, 0).applyQuaternion(t.quaternion);
					cutWalls.push({ ...t, position: t.position.clone().add(offset), scale: new THREE.Vector3(0.4, wallHeight, sectionLength) });
					cuttingShoulders.push({ position: t.position.clone().setY(world.surfaceHeightAt(d) - 0.15)
						.add(new THREE.Vector3(side * 30, 0, 0).applyQuaternion(yaw)),
						quaternion: yaw,
						scale: new THREE.Vector3(44, 0.18, sectionLength + 1) });
				}
			}
			if (covered) {
				if (world.portals.some(portal => Math.abs(portal.coverDistance - d) < 58)) {
					cuttingShoulders.push({ position: t.position.clone().setY(world.surfaceHeightAt(d) - 0.15),
						quaternion: yawQuaternion(-world.path.poseAt(d, 2).bearing * DEG), scale: new THREE.Vector3(104, 0.18, sectionLength + 1) });
				}
				if (tunnelLightingBand(d, world.stations) !== 3) {
					for (const side of [-1, 1]) {
						const walkway = new THREE.Vector3(side * 6.9, 0.14, 0).applyQuaternion(t.quaternion);
						tunnelServices.push({ ...t, position: t.position.clone().add(walkway), scale: new THREE.Vector3(1.3, 0.3, sectionLength) });
						if (world.stations.some(station => platformGap(d, station) < routeStep / 2)) continue;
						detailPart('tunnel-handrails', materials.rail, t, side * 6.30, 1.25, 0, 0.07, 0.07, sectionLength);
						detailPart('tunnel-handrails', materials.dark, t, side * 6.30, 0.77, 0, 0.085, 0.96, 0.12);
						for (const y of [2.65, 2.92]) {
							detailPart('tunnel-conduits', y < 2.8 ? materials.dark : materials.rail,
								t, side * 7.62, y, 0, 0.12, 0.11, sectionLength);
						}
						detailPart('tunnel-drains', materials.dark, t, side * 5.88, 0.018, 0, 0.34, 0.07, sectionLength);
						for (let slot = -2; slot <= 2; slot++) {
							detailPart('tunnel-drains', materials.rail, t, side * 5.88, 0.056, slot * 0.13, 0.30, 0.022, 0.055);
						}
					}
				}
			} else {
				if (Math.round(d) % 40 === 0) {
					poles.push({ ...t, position: t.position.clone().add(new THREE.Vector3(3.2, 3.5, 0).applyQuaternion(t.quaternion)), scale: new THREE.Vector3(0.18, 7, 0.18) });
				}
				wires.push({ ...t, position: t.position.clone().add(new THREE.Vector3(0, 6.2, 0).applyQuaternion(t.quaternion)), scale: new THREE.Vector3(0.035, 0.035, sectionLength) });
			}
		}
		for (let d = Math.max(0, Math.ceil(start / 32) * 32); d < end; d += 32) {
			const elevation = world.elevatedAt(d);
			if (!elevation) continue;
			const offshore = elevation.marine && d >= elevation.start && d <= elevation.end;
			if (!offshore && world.structureHeightAt(d) < 1.1) continue;
			const pier = transformAt(d);
			const ground = offshore ? -2.5 : localGround(pier.position.x, pier.position.z);
			const height = pier.position.y - ground;
			if (elevation.kind === 'flyover' && height > 2.3) {
				const level = { ...pier, position: pier.position.clone().setY(ground),
					quaternion: yawQuaternion(-world.path.poseAt(d, 2).bearing * DEG) };
				if (height > 2.3) {
					detailPart('flyover-piers', materials.tunnel, level, 0, 0.23, 0, 3.8, 0.52, 2.7);
					detailPart('flyover-piers', materials.wall, level, 0, (height - 1.5) / 2, 0, 1.62, height - 1.5, 1.72);
					detailPart('flyover-piers', materials.tunnel, level, 0, height - 1.60, 0, 4.10, 0.66, 2.05);
					for (const side of [-1, 1]) {
						detailPart('flyover-piers', materials.dark, level, side * 1.42, height - 1.31, 0, 0.49, 0.18, 0.6);
					}
				}
				if (d % 96 === 0) {
					detailPart('flyover-expansion-joints', materials.dark, pier, 0, 0.025, 0, 7.61, 0.04, 0.18);
					for (const side of [-1, 1]) {
						detailPart('flyover-expansion-joints', materials.rail, pier, side * 3.23, 0.055, 0, 1.1, 0.026, 0.28);
					}
				}
				if (hasRefuge(d)) {
					const side = refugeSide(d);
					detailPart('flyover-refuges', materials.tunnel, pier, side * 4.35, -0.11, 0, 1.33, 0.31, 4.4);
					for (const y of [0.54, 1.06]) detailPart('flyover-refuges', materials.dark, pier, side * 4.95, y, 0, 0.08, 0.10, 4.35);
					for (const z of [-2.13, 2.13]) {
						for (const y of [0.54, 1.06]) detailPart('flyover-refuges', materials.dark, pier, side * 4.38, y, z, 1.15, 0.10, 0.08);
						detailPart('flyover-refuges', materials.dark, pier, side * 4.95, 0.45, z, 0.11, 1.0, 0.11);
					}
					detailPart('flyover-refuges', materials.edge, pier, side * 4.84, 0.50, 0, 0.14, 0.19, 0.76);
				}
				continue;
			}
			if (height < 0.65) continue;
			spans.push({ ...pier, position: pier.position.clone().setY(ground + height / 2 - 0.25),
				quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(1.65, height, 1.65) });
		}
		const anchor = world.path.pointAt(0);
		const serviceSeed = Math.round(anchor.lat * 8192) + Math.round(anchor.lng * 65536);
		const serviceStart = Math.max(0, start + 12, distance - 200);
		const serviceEnd = Math.min(end - 12, world.path.length);
		const maintenance = tunnelWorkSpots(serviceStart, serviceEnd, serviceSeed).filter(serviceAreaClear);
		const nearbyCrews = tunnelWorkSpots(Math.max(0, serviceStart - 20), serviceEnd + 20, serviceSeed).filter(serviceAreaClear);
		const ladders = tunnelAccessLadders(serviceStart, serviceEnd, serviceSeed)
			.filter(spot => serviceAreaClear(spot) && nearbyCrews.every(crew => Math.abs(crew.along - spot.along) >= 20));
		build.maintenance = maintenance;
		scenery.userData.ladderCount = ladders.length;
		const serviceFixtures = [...maintenance, ...ladders];
		for (let d = Math.max(0, Math.ceil(start / 16) * 16); d <= Math.min(end, world.path.length); d += 16) {
			if (d % 192 === 0) yield;
			if (!world.isTunnelAt(d) || world.stations.some(station => platformGap(d, station) < 10)) continue;
			const t = transformAt(d);
			for (const side of [-1, 1]) {
				detailPart('tunnel-reflectors', materials.dark, t, side * 6.29, 1.03, 0, 0.12, 0.19, 0.15);
				detailPart('tunnel-reflectors', materials.edge, t, side * 6.29, 1.03, -0.082, 0.103, 0.13, 0.022);
				detailPart('tunnel-reflectors', materials.edge, t, side * 6.29, 1.03, 0.082, 0.103, 0.13, 0.022);
			}
			if (d % 96 !== 0 || !serviceAreaClear({ along: d }) ||
				serviceFixtures.some(spot => Math.abs(spot.along - d) < 10)) continue;
			const side = d % 192 === 0 ? 1 : -1;
			detailPart('tunnel-emergency-cabinets', materials.dark, t, side * 7.45, 1.54, 0, 0.29, 1.20, 1.40);
			detailPart('tunnel-emergency-cabinets', materials.roof, t, side * 7.28, 1.54, 0, 0.07, 1.04, 1.22);
			detailPart('tunnel-emergency-cabinets', materials.stationLamp, t, side * 7.21, 2.28, 0, 0.08, 0.08, 0.75);
			detailPart('tunnel-emergency-cabinets', materials.stationColumn, t, side * 7.22, 1.72, 0, 0.06, 0.22, 0.34);
		}
		function fixtureParts({ along, side }) {
			const t = transformAt(along);
			return (list, x, y, z, width, height, length, colour) => list.push({
				...t, position: t.position.clone().add(new THREE.Vector3(side * x, y, z).applyQuaternion(t.quaternion)),
				scale: new THREE.Vector3(width, height, length), colour
			});
		}
		for (const crew of maintenance) {
			const part = fixtureParts(crew);
			part(tunnelServices, 7.58, 1.48, 0, 0.27, 1.12, 1.48);
			part(tunnelRibs, 7.425, 1.50, 0, 0.04, 0.96, 1.29);
			part(tunnelServices, 7.26, 1.50, 0.66, 0.37, 1.05, 0.065);
			part(tunnelRibs, 7.47, 2.35, 0, 0.12, 0.60, 0.09);
			part(fixtures, 7.37, 2.15, 0, 0.10, 0.10, 0.92, 0xffe6aa);
			part(tunnelRibs, 7.01, 0.47, -0.75, 0.36, 0.24, 0.48);
			part(tunnelServices, 7.01, 0.62, -0.75, 0.12, 0.08, 0.25);
		}
		for (const ladder of ladders) {
			const part = fixtureParts(ladder);
			part(tunnelRibs, 7.66, 2.12, 0, 0.16, 3.65, 1.12);
			for (const edge of [-0.32, 0.32]) {
				part(tunnelServices, 7.41, 2.12, edge, 0.09, 3.52, 0.09);
				for (const height of [0.58, 2.12, 3.61]) {
					part(tunnelRibs, 7.55, height, edge, 0.29, 0.08, 0.13);
					part(fixtures, 7.34, height, edge, 0.06, 0.10, 0.07, height < 1 ? 0xffc270 : 0x92eef1);
				}
			}
			for (let rung = 0; rung < 10; rung++) part(tunnelServices, 7.42, 0.63 + 0.32 * rung, 0, 0.075, 0.06, 0.64);
			part(fixtures, 7.51, 3.89, 0, 0.10, 0.085, 0.44, 0x92eef1);
		}
		for (const pocket of tunnelRockPockets(Math.max(0, start - 24), end)) {
			const d = pocket.along;
			const { style, interior } = tunnelFinish(d, world.tunnels, world.stations);
			if (d < start || interior < 0.65 || !TUNNEL_STYLES[style].natural ||
				world.stations.some(station => platformGap(d, station) < 25) ||
				serviceFixtures.some(spot => Math.abs(spot.along - d) < 12)) continue;
			const t = transformAt(d);
			for (const rock of rockCluster({ seed: pocket.seed, size: 1.15 }, true)) {
				const offset = pocket.side * (7.55 + rock.dx * 0.10);
				const position = t.position.clone().add(new THREE.Vector3(offset, 5.1 + rock.dx * 0.27, rock.dz).applyQuaternion(t.quaternion));
				tunnelRocks.push({ position, quaternion: t.quaternion.clone().multiply(yawQuaternion(rock.yaw)),
					scale: new THREE.Vector3(0.67, 1.05, 1.1).multiplyScalar(Math.min(1.7, rock.size)),
					colour: 0x716a5d });
			}
		}
		for (let lampCell = Math.max(0, Math.floor(start / 32)); lampCell <= Math.ceil(end / 32); lampCell++) {
			if (lampCell % 16 === 0) yield;
			const d = tunnelLampDistance(lampCell);
			if (d < start || d > end || d > world.path.length || !world.isTunnelAt(d) ||
				world.stations.some(station => platformGap(d, station) <= 0)) continue;
			const fixture = tunnelFixture(d, world.stations, world.tunnels);
			const t = transformAt(d);
			const position = t.position.clone().add(new THREE.Vector3(fixture.x, fixture.y, 0).applyQuaternion(t.quaternion));
			fixtures.push({ ...t, position, scale: new THREE.Vector3(0.32, 0.08, fixture.length),
				colour: new THREE.Color(fixture.colour).multiplyScalar(fixture.strength) });
			tunnelRibs.push({ ...t, position: position.clone().add(new THREE.Vector3(0, 0.08, 0)),
				scale: new THREE.Vector3(0.44, 0.12, fixture.length + 0.18) });
		}
		const sleeperStep = highSpeed ? 1.3 : graphics.sceneDetail < 0.8 ? 1.05 : 0.65;
		for (let d = Math.floor((distance - rearExtent) / sleeperStep) * sleeperStep;
			d <= Math.min(world.path.length + 100, distance + Math.min(ahead / 2, 650)); d += sleeperStep) {
			sleepers.push({ ...transformAt(d, 0.16), scale: new THREE.Vector3(2.8, 0.14, 0.24) });
			if (sleepers.length % 48 === 0) yield;
		}
		for (const [list, material] of [[ballast, materials.ballast], [rails, materials.rail], [railBases, materials.rail], [sleepers, materials.sleeper], [cutWalls, materials.tunnel], [cutFloors, materials.tunnel], [cuttingShoulders, materials.hill], [fixtures, materials.lamp], [poles, materials.dark], [wires, materials.dark], [tunnelRibs, materials.dark], [tunnelServices, materials.rail], [spans, materials.wall], [railings, materials.dark], [bridgeFrames, materials.rail]]) {
			addInstances(scenery, new THREE.BoxGeometry(1, 1, 1), material, list);
			yield;
		}
		scenery.userData.structureDetails = {};
		const detailsByMaterial = new Map();
		for (const [name, batches] of details) {
			let count = 0;
			for (const [material, instances] of batches) {
				if (!detailsByMaterial.has(material)) detailsByMaterial.set(material, []);
				detailsByMaterial.get(material).push(...instances);
				count += instances.length;
			}
			scenery.userData.structureDetails[name] = count;
		}
		for (const [material, instances] of detailsByMaterial) {
			addInstances(scenery, new THREE.BoxGeometry(1, 1, 1), material, instances).receiveShadow = true;
			yield;
		}
		const lining = new THREE.Mesh(createTunnelLining(THREE, world, start - routeStep / 2, end + routeStep / 2, transformAt), materials.tunnelLining);
		scenery.add(lining);
		addInstances(scenery, rockGeometries[0], materials.rock, tunnelRocks, true);
		yield;
		for (const station of world.stations) {
			if (platformGap(distance, station) < ahead + 100) { addStation(scenery, station); yield; }
		}
		for (const portal of world.portals) {
			if (Math.abs(portal.coverDistance - distance) < ahead + 100) addPortal(scenery, portal);
		}
		const kits = new Map();
		build.phase = 'mapped-features';
		yield* addMappedFeatures(scenery, kits);
		yield;
		const generated = { trees: [], buildings: [], fields: [], rocks: [], crossings: [], signs: [], roads: [] };
		build.phase = 'scenery-cells';
		const first = Math.floor(Math.max(0, distance - rearExtent - SCENERY_CHUNK_METRES) / 80);
		const last = Math.floor(Math.min(world.path.length, distance + ahead) / 80);
		for (const index of sceneryCellCache.keys()) if (index < first || index > last) sceneryCellCache.delete(index);
		for (let index = first; index <= last; index++) {
			if (!sceneryCellCache.has(index)) sceneryCellCache.set(index,
				generateCorridorSceneryRange(world.path, index * 80, index * 80 + 79.99, sparse, themeAt,
					highSpeed ? 0.55 : 1, {
						trees: graphics.treeDensity > 0,
						buildings: graphics.buildingMode !== 'off'
					}));
			const chunk = sceneryCellCache.get(index);
			for (const kind of Object.keys(generated)) {
				generated[kind].push(...chunk[kind].filter(item => !oceanAt(
					Number.isFinite(item.lat) ? item : world.path.pointAt(item.along))));
			}
			yield;
		}
		if (graphics.treeDensity > 0 && mappedCoverage && geoScenery) {
			const start = Math.max(mappedCoverage.start, first * 80);
			const end = Math.min(mappedCoverage.end, (last + 1) * 80);
			if (start <= end) generated.trees.push(...(yield* generateMappedWoodTrees(
				world.path, start, end, themeAt, point => geoScenery.classify(point))));
		}
		const surfaceAt = along => world.structureHeightAt(along) > -0.05 && !oceanAt(world.path.pointAt(along));
		const crossings = generated.crossings.filter(crossing => surfaceAt(crossing.along - 30) && surfaceAt(crossing.along + 30)
			&& !world.elevatedAt(crossing.along)
			&& !['building', 'water'].includes(geoScenery?.classify(world.path.pointAt(crossing.along)).category));
		const nearCrossing = (along, range) => crossings.some(crossing => Math.abs(crossing.along - along) < range);
		build.crossings = crossings;
		const boundaries = { walls: [], posts: [], rails: [], gates: [] };
		build.phase = 'trees';
		yield* addThemedTrees(generated.trees, nearCrossing);
		yield;
		build.phase = 'rocks';
		yield* addRocks(generated.rocks, distance);
		build.rocks = rockCount;
		yield;
		build.phase = 'buildings';
		yield* addThemedBuildings(generated.buildings, kits);
		for (const [kit, transforms] of kits) { addInstances(scenery, buildingKits[kit], materials.building, transforms, true); yield; }
		scenery.userData.buildingCount = [...kits.values()].reduce((count, items) => count + items.length, 0);
		addCityRoads(generated.roads.filter(road => {
			if (inMappedCoverage(road)) return false;
			const point = local(road, origin);
			return !scenery.userData.mappedRoadPositions?.some(position =>
				Math.hypot(position.x - point.x, position.z - point.z) < 80);
		}));
		yield;
		build.phase = 'fields';
		yield* addFields(generated.fields, distance, boundaries);
		yield;
		build.phase = 'boundaries';
		yield* addTracksideBoundary(distance, nearCrossing, boundaries);
		yield;
		addInstances(scenery, unitBox, materials.stoneWall, boundaries.walls, true);
		addInstances(scenery, fencePostGeometry, materials.fence, boundaries.posts, true);
		addInstances(scenery, fenceRailGeometry, materials.fence, boundaries.rails, true);
		addInstances(scenery, gateGeometry, materials.white, boundaries.gates, true);
		addCrossings(crossings);
		const signs = generated.signs.filter(sign => surfaceAt(sign.along) && (sign.kind !== 'poster' ||
			(!nearCrossing(sign.along, 9) && !world.stations.some(station => platformGap(sign.along, station) < 14) &&
				!['water', 'building'].includes(geoScenery?.classify(world.path.pointAt(sign.along)).category))));
		addSigns([...signs, ...tunnelSigns(world.tunnels, world.path.length, start, end, world.stations)]);
		build.phase = 'signs';
		effects.patchScene(scenery);
		yield;
	}

	function addCityRoads(roads) {
		const surfaces = [], markings = [];
		for (const road of roads) {
			const p = local(road, origin);
			const y = terrainStyle ? terrainField.heightAtPoint(road) : 0;
			const quaternion = yawQuaternion(-road.bearing * DEG + (road.turn || 0));
			surfaces.push({ position: new THREE.Vector3(p.x, y, p.z), quaternion, scale: new THREE.Vector3(road.width, 0.08, road.length) });
			if (!road.turn) for (let z = -30; z <= 30; z += 12) {
				markings.push({ position: new THREE.Vector3(0, 0.05, z).applyQuaternion(quaternion).add(new THREE.Vector3(p.x, y, p.z)),
					quaternion, scale: new THREE.Vector3(0.15, 0.02, 5) });
			}
		}
		addInstances(scenery, unitBox, materials.road, surfaces, true);
		addInstances(scenery, unitBox, materials.white, markings, true);
		scenery.userData.roadCount = roads.length + (scenery.userData.mappedRoadCount || 0);
	}

	function commitScenery(build) {
		const previousOrigin = origin;
		for (const animation of passengerAnimations) animation.stationGroup.remove(animation.person);
		disposeGroup(scenery);
		scenery = build.group;
		origin = build.origin;
		originTerrain = build.terrainOrigin;
		activeCrossings = build.crossings;
		rockCount = build.rocks;
		cell = build.cell;
		renderedSceneryRevision = build.revision;
		groundCoverKey = '';
		if (previousOrigin) {
			const shift = local(previousOrigin, origin);
			dust.shift(shift.x, 0, shift.z);
			if (cameraPoseReady) {
				smoothedCameraPosition.x += shift.x;
				smoothedCameraPosition.z += shift.z;
				smoothedCameraTarget.x += shift.x;
				smoothedCameraTarget.z += shift.z;
			}
		}
		updateSatelliteMapping();
		if (materials.grass.map === grassTexture) {
			const anchorOffset = local(origin, world.path.pointAt(0));
			const tile = 5000 / grassTexture.repeat.x;
			grassTexture.offset.set(((anchorOffset.x / tile) % 1 + 1) % 1, ((-anchorOffset.z / tile) % 1 + 1) % 1);
		}
		const hillSamples = hillField(origin).filter(hill => !oceanAt(hill));
		hillInstances.count = hillSamples.length;
		hillSamples.forEach((hill, index) => {
			const point = local(hill, origin);
			setInstance(hillInstances, index, new THREE.Vector3(point.x, -65, point.z),
				new THREE.Quaternion(), new THREE.Vector3(hill.width, hill.height, hill.length));
		});
		hillInstances.instanceMatrix.needsUpdate = true;
		hillInstances.computeBoundingSphere();
		rebuildGround(build.distance);
		layoutSpectators(build.distance, activeCrossings, build.maintenance);
		layoutActors(build.distance);
		scene.add(scenery);
		for (let i = passengerAnimations.length - 1; i >= 0; i--) {
			const animation = passengerAnimations[i];
			const stationGroup = scenery.children.find(child =>
				child.userData.stationIndex === animation.stationGroup.userData.stationIndex);
			if (!stationGroup) passengerAnimations.splice(i, 1);
			else {
				animation.stationGroup = stationGroup;
				stationGroup.add(animation.person);
			}
		}
		flushPendingPassengerFlows();
	}

	function scheduleScenery(nextCell) {
		const distance = nextCell * SCENERY_CHUNK_METRES;
		const nextOrigin = world.path.pointAt(distance);
		const build = { cell: nextCell, distance, revision: sceneryRevision, group: new THREE.Group(), origin: nextOrigin,
			terrainOrigin: terrainField.toWorld(nextOrigin), crossings: [], rocks: 0 };
		const iterator = rebuildScenery(distance, build);
		streaming.set('scenery', {
			get phase() { return build.phase; },
			next() {
				const previous = { scenery, origin, originTerrain, rockCount };
				scenery = build.group;
				origin = build.origin;
				originTerrain = build.terrainOrigin;
				let result;
				try { result = iterator.next(); }
				finally { ({ scenery, origin, originTerrain, rockCount } = previous); }
				if (result.done) { build.phase = 'commit'; commitScenery(build); sceneryBuild = null; }
				return result;
			}
		}, () => { iterator.return(); disposeGroup(build.group); sceneryBuild = null; });
		sceneryBuild = build;
	}

	function updateRoute() {
		const manual = !!state.manualControlState?.isManualMode;
		const platformCapacity = Math.max(10, state.trainCoaches?.length || 1);
		const railScenery = state.world3dEnvironment?.railScenery;
		if (routeSnapshot && routeSnapshot.route === state.route && routeSnapshot.smooth === state.smoothRoute &&
			routeSnapshot.platformCapacity === platformCapacity && routeSnapshot.railScenery === railScenery &&
			(routeSnapshot.manual === manual || (!manual && state.index >= state.route.length - 1))) return;
		world = createWorldRoute(state.route, state.smoothRoute, manual && !state.manualUsesSmoothRoute,
			platformCapacity, railScenery, {
				isOcean,
				heightAt: distance => terrainStyle ? terrainField?.railHeightAt(distance) ?? 0 : 0
			});
		streaming.clear();
		sceneryCellCache.clear();
		sceneryRevision++;
		terrainRevision++;
		hillField = createHillField(world.path);
		mappedBiomeCells.clear();
		terrainReliefCells.clear();
		terrainField = createTerrainField(world.path, terrainRelief, world.stations);
		for (const grid of elevationGrids.values()) terrainField.setElevationGrid(grid);
		if (!origin || routeSnapshot?.route !== state.route) {
			origin = world.path.pointAt(world.distanceAt(state.index, state.progress));
		}
		originTerrain = terrainField.toWorld(origin);
		coastCell = null;
		terrainBuildKey = '';
		routeSnapshot = { route: state.route, smooth: state.smoothRoute, platformCapacity, railScenery, manual };
		cell = null;
		terrainCell = null;
		syncElevationSources(true);
	}

	// Real elevation: DEM tiles shape the land and the shared 2D/3D route profile sets the rail
	// altitude, so the 3D track, the 2D map and the G-meter agree on height and grade.
	function realElevationEnabled() {
		return state.world3dEnvironment?.realElevation !== false;
	}

	function matchingProfile() {
		const profile = realElevationEnabled() ? getRouteElevationProfile() : null;
		if (!profile || !world || profile.route !== routeSnapshot?.route) return null;
		return Math.abs(profile.length - world.path.length) < 1 ? profile : null;
	}

	function profileShiftNear(before, after) {
		if (!before || !after) return before !== after;
		const distance = world.distanceAt(state.index, state.progress);
		for (let at = Math.max(0, distance - 3000); at <= Math.min(world.path.length, distance + 6000); at += 100) {
			if (Math.abs(before.altitudeAt(at) - after.altitudeAt(at)) > 0.05) return true;
		}
		return false;
	}

	function syncElevationSources(force = false) {
		if (!terrainField || !world) return;
		const enabled = realElevationEnabled();
		const dem = enabled ? getDemSource() : null;
		const profile = enabled ? matchingProfile() : null;
		const demRevision = dem ? dem.revision : -1;
		const previous = elevationApplied;
		if (!force && enabled === previous.enabled && profile === previous.profile && demRevision === previous.demRevision) return;
		terrainField.setDemSource(dem);
		terrainField.setRailProfile(profile);
		elevationApplied = { enabled, profile, demRevision };
		if (force || enabled !== previous.enabled || demRevision !== previous.demRevision || profileShiftNear(previous.profile, profile)) {
			groundCoverKey = '';
			terrainRevision++;
			sceneryRevision++;
		}
	}

	function updateCoast(nextCell) {
		if (!isOcean) return;
		if (coastCell !== nextCell) {
			coastCell = nextCell;
			coastCenter = world.path.pointAt((nextCell + 0.5) * TERRAIN_UPDATE_METRES);
			ocean.visible = surfaceDetails.updateMask(coastCenter, COAST_AREA_SIZE, isOcean) > 0;
		}
		const point = local(coastCenter, origin);
		ocean.position.set(point.x, 0, point.z);
		surfaceDetails.uniforms.uCoastArea.value.set(
			point.x - COAST_AREA_SIZE / 2, point.z - COAST_AREA_SIZE / 2,
			1 / COAST_AREA_SIZE, Number(ocean.visible));
	}

	function resize() {
		const width = container.clientWidth;
		const height = container.clientHeight;
		if (!width || !height) return;
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
		cabControls.resize(camera.aspect);
		if (postProcessing) {
			postProcessing.setPixelRatio(renderer.getPixelRatio());
			postProcessing.setSize(width, height);
		}
	}

	// Rain soaks the ground over about a minute and dries far more slowly; wet surfaces darken and shine.
	function updateWetness(deltaSeconds, timestamp, underground) {
		wetness = isWetWeather(weatherKey)
			? Math.min(1, wetness + deltaSeconds * 0.02)
			: Math.max(0, wetness - deltaSeconds * 0.004);
		if (Math.abs(wetness - appliedWetness) >= 0.01 || (wetness === 0 && appliedWetness > 0)) {
			appliedWetness = wetness;
			for (const surface of wetSurfaces) {
				surface.material.color.copy(surface.colour).multiplyScalar(1 - 0.35 * wetness);
				surface.material.roughness = THREE.MathUtils.lerp(surface.roughness, surface.wetRoughness, wetness);
			}
		}
		const wantReflections = graphics.reflections && !highSpeed && !underground && wetness > (envActive ? 0.1 : 0.2);
		// A sky probe is expensive: reuse it for ten minutes rather than allocating one every ten seconds.
		if (wantReflections && timestamp - envUpdatedAt > 600000) {
			if (!pmremGenerator) pmremGenerator = new THREE.PMREMGenerator(renderer);
			if (!envScene) {
				// The probe shares the live sky material, so reflections follow the time of day.
				envScene = new THREE.Scene();
				const probe = new THREE.Mesh(sky.geometry, sky.material);
				probe.scale.setScalar(50);
				envScene.add(probe);
			}
			const previous = envTarget;
			envTarget = pmremGenerator.fromScene(envScene, 0, 0.1, 100, { size: 64 });
			envUpdatedAt = timestamp;
			envActive = true;
			for (const surface of wetSurfaces) {
				surface.material.envMap = envTarget.texture;
				if (!previous) surface.material.needsUpdate = true;
			}
			previous?.dispose();
		} else if (!wantReflections && envActive) {
			envActive = false;
			envUpdatedAt = -Infinity;
			for (const surface of wetSurfaces) {
				surface.material.envMap = null;
				surface.material.needsUpdate = true;
			}
			envTarget?.dispose();
			envTarget = null;
		}
		if (envActive) for (const surface of wetSurfaces) surface.material.envMapIntensity = wetness * 0.6;
	}

	// The composer and its passes load on demand, so low-end presets never download or compile them.
	function ensurePostProcessing() {
		if (!graphics.postProcessing || postProcessing || postProcessingPending || postProcessingFailed) return;
		postProcessingPending = true;
		import('./postProcessing.js').then(({ createPostProcessing }) => {
			postProcessingPending = false;
			if (disposed || !graphics.postProcessing || postProcessing) return;
			postProcessing = createPostProcessing(THREE, renderer, scene, camera, {
				width: Math.max(1, container.clientWidth), height: Math.max(1, container.clientHeight), pixelRatio: renderer.getPixelRatio()
			});
		}).catch(error => {
			postProcessingPending = false;
			postProcessingFailed = true;
			console.warn('3D post-processing is unavailable; using direct rendering.', error);
		});
	}

	function releasePostProcessing() {
		postProcessing?.dispose();
		postProcessing = null;
		postInfo = null;
	}

	function applyGraphicsOverrides() {
		const key = JSON.stringify(normalizeGraphicsOverrides(state.world3dEnvironment?.graphicsOverrides));
		if (key === lastGraphicsOverrideKey) return;
		const previous = graphics;
		graphics = currentGraphicsConfig(lastGraphicsQuality);
		lastGraphicsOverrideKey = key;
		state.graphicsQualityConfig = graphics;
		qualityScale = graphics.pixelRatio;
		renderer.setPixelRatio(highSpeed ? Math.min(qualityScale, 0.85) : qualityScale);
		renderer.shadowMap.enabled = graphics.shadows;
		sun.castShadow = graphics.shadows;
		grassTexture.anisotropy = Math.min(graphics.maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
		satelliteTexture && (satelliteTexture.anisotropy = grassTexture.anisotropy);
		if (!graphics.postProcessing) releasePostProcessing();
		else postProcessing?.setPixelRatio(qualityScale);
		groundCoverKey = '';
		if (previous.treeDensity !== graphics.treeDensity ||
			previous.buildingMode !== graphics.buildingMode ||
			previous.buildingDensity !== graphics.buildingDensity) {
			sceneryCellCache.clear();
			cell = null;
			sceneryRevision++;
		}
		if (previous.peopleDensity !== graphics.peopleDensity && spectatorLayoutState) {
			layoutSpectators(spectatorLayoutState.distance, spectatorLayoutState.crossings, spectatorLayoutState.crews);
		}
		if ((previous.peopleDensity !== graphics.peopleDensity || previous.birdDensity !== graphics.birdDensity)
			&& actorLayoutDistance !== null) layoutActors(actorLayoutDistance);
		resize();
	}

	const sunScreen = new THREE.Vector3();
	function projectedSun(direction) {
		camera.getWorldDirection(scratchPosition);
		if (scratchPosition.dot(direction) <= 0.05) return null;
		sunScreen.copy(camera.position).addScaledVector(direction, 100).project(camera);
		return { x: (sunScreen.x + 1) / 2, y: (sunScreen.y + 1) / 2 };
	}

	function render(timestamp) {
		if (disposed || document.hidden) { raf = 0; return; }
		try {
			const targetFPS = state.performanceModeEnabled ? Math.min(state.targetFPS || 60, 30) : state.targetFPS || 60;
			if (!frameReady(timestamp, targetFPS)) {
				raf = requestAnimationFrame(render);
				return;
			}
			const nextRange = normalizeRenderDistance(state.world3dEnvironment?.renderDistance);
			if (lastPerformanceMode !== !!state.performanceModeEnabled || nextRange !== viewRangeSetting) {
				lastPerformanceMode = !!state.performanceModeEnabled;
				viewRangeSetting = nextRange;
				applyGraphicsQuality(lastGraphicsQuality);
				resize();
			} else if (lastGraphicsQuality !== (state.graphicsQuality || 'balanced')) {
				lastGraphicsQuality = state.graphicsQuality || 'balanced';
				applyGraphicsQuality(lastGraphicsQuality);
				resize();
			}
			applyGraphicsOverrides();
			updateRoute();
			const deltaSeconds = lastTimestamp ? Math.max(0, Math.min(0.1, (timestamp - lastTimestamp) / 1000)) : 0;
			const speedKmh = Math.max(0, Number(state.manualControlState?.isManualMode
				? state.manualControlState.currentSpeed : state.currentDisplaySpeed) || 0);
			const nextHighSpeed = (graphics.quality !== 'high' || graphics.performanceCapped) && highSpeedDetail(speedKmh, highSpeed);
			if (nextHighSpeed !== highSpeed) {
				highSpeed = nextHighSpeed;
				sceneryCellCache.clear();
				sceneryRevision++;
				groundCoverKey = '';
				if (highSpeed) qualityScale = Math.min(qualityScale, 0.85);
				renderer.setPixelRatio(qualityScale);
				resize();
			}
			motionBlur = configuredMotionBlur(speedKmh, reducedMotion.matches, state.world3dEnvironment?.motionBlur);
			const distance = world.distanceAt(state.index, state.progress);
			const tunnelDepth = Math.max(0, -world.structureHeightAt(distance));
			state.currentTunnelDepth = tunnelDepth;
			state.currentTrackGrade = world.gradeAt(distance) * 100;
			const elevated = world.elevatedAt(distance);
			state.currentTrackSection = world.isTunnelAt(distance) ? 'Tunnel' : world.isRampAt(distance) ? 'Ramp'
				: elevated ? (elevated.kind === 'bridge' ? 'Bridge' : 'Flyover') : 'Surface';
			const key = `${state.trainCoaches?.length || 1}:${window.trainColors?.locomotive}:${window.trainColors?.coach}`;
			if (key !== trainKey) { trainKey = key; rebuildTrain(); effects.patchScene(train); cell = null; sceneryRevision++; }
			const pose = world.path.poseAt(distance);
			const environmentDate = resolveEnvironmentDate(new Date(), pose.lng, state.world3dEnvironment);
			sceneDate = environmentDate;
			const environment = state.world3dEnvironment || {};
			const nextDetail = normalizeTerrainDetail(environment.terrainDetail);
			if (nextDetail !== terrainDetail) {
				terrainDetail = nextDetail;
				terrainRevision++;
			}
			if (timestamp - elevationSyncAt > 500) {
				elevationSyncAt = timestamp;
				syncElevationSources();
			}
			const nextGrass = normalizeGrassPattern(environment.grassPattern);
			if (nextGrass !== grassPattern) {
				grassPattern = nextGrass;
				paintGrass(theme.biome.ground.base, theme.biome.ground.patches);
				grassTexture.needsUpdate = true;
			}
			const settingKey = `${environment.biome}:${environment.biomeChunkKm}`;
			if (settingKey !== scenerySettingKey) {
				scenerySettingKey = settingKey;
				sceneryCellCache.clear();
				terrainReliefCells.clear();
				sceneryRevision++;
				terrainRevision++;
			}
			const nextTheme = themeAt(distance);
			const nextBiomeKey = `${nextTheme.biome.id}:${nextTheme.season}`;
			if (nextBiomeKey !== biomeKey) {
				biomeKey = nextBiomeKey;
				applyTheme(nextTheme);
			}
			const nextCell = Math.floor(distance / SCENERY_CHUNK_METRES);
			if ((nextCell !== cell || renderedSceneryRevision !== sceneryRevision)
				&& (!sceneryBuild || sceneryBuild.revision !== sceneryRevision
					|| Math.abs(sceneryBuild.cell - nextCell) > 3)) {
				scheduleScenery(nextCell);
			}
			const nextTerrainCell = Math.floor(distance / TERRAIN_UPDATE_METRES);
			const terrainKey = `${nextTerrainCell}:${terrainRevision}`;
			if (terrainStyle && (nextTerrainCell !== terrainCell || renderedTerrainRevision !== terrainRevision) && terrainBuildKey !== terrainKey) {
				terrainBuildKey = terrainKey;
				streaming.set('terrain', rebuildTerrain(distance, terrainRevision));
			}
			streaming.step(graphics.sceneDetail < 0.9 ? 2 : 3);
			updateCoast(nextTerrainCell);
			const surfaceUniforms = surfaceDetails.uniforms;
			surfaceUniforms.uSurfaceOrigin.value.set(originTerrain.x, originTerrain.z);
			surfaceUniforms.uTerrainDetail.value = (grassPattern === 'natural' ? 1 : grassPattern === 'soft' ? 0.35 : 0)
				* theme.biome.groundCover.density;
			surfaceUniforms.uGrassDetail.value = satelliteTexture ? 0 : surfaceUniforms.uTerrainDetail.value;
			surfaceUniforms.uGroundWetness.value = wetness;
			underlay.position.y = terrainStyle ? (terrain.geometry.boundingBox?.min.y ?? 0) - 32 : -32;
			if (terrainCenter && origin) {
				const offset = local(terrainCenter, origin);
				terrain.position.set(offset.x, 0, offset.z);
				terrainSnow.position.set(offset.x, 0.035, offset.z);
			}
			const doorTarget = state.manualControlState?.doorsOpen && speedKmh < 0.5 ? 1 : 0;
			doorOpening += Math.sign(doorTarget - doorOpening) * Math.min(Math.abs(doorTarget - doorOpening), deltaSeconds * 3.8);
			const doorSlide = doorOpening * doorOpening * (3 - 2 * doorOpening) * 0.63;
			for (let i = 0; i < train.children.length; i++) {
				const t = transformAt(distance - trainCarOffset(i));
				train.children[i].position.copy(t.position);
				train.children[i].quaternion.copy(t.quaternion);
				train.children[i].visible = (mode !== 'cab' || i !== 0) && (mode !== 'passenger' || i !== Math.min(1, train.children.length - 1));
				train.children[i].userData.setDoorSlide?.(doorSlide);
			}
			const heading = pose.bearing * DEG;
			const forward = new THREE.Vector3(Math.sin(heading), 0, -Math.cos(heading));
			const vehicleTransform = transformAt(distance);
			const vehicle = vehicleTransform.position;
			const underground = world.isTunnelAt(distance);
			const trainLength = train.children.length > 1 ? 35 + (train.children.length - 2) * 23 : 12;
			const cameraDistance = mode === 'passenger' ? distance - (train.children.length > 1 ? 22 : 2)
				: mode === 'cab' ? distance + 7 : mode === 'front' ? distance + 45 / zoom
				: ['chase', 'free'].includes(mode) ? distance - Math.max(32 * zoom, trainLength + 22) : distance;
			tunnelBlend = world.tunnelBlendAt(cameraDistance);
			if ((mode === 'roof' && world.structureHeightAt(distance) + 16 * zoom > 0) ||
				(mode === 'side' && world.structureHeightAt(distance) + 8 * zoom > 0)) tunnelBlend = 0;
			const shadows = graphics.shadows && !highSpeed;
			renderer.shadowMap.enabled = shadows;
			const cabManual = mode === 'cab' && !!state.manualControlState?.isManualMode;
			document.body.classList.toggle('world3d-cab-view', mode === 'cab');
			document.body.classList.toggle('world3d-passenger-view', mode === 'passenger');
			document.body.classList.toggle('world3d-cab-manual', cabManual);
			if (cabAssistButton.hidden === cabManual) cabAssistButton.hidden = !cabManual;
			cab.visible = mode === 'cab';
			cabControls.update(timestamp, mode === 'cab');
			const weather = state.weatherCardState?.currentWeatherData;
			const automaticCondition = weather && !weather.unavailable ? weather.condition : null;
			const condition = resolveEnvironmentWeather(automaticCondition, state.world3dEnvironment);
			if (condition !== weatherKey || !environmentTime) {
				environmentTime = timestamp;
				if (condition !== weatherKey) {
					weatherKey = condition;
					atmosphere = weatherVisuals(weatherKey);
					showWorldNotice('world3dWeather', condition ? `Weather: ${condition}` : 'Weather unavailable');
				}
			}
			const solar = solarDirection(environmentDate, pose.lat, pose.lng);
			const elevation = Math.asin(Math.max(-1, Math.min(1, solar.up)));
			const daylight = Math.max(0, Math.min(1, (elevation + 0.08) / 0.35));
			sun.castShadow = shadows && tunnelBlend < 1 && daylight > 0;
			const overcast = atmosphere.cover >= 0.65;
			const shelter = tunnelBlend;
			const intensity = daylight * atmosphere.sun;
			ambient.intensity = THREE.MathUtils.lerp(0.16 + intensity * 1.25, 0.2, shelter);
			const sunset = sunsetStrength(elevation, overcast);
			const warmLight = 0.2 + 0.8 * Math.min(1, daylight * 2.5);
			sun.intensity = intensity * 2.2 * (1 - shelter);
			sun.color.setHex(0xffe2a8).lerp(sunsetSunColour, sunset * 0.55);
			sun.position.set(solar.east * 220, Math.max(1, solar.up * 220), -solar.north * 220);
			sunDirection.set(solar.east, solar.up, -solar.north).normalize();
			const biomeSky = theme.biome.sky;
			skyColor.setHex(overcast ? biomeSky.overcastHorizon : biomeSky.horizon).multiplyScalar(0.05 + daylight * 0.95);
			surfaceUniforms.uWaterSky.value.copy(skyColor);
			skyColor.lerp(warmHorizon.setHex(0xf2a66e).multiplyScalar(warmLight), sunset * 0.35);
			scene.background.copy(skyColor);
			scene.fog.color.copy(skyColor).lerp(scratchColour.setHex(0x131b1c), shelter);
			scene.fog.near = THREE.MathUtils.lerp(Math.min(atmosphere.visibility * 0.31, graphics.fogNear), 80, shelter);
			scene.fog.far = THREE.MathUtils.lerp(Math.min(atmosphere.visibility, graphics.fogFar), 620, shelter);
			skyUniforms.zenith.value.setHex(overcast ? biomeSky.overcastZenith : biomeSky.zenith).multiplyScalar(0.03 + daylight * 0.97);
			skyUniforms.horizon.value.copy(skyColor);
			skyUniforms.sunDirection.value.copy(sunDirection);
			skyUniforms.sunIntensity.value = daylight * (overcast ? 0.12 : 1);
			skyUniforms.sunset.value = sunset;
			skyUniforms.sunsetOrange.value.setHex(0xff7a32).multiplyScalar(warmLight);
			skyUniforms.sunsetPink.value.setHex(0xe98aa6).multiplyScalar(warmLight);
			skyUniforms.glowIntensity.value = daylight * (0.12 + 0.7 * sunset) * (overcast ? 0.2 : 1);
			renderer.toneMappingExposure = THREE.MathUtils.lerp(1.05, 0.92, shelter);
			const optics = headlampOptics(environment.headlamp);
			headlight.position.set(CAB_EYE.x, CAB_EYE.y, CAB_EYE.z).applyQuaternion(vehicleTransform.quaternion).add(vehicle);
			beamDirection.set(0, -optics.pitch, -1).normalize().applyQuaternion(vehicleTransform.quaternion);
			headlight.target.position.copy(headlight.position).addScaledVector(beamDirection, optics.reach);
			headlight.color.setHex(optics.colour);
			headlight.map = headlampPatterns[optics.beam];
			headlight.distance = optics.reach;
			headlight.angle = optics.angle;
			headlight.penumbra = optics.penumbra;
			headlight.intensity = optics.intensity;
			train.children[0].userData.setHeadlamp(optics.colour, optics.intensity);
			const haze = (/fog|mist/i.test(weatherKey || '') ? 0.20 : overcast ? 0.052 : 0.009) +
				world.tunnelBlendAt(distance) * 0.035;
			headlampHaze.visible = haze * optics.intensity > 30;
			if (headlampHaze.visible) {
				const length = Math.min(34, optics.reach * 0.26);
				const radius = Math.tan(optics.angle) * length;
				headlampHaze.position.copy(headlight.position);
				headlampHaze.quaternion.setFromUnitVectors(forwardAxis, beamDirection);
				headlampHaze.scale.set(radius, radius, length);
				headlampHaze.material.uniforms.tint.value.copy(headlight.color);
				headlampHaze.material.uniforms.density.value = haze * Math.sqrt(optics.intensity / 19600);
			}
			const lightDistance = Math.max(0, Math.min(world.path.length, cameraDistance));
			const stationLamps = world.stations.flatMap(station => stationLightFixtures(station, cameraDistance - 26, cameraDistance + 26));
			const activeLamps = [
				...stationLamps.map(({ along, side }) => ({
					along, x: side * 4.90, y: 4.50, colour: 0xffedce,
					intensity: 145 * THREE.MathUtils.lerp(1, 0.11 + (1 - daylight) * 0.64, 1 - world.tunnelBlendAt(along)) *
						(1 - THREE.MathUtils.smoothstep(Math.abs(cameraDistance - along), 11, 23))
				})),
				...nearestTunnelLampDistances(lightDistance, tunnelLights.length).flatMap(along => {
					if (along > world.path.length || !world.isTunnelAt(along) ||
						world.stations.some(station => platformGap(along, station) <= 0)) return [];
					const fixture = tunnelFixture(along, world.stations, world.tunnels);
					return [{ along, x: fixture.x * 0.65, y: fixture.y - 0.55, colour: fixture.colour,
						intensity: fixture.intensity * fixture.strength * tunnelLightFade(lightDistance, along) }];
				})
			].sort((a, b) => Math.abs(a.along - cameraDistance) - Math.abs(b.along - cameraDistance));
			for (let index = 0; index < tunnelLights.length; index++) {
				const light = tunnelLights[index], fixture = activeLamps[index];
				light.intensity = fixture?.intensity ?? 0;
				if (!fixture) continue;
				const t = transformAt(fixture.along);
				light.position.set(fixture.x, fixture.y, 0).applyQuaternion(t.quaternion).add(t.position);
				light.color.setHex(fixture.colour);
				light.userData.distance = fixture.along;
			}
			precipitation.visible = shelter < 1 && atmosphere.precipitation > 0 && !reducedMotion.matches;
			const particleCount = Math.min(precipGeometry.attributes.position.count, Math.round(500 * graphics.sceneDetail * atmosphere.precipitation));
			precipGeometry.setDrawRange(0, particleCount);
			precipitation.material.opacity = 0.7 * (1 - shelter);
			const isSnow = /snow/i.test(weatherKey || '');
			precipitation.material.size = isSnow ? 0.45 : 0.18;
			const positions = precipGeometry.attributes.position.array;
			const fallSpeed = isSnow ? 0.018 : 0.038 + 0.018 * atmosphere.precipitation;
			for (let i = 1; precipitation.visible && i < particleCount * 3; i += 3) {
				positions[i] -= fallSpeed * Math.max(16.7, timestamp - lastTimestamp);
				if (positions[i] < -4) positions[i] = 34 + ((i * 7.13) % 12);
			}
			if (precipitation.visible) precipGeometry.attributes.position.needsUpdate = true;
			precipitation.position.set(vehicle.x, vehicle.y, vehicle.z);
			const snowMode = environment.snowCover || 'auto';
			if (snowMode === 'off') snowDepth = 0;
			else if (snowMode === 'light') snowDepth = 0.35;
			else if (snowMode === 'deep') snowDepth = 1;
			else if (theme.biome.id === 'snow') snowDepth = 0.8;
			else if (theme.biome.snowCover > 0) snowDepth = theme.biome.snowCover;
			else if (isSnow) snowDepth = Math.min(1, snowDepth + deltaSeconds * 0.02);
			else snowDepth = Math.max(0, snowDepth - deltaSeconds * 0.08);
			groundSnow.material.opacity = Math.min(0.82, snowDepth * 0.85);
			groundSnow.visible = !terrainStyle && snowDepth > 0;
			terrainSnow.visible = terrainStyle && snowDepth > 0;
			groundSnow.position.y = -0.085 + snowDepth * 0.045;
			terrainSnow.position.y = 0.035 + snowDepth * 0.045;
			skyUniforms.cloudCover.value = atmosphere.cover;
			skyUniforms.cloudDetail.value = highSpeed ? 0 : graphics.sceneDetail;
			skyUniforms.cloudLight.value = daylight * (0.65 + 0.35 * atmosphere.sun);
			if (!reducedMotion.matches) skyUniforms.cloudDrift.value += deltaSeconds * 0.025 * (1.1 - atmosphere.sun);
			effectsTime += deltaSeconds;
			const effectUniforms = effects.uniforms;
			effectUniforms.uTime.value = effectsTime;
			effectUniforms.uSnowCoverage.value = snowDepth;
			const windTarget = windStrength(state.weatherCardState?.currentWeatherData?.windSpeed, weatherKey);
			effectUniforms.uWind.value = THREE.MathUtils.lerp(effectUniforms.uWind.value, windTarget, Math.min(1, deltaSeconds * 0.5));
			effectUniforms.uTrainPosition.value.copy(vehicle);
			effectUniforms.uTrainGust.value = Math.min(1, speedKmh / 120) * 0.6;
			const lowSun = elevation > -0.03 ? 1 - THREE.MathUtils.smoothstep(elevation, 0.08, 0.5) : 0;
			effectUniforms.uHeightFogDensity.value = heightFogDensity(weatherKey, sunset) * (1 - shelter);
			effectUniforms.uFogBase.value = world.surfaceHeightAt(distance) - 12;
			surfaceUniforms.uWaveTime.value = effectsTime;
			surfaceUniforms.uWaveWind.value = effectUniforms.uWind.value;
			effectUniforms.uFogSunDirection.value.copy(sunDirection);
			effectUniforms.uFogSunColor.value.setRGB(1, 0.78, 0.55).multiplyScalar(0.35 + daylight * 0.65);
			effectUniforms.uFogSunStrength.value = (1 - shelter) * daylight * (0.35 + 0.65 * sunset) * (overcast ? 0.3 : 1);
			if (mode === 'cab') {
				camera.fov = cabFov;
				camera.updateProjectionMatrix();
				camera.position.copy(vehicle).add(new THREE.Vector3(CAB_EYE.x, CAB_EYE.y, CAB_EYE.z).applyQuaternion(vehicleTransform.quaternion));
				cameraGoalTarget.copy(transformAt(distance + 60, 3.3).position);
			} else if (mode === 'passenger') {
				camera.fov = passengerFov;
				camera.updateProjectionMatrix();
				const carDistance = distance - (train.children.length > 1 ? 20 : 0);
				const car = transformAt(carDistance);
				camera.position.copy(car.position).add(new THREE.Vector3(1.05, 2.4, 2).applyQuaternion(car.quaternion));
				const yaw = Math.atan2(63.95, 22) + passengerYaw;
				const pitch = Math.atan2(-0.2, Math.hypot(63.95, 22)) + passengerPitch;
				cameraGoalTarget.copy(camera.position).add(new THREE.Vector3(
					Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)
				).multiplyScalar(65).applyQuaternion(car.quaternion));
			} else if (mode === 'front') {
				camera.fov = 57;
				camera.updateProjectionMatrix();
				const front = transformAt(distance + 45 / zoom, 0).position;
				camera.position.copy(front);
				camera.position.y += 7 * zoom;
				cameraGoalTarget.copy(vehicle).add(new THREE.Vector3(0, 2, 0));
			} else if (mode === 'side') {
				camera.fov = 57;
				camera.updateProjectionMatrix();
				const side = new THREE.Vector3(Math.cos(heading), 0, Math.sin(heading));
				camera.position.copy(vehicle).addScaledVector(side, 28 * zoom);
				camera.position.y += 8 * zoom;
				cameraGoalTarget.copy(vehicle).add(new THREE.Vector3(0, 2, 0));
			} else if (mode === 'roof') {
				camera.fov = 62;
				camera.updateProjectionMatrix();
				camera.position.copy(vehicle).add(new THREE.Vector3(0, 16 * zoom, 0));
				cameraGoalTarget.copy(transformAt(distance + 35, 2).position);
			} else {
				camera.fov = 57;
				camera.updateProjectionMatrix();
				const back = Math.max(32 * zoom, trainLength + 22);
				const rearDistance = distance - back;
				const rear = transformAt(rearDistance).position;
				const shelterBehind = THREE.MathUtils.smoothstep(-world.structureHeightAt(rearDistance), 1, 8.5);
				const height = THREE.MathUtils.lerp(Math.max(3, (13 + orbitPitch * (mode === 'free' ? 10 : 0)) * zoom), 4.2, shelterBehind);
				const orbit = mode === 'free' ? orbitYaw * (1 - shelterBehind) : 0;
				const direction = new THREE.Vector3(Math.sin(heading + orbit), 0, -Math.cos(heading + orbit));
				camera.position.copy(rear).addScaledVector(direction.clone().sub(forward), -back);
				camera.position.y += height;
				cameraGoalTarget.copy(transformAt(distance + 8, 2).position);
			}
			cameraGoalPosition.copy(camera.position);
			const cameraResponse = mode === 'cab' ? 100 : THREE.MathUtils.lerp(9, 4.5, shelter);
			const cameraBlend = cameraPoseReady ? 1 - Math.exp(-cameraResponse * deltaSeconds) : 1;
			smoothedCameraPosition.lerp(cameraGoalPosition, cameraBlend);
			smoothedCameraTarget.lerp(cameraGoalTarget, cameraBlend);
			camera.position.copy(smoothedCameraPosition);
			camera.lookAt(smoothedCameraTarget);
			if (mode === 'cab') fitCabFrame();
			cameraPoseReady = true;
			sky.position.copy(camera.position);
			const starFade = Math.max(0, Math.min(1, 1 - daylight / 0.1)) * (overcast ? 0.15 : 1);
			stars.visible = starFade > 0.01;
			if (stars.visible) {
				stars.material.color.setScalar(starFade);
				starMatrix.fromArray(celestialToScene(environmentDate, pose.lat, pose.lng));
				stars.matrix.setFromMatrix3(starMatrix).scale(starScale.setScalar(camera.far * 0.78)).setPosition(camera.position);
				stars.matrixWorldNeedsUpdate = true;
			}
			const lunar = lunarDirection(environmentDate, pose.lat, pose.lng);
			moonDirection.set(lunar.east, lunar.up, -lunar.north).normalize();
			moon.visible = lunar.up > -0.02;
			if (moon.visible) {
				const moonDistance = camera.far * 0.76;
				moon.position.copy(camera.position).addScaledVector(moonDirection, moonDistance);
				moon.scale.setScalar(moonDistance * 0.04);
				moon.lookAt(camera.position);
				moonUniforms.uSunLocal.value.copy(sunDirection).applyQuaternion(scratchQuaternion.copy(moon.quaternion).invert());
				moonUniforms.uBrightness.value = (1 - 0.85 * daylight) * (overcast ? 0.25 : 1);
			}
			moonLight.intensity = 0.35 * moonIllumination(solar, lunar) * (1 - daylight)
				* THREE.MathUtils.smoothstep(lunar.up, 0, 0.15) * (1 - shelter) * (overcast ? 0.3 : 1);
			moonLight.position.copy(vehicle).addScaledVector(moonDirection, 200);
			moonLight.target.position.copy(vehicle);
			moonLight.target.updateMatrixWorld();
			const routeStart = world.path.pointAt(0);
			const nextMountainKey = `${theme.biome.id}:${Math.round(camera.far)}:${routeStart.lat.toFixed(2)}:${routeStart.lng.toFixed(2)}`;
			if (nextMountainKey !== mountainKey) {
				mountainKey = nextMountainKey;
				const seed = (Math.round(routeStart.lat * 100) * 73856093) ^ (Math.round(routeStart.lng * 100) * 19349663);
				mountains.rebuild({ seed, heightScale: theme.biome.mountains.scale, far: camera.far });
				mountains.uniforms.uBody.value.setHex(theme.biome.mountains.body);
			}
			mountains.uniforms.uSnowLine.value = theme.biome.mountains.snowLine - snowDepth * 0.3;
			mountains.uniforms.uSunDirection.value.copy(sunDirection);
			mountains.uniforms.uSunColor.value.copy(sun.color).multiplyScalar(intensity * 0.9);
			mountains.uniforms.uAmbient.value.setRGB(0.32, 0.36, 0.42).multiplyScalar(0.12 + daylight * 0.88);
			mountains.uniforms.uHorizon.value.copy(skyColor);
			mountains.uniforms.uHazeBoost.value = /fog|mist/i.test(weatherKey || '') ? 0.6 : overcast ? 0.22 : 0;
			mountains.follow(camera);
			const offshore = oceanAt(pose);
			mountains.mesh.visible = !offshore;
			updateGroundCover(distance, underground);
			const birdsVisible = graphics.birdDensity > 0 && !underground && daylight > 0.05 &&
				!/rain|drizzle|shower|thunder|storm|snow/i.test(weatherKey || '');
			if (birdsVisible) birds.update(effectsTime, camera.position, 0, true, graphics.birdDensity);
			else {
				birds.mesh.visible = false;
				birds.mesh.count = 0;
			}
			const dusty = shouldRaiseDust(speedKmh, weatherKey, wetness, underground || offshore || snowDepth > 0.3 || theme.biome.id === 'snow');
			const dustSources = [];
			if (dusty) {
				const cars = train.children.length;
				for (const index of new Set([0, Math.floor(cars / 2), cars - 1])) {
					const car = train.children[index];
					if (!car) continue;
					dustSources.push({ x: car.position.x, y: car.position.y + 0.1, z: car.position.z, driftX: -forward.x * 1.5, driftZ: -forward.z * 1.5 });
				}
			}
			const pixelScale = renderer.domElement.height / (2 * Math.tan(camera.fov * DEG / 2));
			dust.update(deltaSeconds, dustSources, dusty ? dustEmissionRate(speedKmh) * 0.6 : 0, theme.biome.dust, 0.25 + daylight * 0.75, pixelScale);
			updateWetness(deltaSeconds, timestamp, underground);
			updateSpectators(effectsTime, distance);
			updateActors(timestamp, distance);
			updatePassengerAnimations(timestamp, distance);
			ensurePostProcessing();
			renderer.info.reset();
			if (motionBlur > 0) {
				blurFlow.copy(forward).applyQuaternion(scratchQuaternion.copy(camera.quaternion).invert());
				blurFlow.x /= camera.aspect;
			}
			if (postProcessing) {
				directMotionBlur?.dispose();
				directMotionBlur = null;
				postProcessing.update({ daylight, sunset, lowSun, sun: projectedSun(sunDirection), overcast, tunnelBlend, cab: mode === 'cab', motionBlur, blurFlow, highSpeed });
				postInfo = postProcessing.render(deltaSeconds);
			} else {
				postInfo = null;
				if (motionBlur > 0.001) {
					if (!directMotionBlur) directMotionBlur = createSpeedBlur(THREE, renderer);
					directMotionBlur.render(scene, camera, motionBlur, mode === 'cab', blurFlow);
				} else {
					directMotionBlur?.dispose();
					directMotionBlur = null;
					renderer.render(scene, camera);
				}
			}
			frameCount++;
			if (!fpsStart) fpsStart = timestamp;
			fpsFrames++;
			if (timestamp - fpsStart >= 1000) {
				state.renderFPS = Math.round(fpsFrames * 1000 / (timestamp - fpsStart));
				document.getElementById('renderFps').textContent = String(state.renderFPS);
				fpsStart = timestamp;
				fpsFrames = 0;
			}
			if (lastTimestamp) {
				frameAverage = frameAverage * 0.97 + Math.min(100, timestamp - lastTimestamp) * 0.03;
				const targetFrameTime = 1000 / Math.max(1, targetFPS);
				const canLowerResolution = qualityScale > graphics.minPixelRatio
					&& timestamp - lastAdaptiveChangeAt >= (highSpeed ? 1500 : 3000)
					&& frameAverage > targetFrameTime * 1.5;
				if (canLowerResolution) {
					qualityScale = Math.max(graphics.minPixelRatio, qualityScale - 0.15);
					lastAdaptiveChangeAt = timestamp;
					adaptiveReductions++;
					renderer.setPixelRatio(highSpeed ? Math.min(qualityScale, 0.85) : qualityScale);
					resize();
				} else if (!highSpeed && qualityScale < graphics.pixelRatio && timestamp - lastAdaptiveChangeAt > 6000
					&& frameAverage < targetFrameTime * 1.1) {
					qualityScale = Math.min(graphics.pixelRatio, qualityScale + 0.05);
					lastAdaptiveChangeAt = timestamp;
					renderer.setPixelRatio(qualityScale);
					resize();
				}
			}
			lastTimestamp = timestamp;
			raf = requestAnimationFrame(render);
		} catch (error) {
			raf = 0;
			onError(error);
		}
	}

	function visibilityChanged() {
		lastTimestamp = 0;
		fpsStart = 0;
		fpsFrames = 0;
		frameReady.reset();
		if (!document.hidden && !raf && !disposed) raf = requestAnimationFrame(render);
	}
	function contextLost(event) {
		event.preventDefault();
		onError(new Error('The 3D graphics context was lost. Return to 2D and try again.'));
	}
	function pointerDown(event) {
		if (mode === 'cab' && state.manualControlState?.isManualMode && cabControls.pointerDown(event)) {
			pointer = { id: event.pointerId, cab: true };
			renderer.domElement.setPointerCapture(event.pointerId);
			event.preventDefault();
			return;
		}
		if (!['free', 'passenger'].includes(mode) || event.button !== 0) return;
		pointer = { x: event.clientX, y: event.clientY, id: event.pointerId, passenger: mode === 'passenger' };
		renderer.domElement.setPointerCapture(event.pointerId);
		event.preventDefault();
	}
	function pointerMove(event) {
		if (!pointer || pointer.id !== event.pointerId) return;
		if (pointer.cab) { cabControls.pointerMove(event); return; }
		if (pointer.passenger) {
			passengerYaw = Math.max(-1.1, Math.min(1.1, passengerYaw + (event.clientX - pointer.x) * 0.006));
			passengerPitch = Math.max(-0.7, Math.min(0.7, passengerPitch - (event.clientY - pointer.y) * 0.006));
		} else {
			orbitYaw += (event.clientX - pointer.x) * 0.008;
			orbitPitch = Math.max(-0.8, Math.min(2, orbitPitch + (event.clientY - pointer.y) * 0.01));
		}
		pointer.x = event.clientX;
		pointer.y = event.clientY;
	}
	function pointerUp(event) {
		if (pointer?.id === event.pointerId) {
			if (pointer.cab) cabControls.pointerUp();
			pointer = null;
		}
	}
	const resizeObserver = new ResizeObserver(resize);
	resizeObserver.observe(container);
	window.addEventListener('resize', resize);
	document.addEventListener('visibilitychange', visibilityChanged);
	renderer.domElement.addEventListener('webglcontextlost', contextLost);
	renderer.domElement.addEventListener('pointerdown', pointerDown);
	renderer.domElement.addEventListener('pointermove', pointerMove);
	renderer.domElement.addEventListener('pointerup', pointerUp);
	renderer.domElement.addEventListener('pointercancel', pointerUp);
	// Ground, snow, cab and station dressing built at start-up share the same height-fog patch.
	effects.patchScene(scene);
	resize();
	raf = requestAnimationFrame(render);
	// The offline atlas loads once per session; automatic landscapes switch to regional themes
	// as soon as it is decoded.
	if (!getRegionalAtlas()) {
		loadRegionalAtlas().then(atlas => {
			if (!atlas || disposed) return;
			mappedBiomeCells.clear();
			terrainReliefCells.clear();
			sceneryCellCache.clear();
			groundCoverCache.clear();
			groundCoverKey = '';
			sceneryRevision++;
			terrainRevision++;
		});
	}
	return {
		setMode(value) { mode = value; pointer = null; },
		getGeographyWindow() {
			if (!world) return null;
			const distance = world.distanceAt(state.index, state.progress);
			const chunk = Math.floor(distance / TERRAIN_UPDATE_METRES);
			const start = Math.max(0, chunk * TERRAIN_UPDATE_METRES - 800);
			const end = Math.min(world.path.length, chunk * TERRAIN_UPDATE_METRES + 3500);
			const count = Math.max(1, Math.ceil((end - start) / 200));
			const center = world.path.pointAt(distance);
			const aheadDistance = Math.min(world.path.length, distance + 5000);
			const elevationAhead = world.path.pointAt(aheadDistance);
			return { chunk, start, end, distance, center, elevationAhead, aheadDistance,
				hasElevation: terrainField.hasElevationAt(center),
				hasAheadElevation: terrainField.hasElevationAt(elevationAhead, 0.9),
				points: Array.from({ length: count + 1 }, (_, index) => world.path.pointAt(start + (end - start) * index / count)) };
		},
		setElevationGrid(grid) {
			if (grid) {
				const key = `${grid.lat}:${grid.lng}`;
				elevationGrids.delete(key);
				elevationGrids.set(key, grid);
				if (elevationGrids.size > 6) elevationGrids.delete(elevationGrids.keys().next().value);
			} else elevationGrids.clear();
			terrainField?.setElevationGrid(grid);
			groundCoverKey = '';
			terrainRevision++;
			sceneryRevision++;
		},
		setGeoScenery(value, coverage = null) {
			if (geoScenery === value && mappedCoverage === coverage) return;
			geoScenery = value;
			mappedCoverage = coverage;
			mappedBiomeCells.clear();
			terrainReliefCells.clear();
			sceneryCellCache.clear();
			groundCoverCache.clear();
			groundCoverKey = '';
			sceneryRevision++;
			terrainRevision++;
		},
		setTerrainStyle(enabled) {
			terrainStyle = !!enabled;
			ground.visible = !terrainStyle;
			groundSnow.visible = !terrainStyle;
			terrain.visible = terrainStyle;
			terrainSnow.visible = terrainStyle;
			hills.visible = !terrainStyle;
			cell = null;
			terrainCell = null;
			sceneryRevision++;
			terrainRevision++;
			if (!terrainStyle) {
				// A cancelled terrain job must be rescheduled if Terrain is enabled again.
				terrainBuildKey = '';
			}
		},
		setSatelliteScenery(imagery) {
			satelliteTexture?.dispose();
			satelliteScenery = imagery;
			state.worldSatelliteMosaic = imagery;
			satelliteTexture = new THREE.CanvasTexture(imagery.canvas);
			satelliteTexture.colorSpace = THREE.SRGBColorSpace;
			satelliteTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy(), Math.max(1, renderer.getPixelRatio()));
			materials.grass.map = satelliteTexture;
			materials.grass.needsUpdate = true;
			updateSatelliteMapping();
		},
		animatePassengerFlow,
		setGraphicsQuality(quality) {
			lastGraphicsQuality = quality;
			applyGraphicsQuality(quality);
			resize();
		},
		zoom(inward) {
			if (mode === 'passenger') {
				passengerFov = Math.max(36, Math.min(84, passengerFov + (inward ? -6 : 6)));
				camera.fov = passengerFov;
				camera.updateProjectionMatrix();
				return;
			}
			if (mode === 'cab') {
				cabFov = Math.max(36, Math.min(68, cabFov + (inward ? -6 : 6)));
				camera.fov = cabFov;
				camera.updateProjectionMatrix();
				return;
			}
			zoom = Math.max(0.6, Math.min(3, zoom * (inward ? 0.8 : 1.25)));
		},
		cabWheel(event) { return mode === 'cab' && state.manualControlState?.isManualMode && cabControls.wheel(event); },
		toggleWipers() { return cabControls.toggleWipers(); },
		toggleCabDisplays(visible) { return cabControls.toggleDisplays(visible); },
		getCabControlScreenPosition(action) { return cabControls.getControlScreenPosition(action); },
		resetStreamingStats() { streaming.resetStats(); },
		getStats() { return { frames: frameCount, cameraMode: mode, passengerCar: mode === 'passenger' ? Math.min(1, (train?.children.length || 1) - 1) : null, distance: world?.distanceAt(state.index, state.progress), stationCount: world?.stations.length, portalCount: world?.portals.length,
			underground: world?.isTunnelAt(world.distanceAt(state.index, state.progress)), weather: weatherKey || null, groundOpenings: groundOpeningCount,
			terrainStyle, terrainTriangles: terrain.geometry.index?.count / 3 || 0,
			terrainVertices: terrain.geometry.attributes.position?.count || 0,
			terrainCell, terrainDetail, grassPattern, oceanVisible: ocean.visible, oceanSpans: world?.ocean.length || 0,
			terrainOpenings: terrainOpeningCount,
			trackHeight: world?.heightAt(world.distanceAt(state.index, state.progress)), cameraHeight: camera.position.y,
			cameraFov: camera.fov,
			cameraPosition: camera.position.toArray(),
			cameraTarget: smoothedCameraTarget.toArray(),
			passengerLook: [passengerYaw, passengerPitch],
			origin: origin && { ...origin },
			tunnelBlend,
			exposure: renderer.toneMappingExposure,
			fogNear: scene.fog.near,
			fogFar: scene.fog.far,
			targetFPS: state.performanceModeEnabled ? Math.min(state.targetFPS || 60, 30) : state.targetFPS || 60,
			pixelRatio: renderer.getPixelRatio(),
			wipers: cabControls.getWipers(),
			cabDisplays: cabControls.getDisplaysVisible(),
			cabTelemetry: cabControls.getTelemetry(),
			passengerAnimations: passengerAnimations.length,
			tunnelWorkers: spectatorMeshes.helmets.count,
			workerHeadlamps: spectatorMeshes.headlamps.count,
			tunnelLadders: scenery?.userData.ladderCount || 0,
			precipitation: precipitation.visible, tunnelShadows: false,
			...readGraphicsTelemetry(renderer, graphics),
			drawCalls: postInfo ? postInfo.sceneCalls : renderer.info.render.calls,
			triangles: postInfo ? postInfo.sceneTriangles : renderer.info.render.triangles,
			postDrawCalls: postInfo?.postCalls || 0,
			postProcessing: !!postProcessing,
			sunRays: !!postProcessing?.sunRaysEnabled,
			shadows: renderer.shadowMap.enabled,
			biome: theme.biome.id,
			biomeChunkKm: normalizeBiomeChunkKm(state.world3dEnvironment?.biomeChunkKm),
			highSpeedDetail: highSpeed,
			motionBlur,
			snowDepth,
			buildings: scenery?.userData.buildingCount || 0,
			roads: scenery?.userData.roadCount || 0,
			mappedRoads: scenery?.userData.mappedRoadCount || 0,
			mappedWaterways: scenery?.userData.mappedWaterwayCount || 0,
			mappedElevation: elevationGrids.size > 0 || (!!elevationApplied.enabled && getDemSource().size > 0),
			demTiles: elevationApplied.enabled ? getDemSource().size : 0,
			railProfile: !!terrainField?.hasRailProfile,
			railAltitude: world && terrainField ? terrainField.railHeightAt(world.distanceAt(state.index, state.progress)) : 0,
			mappedCoverageStart: mappedCoverage?.start ?? null,
			streaming: streaming.stats(),
			sceneryCachedCells: sceneryCellCache.size,
			geometries: renderer.info.memory.geometries,
			textures: renderer.info.memory.textures,
			season: theme.season,
			groundCover: groundCoverCount,
			birdCount: birds.mesh.count,
			animals: Object.entries(actorMeshes).reduce((count, [kind, mesh]) => count + (kind.startsWith('person') ? 0 : mesh.count), 0),
			villagers: actorMeshes.person.count,
			reeds: groundCoverLayer.visible ? groundCoverMeshes.reed.count : 0,
			regionalBuildings: scenery?.userData.regionalBuildingCount || 0,
			rocks: rockCount,
			trees: scenery?.userData.treeCount || 0,
			signs: scenery?.userData.signCount || 0,
			birds: birds.mesh.visible,
			wetness,
			reflections: envActive,
			dustParticles: dust.alive,
			spectators: spectators.length,
			mountains: mountains.mesh.visible,
			stars: stars.visible,
			moon: moon.visible,
			moonLight: moonLight.intensity,
			frameTime: frameAverage,
			train: train?.userData.trainDiagnostics || null,
			ramp: world?.isRampAt(world.distanceAt(state.index, state.progress)),
			gradePercent: (world?.gradeAt(world.distanceAt(state.index, state.progress)) || 0) * 100,
			tunnelLights: tunnelLights.filter(light => light.intensity > 0).map(light => ({ distance: light.userData.distance, intensity: light.intensity })),
			headlightIntensity: headlight.intensity,
			headlampRange: headlight.distance,
			headlampCameraGap: headlight.position.distanceTo(camera.position),
			structureDetails: scenery?.userData.structureDetails || {},
			dynamicLights: tunnelLights.filter(light => light.intensity > 0).length + (headlight.intensity > 0 ? 1 : 0),
			visibleStationCount: scenery?.children.filter(child => Number.isInteger(child.userData.stationIndex)).length || 0,
			satelliteTiles: satelliteScenery?.loaded || 0,
			stationMeshCount: scenery?.children.filter(child => Number.isInteger(child.userData.stationIndex))
				.reduce((count, station) => count + station.children.filter(child => child.isMesh).length, 0) || 0,
			mappedFeatures: scenery?.userData.mappedFeatureCount || 0,
			mappedFields: scenery?.userData.mappedFieldCount || 0,
			mappedWells: scenery?.userData.mappedWellCount || 0,
			illustrativeWells: scenery?.userData.illustrativeWellCount || 0,
			cattle: actorMeshes.cow.count }; },
		dispose() {
			disposed = true;
			streaming.clear();
			if (raf) cancelAnimationFrame(raf);
			window.removeEventListener('resize', resize);
			resizeObserver.disconnect();
			document.removeEventListener('visibilitychange', visibilityChanged);
			renderer.domElement.removeEventListener('webglcontextlost', contextLost);
			renderer.domElement.removeEventListener('pointerdown', pointerDown);
			renderer.domElement.removeEventListener('pointermove', pointerMove);
			renderer.domElement.removeEventListener('pointerup', pointerUp);
			renderer.domElement.removeEventListener('pointercancel', pointerUp);
			disposeGroup(scenery);
			disposeGroup(train);
			disposeGroup(headlampHaze);
			Object.values(headlampPatterns).forEach(texture => texture.dispose());
			state.worldSatelliteMosaic = null;
			passengerBodyGeometry.dispose();
			passengerHeadGeometry.dispose();
			passengerLimbGeometry.dispose();
			passengerBodyMaterials.forEach(material => material.dispose());
			passengerHeadMaterial.dispose();
			cabControls.dispose();
			sky.geometry.dispose();
			sky.material.dispose();
			cab.traverse(object => object.geometry?.dispose());
			precipGeometry.dispose();
			precipitation.material.dispose();
					ground.geometry.dispose();
			if (groundSnow.geometry !== ground.geometry) groundSnow.geometry.dispose();
			groundSnow.material.dispose();
					terrain.geometry.dispose();
					if (terrainSnow.geometry !== terrain.geometry) terrainSnow.geometry.dispose();
					terrain.material.dispose();
					ocean.geometry.dispose();
					surfaceDetails.dispose();
			underlay.geometry.dispose();
			underlay.material.dispose();
			hills.traverse(object => object.geometry?.dispose());
			hillInstances.dispose();
			treeModels.forEach(model => { model.bark?.dispose(); model.leaves?.dispose(); });
			distantTreeModels.forEach(model => { model.bark?.dispose(); model.leaves?.dispose(); });
			stars.geometry.dispose();
			stars.material.dispose();
			moon.geometry.dispose();
			moon.material.dispose();
			mountains.dispose();
			birds.dispose();
			dust.dispose();
			Object.values(groundCoverMeshes).forEach(mesh => mesh.dispose());
			Object.values(groundCoverModels).forEach(geometry => geometry.dispose());
			Object.values(actorMeshes).forEach(mesh => mesh.dispose());
			Object.values(actorModels).forEach(geometry => geometry.dispose());
			spectatorMeshes.group.children.forEach(mesh => mesh.dispose());
			spectatorArmGeometry.dispose();
			sharedSceneryGeometries.forEach(geometry => geometry.dispose());
			rockGeometries.forEach(geometry => geometry.dispose());
			Object.values(buildingKits).forEach(geometry => geometry.dispose());
			releasePostProcessing();
			directMotionBlur?.dispose();
			envTarget?.dispose();
			pmremGenerator?.dispose();
			birchTexture.dispose();
			grassTexture.dispose();
			satelliteTexture?.dispose();
			concreteTexture.dispose();
			Object.values(materials).forEach(material => material.dispose());
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}
