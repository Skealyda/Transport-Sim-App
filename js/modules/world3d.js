import state from './state.js';
import { createGeoScenery } from './three-d/geoScenery.js';
import { loadOceanMask } from './three-d/oceanMask.js';
import { buildCabTelemetry } from './three-d/cabControls.js';
import { normalizeCabAppearance } from './three-d/cabAppearance.js';
import { createCabMiniMap } from './three-d/cabMiniMap.js';
import { showWorldNotice, clearWorldNotices } from './three-d/worldNotices.js';
import { setTargetSpeedDirect, updateAccelerationFromSlider, updateBrakeFromSlider, toggleDoors, emergencyBrake, soundManualHorn, toggleManualAutopilot } from './manualControls.js';
import { fetchSatelliteMosaic, fetchWorldScenery } from './net/worldScenery.js';
import { elevationGridFor, fetchElevationGrid } from './net/elevation.js';
import { esriAttributions } from './mapAttribution.js';

let view = null;
let loading = false;
let mode = 'cab';
let geoScenery = null;
let mapTarget = null;
let sceneryRequest = 0;
let satelliteScenery = false;
let scenerySource = null;
let automaticSceneryRoute = null;
let cabChromeTimer = 0;
let mobileDriveTimer = 0;
let miniMap = null;
let geographyTimer = 0;
let elevationActive = false;
const CAMERA_MODES = ['chase', 'cab', 'passenger', 'front', 'side', 'roof', 'free'];

export function getCabMiniMapStats() { return miniMap?.getStats() || null; }

function isMobileCabLayout() {
	return !!state.isMobileDevice || matchMedia('(max-width: 768px)').matches;
}

function setMobileDriveMode(next) {
	if (state.manualControlState?.autopilotActive) toggleManualAutopilot();
	const power = next === 'power' ? 55 : 0;
	const brake = next === 'brake' ? 100 : 0;
	updateAccelerationFromSlider(power);
	updateBrakeFromSlider(brake);
	document.querySelectorAll('[data-drive-mode]').forEach(button => {
		const active = button.dataset.driveMode === next;
		button.classList.toggle('is-active', active);
		button.setAttribute('aria-pressed', String(active));
	});
}

function updateCabAppearance() {
	const appearance = normalizeCabAppearance(state.world3dEnvironment);
	const container = document.getElementById('world3dContainer');
	container.style.setProperty('--world3d-glass-color', appearance.windshieldColor);
	container.style.setProperty('--world3d-glass-opacity', String((100 - appearance.windshieldTransparency) / 100));
}

function updateCabDashboard() {
	updateCabAppearance();
	if (!state.is3DMode || mode !== 'cab') return;
	const control = state.manualControlState || {};
	const manual = !!control.isManualMode;
	document.body.classList.toggle('world3d-cab-automatic', !manual);
	const dock = document.getElementById('world3dMobileDrive');
	const hudVisible = view?.getStats().cabDisplays !== false;
	const controlsVisible = manual && !document.body.classList.contains('world3d-controls-hidden');
	document.getElementById('world3dMobileHud').hidden = true;
	document.getElementById('world3dMobileHudToggle')?.setAttribute('aria-pressed', String(hudVisible));
	dock.hidden = false;
	dock.querySelectorAll('[data-cab-display]').forEach(element => { element.hidden = !hudVisible; });
	dock.querySelectorAll('[data-cab-control]').forEach(element => { element.hidden = !controlsVisible; });
	for (const id of ['world3dAssist', 'world3dMobileAssist']) {
		document.getElementById(id).hidden = !manual;
		document.getElementById(id).setAttribute('aria-pressed', String(controlsVisible));
	}
	const telemetry = buildCabTelemetry(state);
	const speed = document.getElementById('world3dMobileSpeed');
	const limit = document.getElementById('world3dMobileLimit');
	const hint = document.getElementById('world3dMobileHint');
	if (speed) speed.textContent = String(Math.round(telemetry.speed));
	if (limit) {
		limit.max = String(Number(control.userDefinedMaxSpeed) || Number(control.maxSpeed) || 120);
		if (document.activeElement !== limit) limit.value = String(Math.round(telemetry.limit));
	}
	dock.querySelectorAll('button, input').forEach(element => {
		element.disabled = !element.closest('[data-cab-display]') && element.id !== 'world3dCabScreens' && !manual;
	});
	if (hint) {
		hint.hidden = !manual;
		hint.textContent = control.autopilotActive ? 'Autopilot engaged' : telemetry.weather;
	}
	document.getElementById('world3dCabAutoStats').hidden = manual || !hudVisible;
	document.getElementById('world3dCabAutoLimit').textContent = String(Math.round(telemetry.limit));
	document.getElementById('world3dCabMode').textContent = telemetry.mode;
	document.getElementById('world3dCabStats').textContent = `G ${telemetry.gForce.toFixed(2)} · Grade ${telemetry.gradePercent.toFixed(1)}%`;
	dock.style.setProperty('--cab-gauge', `${50 + Math.max(-1, Math.min(1, telemetry.gForce)) * 46}%`);
	document.getElementById('world3dCabDoors').textContent = `Doors ${telemetry.doors.toLowerCase()}`;
	document.getElementById('world3dCabNext').textContent = telemetry.nextStop;
	document.getElementById('world3dCabEta').textContent = `${telemetry.distance} · ETA ${telemetry.eta}`;
	document.getElementById('world3dCabSchedule').textContent = telemetry.schedule;
	for (const [id, value] of [['Power', control.acceleration], ['Brake', control.brakeLevel]]) {
		const input = document.getElementById(`world3dCab${id}`);
		if (document.activeElement !== input) input.value = String(manual ? Number(value) || 0 : 0);
		const live = id === 'Power' ? telemetry.power : telemetry.brake;
		document.getElementById(`world3dCab${id}Value`).textContent = live === null ? 'AUTO' : `${Math.round(live)}%`;
	}
	const driveMode = telemetry.brake > 0 ? 'brake' : telemetry.power > 0 ? 'power' : 'coast';
	dock.querySelectorAll('[data-drive-mode]').forEach(button => {
		const active = manual && !control.autopilotActive && button.dataset.driveMode === driveMode;
		button.classList.toggle('is-active', active);
		button.setAttribute('aria-pressed', String(active));
	});
	if (hudVisible && !miniMap) miniMap = createCabMiniMap(document.getElementById('world3dCabMiniMap'), state);
	miniMap?.setVisible(hudVisible);
	if (hudVisible) miniMap?.update();
	document.getElementById('world3dMobileDoors')?.setAttribute('aria-pressed', String(!!control.doorsOpen));
	document.getElementById('world3dMobileAutopilot')?.setAttribute('aria-pressed', String(!!control.autopilotActive));
	document.getElementById('world3dMobileWiper').setAttribute('aria-pressed', String(view?.getStats().wipers));
	document.getElementById('world3dCabScreens').setAttribute('aria-pressed', String(hudVisible));
}

function nudgeMobileLimit(delta) {
	const current = Number(state.manualControlState?.targetSpeed) || 0;
	setTargetSpeedDirect(Math.max(0, current + delta));
	updateCabDashboard();
}

function revealCabChrome() {
	if (!['cab', 'passenger'].includes(mode) || !view) return;
	document.body.classList.add('world3d-ui-active');
	clearTimeout(cabChromeTimer);
	cabChromeTimer = setTimeout(() => {
		document.body.classList.remove('world3d-ui-active');
	}, 5000);
}

function showSceneryStatus() {
	const status = document.getElementById('world3dStatus');
	const terrainMode = !!view?.getStats().terrainStyle;
	showWorldNotice('world3dStatus', terrainMode
		? `${elevationActive ? 'Mapped elevation' : 'Procedural terrain'}${geoScenery ? ' · mapped features nearby' : ''}`
		: geoScenery || satelliteScenery
		? `${satelliteScenery ? 'Satellite ground' : ''}${geoScenery ? `${satelliteScenery ? ' · ' : ''}mapped features along route` : ' · mapped structures unavailable'}`
		: 'Loading route geography · illustrative scenery active');
	status.title = terrainMode
		? 'Mapped elevation, when enabled and available, shapes the terrain and track grades. Otherwise land relief is procedural. Select Terrain again for flat imagery.'
		: geoScenery || satelliteScenery
		? 'Route imagery and OpenStreetMap-derived features are used where available; uncovered areas are procedural.'
		: 'Route geography loads automatically when available. Use Scenery to replace it with a local OSM-derived GeoJSON extract.';
	const hasImagery = satelliteScenery && (!terrainMode || scenerySource === 'satellite');
	const hasOsm = !!view || scenerySource === 'osm' || scenerySource === 'local';
	document.getElementById('world3dAttribution').hidden = !hasOsm && !hasImagery && !elevationActive;
	document.getElementById('world3dOsmAttribution').hidden = !hasOsm;
	document.getElementById('world3dImageryAttribution').hidden = !hasImagery;
	document.getElementById('world3dElevationAttribution').hidden = !elevationActive;
}

function startGeographyStreaming(request, route) {
	let sceneryKey = null, sceneryAttempt = '', sceneryAttemptAt = 0, sceneryPending = false;
	const elevationKeys = new Set();
	let elevationAttempt = '', elevationAttemptAt = 0, elevationPending = false;
	const valid = () => request === sceneryRequest && view !== null && state.is3DMode && state.route === route;
	const update = () => {
		if (request === sceneryRequest && view && state.is3DMode && state.route !== route) {
			clearInterval(geographyTimer);
			if (scenerySource !== 'local') {
				geoScenery = null;
				scenerySource = null;
				view.setGeoScenery(null);
			}
			view.setElevationGrid(null);
			elevationActive = false;
			startGeographyStreaming(request, state.route);
			showSceneryStatus();
			return;
		}
		if (!valid()) return;
		const window = view.getGeographyWindow();
		if (!window) return;
		const now = Date.now();
		const key = String(window.chunk);
		if (scenerySource !== 'local' && !sceneryPending && sceneryKey !== key &&
			(sceneryAttempt !== key || now - sceneryAttemptAt >= 30000)) {
			sceneryAttempt = key;
			sceneryAttemptAt = now;
			sceneryPending = true;
			fetchWorldScenery(window.points).then(collection => {
				if (!valid() || scenerySource === 'local' || !collection ||
					Math.abs(view.getGeographyWindow().chunk - window.chunk) > 1) return;
				geoScenery = createGeoScenery(collection);
				scenerySource = 'osm';
				sceneryKey = key;
				view.setGeoScenery(geoScenery, { start: window.start, end: window.end });
				showSceneryStatus();
			}).catch(error => console.warn('Automatic geographic scenery unavailable:', error.message))
				.finally(() => { sceneryPending = false; });
		}
		if (!state.world3dEnvironment?.realElevation) {
			if (elevationKeys.size) {
				view.setElevationGrid(null);
				elevationActive = false;
				elevationKeys.clear();
				showSceneryStatus();
			}
			return;
		}
		if (elevationActive !== window.hasElevation) {
			elevationActive = window.hasElevation;
			showSceneryStatus();
		}
		if (elevationPending) return;
		const candidates = [
			{ point: window.center, distance: window.distance, covered: window.hasElevation },
			{ point: window.elevationAhead, distance: window.aheadDistance, covered: window.hasAheadElevation }
		];
		const target = candidates.map(candidate => {
			const grid = elevationGridFor(candidate.point);
			return { ...candidate, key: grid && `${grid.lat.toFixed(5)},${grid.lng.toFixed(5)}` };
		}).find(candidate => !candidate.covered && candidate.key && !elevationKeys.has(candidate.key) &&
			(candidate.key !== elevationAttempt || now - elevationAttemptAt >= 30000));
		if (!target) return;
		elevationPending = true;
		elevationAttempt = target.key;
		elevationAttemptAt = now;
		fetchElevationGrid(target.point).then(value => {
			if (!valid() || !state.world3dEnvironment?.realElevation || !value) return;
			const current = view.getGeographyWindow();
			if (!current || target.distance < current.distance - 2000 || target.distance > current.distance + 7000) return;
			view.setElevationGrid(value);
			elevationKeys.add(target.key);
			if (elevationKeys.size > 6) elevationKeys.delete(elevationKeys.values().next().value);
			elevationActive = view.getGeographyWindow().hasElevation;
			showSceneryStatus();
		}).catch(error => console.warn('Mapped elevation unavailable:', error.message))
			.finally(() => { elevationPending = false; });
	};
	geographyTimer = setInterval(update, 1000);
	setTimeout(update, 300);
}

function setTerrainStyle(enabled) {
	view?.setTerrainStyle(enabled);
	for (const id of ['world3dTerrain', 'world3dMobileTerrain']) {
		document.getElementById(id)?.setAttribute('aria-pressed', String(enabled));
	}
	showSceneryStatus();
}

function toggleTerrainStyle() {
	setTerrainStyle(!view?.getStats().terrainStyle);
}

function setMode(next) {
	if (!view || !CAMERA_MODES.includes(next)) return;
	mode = next;
	view.setMode(next);
	document.body.classList.toggle('world3d-cab-view', next === 'cab');
	document.body.classList.toggle('world3d-cab-manual', next === 'cab' && !!state.manualControlState?.isManualMode);
	document.body.classList.toggle('world3d-passenger-view', next === 'passenger');
	document.body.classList.toggle('world3d-cab-automatic', next === 'cab' && !state.manualControlState?.isManualMode);
	revealCabChrome();
	if (!['cab', 'passenger'].includes(mode)) {
		clearTimeout(cabChromeTimer);
		document.body.classList.remove('world3d-ui-active');
	}
	for (const name of CAMERA_MODES) {
		document.getElementById(`world3d${name[0].toUpperCase()}${name.slice(1)}`)?.setAttribute('aria-pressed', String(name === next));
	}
	document.getElementById('world3dMobileCameraSelect').value = next;
	document.getElementById('world3dAssist').hidden = next !== 'cab' || !state.manualControlState.isManualMode;
	const screens = document.getElementById('world3dScreens');
	screens.hidden = next !== 'cab';
	if (next === 'cab' && view.getStats) screens.setAttribute('aria-pressed', String(view.getStats().cabDisplays));
	const mobileCab = next === 'cab' && isMobileCabLayout();
	document.body.classList.toggle('world3d-cab-mobile', mobileCab);
	document.getElementById('world3dMobileDrive').hidden = next !== 'cab';
	document.body.classList.remove('world3d-controls-hidden');
	if (next === 'cab') {
		clearInterval(mobileDriveTimer);
		mobileDriveTimer = setInterval(updateCabDashboard, 150);
		updateCabDashboard();
	} else {
		miniMap?.setVisible(false);
		clearInterval(mobileDriveTimer);
		mobileDriveTimer = 0;
		document.getElementById('world3dMobileHud').hidden = true;
	}
	document.body.classList.remove('world3d-cab-assist');
	document.getElementById('world3dAssist').setAttribute('aria-pressed', String(next === 'cab'));
	document.getElementById('world3dMobileAssist').setAttribute('aria-pressed', String(next === 'cab'));
	updateCabAppearance();
}

function exit3D() {
	sceneryRequest++;
	clearInterval(geographyTimer);
	geographyTimer = 0;
	elevationActive = false;
	clearTimeout(cabChromeTimer);
	clearInterval(mobileDriveTimer);
	mobileDriveTimer = 0;
	document.body.classList.remove('world3d-ui-active');
	view?.dispose();
	clearWorldNotices();
	view = null;
	state.world3D = null;
	state.is3DMode = false;
	document.body.classList.remove('world3d-cab-manual');
	document.body.classList.remove('world3d-cab-view');
	document.body.classList.remove('world3d-cab-assist');
	document.body.classList.remove('world3d-cab-mobile');
	document.body.classList.remove('world3d-passenger-view', 'world3d-controls-hidden', 'world3d-cab-automatic');
	miniMap?.dispose();
	miniMap = null;
	document.getElementById('world3dMobileDrive').hidden = true;
	document.getElementById('world3dMobileHud').hidden = true;
	state.renderFPS = null;
	document.getElementById('renderFps').textContent = '—';
	document.getElementById('renderFps').parentElement.title = 'OpenLayers map render events per second; actual display FPS depends on hardware.';
	document.getElementById('world3dContainer').style.display = 'none';
	document.getElementById('world3dControls').style.display = 'none';
	document.getElementById('map').classList.remove('is-3d');
	document.getElementById('toggle3DBtn').textContent = '🌐 3D View';
	if (state.map && mapTarget !== null) {
		state.map.setTarget(mapTarget);
		mapTarget = null;
		setTimeout(() => state.map.updateSize(), 100);
	}
}

export async function toggle3DMode() {
	if (loading) return;
	if (state.is3DMode) {
		exit3D();
		return;
	}
	if (state.currentRouteType !== 'rail' || (state.activeVehicleMode && state.activeVehicleMode !== 'train')) {
		alert('The new 3D world currently supports train routes only. Other vehicles remain available in 2D.');
		return;
	}
	if (!state.route || state.route.length < 2) {
		alert('Create or load a train route before opening the 3D world.');
		return;
	}
	loading = true;
	if (scenerySource !== 'local' && automaticSceneryRoute !== state.route) {
		geoScenery = null;
		scenerySource = null;
		satelliteScenery = false;
	}
	automaticSceneryRoute = state.route;
	const button = document.getElementById('toggle3DBtn');
	const container = document.getElementById('world3dContainer');
	button.textContent = '⏳ Loading 3D…';
	try {
		const [THREE, { createWorldView }, isOcean] = await Promise.all([
			import('three'),
			import('./three-d/worldView.js'),
			loadOceanMask().catch(error => {
				console.warn('Offline ocean geography unavailable:', error.message);
				return null;
			})
		]);
		container.style.display = 'block';
		view = createWorldView(THREE, container, state, error => {
			console.error('3D world failed:', error);
			exit3D();
			alert(`3D world stopped: ${error.message}`);
		}, { limit: setTargetSpeedDirect, power: updateAccelerationFromSlider, brake: updateBrakeFromSlider,
			doors: toggleDoors, emergency: emergencyBrake, horn: soundManualHorn, autopilot: toggleManualAutopilot,
			wipers: enabled => document.getElementById('compactWiper').setAttribute('aria-pressed', String(enabled)) }, isOcean);
		document.getElementById('compactWiper').setAttribute('aria-pressed', 'false');
		state.world3D = view;
		state.is3DMode = true;
		setTerrainStyle(true);
		document.getElementById('renderFps').parentElement.title = '3D frames rendered per second; actual display FPS depends on hardware.';
		document.getElementById('map').classList.add('is-3d');
		if (state.map) {
			mapTarget = state.map.getTarget();
			state.map.setTarget(null);
		}
		document.getElementById('world3dControls').style.display = 'grid';
		view.setGeoScenery(geoScenery);
		const request = ++sceneryRequest;
		const routePoints = state.route.map(point => point.latlng || point);
		const center = routePoints[Math.min(state.index || 0, routePoints.length - 1)];
		startGeographyStreaming(request, state.route);
		fetchSatelliteMosaic(center.lat, center.lng).then(imagery => {
			if (request !== sceneryRequest || view === null || state.is3DMode !== true) return;
			if (imagery?.loaded) {
				satelliteScenery = true;
				view.setSatelliteScenery(imagery);
			}
			showSceneryStatus();
		}).catch(error => {
			console.warn('Automatic satellite scenery unavailable:', error.message);
		});
		showSceneryStatus();
		button.textContent = '🗺️ 2D View';
		setMode('cab');
	} catch (error) {
		console.error('3D world could not start:', error);
		exit3D();
		alert('The 3D world could not be loaded. Run npm install and restart the server, then try again.');
	} finally {
		loading = false;
	}
}

export function initWorld3DControls() {
	document.getElementById('world3dImageryAttribution').innerHTML = esriAttributions('World_Imagery').join(' ');
	for (const name of CAMERA_MODES) {
		const button = document.getElementById(`world3d${name[0].toUpperCase()}${name.slice(1)}`);
		if (button) button.onclick = () => setMode(name);
	}
	document.getElementById('world3dZoomIn').onclick = () => view?.zoom(true);
	document.getElementById('world3dZoomOut').onclick = () => view?.zoom(false);
	document.getElementById('world3dTerrain').onclick = toggleTerrainStyle;
	document.getElementById('world3dMobileTerrain').onclick = toggleTerrainStyle;
	document.getElementById('world3dBack').onclick = toggle3DMode;
	document.getElementById('world3dMobileCameraSelect').onchange = event => setMode(event.target.value);
	document.getElementById('world3dMobileZoomIn').onclick = () => view?.zoom(true);
	document.getElementById('world3dMobileZoomOut').onclick = () => view?.zoom(false);
	document.getElementById('world3dMiniMapZoomIn').onclick = () => window.set3DMiniMapZoom((miniMap?.getStats().zoom ?? 15) + 1);
	document.getElementById('world3dMiniMapZoomOut').onclick = () => window.set3DMiniMapZoom((miniMap?.getStats().zoom ?? 15) - 1);
	document.getElementById('world3dMobileBack').onclick = toggle3DMode;
	const toggleControls = () => {
		document.body.classList.toggle('world3d-controls-hidden');
		updateCabDashboard();
	};
	document.getElementById('world3dMobileAssist').onclick = toggleControls;
	document.getElementById('world3dAssist').onclick = toggleControls;
	document.addEventListener('world3d-environment-changed', updateCabDashboard);
	const toggleDisplays = () => {
		if (!view) return;
		const visible = view.getStats().cabDisplays === false;
		window.set3DEnvironmentHud(visible);
		document.getElementById('world3dScreens').setAttribute('aria-pressed', String(visible));
		updateCabDashboard();
	};
	document.getElementById('world3dScreens').onclick = toggleDisplays;
	document.getElementById('world3dCabScreens').onclick = toggleDisplays;
	document.getElementById('world3dMobileHudToggle').onclick = toggleDisplays;
	for (const [id, update] of [['Power', updateAccelerationFromSlider], ['Brake', updateBrakeFromSlider]]) {
		document.getElementById(`world3dCab${id}`).oninput = event => {
			if (state.manualControlState?.autopilotActive) toggleManualAutopilot();
			update(Number(event.target.value));
			updateCabDashboard();
		};
	}
	document.getElementById('compactWiper').onclick = () => view?.toggleWipers();
	document.getElementById('compactAutopilot').onclick = toggleManualAutopilot;
	document.querySelectorAll('[data-drive-mode]').forEach(button => {
		button.addEventListener('click', () => setMobileDriveMode(button.dataset.driveMode));
	});
	document.getElementById('world3dMobileLimitDown').onclick = () => nudgeMobileLimit(-10);
	document.getElementById('world3dMobileLimitUp').onclick = () => nudgeMobileLimit(10);
	document.getElementById('world3dMobileLimit').oninput = event => {
		setTargetSpeedDirect(Number(event.target.value));
		updateCabDashboard();
	};
	document.getElementById('world3dMobileLimitUp').addEventListener('wheel', event => {
		event.preventDefault();
		event.stopPropagation();
		nudgeMobileLimit(event.deltaY < 0 ? 5 : -5);
	}, { passive: false });
	document.getElementById('world3dMobileDoors').onclick = toggleDoors;
	document.getElementById('world3dMobileHorn').onclick = soundManualHorn;
	document.getElementById('world3dMobileWiper').onclick = () => {
		const enabled = view?.toggleWipers();
		document.getElementById('world3dMobileWiper').setAttribute('aria-pressed', String(!!enabled));
	};
	document.getElementById('world3dMobileAutopilot').onclick = toggleManualAutopilot;
	document.getElementById('world3dMobileEmergency').onclick = emergencyBrake;
	const fileInput = document.getElementById('world3dDataFile');
	document.getElementById('world3dData').onclick = () => fileInput.click();
	fileInput.addEventListener('change', async () => {
		const file = fileInput.files?.[0];
		if (!file) return;
		try {
			if (file.size > 8 * 1024 * 1024) throw new Error('The extract must be 8 MB or smaller.');
			const collection = JSON.parse(await file.text());
			if (Array.isArray(collection.features) && collection.features.length > 2000) {
				throw new Error('The extract must contain at most 2,000 features.');
			}
			geoScenery = createGeoScenery(collection);
			scenerySource = 'local';
			view?.setGeoScenery(geoScenery);
			showSceneryStatus();
		} catch (error) {
			console.error('Scenery data could not be loaded:', error);
			alert(`Scenery data could not be loaded: ${error.message}`);
		} finally {
			fileInput.value = '';
		}
	});
	document.getElementById('world3dContainer').addEventListener('wheel', event => {
		if (!view) return;
		if (mode === 'cab') {
			const handled = view.cabWheel(event);
			if (!handled) view.zoom(event.deltaY < 0);
			event.preventDefault();
			return;
		}
		event.preventDefault();
		view.zoom(event.deltaY < 0);
	}, { passive: false });
	const revealFromWindshield = event => {
		const top = event.currentTarget.getBoundingClientRect().top;
		const toolbarBottom = document.getElementById('toolbarBar').getBoundingClientRect().bottom;
		if (['cab', 'passenger'].includes(mode) && event.clientY - Math.max(top, toolbarBottom) < 80) revealCabChrome();
	};
	document.getElementById('world3dContainer').addEventListener('pointermove', revealFromWindshield);
	document.getElementById('world3dContainer').addEventListener('pointerdown', revealFromWindshield);
	document.getElementById('world3dControls').addEventListener('pointerenter', revealCabChrome);
	document.getElementById('world3dControls').addEventListener('pointermove', revealCabChrome);
	document.addEventListener('keydown', event => {
		if (!state.is3DMode) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			exit3D();
		} else if (['cab', 'passenger'].includes(mode) && event.key === 'Tab') {
			revealCabChrome();
		}
	});
	document.addEventListener('focusin', () => {
		if (['cab', 'passenger'].includes(mode)) revealCabChrome();
	});
}
