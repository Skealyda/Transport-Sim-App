import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
	buildCabTelemetry,
	createCabControls,
	navigationPosition,
	navigationProjection,
	projectRouteNavigation
} from '../js/modules/three-d/cabControls.js';

afterEach(() => vi.unstubAllGlobals());

function canvasDocument() {
	const surfaces = [];
	const createElement = vi.fn(() => {
		const context = {
			fillRect: vi.fn(),
			fillText: vi.fn(),
			beginPath: vi.fn(),
			moveTo: vi.fn(),
			lineTo: vi.fn(),
			drawImage: vi.fn(),
			arc: vi.fn(),
			stroke: vi.fn(),
			fill: vi.fn()
		};
		const surface = { width: 0, height: 0, context, getContext: () => context };
		surfaces.push(surface);
		return surface;
	});
	vi.stubGlobal('document', { createElement, getElementById: () => null });
	return surfaces;
}

function testState() {
	return {
		route: [
			{ latlng: { lat: 11, lng: 78 }, placeName: 'Origin' },
			{ latlng: { lat: 11.1, lng: 78.1 }, placeName: 'Unnamed waypoint', type: 'waypoint' },
			{ latlng: { lat: 11.2, lng: 78.2 }, placeName: 'Central' }
		],
		segmentDistances: [10, 15],
		index: 0,
		progress: 0.25,
		currentGForce: 0.08,
		currentTrackGrade: -2.4,
		currentTunnelDepth: 18,
		currentTrackSection: 'Ramp',
		scheduleStatus: { label: '1m 20s late' },
		weatherCardState: {
			currentWeatherData: { condition: 'Light rain', temperature: 26 }
		},
		manualControlState: {
			isManualMode: true,
			autopilotActive: true,
			maxSpeed: 120,
			currentSpeed: 72,
			targetSpeed: 100,
			acceleration: 64,
			brakeLevel: 12,
			doorsOpen: true
		}
	};
}

describe('3D locomotive cab controls', () => {
	it('derives the complete live DMI state from the simulator state', () => {
		const telemetry = buildCabTelemetry(testState());
		expect(telemetry).toMatchObject({
			speed: 72,
			limit: 100,
			nextStop: 'Central',
			nextStopIndex: 2,
			distanceKm: 22.5,
			eta: '18m 45s',
			schedule: '1m 20s late',
			weather: 'Light rain 26°C',
			doors: 'OPEN',
			mode: 'AUTOPILOT',
			power: 64,
			brake: 12,
			gForce: 0.08,
			gradePercent: -2.4,
			tunnelDepth: 18,
			trackSection: 'Ramp'
		});
	});

	it('uses active automatic telemetry rather than idle or stale manual controls', () => {
		const state = testState();
		Object.assign(state.manualControlState, { isManualMode: false, autopilotActive: false, currentSpeed: 0, targetSpeed: 0, userDefinedMaxSpeed: 140 });
		state.currentDisplaySpeed = 86;
		state.timeCalculations = { timeToNextStop: 420 };
		expect(buildCabTelemetry(state)).toMatchObject({ speed: 86, limit: 140, mode: 'AUTO', eta: '7m 0s', power: null, brake: null });
		state.semiAutoMode = true;
		state.currentDisplaySpeed = 0;
		state.manualControlState.currentSpeed = 86;
		state.manualControlState.autopilotActive = true;
		expect(buildCabTelemetry(state)).toMatchObject({ speed: 0, mode: 'AUTO' });
	});

	it('shows the effective limit, active protection and applied effort in Semi-Auto at rest', () => {
		const state = testState();
		state.semiAutoMode = true;
		state.careerMode = true;
		state.currentDisplaySpeed = 90;
		state.timeCalculations = { timeToNextStop: 420 };
		Object.assign(state.manualControlState, {
			currentSpeed: 0, targetSpeed: 0, demand: 100, acceleration: 0, brakeLevel: 75, assistance: 'Station braking'
		});
		expect(buildCabTelemetry(state)).toMatchObject({
			speed: 0, limit: 0, mode: 'SEMI-AUTO', power: 0, brake: 75, assistance: 'Station braking', eta: '--'
		});
		state.manualControlState.isPaused = true;
		expect(buildCabTelemetry(state).mode).toBe('PAUSED');
	});

	it('keeps a stopped manual train at zero and ignores stale automatic ETA and smooth distances', () => {
		const state = testState();
		Object.assign(state.manualControlState, { autopilotActive: false, currentSpeed: 0, targetSpeed: 0 });
		state.currentDisplaySpeed = 90;
		state.timeCalculations = { timeToNextStop: 123 };
		state.segmentSmoothDistances = [100, 150];
		expect(buildCabTelemetry(state)).toMatchObject({ speed: 0, limit: 0, eta: '--', distanceKm: 22.5 });
		state.manualControlState.currentSpeed = 45;
		expect(buildCabTelemetry(state)).toMatchObject({ eta: '30m 0s', speed: 45 });
		state.index = 2;
		state.progress = 1;
		expect(buildCabTelemetry(state)).toMatchObject({ distanceKm: 0, eta: '--', nextStop: 'End of line' });
	});

	it('centres straight routes inside the navigation screen instead of behind its bottom bezel', () => {
		const state = testState();
		state.route.forEach(point => { point.latlng.lat = 11; });
		const nav = projectRouteNavigation(state, 512, 320, 30);
		for (const point of [...nav.points, nav.marker]) expect(point.y).toBeCloseTo(160);
	});

	it('projects route geometry, the train and the next station into the GPS canvas', () => {
		const state = testState();
		state.manualUsesSmoothRoute = true;
		state.smoothRoute = [
			{ lat: 11, lng: 78, originalIndex: 0, originalProgress: 0 },
			{ lat: 11.05, lng: 78.07, originalIndex: 0, originalProgress: 0.5 },
			{ lat: 11.1, lng: 78.1, originalIndex: 1, originalProgress: 0 },
			{ lat: 11.2, lng: 78.2, originalIndex: 1, originalProgress: 1 }
		];
		const navigation = projectRouteNavigation(state, 512, 400, 30);
		expect(navigation.points).toHaveLength(4);
		expect(navigation.marker.x).toBeCloseTo((navigation.points[0].x + navigation.points[1].x) / 2);
		expect(navigation.marker.y).toBeCloseTo((navigation.points[0].y + navigation.points[1].y) / 2);
		expect(navigation.nextStation).toMatchObject({
			x: expect.any(Number),
			y: expect.any(Number),
			name: 'Central'
		});
		for (const point of [...navigation.points, navigation.marker, navigation.nextStation]) {
			expect(point.x).toBeGreaterThanOrEqual(29);
			expect(point.x).toBeLessThanOrEqual(483);
			expect(point.y).toBeGreaterThanOrEqual(29);
			expect(point.y).toBeLessThanOrEqual(371);
		}
	});

	it('routes raycast actions and a spring-return lever through the train actions', () => {
		const surfaces = canvasDocument();
		const camera = new THREE.PerspectiveCamera(57, 1.6, 0.1, 100);
		const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }) };
		const state = testState();
		const actions = Object.fromEntries(['drive', 'toggleCruise', 'doors', 'horn', 'emergency', 'autopilot', 'wipers']
			.map(name => [name, vi.fn()]));
		const cab = createCabControls(THREE, camera, canvas, state, actions);
		cab.resize(camera.aspect);
		cab.update(0, true);

		const dmi = surfaces.find(surface => surface.width === 640).context;
		expect(dmi.fillText).toHaveBeenCalledWith('DRIVER DISPLAY', 16, 32, undefined);
		expect(dmi.fillText).toHaveBeenCalledWith('Light rain 26°C', 16, 374, 608);
		expect(dmi.fillText).toHaveBeenCalledWith('G 0.08   GRADE -2.4%', 624, 242, 390);
		const initialDmiDraws = dmi.fillRect.mock.calls.length;
		cab.update(50, true);
		expect(dmi.fillRect).toHaveBeenCalledTimes(initialDmiDraws);

		state.manualControlState.currentSpeed = 80;
		state.manualControlState.doorsOpen = false;
		cab.update(100, true);
		expect(dmi.fillText).toHaveBeenCalledWith('80', 112, 174, 190);
		expect(dmi.fillText).toHaveBeenCalledWith('DOORS CLOSED', 16, 319, 196);

		const navigation = surfaces.find(surface => surface.width === 512).context;
		const navigationBase = surfaces.filter(surface => surface.width === 512).at(-1).context;
		expect(navigationBase.moveTo).toHaveBeenCalled();
		expect(navigation.drawImage).toHaveBeenCalled();
		expect(navigation.arc).toHaveBeenCalled();

		camera.updateMatrixWorld(true);
		function point(action) {
			return cab.getControlScreenPosition(action);
		}

		for (const action of ['doors', 'horn', 'emergency', 'autopilot', 'toggleCruise']) {
			expect(cab.pointerDown(point(action))).toBe(true);
			expect(actions[action]).toHaveBeenCalledOnce();
		}
		expect(cab.pointerDown(point('wiper'))).toBe(true);
		expect(cab.getWipers()).toBe(true);
		expect(actions.wipers).toHaveBeenCalledWith(true);
		expect(cab.getDisplaysVisible()).toBe(true);
		expect(cab.pointerDown(point('screens'))).toBe(true);
		expect(cab.getDisplaysVisible()).toBe(false);
		expect(cab.toggleDisplays(true)).toBe(true);

		const wiper = camera.getObjectByName('locomotive-cab-desk').getObjectByName('cab-wiper');
		cab.update(1000, true);
		const initialAngle = wiper.rotation.z;
		cab.update(1500, true);
		expect(wiper.rotation.z).not.toBe(initialAngle);
		expect(cab.toggleWipers()).toBe(false);
		expect(actions.wipers).toHaveBeenLastCalledWith(false);

		const start = point('drive');
		expect(point('limit')).toBeNull();
		expect(cab.wheel({ ...start, deltaY: -1 })).toBe(false);
		for (const [offset, effort] of [[-40, 50], [40, -50], [125, -100]]) {
			expect(cab.pointerDown(start)).toBe(true);
			cab.pointerMove({ ...start, clientY: start.clientY + offset });
			expect(actions.drive).toHaveBeenLastCalledWith(effort);
			cab.pointerUp();
			expect(actions.drive).toHaveBeenLastCalledWith(0);
		}
		state.careerMode = true;
		expect(cab.pointerDown(point('autopilot'))).toBe(false);
		expect(actions.autopilot).toHaveBeenCalledOnce();

		const resources = cab.getResourceCounts();
		for (let index = 0; index < 20; index++) {
			state.manualControlState.currentSpeed = index;
			cab.update(2000 + index * 100, true);
		}
		expect(cab.getResourceCounts()).toEqual(resources);
		expect(resources.geometries).toBeLessThan(30);
		expect(resources.materials).toBeLessThan(30);
		expect(resources.interactive).toBe(9);

		cab.dispose();
		expect(camera.children).toHaveLength(0);
	});

	it('reuses projected route geometry and the static GPS surface while the train moves', () => {
		const surfaces = canvasDocument();
		const state = testState();
		const routeReads = vi.fn(() => ({ lat: 11.1, lng: 78.1 }));
		Object.defineProperty(state.route[1], 'latlng', { get: routeReads });
		const camera = new THREE.PerspectiveCamera(57, 1.6, 0.1, 100);
		const cab = createCabControls(THREE, camera, {}, state, {});
		cab.update(0, true);
		const [navigation, base] = surfaces.filter(surface => surface.width === 512).map(surface => surface.context);
		const initialLines = base.lineTo.mock.calls.length;
		const initialReads = routeReads.mock.calls.length;
		cab.update(180, true);
		expect(routeReads).toHaveBeenCalledTimes(initialReads);
		expect(navigation.drawImage).toHaveBeenCalledOnce();
		state.progress = 0.5;
		cab.update(360, true);
		expect(base.lineTo).toHaveBeenCalledTimes(initialLines);
		expect(navigation.drawImage).toHaveBeenCalledTimes(2);
		expect(navigation.arc.mock.calls.at(-1)[0]).not.toBe(navigation.arc.mock.calls[1][0]);

		state.route = state.route.map(point => ({ ...point }));
		cab.update(540, true);
		expect(base.lineTo.mock.calls.length).toBeGreaterThan(initialLines);
		const rebuiltLines = base.lineTo.mock.calls.length;
		state.worldSatelliteMosaic = { canvas: {} };
		cab.update(720, true);
		expect(base.lineTo.mock.calls.length).toBeGreaterThan(rebuiltLines);
		const satelliteLines = base.lineTo.mock.calls.length;
		state.smoothRoute = state.route.map((point, index) => ({ ...point.latlng,
			originalIndex: Math.min(index, 1), originalProgress: index === 2 ? 1 : 0 }));
		state.manualUsesSmoothRoute = true;
		cab.update(900, true);
		expect(base.lineTo.mock.calls.length).toBeGreaterThan(satelliteLines);
		const smoothLines = base.lineTo.mock.calls.length;
		state.manualUsesSmoothRoute = false;
		cab.update(1080, true);
		expect(base.lineTo.mock.calls.length).toBeGreaterThan(smoothLines);
		const manualLines = base.lineTo.mock.calls.length;
		cab.toggleDisplays(false);
		state.progress = 0.7;
		cab.update(1260, true);
		expect(base.lineTo).toHaveBeenCalledTimes(manualLines);
		cab.dispose();
	});

	it.each([0.55, 0.8, 1.6, 2.2])('keeps instruments and touch controls inside the viewport at aspect %s', aspect => {
		canvasDocument();
		const state = { ...testState(), isMobileDevice: true };
		const camera = new THREE.PerspectiveCamera(57, aspect, 0.1, 100);
		const width = aspect * 700;
		const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width, height: 700 }) };
		const actions = { doors: vi.fn(), emergency: vi.fn() };
		const cab = createCabControls(THREE, camera, canvas, state, actions);
		cab.resize(aspect);
		cab.toggleWipers();
		cab.update(0, true);
		cab.update(1500, true);
		camera.updateMatrixWorld(true);
		const desk = camera.getObjectByName('locomotive-cab-desk');
		expect(desk.visible).toBe(true);
		expect(desk.scale.x).toBe(desk.scale.y);
		for (const name of ['cab-driver-screen', 'cab-navigation-screen']) {
			const screen = camera.getObjectByName(name);
			screen.geometry.computeBoundingBox();
			for (const corner of [screen.geometry.boundingBox.min, screen.geometry.boundingBox.max]) {
				const projected = corner.clone().applyMatrix4(screen.matrixWorld).project(camera);
				expect(Math.abs(projected.x)).toBeLessThan(1);
				expect(Math.abs(projected.y)).toBeLessThan(1);
				expect(projected.y).toBeLessThanOrEqual(-0.2);
				if (name === 'cab-driver-screen') expect(projected.x).toBeLessThanOrEqual(-0.2);
				else expect(projected.x).toBeGreaterThanOrEqual(0.2);
			}
		}
		camera.traverse(part => {
			if (part.isMesh) {
				part.geometry.computeBoundingBox();
				const { min, max } = part.geometry.boundingBox;
				for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
					const projected = new THREE.Vector3(x, y, z).applyMatrix4(part.matrixWorld).project(camera);
					expect(projected.y, part.name || part.geometry.type).toBeLessThanOrEqual(-0.2);
					if (part.visible) expect(Math.abs(projected.x), part.name || part.geometry.type).toBeGreaterThanOrEqual(0.2);
				}
			}
			if (!part.userData.cabAction) return;
			const projected = part.getWorldPosition(new THREE.Vector3()).project(camera);
			expect(Math.abs(projected.x)).toBeLessThan(1);
			expect(Math.abs(projected.y)).toBeLessThan(1);
			expect(Math.abs(projected.x)).toBeGreaterThanOrEqual(0.2);
			if (!actions[part.userData.cabAction]) return;
			expect(cab.pointerDown(cab.getControlScreenPosition(part.userData.cabAction))).toBe(true);
			expect(actions[part.userData.cabAction]).toHaveBeenCalledOnce();
		});
		cab.dispose();
	});

	it('reflows existing screen textures when a mobile device rotates without adding resources', () => {
		const surfaces = canvasDocument();
		const camera = new THREE.PerspectiveCamera(57, 0.55, 0.1, 100);
		const cab = createCabControls(THREE, camera, {}, testState(), {});
		const resources = cab.getResourceCounts();
		cab.resize(0.55);
		cab.update(0, true);
		expect(surfaces.find(surface => surface.width === 640).context.fillText)
			.toHaveBeenCalledWith('LIMIT 100', 112, 287, 220);
		expect(surfaces.filter(surface => surface.height === 200)).toHaveLength(2);
		camera.aspect = 1.8;
		camera.updateProjectionMatrix();
		cab.resize(1.8);
		cab.update(180, true);
		expect(surfaces.filter(surface => surface.width === 512)).toHaveLength(2);
		expect(cab.getResourceCounts()).toEqual(resources);
		camera.updateMatrixWorld(true);
		expect(camera.getObjectByName('cab-driver-screen').getWorldPosition(new THREE.Vector3()).x).toBeLessThan(0);
		expect(camera.getObjectByName('cab-navigation-screen').getWorldPosition(new THREE.Vector3()).x).toBeGreaterThan(0);
		cab.dispose();
	});

	it('projects the demand lever independently of applied traction without control side effects', () => {
		canvasDocument();
		const camera = new THREE.PerspectiveCamera(57, 1.6, 0.1, 100);
		const canvas = { getBoundingClientRect: () => ({ left: 37, top: 61, width: 800, height: 500 }) };
		const actions = { drive: vi.fn() };
		const state = testState();
		const cab = createCabControls(THREE, camera, canvas, state, actions);
		cab.resize(camera.aspect);
		cab.update(0, true);
		const initial = cab.getControlScreenPosition('drive');
		expect(cab.getControlScreenPosition('unknown')).toBeNull();
		expect(actions.drive).not.toHaveBeenCalled();
		state.manualControlState.demand = 100;
		cab.update(100, true);
		const next = cab.getControlScreenPosition('drive');
		expect(next.clientX).toBeCloseTo(initial.clientX);
		expect(next.clientY).toBeLessThan(initial.clientY);
		expect(cab.pointerDown(next)).toBe(true);
		const slider = camera.getObjectByName('drive-controller');
		expect(slider.rotation.z).toBe(0);
		expect(slider.children[0].geometry.type).toBe('BoxGeometry');
		cab.dispose();
	});

	it('reuses the pure projection for normalized SVG route coordinates and moving markers', () => {
		const state = testState();
		const projection = navigationProjection(state, 1, 1, 0.08);
		const initial = navigationPosition(state, projection);
		state.progress = 0.5;
		const next = navigationPosition(state, projection);
		expect(next.points).toBe(initial.points);
		expect(next.marker).not.toEqual(initial.marker);
		for (const point of [...next.points, next.marker, next.nextStation]) {
			expect(point.x).toBeGreaterThanOrEqual(0.079);
			expect(point.x).toBeLessThanOrEqual(0.921);
			expect(point.y).toBeGreaterThanOrEqual(0.079);
			expect(point.y).toBeLessThanOrEqual(0.921);
		}
	});

	it.each([true, { flatDashboard: true }])('skips perspective instruments in flat mode while preserving telemetry and wipers (%j)', options => {
		const surfaces = canvasDocument();
		const state = testState();
		const camera = new THREE.PerspectiveCamera(57, 0.55, 0.1, 100);
		const frame = new THREE.Group();
		frame.name = 'windshield-frame';
		camera.add(frame);
		const actions = { wipers: vi.fn(), doors: vi.fn(), limit: vi.fn() };
		const cab = createCabControls(THREE, camera, {}, state, actions, options);
		cab.resize(camera.aspect);
		cab.update(0, true);
		expect(surfaces).toHaveLength(0);
		expect(camera.getObjectByName('cab-left-pod')).toBeUndefined();
		expect(camera.getObjectByName('cab-driver-screen')).toBeUndefined();
		expect(cab.getResourceCounts()).toMatchObject({ geometries: 2, interactive: 0 });
		expect(cab.getTelemetry()).toMatchObject({ speed: 72, mode: 'AUTOPILOT' });
		state.manualControlState.isManualMode = false;
		state.currentDisplaySpeed = 86;
		cab.update(100, true);
		expect(cab.getTelemetry()).toMatchObject({ speed: 86, mode: 'AUTO', power: null, brake: null });
		const snapshot = cab.getTelemetry();
		snapshot.speed = 999;
		expect(cab.getTelemetry().speed).toBe(86);
		expect(cab.toggleDisplays(false)).toBe(false);
		expect(cab.getDisplaysVisible()).toBe(false);
		expect(cab.toggleDisplays()).toBe(true);
		expect(cab.pointerDown({ clientX: 20, clientY: 30 })).toBe(false);
		cab.pointerMove({ clientX: 20, clientY: 10 });
		cab.pointerUp();
		expect(cab.wheel({ deltaY: -1 })).toBe(false);
		expect(actions.doors).not.toHaveBeenCalled();
		expect(actions.limit).not.toHaveBeenCalled();
		const wiper = camera.getObjectByName('cab-wiper');
		const parked = wiper.rotation.z;
		expect(cab.toggleWipers()).toBe(true);
		expect(actions.wipers).toHaveBeenCalledWith(true);
		cab.update(300, true);
		expect(wiper.rotation.z).not.toBe(parked);
		expect(cab.getWipers()).toBe(true);
		cab.update(400, false);
		expect(camera.getObjectByName('locomotive-cab-desk').visible).toBe(false);
		cab.dispose();
		expect(camera.children).toEqual([frame]);
	});

	it('projects only visible matching DOM controls in flat mode without invoking actions', () => {
		canvasDocument();
		const rect = { left: 37, top: 61, width: 80, height: 40 };
		const element = overrides => ({ getBoundingClientRect: () => rect, ...overrides });
		const controls = [
			element({ hidden: true }),
			element({ checkVisibility: () => false }),
			element({ style: { display: 'none' } }),
			element({ style: { visibility: 'hidden' } }),
			element({ style: { opacity: '0' } }),
			element({ getBoundingClientRect: () => ({ ...rect, width: 0 }) }),
			element({})
		];
		document.querySelectorAll = vi.fn(() => controls);
		vi.stubGlobal('getComputedStyle', control => control.style || {});
		const actions = { doors: vi.fn() };
		const cab = createCabControls(THREE, new THREE.PerspectiveCamera(), {}, testState(), actions, true);
		expect(cab.getControlScreenPosition('doors')).toEqual({ clientX: 77, clientY: 81 });
		expect(document.querySelectorAll).toHaveBeenCalledWith('[data-cab-action="doors"]');
		expect(cab.getControlScreenPosition('unknown')).toBeNull();
		expect(actions.doors).not.toHaveBeenCalled();
		controls.pop();
		expect(cab.getControlScreenPosition('doors')).toBeNull();
		cab.dispose();
	});
});
