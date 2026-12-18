import state from './state.js';
import { createGeoScenery } from './three-d/geoScenery.js';
import { loadOceanMask } from './three-d/oceanMask.js';
import { buildCabTelemetry } from './three-d/cabControls.js';
import { normalizeCabAppearance } from './three-d/cabAppearance.js';
import { createCabMiniMap } from './three-d/cabMiniMap.js';
import { showWorldNotice, clearWorldNotices } from './three-d/worldNotices.js';
import { releaseTrainInput, trainCabActions } from './trainDashboard.js';
import { fetchSatelliteMosaic, fetchWorldScenery } from './net/worldScenery.js';
import { elevationGridFor, fetchElevationGrid } from './net/elevation.js';
import { esriAttributions } from './mapAttribution.js';
import { getDemSource } from './terrainElevation.js';
import { getRouteDownloadManager } from './routeDownloads.js';
import { getRegionalAtlas, loadRegionalAtlas } from './three-d/regionalAtlas.js';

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
	document.body.classList.toggle('world3d-cab-manual', manual);
	const dock = document.getElementById('world3dMobileDrive');
	const hudVisible = view?.getStats().cabDisplays !== false;
	const canShowControls = manual && !document.body.classList.contains('train-gamepad-active');
	const controlsVisible = canShowControls && !document.body.classList.contains('world3d-controls-hidden');
	document.getElementById('world3dMobileHud').hidden = true;
	document.getElementById('world3dMobileHudToggle')?.setAttribute('aria-pressed', String(hudVisible));
	dock.hidden = false;
	dock.querySelectorAll('[data-cab-display]').forEach(element => { element.hidden = !hudVisible; });
	for (const id of ['world3dAssist', 'world3dMobileAssist']) {
		document.getElementById(id).hidden = !canShowControls;
		document.getElementById(id).setAttribute('aria-pressed', String(controlsVisible));
	}
	const telemetry = buildCabTelemetry(state);
	document.getElementById('world3dMobileSpeed').textContent = String(Math.round(telemetry.speed));
	document.getElementById('world3dCabAutoStats').hidden = !hudVisible;
	document.getElementById('world3dCabAutoLimit').textContent = String(Math.round(telemetry.limit));
	document.getElementById('world3dCabMode').textContent = telemetry.mode;
	const altitude = Number.isFinite(state.currentAltitude) ? ` · ${Math.round(state.currentAltitude)} m` : '';
	document.getElementById('world3dCabStats').textContent = `G ${telemetry.gForce.toFixed(2)} · Grade ${telemetry.gradePercent.toFixed(1)}%${altitude}`;
	dock.style.setProperty('--cab-gauge', `${50 + Math.max(-1, Math.min(1, telemetry.gForce)) * 46}%`);
	document.getElementById('world3dCabDoors').textContent = `Doors ${telemetry.doors.toLowerCase()}`;
	document.getElementById('world3dCabNext').textContent = telemetry.nextStop;
	document.getElementById('world3dCabEta').textContent = `${telemetry.distance} · ETA ${telemetry.eta}`;
	document.getElementById('world3dCabSchedule').textContent = telemetry.schedule;
	if (hudVisible && !miniMap) miniMap = createCabMiniMap(document.getElementById('world3dCabMiniMap'), state);
	miniMap?.setVisible(hudVisible);
	if (hudVisible) miniMap?.update();
	document.getElementById('world3dMobileWiper').setAttribute('aria-pressed', String(view?.getStats().wipers));
	document.getElementById('world3dCabScreens').setAttribute('aria-pressed', String(hudVisible));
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
	const realElevation = elevationActive && (view?.getStats().demTiles || 0) > 0;
	const center = view?.getGeographyWindow?.()?.center;
	const regional = !!center && !!getRegionalAtlas()?.inside(center.lat, center.lng) &&
		(state.world3dEnvironment?.biome ?? 'auto') === 'auto';
	const features = scenerySource === 'downloaded' ? 'downloaded map features' : 'mapped features';
	const fallback = regional ? 'regional atlas landscape' : 'illustrative scenery active';
	showWorldNotice('world3dStatus', terrainMode
		? `Terrain relief · ${elevationActive ? realElevation ? 'Real elevation' : 'Coarse mapped elevation' : 'Procedural relief'}${geoScenery ? ` · ${features} nearby` : regional ? ` · ${fallback}` : ''}`
		: geoScenery || satelliteScenery
		? `Flat ground · ${satelliteScenery ? 'Satellite imagery' : 'Simulated surface'}${geoScenery ? ` · ${features} along route` : ' · mapped structures unavailable'}`
		: `Flat ground · ${fallback}`);
	status.title = terrainMode
		? 'Terrain relief shows shaped ground. It uses mapped heights where available and simulated relief elsewhere. Select Flat ground for satellite imagery where available.'
		: geoScenery || satelliteScenery
		? 'Route imagery and OpenStreetMap-derived features are used where available, including map tiles downloaded for saved routes; uncovered areas use the regional atlas or procedural scenery.'
		: 'Route geography loads automatically when available. Use Scenery to replace it with a local OSM-derived GeoJSON extract.';
	const hasImagery = satelliteScenery && (!terrainMode || scenerySource === 'satellite');
	const hasOsm = !!view || scenerySource === 'osm' || scenerySource === 'local';
	document.getElementById('world3dAttribution').hidden = !hasOsm && !hasImagery && !elevationActive && !regional;
	document.getElementById('world3dOsmAttribution').hidden = !hasOsm;
	document.getElementById('world3dImageryAttribution').hidden = !hasImagery;
	document.getElementById('world3dElevationAttribution').hidden = !elevationActive;
	document.getElementById('world3dAtlasAttribution').hidden = !regional;
}

// A coarse grid covering the 5 km terrain square around the window and the route ahead.
function demWindowPoints(window) {
	const route = [...(window.points || []), window.center, window.elevationAhead].filter(point =>
		Number.isFinite(point?.lat) && Number.isFinite(point?.lng));
	if (!route.length) return [];
	let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
	for (const point of route) {
		minLat = Math.min(minLat, point.lat); maxLat = Math.max(maxLat, point.lat);
		minLng = Math.min(minLng, point.lng); maxLng = Math.max(maxLng, point.lng);
	}
	const metresPerDegree = 111195;
	const eastScale = metresPerDegree * Math.max(0.05, Math.cos((minLat + maxLat) / 2 * Math.PI / 180));
	const margin = 3000, step = 2000;
	minLat -= margin / metresPerDegree; maxLat += margin / metresPerDegree;
	minLng -= margin / eastScale; maxLng += margin / eastScale;
	const rows = Math.max(1, Math.ceil((maxLat - minLat) * metresPerDegree / step));
	const columns = Math.max(1, Math.ceil((maxLng - minLng) * eastScale / step));
	const points = [];
	for (let row = 0; row <= rows; row++) {
		for (let column = 0; column <= columns; column++) {
			points.push({ lat: minLat + (maxLat - minLat) * row / rows, lng: minLng + (maxLng - minLng) * column / columns });
		}
	}
	return points;
}

// Bounds around a geography window, padded to the 350 m corridor stored for saved routes.
function windowBounds(window) {
	const points = (window.points || []).filter(point => Number.isFinite(point?.lat) && Number.isFinite(point?.lng));
	if (!points.length) return null;
	let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
	for (const point of points) {
		south = Math.min(south, point.lat); north = Math.max(north, point.lat);
		west = Math.min(west, point.lng); east = Math.max(east, point.lng);
	}
	const latPad = 350 / 111195;
	const lngPad = latPad / Math.max(0.05, Math.cos((south + north) / 2 * Math.PI / 180));
	return { south: south - latPad, north: north + latPad, west: west - lngPad, east: east + lngPad };
}

async function downloadedScenery(window) {
	const manager = getRouteDownloadManager();
	const bounds = windowBounds(window);
	if (!manager || !bounds) return null;
	const result = await manager.getMappedScenery(bounds);
	return result?.coverage !== 'none' && result.collection?.features?.length ? result : null;
}

function startGeographyStreaming(request, route) {
	let sceneryKey = null, sceneryAttempt = '', sceneryAttemptAt = 0, sceneryPending = false;
	const elevationKeys = new Set();
	let elevationAttempt = '', elevationAttemptAt = 0, elevationPending = false;
	let demKey = '', demAttemptKey = '', demAttemptAt = 0, demPending = false;
	const valid = () => request === sceneryRequest && view !== null && state.is3DMode && state.route === route;
	// Terrain Tiles first: returns true while the first attempt for this window is in flight so
	// the coarser Open-Meteo grid is only requested when the DEM is unavailable.
	const requestDemWindow = (window, now) => {
		if (demPending) return true;
		const key = String(window.chunk);
		if (demKey === key) return false;
		if (demAttemptKey === key && now - demAttemptAt < 30000) return false;
		demAttemptKey = key;
		demAttemptAt = now;
		demPending = true;
		getDemSource().ensureAlong(demWindowPoints(window), { concurrency: 4 })
			.then(result => { if (result.requested && result.loaded === result.requested) demKey = key; })
			.catch(error => console.warn('Terrain tiles unavailable:', error?.message || error))
			.finally(() => { demPending = false; });
		return true;
	};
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
		getRouteDownloadManager()?.setFocus(window.center);
		const key = String(window.chunk);
		if (scenerySource !== 'local' && !sceneryPending && sceneryKey !== key &&
			(sceneryAttempt !== key || now - sceneryAttemptAt >= 30000)) {
			sceneryAttempt = key;
			sceneryAttemptAt = now;
			sceneryPending = true;
			const apply = (collection, source) => {
				if (!valid() || scenerySource === 'local' || !collection ||
					Math.abs(view.getGeographyWindow().chunk - window.chunk) > 1) return false;
				geoScenery = createGeoScenery(collection);
				scenerySource = source;
				sceneryKey = key;
				view.setGeoScenery(geoScenery, { start: window.start, end: window.end });
				showSceneryStatus();
				return true;
			};
			// Live OSM features first; map tiles downloaded for saved routes when offline or unavailable.
			const fallback = () => downloadedScenery(window).then(result => {
				if (result) apply(result.collection, 'downloaded');
			});
			fetchWorldScenery(window.points).then(collection => {
				if (!collection) return fallback();
				apply(collection, 'osm');
			}).catch(error => {
				console.warn('Automatic geographic scenery unavailable:', error.message);
				return fallback();
			}).catch(error => console.warn('Downloaded map features unavailable:', error?.message || error))
				.finally(() => { sceneryPending = false; });
		}
		if (!state.world3dEnvironment?.realElevation) {
			if (elevationKeys.size || elevationActive) {
				view.setElevationGrid(null);
				elevationActive = false;
				elevationKeys.clear();
				showSceneryStatus();
			}
			return;
		}
		const demBusy = requestDemWindow(window, now);
		if (elevationActive !== window.hasElevation) {
			elevationActive = window.hasElevation;
			showSceneryStatus();
		}
		if (elevationPending || demBusy) return;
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
		const button = document.getElementById(id);
		button.setAttribute('aria-pressed', String(enabled));
		button.textContent = enabled ? 'Terrain relief' : 'Flat ground';
		button.title = enabled ? 'Shaped ground; switch to flat ground' : 'Flat ground; switch to terrain relief';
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
	document.getElementById('world3dMobileAssist').hidden = next !== 'cab';
	document.getElementById('world3dAssist').hidden = next !== 'cab';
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
	let loadingAssets = true;
	try {
		const [THREE, { createWorldView }, isOcean] = await Promise.all([
			import('three'),
			import('./three-d/worldView.js'),
			loadOceanMask().catch(error => {
				console.warn('Offline ocean geography unavailable:', error.message);
				return null;
			}),
			loadRegionalAtlas()
		]);
		loadingAssets = false;
		container.style.display = 'block';
		view = createWorldView(THREE, container, state, error => {
			console.error('3D world failed:', error);
			exit3D();
			alert(`3D world stopped: ${error.message}`);
		}, { ...trainCabActions,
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
		if (loadingAssets) {
			alert('The 3D files could not be loaded. Reconnect if you’re offline, reload the app, and try 3D View again.');
		} else if (error instanceof Error && error.message.startsWith('Error creating WebGL context')) {
			alert('The 3D view could not start WebGL 2. Try enabling hardware acceleration in your browser and restarting it, or use another browser that supports WebGL 2. You can continue in 2D.');
		} else {
			alert('The 3D view could not start. You can continue in 2D. If reloading doesn’t help, check the browser console for details.');
		}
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
	document.getElementById('world3dMiniMapCompass').onclick = () => window.set3DMiniMapOrientation(
		state.world3dEnvironment.miniMapOrientation === 'north-up' ? 'vehicle-up' : 'north-up'
	);
	document.getElementById('world3dMobileBack').onclick = toggle3DMode;
	const toggleControls = () => {
		if (document.body.classList.toggle('world3d-controls-hidden')) releaseTrainInput();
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
	document.getElementById('compactWiper').onclick = () => view?.toggleWipers();
	document.getElementById('compactAutopilot').onclick = trainCabActions.autopilot;
	document.getElementById('world3dMobileWiper').onclick = () => {
		const enabled = view?.toggleWipers();
		document.getElementById('world3dMobileWiper').setAttribute('aria-pressed', String(!!enabled));
	};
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
