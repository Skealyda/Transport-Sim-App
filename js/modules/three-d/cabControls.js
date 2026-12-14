import { sampleRoutePosition } from '../routePosition.js';

const CONTROL_ACTIONS = ['limit', 'power', 'brake', 'doors', 'horn', 'wiper', 'autopilot', 'emergency', 'screens'];
const TELEMETRY_INTERVAL = 100;
const NAV_INTERVAL = 180;

function finiteNumber(value, fallback = 0) {
	const number = Number(value);
	return Number.isFinite(number) ? number : fallback;
}

function clamp(value, minimum, maximum) {
	return Math.max(minimum, Math.min(maximum, value));
}

function pointCoordinates(point) {
	const source = point?.latlng || point;
	if (Array.isArray(source)) return { lat: finiteNumber(source[0]), lng: finiteNumber(source[1]) };
	if (source && Number.isFinite(Number(source.lat)) && Number.isFinite(Number(source.lng))) {
		return { lat: Number(source.lat), lng: Number(source.lng) };
	}
	return null;
}

function segmentDistanceKm(state, index) {
	const smooth = state.segmentSmoothDistances?.[index];
	const normal = state.segmentDistances?.[index];
	if ((!state.manualControlState?.isManualMode || state.manualUsesSmoothRoute) && Number.isFinite(smooth) && smooth > 0) return smooth;
	if (Number.isFinite(normal) && normal > 0) return normal;
	const from = pointCoordinates(state.route?.[index]);
	const to = pointCoordinates(state.route?.[index + 1]);
	if (!from || !to) return 0;
	const radians = Math.PI / 180;
	const latitude = (to.lat - from.lat) * radians;
	const longitude = (to.lng - from.lng) * radians;
	const a = Math.sin(latitude / 2) ** 2
		+ Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(longitude / 2) ** 2;
	return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nextStop(state) {
	const route = state.route || [];
	const start = Math.min(route.length - 1, Math.max(0, Math.floor(finiteNumber(state.index)) + 1));
	for (let index = start; index < route.length; index++) {
		if (!['waypoint', 'dummy'].includes(route[index]?.type)) return { index, point: route[index] };
	}
	return route.length ? { index: route.length - 1, point: route.at(-1) } : { index: -1, point: null };
}

function distanceToStopKm(state, stopIndex) {
	if (stopIndex < 0) return 0;
	const routeIndex = clamp(Math.floor(finiteNumber(state.index)), 0, Math.max(0, (state.route?.length || 1) - 1));
	const progress = clamp(finiteNumber(state.progress), 0, 1);
	let distance = 0;
	if (routeIndex < stopIndex) distance += segmentDistanceKm(state, routeIndex) * (1 - progress);
	for (let index = routeIndex + 1; index < stopIndex; index++) distance += segmentDistanceKm(state, index);
	return Math.max(0, distance);
}

function durationLabel(seconds) {
	const value = Math.round(Math.max(0, finiteNumber(seconds)));
	if (value < 1) return '--';
	const hours = Math.floor(value / 3600);
	const minutes = Math.floor((value % 3600) / 60);
	const remaining = value % 60;
	if (hours) return `${hours}h ${minutes}m`;
	return minutes ? `${minutes}m ${remaining}s` : `${remaining}s`;
}

function distanceLabel(kilometres) {
	const value = Math.max(0, finiteNumber(kilometres));
	return value >= 10 ? `${value.toFixed(1)} km` : `${(value * 1000).toFixed(0)} m`;
}

function scheduleValue(state) {
	const direct = state.scheduleStatus || state.schedule?.status || state.telemetrySchedule;
	if (typeof direct === 'string') return direct;
	if (direct?.label) return direct.label;
	const element = globalThis.document?.getElementById?.('telemetrySchedule');
	return element?.textContent?.trim() || 'No timetable';
}

function trainPosition(state) {
	const route = state.route || [];
	if (!route.length) return null;
	const index = clamp(Math.floor(finiteNumber(state.index)), 0, Math.max(0, route.length - 1));
	const progress = clamp(finiteNumber(state.progress), 0, 1);
	if (index === route.length - 1) return pointCoordinates(route[index]);
	const smooth = !state.manualControlState?.isManualMode || state.manualUsesSmoothRoute ? state.smoothRoute : null;
	if (smooth?.length > 2) return sampleRoutePosition(route, smooth, index, progress);
	const from = pointCoordinates(route[index]);
	const to = pointCoordinates(route[Math.min(index + 1, route.length - 1)]) || from;
	return from && to ? {
		lat: from.lat + (to.lat - from.lat) * progress,
		lng: from.lng + (to.lng - from.lng) * progress
	} : null;
}

export function buildCabTelemetry(state = {}) {
	const control = state.manualControlState || {};
	const stop = nextStop(state);
	const distance = distanceToStopKm(state, stop.index);
	const manual = !!control.isManualMode;
	const speed = Math.max(0, finiteNumber(manual ? control.currentSpeed : state.currentDisplaySpeed));
	const limit = Math.max(0, finiteNumber(manual ? control.targetSpeed
		: control.userDefinedMaxSpeed ?? state.defaultMaxSpeed ?? control.maxSpeed));
	const calculation = state.timeCalculations || globalThis.window?.timeCalculations;
	let etaSeconds = manual && !control.autopilotActive ? NaN : Number(calculation?.timeToNextStop);
	if (!Number.isFinite(etaSeconds) || etaSeconds < 0) {
		etaSeconds = speed > 0.1 ? distance / speed * 3600 : 0;
	}
	if (distance < 0.001) etaSeconds = 0;
	const weather = state.weatherCardState?.currentWeatherData;
	const temperature = weather?.temperature;
	const condition = weather && !weather.unavailable
		? `${weather.condition || 'Weather'}${Number.isFinite(Number(temperature)) ? ` ${temperature}°C` : ''}`
		: 'Weather unavailable';
	const emergency = !!(state.safetyState?.emergencyBrakeApplied || state.safetyState?.emergencyMode);
	return {
		speed,
		limit,
		nextStop: stop.point?.placeName || 'End of line',
		nextStopIndex: stop.index,
		distanceKm: distance,
		distance: distanceLabel(distance),
		etaSeconds,
		eta: durationLabel(etaSeconds),
		schedule: manual && !control.autopilotActive ? 'Manual control' : scheduleValue(state),
		weather: condition,
		doorsOpen: !!control.doorsOpen,
		doors: control.doorsOpen ? 'OPEN' : 'CLOSED',
		mode: control.isPaused ? 'PAUSED' : manual ? control.autopilotActive ? 'AUTOPILOT' : 'MANUAL' : state.semiAutoMode ? 'SEMI-AUTO' : 'AUTO',
		power: manual ? clamp(finiteNumber(control.acceleration), 0, 100) : null,
		brake: manual ? clamp(finiteNumber(control.brakeLevel), 0, 100) : null,
		gForce: finiteNumber(state.currentGForce),
		gradePercent: finiteNumber(state.currentTrackGrade),
		tunnelDepth: Math.max(0, finiteNumber(state.currentTunnelDepth)),
		trackSection: state.currentTrackSection || 'Surface',
		emergency
	};
}

export function navigationProjection(state, width, height, padding) {
	const useSmooth = !state.manualControlState?.isManualMode || state.manualUsesSmoothRoute;
	const source = useSmooth && state.smoothRoute?.length > 2 ? state.smoothRoute : state.route || [];
	const route = source.map(pointCoordinates).filter(Boolean);
	if (!route.length || width <= padding * 2 || height <= padding * 2) {
		return { points: [], project: () => null };
	}
	const meanLatitude = route.reduce((sum, point) => sum + point.lat, 0) / route.length;
	const longitudeScale = Math.max(0.01, Math.cos(meanLatitude * Math.PI / 180));
	const values = route.map(point => ({ x: point.lng * longitudeScale, y: point.lat }));
	const bounds = values.reduce((box, point) => ({
		minX: Math.min(box.minX, point.x), maxX: Math.max(box.maxX, point.x),
		minY: Math.min(box.minY, point.y), maxY: Math.max(box.maxY, point.y)
	}), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
	const scale = Math.min(
		(width - padding * 2) / Math.max(0.000001, bounds.maxX - bounds.minX),
		(height - padding * 2) / Math.max(0.000001, bounds.maxY - bounds.minY)
	);
	const project = point => ({
		x: width / 2 + (point.lng * longitudeScale - (bounds.minX + bounds.maxX) / 2) * scale,
		y: height / 2 - (point.lat - (bounds.minY + bounds.maxY) / 2) * scale
	});
	const points = route.map(project);
	return { points, project };
}

export function navigationPosition(state, projection) {
	if (!projection.points.length) return { points: [], marker: null, nextStation: null, nextStopIndex: -1 };
	const train = trainPosition(state);
	const stop = nextStop(state);
	const nextCoordinate = pointCoordinates(stop.point);
	return {
		points: projection.points,
		marker: train ? projection.project(train) : projection.points[0] || null,
		nextStation: nextCoordinate && projection.points.length
			? { ...projection.project(nextCoordinate), name: stop.point?.placeName || 'Next station' } : null,
		nextStopIndex: stop.index
	};
}

export function projectRouteNavigation(state = {}, width = 480, height = 360, padding = 28) {
	return navigationPosition(state, navigationProjection(state, width, height, padding));
}

function safeAction(actions, name, argument) {
	const callback = actions?.[name];
	if (typeof callback !== 'function') return;
	return argument === undefined ? callback() : callback(argument);
}

export function createCabControls(THREE, camera, canvas, state, actions, options = {}) {
	const flatDashboard = typeof options === 'boolean' ? options : !!options?.flatDashboard;
	const root = new THREE.Group();
	root.name = 'locomotive-cab-desk';
	camera.add(root);
	const materials = {
		desk: new THREE.MeshStandardMaterial({ color: 0x18232b, roughness: 0.56, metalness: 0.38 }),
		edge: new THREE.MeshStandardMaterial({ color: 0x687c86, roughness: 0.48, metalness: 0.5 }),
		panel: new THREE.MeshStandardMaterial({ color: 0x11191f, roughness: 0.82, metalness: 0.2 }),
		rubber: new THREE.MeshStandardMaterial({ color: 0x090d10, roughness: 0.95 }),
		metal: new THREE.MeshStandardMaterial({ color: 0x839399, roughness: 0.65, metalness: 0.3 }),
		guard: new THREE.MeshStandardMaterial({ color: 0xf0b72d, roughness: 0.4, metalness: 0.45 }),
		white: new THREE.MeshStandardMaterial({ color: 0xdbe3df, emissive: 0x16211d, emissiveIntensity: 0.35, roughness: 0.44 }),
		red: new THREE.MeshStandardMaterial({ color: 0xc72f2a, emissive: 0x5b0604, emissiveIntensity: 0.55, roughness: 0.36 }),
		light: new THREE.MeshBasicMaterial({ color: 0x65ddea, toneMapped: false }),
		doorLight: new THREE.MeshStandardMaterial({ color: 0x5a4731, emissive: 0x000000, emissiveIntensity: 0.2 }),
		hornLight: new THREE.MeshStandardMaterial({ color: 0x31516a, emissive: 0x000000, emissiveIntensity: 0.2 }),
		wiperLight: new THREE.MeshStandardMaterial({ color: 0x24475b, emissive: 0x000000, emissiveIntensity: 0.2 }),
		autoLight: new THREE.MeshStandardMaterial({ color: 0x315c49, emissive: 0x000000, emissiveIntensity: 0.2 })
	};
	const geometries = new Map();
	const interactive = [];
	const raycaster = new THREE.Raycaster();
	const textureResources = [];
	let drag = null;
	let wipers = false;
	let hornLitUntil = 0;
	let portrait = false;
	const controlMounts = [];

	function cachedGeometry(key, create) {
		if (!geometries.has(key)) geometries.set(key, create());
		return geometries.get(key);
	}

	function box(width, height, depth, material, position, parent = root) {
		return mesh(cachedGeometry(`box:${width}:${height}:${depth}`, () => new THREE.BoxGeometry(width, height, depth)), material, position, parent);
	}

	function mesh(geometry, material, position, parent = root) {
		const result = new THREE.Mesh(geometry, material);
		result.position.set(...position);
		parent.add(result);
		return result;
	}

	function hit(part, action) {
		part.userData.cabAction = action;
		interactive.push(part);
		return part;
	}

	function controlLabel(text, x, y, width = 0.34, parent = root) {
		const surface = document.createElement('canvas');
		surface.width = 256;
		surface.height = 64;
		const context = surface.getContext('2d');
		if (context) {
			context.fillStyle = '#c9d9dc';
			context.font = '700 44px sans-serif';
			context.textAlign = 'center';
			context.fillText(text, 128, 48, 244);
		}
		const texture = new THREE.CanvasTexture(surface);
		texture.colorSpace = THREE.SRGBColorSpace;
		const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
		textureResources.push({ texture, material });
		mesh(cachedGeometry(`plane-label:${width}:0.085`, () => new THREE.PlaneGeometry(width, 0.085)), material, [x, y, -1.255], parent);
	}

	function controlMount(action, x) {
		const mount = new THREE.Group();
		mount.name = `cab-${action}-mount`;
		root.add(mount);
		controlMounts.push({ action, x, mount });
		return mount;
	}

	// Windscreen wiper stays camera-relative but is animated independently.
	const wiper = new THREE.Group();
	wiper.name = 'cab-wiper';
	wiper.userData.wiperArm = true;
	wiper.position.set(-1.25, -0.65, -1.99);
	wiper.scale.setScalar(0.35);
	root.add(wiper);
	box(0.035, 1.02, 0.028, materials.rubber, [0, 0.5, 0], wiper);
	box(0.045, 0.76, 0.032, materials.rubber, [0.08, 0.55, 0.01], wiper);

	if (flatDashboard) {
		let displaysVisible = true;
		let telemetry = buildCabTelemetry(state);
		let lastTelemetryAt = -Infinity;
		return {
			resize(aspect) {
				const ratio = Math.max(0.2, finiteNumber(aspect, 1));
				const halfHeight = 1.99 * Math.tan(finiteNumber(camera.fov, 57) * Math.PI / 360);
				root.position.set(1.25 - halfHeight * ratio * 0.75, 0.65 - halfHeight * 0.85, 0);
				wiper.scale.x = 0.35 * Math.min(1, ratio);
			},
			pointerDown() { return false; },
			pointerMove() {},
			pointerUp() {},
			wheel() { return false; },
			toggleWipers,
			getWipers() { return wipers; },
			toggleDisplays(visible) {
				displaysVisible = visible === undefined ? !displaysVisible : !!visible;
				return displaysVisible;
			},
			getDisplaysVisible() { return displaysVisible; },
			getControlScreenPosition(action) {
				if (!CONTROL_ACTIONS.includes(action)) return null;
				const elements = globalThis.document?.querySelectorAll?.(`[data-cab-action="${action}"]`) || [];
				for (const element of elements) {
					if (element.hidden || element.getAttribute?.('aria-hidden') === 'true') continue;
					if (element.checkVisibility && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
					const style = globalThis.getComputedStyle?.(element);
					if (style?.display === 'none' || ['hidden', 'collapse'].includes(style?.visibility) || style?.opacity === '0') continue;
					const rect = element.getBoundingClientRect();
					if (rect.width > 0 && rect.height > 0) {
						return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
					}
				}
				return null;
			},
			update(timestamp, visible) {
				root.visible = !!visible;
				if (!visible) return;
				const now = finiteNumber(timestamp);
				if (now - lastTelemetryAt >= TELEMETRY_INTERVAL) {
					lastTelemetryAt = now;
					telemetry = buildCabTelemetry(state);
				}
				wiper.rotation.z = wipers ? -0.25 + 0.6 * Math.sin(now / 550) : -0.8;
			},
			getTelemetry() { return { ...telemetry }; },
			getResourceCounts() {
				return { geometries: geometries.size, materials: Object.keys(materials).length, interactive: 0 };
			},
			dispose() {
				camera.remove(root);
				geometries.forEach(geometry => geometry.dispose());
				Object.values(materials).forEach(material => material.dispose());
			}
		};
	}

	// A continuous fascia supports both recessed screens and the control shelf.
	const fascia = box(3.34, 1.16, 0.22, materials.desk, [0, -0.24, -1.6]);
	const shelf = box(3.34, 0.4, 0.34, materials.desk, [0, -0.74, -1.58]);
	box(3.22, 0.035, 0.36, materials.edge, [0, -0.53, -1.58]);
	const deskLip = box(3.12, 0.045, 0.035, materials.rubber, [0, -0.885, -1.39]);
	box(0.055, 0.68, 0.33, materials.edge, [-1.61, -0.56, -1.57]);
	box(0.055, 0.68, 0.33, materials.edge, [1.61, -0.56, -1.57]);

	// Low-profile master sliders sit inside the fascia instead of protruding sticks.
	function slider(action, x) {
		const mount = controlMount(action, x);
		hit(box(0.37, 0.34, 0.028, materials.panel, [x, -0.49, -1.395], mount), action);
		box(0.035, 0.25, 0.018, materials.light, [x, -0.49, -1.365], mount);
		for (let index = 0; index < 6; index++) {
			box(0.027, 0.008, 0.012, materials.edge, [x + 0.105, -0.615 + index * 0.05, -1.35], mount);
		}
		const group = new THREE.Group();
		group.name = `${action}-controller`;
		group.position.set(x, -0.49, -1.335);
		group.scale.setScalar(0.58);
		mount.add(group);
		hit(box(0.34, 0.13, 0.045, materials.metal, [0, 0, 0], group), action);
		box(0.25, 0.014, 0.012, materials.light, [0, 0, 0.03], group);
		controlLabel(action.toUpperCase(), x, -0.69, 0.34, mount);
		return group;
	}
	const power = slider('power', -1.23);
	const brake = slider('brake', -0.77);

	// The flat speed-selection pad retains drag and wheel adjustment.
	const limitMount = controlMount('limit', -0.39);
	box(0.25, 0.19, 0.025, materials.edge, [-0.39, -0.57, -1.35], limitMount);
	hit(box(0.21, 0.15, 0.035, materials.panel, [-0.39, -0.57, -1.325], limitMount), 'limit');
	const limitMark = box(0.15, 0.012, 0.009, materials.light, [-0.39, -0.515, -1.302], limitMount);
	limitMark.userData.limitPointer = true;
	controlLabel('LIMIT', -0.39, -0.69, 0.32, limitMount);

	// Integrated DMI and a self-contained navigation display.
	const displays = new THREE.Group();
	displays.name = 'cab-digital-displays';
	root.add(displays);
	let displaysVisible = true;
	const dmiCanvas = document.createElement('canvas');
	dmiCanvas.width = 640;
	dmiCanvas.height = 400;
	const dmiContext = dmiCanvas.getContext('2d');
	const dmiTexture = new THREE.CanvasTexture(dmiCanvas);
	dmiTexture.colorSpace = THREE.SRGBColorSpace;
	dmiTexture.generateMipmaps = false;
	dmiTexture.minFilter = THREE.LinearFilter;
	const dmiMaterial = new THREE.MeshBasicMaterial({ map: dmiTexture, toneMapped: false, fog: false });
	textureResources.push({ texture: dmiTexture, material: dmiMaterial });
	const dmiBezel = box(1.92, 0.82, 0.065, materials.panel, [-0.55, -0.08, -1.48], displays);
	const dmiScreen = mesh(cachedGeometry('dmi-plane', () => new THREE.PlaneGeometry(1.84, 0.76)), dmiMaterial, [-0.55, -0.08, -1.438], displays);
	dmiScreen.name = 'cab-driver-screen';

	const navCanvas = document.createElement('canvas');
	navCanvas.width = 512;
	navCanvas.height = 400;
	const navContext = navCanvas.getContext('2d');
	const navTexture = new THREE.CanvasTexture(navCanvas);
	navTexture.colorSpace = THREE.SRGBColorSpace;
	navTexture.generateMipmaps = false;
	navTexture.minFilter = THREE.LinearFilter;
	const navMaterial = new THREE.MeshBasicMaterial({ map: navTexture, toneMapped: false, fog: false });
	textureResources.push({ texture: navTexture, material: navMaterial });
	const navBezel = box(1.02, 0.82, 0.065, materials.panel, [0.97, -0.08, -1.48], displays);
	const navScreen = mesh(cachedGeometry('nav-plane', () => new THREE.PlaneGeometry(0.94, 0.74)), navMaterial, [0.97, -0.08, -1.438], displays);
	navScreen.name = 'cab-navigation-screen';
	const navStaticCanvas = document.createElement('canvas');
	navStaticCanvas.width = navCanvas.width;
	navStaticCanvas.height = navCanvas.height;
	const navStaticContext = navStaticCanvas.getContext('2d');

	const switchLights = {};
	function pushSwitch(action, x, label, lightMaterial) {
		const mount = controlMount(action, x);
		box(0.25, 0.19, 0.025, materials.edge, [x, -0.56, -1.355], mount);
		const button = hit(box(0.21, 0.15, 0.035, action === 'emergency' ? materials.red : materials.panel, [x, -0.56, -1.33], mount), action);
		const lamp = box(0.15, 0.012, 0.009, lightMaterial, [x, -0.505, -1.307], mount);
		switchLights[action] = lamp.material;
		controlLabel(label, x, -0.69, action === 'emergency' ? 0.3 : 0.26, mount);
		return button;
	}
	const wiperButton = pushSwitch('wiper', 0.18, 'WIPER', materials.wiperLight);
	const screenButton = pushSwitch('screens', -0.08, 'SCREENS', materials.white);
	const doorButton = pushSwitch('doors', 0.45, 'DOOR', materials.doorLight);
	const hornButton = pushSwitch('horn', 0.72, 'HORN', materials.hornLight);
	const autopilotButton = pushSwitch('autopilot', 0.99, 'AUTO', materials.autoLight);
	const emergencyButton = pushSwitch('emergency', 1.32, 'STOP', materials.red);

	// A shallow red-key surround protects STOP without a raised cage.
	const stopMount = emergencyButton.parent;
	box(0.012, 0.19, 0.012, materials.guard, [1.2, -0.56, -1.31], stopMount);
	box(0.012, 0.19, 0.012, materials.guard, [1.44, -0.56, -1.31], stopMount);
	box(0.25, 0.012, 0.012, materials.guard, [1.32, -0.46, -1.31], stopMount);

	const leftPod = new THREE.Group();
	leftPod.name = 'cab-left-pod';
	const rightPod = new THREE.Group();
	rightPod.name = 'cab-right-pod';
	root.add(leftPod, rightPod);
	leftPod.add(fascia, shelf, dmiBezel, dmiScreen, wiper);
	const rightFascia = fascia.clone();
	const rightShelf = shelf.clone();
	rightPod.add(rightFascia, rightShelf, navBezel, navScreen);
	const leftControls = { power: -0.76, limit: -0.35, screens: 0.02, doors: 0.39, autopilot: 0.76 };
	const rightControls = { brake: -0.76, wiper: -0.25, horn: 0.25, emergency: 0.75 };
	for (const { action, x, mount } of controlMounts) {
		const left = Object.hasOwn(leftControls, action);
		(left ? leftPod : rightPod).add(mount);
		mount.position.set((left ? leftControls : rightControls)[action] - x, -0.22, 0);
	}
	for (const object of [dmiBezel, dmiScreen, navBezel, navScreen]) object.position.set(0, -0.08, object.position.z);
	navBezel.scale.x = 1.92 / 1.02;
	navScreen.scale.x = 1.84 / 0.94;
	for (const object of root.children) if (object.isMesh) object.visible = false;
	for (const object of [fascia, rightFascia]) {
		object.scale.set(2.04 / 3.34, 1.3 / 1.16, 1);
		object.position.y = -0.3;
	}
	for (const object of [shelf, rightShelf]) {
		object.scale.set(2.04 / 3.34, 0.16 / 0.4, 1);
		object.position.y = -0.89;
	}
	wiper.position.x = -0.86;

	let dmiKey = '';
	let navKey = '';
	let navRouteReference = null;
	let navSmoothReference = null;
	let navSatelliteReference = null;
	let navProjection = null;
	let navProjectionKey = '';
	let lastTelemetryAt = -Infinity;
	let lastNavAt = -Infinity;
	let telemetry = buildCabTelemetry(state);

	function text(context, value, x, y, font, color, align = 'left', maxWidth) {
		if (!context?.fillText) return;
		context.font = font;
		context.fillStyle = color;
		context.textAlign = align;
		context.fillText(String(value), x, y, maxWidth);
	}

	function panel(context, x, y, width, height, color = '#13242b') {
		if (!context?.fillRect) return;
		context.fillStyle = color;
		context.fillRect(x, y, width, height);
	}

	function renderDmi(data) {
		const context = dmiContext;
		if (!context?.fillRect) return;
		panel(context, 0, 0, 640, 400, '#071217');
		panel(context, 0, 0, 640, 46, '#10252d');
		if (portrait) {
			text(context, data.emergency ? 'EMERGENCY' : data.mode, 16, 36,
				'700 40px sans-serif', data.emergency ? '#ff5c52' : '#65ddea', 'left', 608);
			text(context, Math.round(data.speed), 112, 179, '800 128px sans-serif',
				data.speed > data.limit && data.limit > 0 ? '#ffb64e' : '#e9fbf6', 'center', 210);
			text(context, 'km/h', 112, 237, '700 44px sans-serif', '#a7c4c6', 'center');
			text(context, `LIMIT ${Math.round(data.limit)}`, 112, 287, '700 40px sans-serif', '#ffce67', 'center', 220);
			text(context, data.nextStop, 624, 113, '700 48px sans-serif', '#dff3ef', 'right', 380);
			text(context, data.distance, 624, 176, '700 48px sans-serif', '#dff3ef', 'right', 380);
			text(context, `ETA ${data.eta}`, 624, 237, '700 44px sans-serif', '#8bd8ed', 'right', 380);
			text(context, data.schedule, 624, 291, '700 40px sans-serif', '#8bd8ed', 'right', 380);
			panel(context, 16, 319, 608, 2, '#28424b');
			text(context, `DOORS ${data.doors}`, 16, 375, '700 40px sans-serif',
				data.doorsOpen ? '#ffbb61' : '#6fe2a5', 'left', 245);
			text(context, `P ${data.power === null ? 'AUTO' : Math.round(data.power)}   B ${data.brake === null ? 'AUTO' : Math.round(data.brake)}`,
				624, 375, '700 40px sans-serif', '#65ddea', 'right', 345);
			return;
		}
		text(context, 'DRIVER DISPLAY', 16, 32, '700 26px sans-serif', '#9bc7c9');
		text(context, data.emergency ? 'EMERGENCY' : data.mode, 624, 32,
			'700 26px sans-serif', data.emergency ? '#ff5c52' : '#65ddea', 'right', 250);
		if (context.arc) {
			context.beginPath();
			context.arc(112, 157, 88, Math.PI * 0.8, Math.PI * 2.2);
			context.strokeStyle = '#34515a';
			context.lineWidth = 6;
			context.stroke?.();
			context.beginPath();
			context.arc(112, 157, 88, Math.PI * 0.8,
				Math.PI * 0.8 + Math.PI * 1.4 * clamp(data.speed / Math.max(120, data.limit), 0, 1));
			context.strokeStyle = data.speed > data.limit && data.limit > 0 ? '#ffb64e' : '#65ddea';
			context.stroke?.();
		}
		text(context, Math.round(data.speed), 112, 174, '800 94px sans-serif',
			data.speed > data.limit && data.limit > 0 ? '#ffb64e' : '#e9fbf6', 'center', 190);
		text(context, 'km/h', 112, 211, '700 30px sans-serif', '#a7c4c6', 'center');
		text(context, `LIMIT ${Math.round(data.limit)}`, 112, 246, '700 28px sans-serif', '#ffce67', 'center');
		text(context, data.nextStop, 624, 93, '700 36px sans-serif', '#dff3ef', 'right', 390);
		text(context, `${data.distance}   ETA ${data.eta}`, 624, 143, '700 30px sans-serif', '#dff3ef', 'right', 390);
		text(context, data.schedule, 624, 193, '700 30px sans-serif', /late/i.test(data.schedule) ? '#ffb064' : '#8bd8ed', 'right', 390);
		text(context, `G ${data.gForce.toFixed(2)}   GRADE ${data.gradePercent.toFixed(1)}%`, 624, 242,
			'700 28px sans-serif', '#dcefeb', 'right', 390);
		panel(context, 16, 267, 608, 2, '#28424b');
		[
			[`DOORS ${data.doors}`, data.doorsOpen ? '#ffbb61' : '#6fe2a5'],
			[`POWER ${data.power === null ? 'AUTO' : `${Math.round(data.power)}%`}`, '#65ddea'],
			[`BRAKE ${data.brake === null ? 'AUTO' : `${Math.round(data.brake)}%`}`, '#ffbb61']
		].forEach(([label, color], index) => text(context, label, 16 + index * 208, 319,
			'700 28px sans-serif', color, 'left', 196));
		text(context, data.weather, 16, 374, '700 32px sans-serif', '#dcefeb', 'left', 608);
	}

	function renderNavBase(routeData) {
		const context = navStaticContext;
		if (!context?.fillRect || !context?.beginPath || !context?.lineTo) return;
		panel(context, 0, 0, navCanvas.width, navCanvas.height, '#07171b');
		const satellite = state.worldSatelliteMosaic?.canvas;
		if (satellite && context.drawImage) {
			context.globalAlpha = 0.08;
			context.drawImage(satellite, 0, 0, navCanvas.width, navCanvas.height);
			context.globalAlpha = 1;
		}
		panel(context, 0, 0, navCanvas.width, 42, '#102930');
		text(context, 'GPS ROUTE', 18, 29, '700 20px sans-serif', '#96d9dc');
		if (routeData.points.length > 1) {
			context.beginPath();
			context.moveTo(routeData.points[0].x, routeData.points[0].y + 25);
			for (let index = 1; index < routeData.points.length; index++) context.lineTo(routeData.points[index].x, routeData.points[index].y + 25);
			context.strokeStyle = '#66d3c0';
			context.lineWidth = 7;
			context.lineCap = 'round';
			context.lineJoin = 'round';
			context.stroke?.();
		}
	}

	function renderNav(routeData, rebuild) {
		const context = navContext;
		if (!context?.fillRect || !context?.beginPath) return;
		if (rebuild) renderNavBase(routeData);
		if (context.drawImage) context.drawImage(navStaticCanvas, 0, 0);
		if (routeData.nextStation && context.arc) {
			const station = routeData.nextStation;
			context.beginPath();
			context.arc(station.x, station.y + 25, 11, 0, Math.PI * 2);
			context.fillStyle = '#f3c454';
			context.fill();
			text(context, station.name, clamp(station.x, 40, navCanvas.width - 40), Math.max(58, station.y + 5),
				portrait ? '700 20px sans-serif' : '700 15px sans-serif', '#f8e5a8', 'center', navCanvas.width - 40);
		}
		if (routeData.marker && context.arc) {
			const marker = routeData.marker;
			context.beginPath();
			context.arc(marker.x, marker.y + 25, 9, 0, Math.PI * 2);
			context.fillStyle = '#e9ffff';
			context.fill();
			context.beginPath();
			context.arc(marker.x, marker.y + 25, 4, 0, Math.PI * 2);
			context.fillStyle = '#177c74';
			context.fill();
		}
		panel(context, 0, navCanvas.height - 44, navCanvas.width, 44, '#102930');
		text(context, routeData.nextStation ? `NEXT  ${routeData.nextStation.name}` : 'END OF ROUTE', 18, navCanvas.height - 24,
			portrait ? '700 20px sans-serif' : '700 18px sans-serif', '#d8eeea', 'left', navCanvas.width - (portrait ? 36 : 182));
		const terrain = telemetry.trackSection === 'Tunnel'
			? `TUNNEL  ${telemetry.tunnelDepth.toFixed(0)} m`
			: telemetry.trackSection === 'Ramp' ? `GRADE  ${telemetry.gradePercent.toFixed(1)}%` : 'SURFACE';
		if (!portrait) text(context, terrain, navCanvas.width - 18, navCanvas.height - 24,
			'700 17px sans-serif', '#78bfc2', 'right', 150);
	}

	function telemetryKey(data) {
		return [
			Math.round(data.speed * 10), Math.round(data.limit), data.nextStop,
			Math.round(data.distanceKm * 100), Math.round(data.etaSeconds / 2),
			data.schedule, data.weather, data.doors, data.mode,
			Math.round(data.power), Math.round(data.brake), Math.round(data.gForce * 100),
			Math.round(data.gradePercent * 10), Math.round(data.tunnelDepth), data.trackSection,
			data.emergency
		].join('|');
	}

	function setSwitch(material, lit, color) {
		material.emissive?.setHex(lit ? color : 0x000000);
		material.emissiveIntensity = lit ? 0.45 : 0.08;
	}

	function actionAt(event) {
		const rect = canvas.getBoundingClientRect();
		const point = new THREE.Vector2(
			(event.clientX - rect.left) / rect.width * 2 - 1,
			-(event.clientY - rect.top) / rect.height * 2 + 1
		);
		camera.updateMatrixWorld(true);
		raycaster.setFromCamera(point, camera);
		return raycaster.intersectObjects(interactive, false)[0]?.object.userData.cabAction;
	}

	function getControlScreenPosition(action) {
		const part = interactive.filter(object => object.userData.cabAction === action).at(-1);
		if (!part) return null;
		const rect = canvas.getBoundingClientRect();
		if (!(rect.width > 0 && rect.height > 0)) return null;
		camera.updateMatrixWorld(true);
		const point = part.getWorldPosition(new THREE.Vector3()).project(camera);
		if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return null;
		return { clientX: rect.left + (point.x + 1) * rect.width / 2,
			clientY: rect.top + (1 - point.y) * rect.height / 2 };
	}

	function value(action) {
		const control = state.manualControlState || {};
		if (action === 'limit') return finiteNumber(control.targetSpeed);
		if (action === 'power') return finiteNumber(control.acceleration);
		return finiteNumber(control.brakeLevel);
	}

	function setValue(action, next) {
		const maximum = action === 'limit' ? finiteNumber(state.manualControlState?.maxSpeed, 100) : 100;
		const amount = Math.round(clamp(next, 0, maximum));
		safeAction(actions, action, amount);
	}

	function toggleWipers() {
		wipers = !wipers;
		safeAction(actions, 'wipers', wipers);
		return wipers;
	}

	function toggleDisplays(visible) {
		displaysVisible = visible === undefined ? !displaysVisible : !!visible;
		displays.visible = displaysVisible;
		for (const object of [dmiBezel, dmiScreen, navBezel, navScreen]) object.visible = displaysVisible;
		return displaysVisible;
	}

	return {
		resize(aspect) {
			const ratio = Math.max(0.2, finiteNumber(aspect, 1));
			const wasPortrait = portrait;
			portrait = ratio < 1;
			// Fit every surface below the clear upper 60%, accounting for perspective
			// at both the nearest control and the farthest lower-edge wiper.
			const tangent = Math.tan(finiteNumber(camera.fov, 57) * Math.PI / 360);
			const verticalSpan = 2 * 1.26 * tangent;
			const top = 0.35;
			const height = 1.35;
			const bandTop = -0.22 * 1.99 * tangent;
			const outerEdge = 0.98 * 1.255 * tangent * ratio;
			const innerEdge = 0.22 * 1.6 * tangent * ratio;
			const scale = Math.min(1, (outerEdge - innerEdge) / 2.04,
				(verticalSpan * 0.48 + bandTop) / height);
			root.scale.set(scale, scale, 1);
			root.position.y = Math.min(bandTop - top * scale, -0.95 * 1.255 * tangent + 0.97 * scale);
			const anchor = (outerEdge - 1.02 * scale) / scale;
			leftPod.position.x = -anchor;
			rightPod.position.x = anchor;
			if (wasPortrait !== portrait) {
				dmiKey = '';
				navCanvas.width = portrait ? 256 : 512;
				navCanvas.height = portrait ? 200 : 400;
				navStaticCanvas.width = navCanvas.width;
				navStaticCanvas.height = navCanvas.height;
				navTexture.dispose();
				navProjection = null;
			}
		},
		pointerDown(event) {
			const action = actionAt(event);
			if (!CONTROL_ACTIONS.includes(action)) return false;
			if (action === 'limit' || action === 'power' || action === 'brake') {
				drag = { action, y: event.clientY, value: value(action) };
			} else if (action === 'wiper') {
				toggleWipers();
			} else if (action === 'screens') {
				toggleDisplays();
			} else {
				if (action === 'horn') hornLitUntil = performance.now() + 350;
				safeAction(actions, action);
			}
			return true;
		},
		pointerMove(event) {
			if (!drag) return;
			const maximum = drag.action === 'limit' ? finiteNumber(state.manualControlState?.maxSpeed, 100) : 100;
			setValue(drag.action, drag.value + (drag.y - event.clientY) * maximum / 160);
		},
		pointerUp() { drag = null; },
		toggleWipers,
		toggleDisplays,
		getDisplaysVisible() { return displaysVisible; },
		getControlScreenPosition,
		wheel(event) {
			if (actionAt(event) !== 'limit') return false;
			setValue('limit', value('limit') + (event.deltaY < 0 ? 5 : -5));
			return true;
		},
		update(timestamp, visible) {
			root.visible = !!visible;
			if (!visible) return;
			const now = finiteNumber(timestamp);
			if (now - lastTelemetryAt >= TELEMETRY_INTERVAL) {
				lastTelemetryAt = now;
				telemetry = buildCabTelemetry(state);
				const key = telemetryKey(telemetry);
				if (key !== dmiKey) {
					dmiKey = key;
					renderDmi(telemetry);
					dmiTexture.needsUpdate = true;
				}
			}
			if (displaysVisible && now - lastNavAt >= NAV_INTERVAL) {
				lastNavAt = now;
				const projectionKey = [
					state.route?.length || 0, state.smoothRoute?.length || 0,
					!state.manualControlState?.isManualMode || !!state.manualUsesSmoothRoute
				].join('|');
				const projectionChanged = !navProjection || navProjectionKey !== projectionKey ||
					navRouteReference !== state.route || navSmoothReference !== state.smoothRoute;
				if (projectionChanged) {
					navProjection = navigationProjection(state, navCanvas.width, navCanvas.height - 80, 30);
					navProjectionKey = projectionKey;
				}
				const key = [
					state.index, Math.round(finiteNumber(state.progress) * 1000),
					telemetry.nextStopIndex, telemetry.nextStop,
					telemetry.trackSection, Math.round(telemetry.tunnelDepth), Math.round(telemetry.gradePercent * 10)
				].join('|');
				const satellite = state.worldSatelliteMosaic?.canvas;
				const rebuild = projectionChanged || navSatelliteReference !== satellite;
				if (rebuild || key !== navKey) {
					const route = navigationPosition(state, navProjection);
					navKey = key;
					navRouteReference = state.route;
					navSmoothReference = state.smoothRoute;
					navSatelliteReference = satellite;
					renderNav(route, rebuild);
					navTexture.needsUpdate = true;
				}
			}
			const limitMaximum = Math.max(1, finiteNumber(state.manualControlState?.maxSpeed, 120));
			limitMark.scale.x = 0.15 + 0.85 * clamp(finiteNumber(state.manualControlState?.targetSpeed) / limitMaximum, 0, 1);
			power.position.y = -0.615 + clamp(finiteNumber(state.manualControlState?.acceleration) / 100, 0, 1) * 0.25;
			brake.position.y = -0.615 + clamp(finiteNumber(state.manualControlState?.brakeLevel) / 100, 0, 1) * 0.25;
			wiper.rotation.z = wipers ? -0.25 + 0.6 * Math.sin(now / 550) : -0.8;
			setSwitch(switchLights.doors, telemetry.doorsOpen, 0xffa72f);
			setSwitch(switchLights.horn, now < hornLitUntil, 0x3ca7ff);
			setSwitch(switchLights.wiper, wipers, 0x3ca7ff);
			setSwitch(switchLights.autopilot, telemetry.mode === 'AUTOPILOT', 0x43e58e);
			setSwitch(switchLights.screens, displaysVisible, 0x43a8d8);
			setSwitch(switchLights.emergency, telemetry.emergency, 0xff3028);
		},
		getWipers() { return wipers; },
		getTelemetry() { return { ...telemetry }; },
		getResourceCounts() {
			return { geometries: geometries.size, materials: Object.keys(materials).length + textureResources.length, interactive: interactive.length };
		},
		dispose() {
			camera.remove(root);
			geometries.forEach(geometry => geometry.dispose());
			textureResources.forEach(resource => {
				resource.texture.dispose();
				resource.material.dispose();
			});
			Object.values(materials).forEach(material => material.dispose());
		}
	};
}
