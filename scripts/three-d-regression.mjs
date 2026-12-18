import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseURL = process.env.WORLD_TEST_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({
	channel: 'msedge',
	headless: true,
	args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader']
});

async function revealCameraControls(page) {
	const bounds = await page.locator('#world3dContainer').boundingBox();
	const toolbar = await page.locator('#toolbarBar').boundingBox();
	await page.mouse.move(bounds.x + bounds.width / 2, Math.max(bounds.y, toolbar.y + toolbar.height) + 8);
}

async function clickCamera(page, selector) {
	await revealCameraControls(page);
	await page.locator(selector).click();
}

async function exercise(viewport) {
	const page = await browser.newPage({ viewport, deviceScaleFactor: viewport.width === 390 ? 2 : 1 });
	const errors = [];
	const requests = [];
	page.on('pageerror', error => errors.push(error.message));
	page.on('console', message => {
		if (message.type() === 'error' && message.text().includes('manual animation loop')) {
			errors.push(message.text());
			console.error(message.text());
		}
	});
	page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
	page.on('request', request => requests.push(request.url()));
	await page.route('**/api/interpreter', route => route.fulfill({ json: { elements: [] } }));
	await page.route('https://server.arcgisonline.com/**/tile/**', route => route.fulfill({
		contentType: 'image/png',
		body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
	}));
	await page.addInitScript(() => localStorage.setItem('voiceAnnouncements', 'false'));
	try {
		await page.goto(baseURL, { waitUntil: 'load' });
		await page.evaluate(async () => {
			const state = window.state;
			state.route = [0, 0.04, 0.08].map((offset, i) => ({
				latlng: { lat: 11, lng: 78 + offset },
				placeName: 'ABC'[i], type: i === 1 ? 'waypoint' : 'stop'
			}));
			state.currentRouteType = 'rail';
			const manual = await import('/js/modules/manualControls.js');
			manual.showManualControlPanel();
			manual.showDoorControls();
			manual.startManualSimulation(state.route, 'train', 120, 3);
			(await import('/js/modules/passengerTraffic.js')).startPassengerTraffic(state.route, 90);
		});
		await page.locator('#toggle3DBtn').click();
		await page.waitForFunction(() => window.state.is3DMode && window.state.world3D?.getStats().frames > 3, null, { timeout: 60000 });
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cameraMode), 'cab');
		const miniMapCredits = page.locator('#world3dMiniMapAttribution');
		await miniMapCredits.getByRole('link', { name: 'OpenStreetMap' }).waitFor({ state: 'visible' });
		assert.doesNotMatch(await miniMapCredits.textContent(), /contributors/i);
		const nav = await page.locator('.world3d-cab-gps').boundingBox();
		const minimap = await page.locator('.world3d-cab-minimap-frame').boundingBox();
		if (viewport.height <= 450) {
			const guidance = await page.locator('.world3d-cab-guidance').boundingBox();
			assert.ok(Math.abs(guidance.y - minimap.y) < 2 && Math.abs(guidance.x - (minimap.x + minimap.width)) < 2 &&
				(minimap.width + guidance.width) / nav.width > 0.95,
			'minimap and guidance fill a single row in the short landscape HUD');
		} else {
			assert.ok(minimap.width / nav.width > 0.95, 'minimap fills the available width of the navigation HUD');
		}
		await revealCameraControls(page);
		await page.locator('#world3dQuickDistance').selectOption('900');
		await page.waitForFunction(() => window.state.world3D.getStats().maxViewDistance === 900);
		await page.locator('#world3dQuickDistance').selectOption('auto');
		await page.waitForFunction(() => window.state.world3D.getStats().maxViewDistance > 900);
		if (viewport.width <= 768) await page.locator('#world3dMobileCameraSelect').selectOption('chase');
		else await clickCamera(page, '#world3dChase');
		await miniMapCredits.waitFor({ state: 'hidden' });
		await page.waitForFunction(() => window.state.world3D.getStats().satelliteTiles > 0, null, { timeout: 15000 });
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().satelliteTiles), 9);
		const terrainToggle = viewport.width <= 768 ? '#world3dMobileTerrain' : '#world3dTerrain';
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().terrainStyle), true,
			'the stylized procedural terrain is the default 3D landscape');
		await page.evaluate(() => { window.state.progress = 0.93; });
		await page.waitForFunction(() => window.state.world3D.getStats().terrainTriangles > 0 &&
			window.state.world3D.getStats().terrainOpenings > 0);
		await page.waitForFunction(() => window.state.world3D.getStats().stationCount === 3 &&
			window.state.world3D.getStats().visibleStationCount > 0 &&
			window.state.world3D.getStats().streaming.pending === 0, null, { timeout: 60000 });
		assert.equal(await page.evaluate(() => window.state.route[1].type), 'waypoint',
			'the visible intermediate station remains a non-stopping waypoint');
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabTelemetry.nextStop), 'C',
			'cab navigation still skips the pass-through station');
		const terrainStats = await page.evaluate(() => window.state.world3D.getStats());
		assert.ok(terrainStats.terrainVertices > 10000, 'procedural terrain builds a detailed surface mesh');
		assert.ok(terrainStats.terrainTriangles < 500000, 'procedural terrain stays within the scene triangle budget');
		assert.ok(terrainStats.drawCalls < 180, 'terrain stays within the scene draw-call budget');
		assert.ok(terrainStats.triangles < 500000, 'outdoor scene stays within the scene triangle budget');
		assert.ok(terrainStats.terrainOpenings > 0, 'procedural terrain preserves nearby tunnel portal openings');
		assert.equal(await page.locator(terrainToggle).getAttribute('aria-pressed'), 'true');
		await page.locator(terrainToggle).click();
		await page.waitForFunction(() => !window.state.world3D.getStats().terrainStyle);
		assert.equal(await page.locator(terrainToggle).getAttribute('aria-pressed'), 'false');
		await page.locator(terrainToggle).click();
		await page.waitForFunction(() => window.state.world3D.getStats().terrainStyle &&
			window.state.world3D.getStats().terrainTriangles > 0);
		assert.equal(await page.locator(terrainToggle).getAttribute('aria-pressed'), 'true');
		await page.locator(terrainToggle).click();
		await page.waitForFunction(() => !window.state.world3D.getStats().terrainStyle);
		assert.ok(await page.locator('#world3dContainer canvas').isVisible());
		assert.ok(await page.locator('#hudContainer').isVisible());
		assert.ok(await page.locator('#trainDashboard').isVisible());
		assert.match(await page.locator('#world3dStatus').textContent(), /route geography|satellite ground|mapped features/i);
		assert.match(await page.locator('#world3dStatus').getAttribute('title'), /loads automatically|features are used/i);
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().stationCount), 3);
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().portalCount), 2);
		await page.waitForFunction(() => window.state.world3D.getStats().groundOpenings > 0);
		await page.evaluate(() => { window.state.progress = 0; });
		await page.waitForFunction(() => window.state.world3D.getStats().visibleStationCount > 0 &&
			window.state.world3D.getStats().distance === 0);
		const stationStats = await page.evaluate(() => window.state.world3D.getStats());
		assert.ok(stationStats.visibleStationCount > 0);
		assert.ok(stationStats.stationMeshCount <= stationStats.visibleStationCount * 10,
			'station structures remain batched by material instead of drawing each fixture');
		assert.ok(stationStats.drawCalls < 180, '3D draw calls stay within the scene budget');
		assert.ok(stationStats.triangles < 500000, '3D triangle count stays within the scene budget');
		assert.ok(stationStats.dynamicLights <= 4, '3D tunnel lighting uses at most three local fills and one headlight');
		assert.ok(Number.isFinite(stationStats.frameTime) && stationStats.frameTime < 250,
			'3D frame-time telemetry remains responsive');
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().underground), true);
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().trackHeight), -28);
		assert.ok((await page.evaluate(() => window.state.world3D.getStats().train.meshCount)) < 180);
		await page.evaluate(() => { window.state.performanceModeEnabled = false; window.state.targetFPS = 120; });
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().targetFPS), 120);
		if (viewport.width === 390) {
			const ratio = await page.evaluate(() => window.state.world3D.getStats().pixelRatio);
			assert.ok(ratio >= 0.6 && ratio <= 1.5, 'adaptive resolution stays inside the mobile pixel budget');
		}
		await page.evaluate(() => { window.state.performanceModeEnabled = true; });
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().targetFPS), 30);
		await page.waitForFunction(() => window.state.world3D.getStats().pixelRatio <= 1);
		await page.evaluate(() => { window.state.performanceModeEnabled = false; window.state.targetFPS = 60; });
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().tunnelShadows), false,
			'tunnel lighting avoids six-pass point-light shadows');
		await page.waitForFunction(() => window.state.world3D.getStats().tunnelLights.some(
			light => light.distance < 0 && light.intensity > 65), null, { timeout: 15000 });
		const initialLights = await page.evaluate(() => window.state.world3D.getStats().tunnelLights);
		assert.ok(initialLights.length <= 3, 'tunnel lighting uses a bounded local light budget');
		assert.ok(initialLights.some(light => light.distance < 0 && light.intensity > 65),
			'station fills stay lit behind the stopped locomotive in chase view');
		const oldFrame = await page.evaluate(() => {
			window.state.progress = 0.05;
			return window.state.world3D.getStats().frames;
		});
		await page.waitForFunction(frame => window.state.world3D.getStats().frames > frame + 1, oldFrame);
		const movingLights = await page.evaluate(() => window.state.world3D.getStats().tunnelLights);
		assert.ok(movingLights.every(light => Number.isFinite(light.intensity) && light.intensity <= 65),
			'local light fills remain restrained while permanent wall lighting stays route-anchored');
		await page.evaluate(() => { window.state.progress = 0; });
		assert.equal(await page.evaluate(() => window.state.map.getTarget()), null, '2D rendering is suspended');
		await page.waitForFunction(() => document.getElementById('world3dStatus').hidden && document.getElementById('world3dWeather').hidden, null, { timeout: 15000 });
		const controls = await page.locator('#world3dControls').boundingBox();
		const map = await page.locator('#map').boundingBox();
		assert.ok(controls.x >= map.x && controls.y >= map.y && controls.x + controls.width <= map.x + map.width &&
			controls.y + controls.height <= map.y + map.height, '3D controls remain inside the map');
		const mapCredit = page.locator('#world3dAttribution');
		await mapCredit.waitFor({ state: 'visible' });
		if (viewport.width <= 768) await page.locator('#world3dMobileCameraSelect').selectOption('cab');
		else await clickCamera(page, '#world3dCab');
		assert.equal(await page.locator('#world3dCab').getAttribute('aria-pressed'), 'true');
		const cabMap = await page.locator('#map').boundingBox();
		const cabCredit = await mapCredit.boundingBox();
		assert.ok(cabCredit && cabCredit.y >= cabMap.y && cabCredit.y + cabCredit.height <= cabMap.y + cabMap.height,
			'compact credits overlay the map edge without reserving screen space');
		assert.ok(!(await page.locator('#mapTileAttribution .ol-attribution').isVisible()), '2D tile credits do not carry over to 3D');
		assert.ok(await page.locator('#world3dImageryAttribution').isVisible(), 'Esri credit remains when satellite imagery is in use');
		const imageryDetails = page.locator('#world3dImageryAttribution details');
		if (viewport.width <= 768 || viewport.height <= 480) {
			assert.ok(!(await imageryDetails.locator('div').isVisible()));
			await imageryDetails.locator('summary').click();
			assert.ok(await imageryDetails.locator('div').isVisible());
			assert.match(await imageryDetails.locator('div').textContent(), /Earthstar Geographics.*GIS User Community/);
			await imageryDetails.locator('summary').click();
		} else {
			assert.ok(await page.locator('#world3dImageryAttribution .esri-source-names').isVisible());
		}
		assert.equal(await page.locator('#world3dZoomIn').isDisabled(), false);
		await page.waitForFunction(() => document.body.classList.contains('world3d-cab-manual'));
		await page.waitForFunction(() => {
			const canvas = document.querySelector('#world3dContainer canvas');
			return Math.abs(canvas.width / canvas.height - canvas.clientWidth / canvas.clientHeight) < 0.02;
		});
		await page.waitForFunction(() => !document.body.classList.contains('world3d-ui-active'), null, { timeout: 8000 });
		const chrome = viewport.width <= 768 ? '.world3d-mobile-camera-bar' : '.world3d-camera-buttons';
		await page.waitForFunction(selector =>
			Number(getComputedStyle(document.querySelector(selector)).opacity) < 0.05, chrome);
		assert.ok(await page.locator(chrome).evaluate(element =>
			Number(getComputedStyle(element).opacity) < 0.05), 'cab chrome auto-hides from the windshield');
		assert.ok(await page.locator('#world3dExitPersistent').isVisible(), 'return to 2D remains available while chrome is hidden');
		await revealCameraControls(page);
		await page.waitForFunction(() => document.body.classList.contains('world3d-ui-active'));
		assert.ok(!(await page.locator('#manualControlPanel').isVisible()), 'cab does not obscure the view with an overlay');
		if (viewport.width <= 768) {
			const exit = await page.locator('#world3dExitPersistent').boundingBox();
			const cameraBar = await page.locator('.world3d-mobile-camera-bar').boundingBox();
			assert.ok(exit.y >= cameraBar.y + cameraBar.height, 'persistent exit does not cover the mobile camera controls');
			assert.ok(await page.locator('#world3dMobileDrive').isVisible(), 'front-facing dashboard controls are available by default');
			assert.ok(!(await page.locator('#world3dMobileHud').isVisible()), 'windshield stays clear of floating HUDs');
			await page.locator('#world3dMobileAssist').click();
			assert.ok(!(await page.locator('#trainLever').isVisible()), 'Drive can hide only the controls');
			await page.locator('#world3dMobileAssist').click();
			assert.ok(await page.locator('#trainLever').isVisible(), 'Drive restores the 2D controls');
			assert.ok(!(await page.locator('#manualControlPanel').isVisible()), 'mobile assist does not also open the desktop driving dock');
			await page.locator('#world3dMobileHudToggle').click();
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), false);
			await page.locator('#world3dMobileHudToggle').click();
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), true);
			await page.keyboard.down('w');
			await page.waitForFunction(() => window.state.manualControlState.currentSpeed > 0);
			await page.keyboard.up('w');
			await page.keyboard.down('s');
			await page.waitForFunction(() => window.state.manualControlState.currentSpeed === 0);
			await page.keyboard.up('s');
			assert.equal(await page.evaluate(() => window.state.manualControlState.demand), 0);
			await page.locator('#world3dMobileWiper').click();
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().wipers), true);
			await page.locator('#world3dMobileWiper').click();
			await page.locator('#trainDoors').click();
			assert.equal(await page.evaluate(() => window.state.manualControlState.doorsOpen), true);
			await page.locator('#trainDoors').click();
			await page.locator('#trainAutopilot').click();
			assert.equal(await page.evaluate(() => window.state.manualControlState.autopilotActive), true);
			await page.locator('#trainAutopilot').click();
			const initialFov = await page.evaluate(() => window.state.world3D.getStats().cameraFov);
			await page.locator('#world3dMobileZoomIn').click();
			assert.ok(await page.evaluate(value => window.state.world3D.getStats().cameraFov < value, initialFov));
			await page.locator('#world3dMobileZoomOut').click();
		} else {
			const deskPoint = async action => {
				const point = await page.evaluate(action => window.state.world3D.getCabControlScreenPosition(action), action);
				assert.ok(point, `physical ${action} control is visible`);
				return { x: point.clientX, y: point.clientY };
			};
			const cruise = await deskPoint('toggleCruise');
			await page.mouse.click(cruise.x, cruise.y);
			assert.equal(await page.evaluate(() => window.state.manualControlState.cruiseEnabled), false);
			await page.mouse.click(cruise.x, cruise.y);
			const wiper = await deskPoint('wiper');
			await page.mouse.click(wiper.x, wiper.y);
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().wipers), true, 'physical wiper button responds');
			await page.mouse.click(wiper.x, wiper.y);
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().wipers), false);
			const doors = await deskPoint('doors');
			await page.mouse.click(doors.x, doors.y);
			assert.equal(await page.evaluate(() => window.state.manualControlState.doorsOpen), true, 'physical door button responds');
			assert.ok(await page.evaluate(() => window.state.world3D.getStats().passengerAnimations) > 0,
				'opening doors at a station starts a 3D passenger flow');
			await page.mouse.click(doors.x, doors.y);
			assert.equal(await page.evaluate(() => window.state.manualControlState.doorsOpen), false);
			const horn = await deskPoint('horn');
			await page.mouse.click(horn.x, horn.y);
			const autopilot = await deskPoint('autopilot');
			await page.mouse.click(autopilot.x, autopilot.y);
			assert.equal(await page.evaluate(() => window.state.manualControlState.autopilotActive), true, 'physical autopilot button enables automatic control');
			await page.mouse.click(autopilot.x, autopilot.y);
			assert.equal(await page.evaluate(() => window.state.manualControlState.autopilotActive), false, 'physical autopilot button returns control');
			await revealCameraControls(page);
			await page.waitForFunction(() => document.body.classList.contains('world3d-ui-active'));
			await page.locator('#world3dScreens').click();
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), false);
			await page.locator('#world3dScreens').click();
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), true);
			await page.locator('#world3dAssist').click();
			assert.ok(!(await page.locator('#trainLever').isVisible()), 'Controls can hide the dashboard controls');
			await page.locator('#world3dAssist').click();
			assert.ok(await page.locator('#trainLever').isVisible(), 'front-facing cab controls are available');
			await page.keyboard.down('s');
			assert.equal(await page.evaluate(() => window.state.manualControlState.demand), -100);
			await page.keyboard.up('s');
			await page.locator('#world3dMobileWiper').click();
			assert.equal(await page.evaluate(() => window.state.world3D.getStats().wipers), true);
			assert.equal(await page.locator('#world3dMobileWiper').getAttribute('aria-pressed'), 'true');
			await page.locator('#trainDoors').click();
			assert.equal(await page.evaluate(() => window.state.manualControlState.doorsOpen), true);
			await page.locator('#trainDoors').click();
			assert.equal(await page.evaluate(() => window.state.manualControlState.doorsOpen), false);
			await revealCameraControls(page);
			await page.waitForFunction(() => document.body.classList.contains('world3d-ui-active'));
			await page.locator('#world3dAssist').click();
			await page.locator('#world3dAssist').click();
			const initialFov = await page.evaluate(() => window.state.world3D.getStats().cameraFov);
			await page.locator('#world3dZoomIn').click();
			assert.ok(await page.evaluate(value => window.state.world3D.getStats().cameraFov < value, initialFov));
			await page.locator('#world3dZoomOut').click();
		}
		await page.evaluate(() => {
			window.state.weatherCardState.currentWeatherData = { condition: 'Rain' };
		});
		await page.waitForFunction(() => window.state.world3D.getStats().weather === 'Rain', null, { timeout: 15000 });
		assert.match(await page.locator('#world3dWeather').textContent(), /Rain/);
		await page.evaluate(() => { window.state.progress = 0.99; });
		await page.waitForFunction(() => window.state.world3D.getStats().precipitation, null, { timeout: 15000 });
		await page.evaluate(() => { window.state.progress = 0; });
		await revealCameraControls(page);
		await page.waitForFunction(() => document.body.classList.contains('world3d-ui-active'));
		if (viewport.width <= 768) await page.locator('#world3dMobileCameraSelect').selectOption('free');
		else await page.locator('#world3dFree').click();
		assert.equal(await page.locator('#world3dFree').getAttribute('aria-pressed'), 'true');
		const exteriorMap = await page.locator('#map').boundingBox();
		const exteriorCredit = await mapCredit.boundingBox();
		assert.ok(exteriorCredit && exteriorCredit.y >= exteriorMap.y &&
			exteriorCredit.y + exteriorCredit.height <= exteriorMap.y + exteriorMap.height,
			'compact credits stay at the exterior view edge');
		const canvas = page.locator('#world3dContainer canvas');
		const canvasBounds = await canvas.boundingBox();
		await page.mouse.move(canvasBounds.x + canvasBounds.width / 2, canvasBounds.y + canvasBounds.height / 2);
		await page.mouse.down();
		await page.mouse.move(canvasBounds.x + canvasBounds.width / 2 + 40, canvasBounds.y + canvasBounds.height / 2 + 10);
		await page.mouse.up();
		if (viewport.width <= 768) await page.locator('#world3dMobileCameraSelect').selectOption('chase');
		else await clickCamera(page, '#world3dChase');
		for (const camera of ['front', 'side', 'roof']) {
			if (viewport.width <= 768) {
				await page.locator('#world3dMobileCameraSelect').selectOption(camera);
			} else {
				await page.locator(`#world3d${camera[0].toUpperCase()}${camera.slice(1)}`).click();
			}
			await page.waitForTimeout(100);
			const fov = await page.evaluate(() => window.state.world3D.getStats().cameraFov);
			assert.ok(Number.isFinite(fov), `${camera} camera provides a valid projection`);
		}
		if (viewport.width <= 768) await page.locator('#world3dMobileCameraSelect').selectOption('chase');
		else await clickCamera(page, '#world3dChase');
		if (viewport.width > 768) {
			const { lengths, portals } = await page.evaluate(async () => {
				const { createWorldRoute } = await import('/js/modules/three-d/worldRoute.js');
				const world = createWorldRoute(window.state.route, null, true);
				return { lengths: [world.boundaries[1], world.path.length - world.boundaries[1]], portals: world.portals };
			});
			for (const camera of ['#world3dChase', '#world3dCab']) {
				await clickCamera(page, camera);
				for (const portal of portals) {
					let previous;
					for (let offset = -120; offset <= 120; offset += 10) {
						const metres = portal.coverDistance + offset;
						const before = await page.evaluate(({ metres, lengths }) => {
							const state = window.state;
							state.index = metres > lengths[0] ? 1 : 0;
							state.progress = state.index === 1 ? (metres - lengths[0]) / lengths[1] : metres / lengths[0];
							return state.world3D.getStats().frames;
						}, { metres, lengths });
						await page.waitForFunction(frame => window.state.world3D.getStats().frames > frame, before);
						const stats = await page.evaluate(() => window.state.world3D.getStats());
						assert.ok(Number.isFinite(stats.trackHeight) && Number.isFinite(stats.cameraHeight));
						if (previous) {
							assert.ok(Math.abs(stats.trackHeight - previous.trackHeight) < 0.5, 'track altitude changes gradually at the actual roof opening');
							assert.ok(Math.abs(stats.exposure - previous.exposure) < 0.02, 'portal exposure never cuts abruptly');
							assert.ok(Math.abs(stats.fogFar - previous.fogFar) < 80, 'portal fog changes continuously');
							const allowedAltitudeStep = camera.includes('Chase') ? 8 : 5;
							assert.ok(Math.abs(stats.cameraHeight - previous.cameraHeight) < allowedAltitudeStep,
								`${camera} altitude jumps at ${metres}m (${previous.cameraHeight} to ${stats.cameraHeight})`);
						}
						previous = stats;
					}
				}
			}
			await page.evaluate(() => { window.state.index = 0; window.state.progress = 0; });
			await revealCameraControls(page);
			await page.waitForFunction(() => document.body.classList.contains('world3d-ui-active'));
			await clickCamera(page, '#world3dChase');
		}
		const data = {
			type: 'FeatureCollection', features: [{
				type: 'Feature', properties: { building: 'yes', height: '9' },
				geometry: { type: 'Polygon', coordinates: [[
					[78.001, 11.0004], [78.0012, 11.0004], [78.0012, 11.0006],
					[78.001, 11.0006], [78.001, 11.0004]
				]] }
			}]
		};
		await page.locator('#world3dDataFile').setInputFiles({
			name: 'scenery.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(data))
		});
		await page.waitForFunction(() => window.state.world3D.getStats().mappedFeatures > 0);
		assert.match(await page.locator('#world3dStatus').textContent(), /mapped features/i);
		assert.ok(await page.locator('#world3dAttribution').isVisible());
		await page.waitForFunction(() => /^\d+$/.test(document.getElementById('renderFps').textContent));
		assert.match(await page.locator('#renderFps').evaluate(el => el.parentElement.title), /3D frames/);
		await page.locator('#trainLever').focus();
		await page.keyboard.down('w');
		const initial = await page.evaluate(() => window.state.world3D.getStats().distance);
		try {
			await page.waitForFunction(start => window.state.world3D.getStats().distance > start + 1, initial, { timeout: 30000 });
			await page.keyboard.up('w');
		} catch (error) {
			console.error('Movement diagnostic:', await page.evaluate(() => ({
				control: window.state.manualControlState, index: window.state.index,
				progress: window.state.progress, distance: window.state.world3D.getStats().distance
			})));
			throw error;
		}
		if (viewport.width <= 768) {
			await page.locator('#world3dMobileCameraSelect').selectOption('cab');
			await page.waitForFunction(() => window.state.world3D.getStats().cabTelemetry.speed > 0);
		} else {
			await clickCamera(page, '#world3dCab');
			await page.waitForFunction(() => window.state.world3D.getStats().cabTelemetry.speed > 0);
			const telemetry = await page.evaluate(() => ({
				cab: window.state.world3D.getStats().cabTelemetry, speed: window.state.manualControlState.currentSpeed
			}));
			assert.ok(Math.abs(telemetry.cab.speed - telemetry.speed) < 1, 'cab speed follows live manual physics');
			assert.ok(telemetry.cab.etaSeconds > 0 && telemetry.cab.distanceKm > 0, 'cab ETA and distance are live');
		}
		await page.evaluate(async () => (await import('/js/modules/manualControls.js')).pauseSimulation());
		const paused3D = await page.evaluate(() => ({
			index: window.state.index, progress: window.state.progress, speed: window.state.manualControlState.currentSpeed,
			power: window.state.manualControlState.acceleration, brake: window.state.manualControlState.brakeLevel
		}));
		await page.locator(viewport.width <= 768 ? '#world3dMobileBack' : '#world3dBack').click();
		assert.equal(await page.evaluate(() => window.state.is3DMode), false);
		assert.equal(await page.locator('#world3dContainer canvas').count(), 0);
		assert.equal(await page.locator('#map .ol-viewport').evaluate(el => getComputedStyle(el).visibility), 'visible');
		assert.deepEqual(await page.evaluate(() => ({
			index: window.state.index, progress: window.state.progress, speed: window.state.manualControlState.currentSpeed,
			power: window.state.manualControlState.acceleration, brake: window.state.manualControlState.brakeLevel
		})), paused3D, 'returning to 2D preserves simulation position and every driving control');
		await page.locator('#trainPause').click();
		await page.waitForFunction(progress => window.state.progress > progress, paused3D.progress);
		await page.locator('#toggle3DBtn').click();
		await page.waitForFunction(() => window.state.is3DMode && window.state.world3D?.getStats().frames > 1);
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cameraMode), 'cab');
		await page.locator('#world3dExitPersistent').click();
		if (viewport.width > 768) {
			await page.evaluate(() => {
				window.stopSimulation();
				const state = window.state;
				state.route = [0, 0.001, 0.03].map((offset, i) => ({
					latlng: { lat: 11, lng: 78 + offset }, placeName: `Stop ${i}`, type: 'stop'
				}));
				state.smoothRoute = [];
				state.currentRouteType = 'rail';
				state.semiAutoMode = false;
				state.stationDelayTime = 6;
				state.isLooping = false;
				window.animateMovement(state.route, 'train', 120, 2);
			});
			await page.locator('#toggle3DBtn').click();
			await page.waitForFunction(() => window.state.world3D?.getStats().stationCount === 3);
			await page.waitForTimeout(12000);
			await clickCamera(page, '#world3dCab');
			// The displayed instruments and stats refresh independently of automatic physics.
			const automaticSample = await page.waitForFunction(() => {
				const state = window.state;
				const cab = state.world3D.getStats().cabTelemetry;
				if (cab.speed <= 0 || Math.abs(cab.speed - state.currentDisplaySpeed) >= 3) return false;
				return { cab, speed: state.currentDisplaySpeed, manualSpeed: state.manualControlState.currentSpeed };
			});
			const automatic = await automaticSample.jsonValue();
			assert.ok(Math.abs(automatic.cab.speed - automatic.speed) < 3, 'automatic cab reads automatic speed, not idle manual state');
			assert.equal(automatic.cab.limit, 120);
			assert.equal(automatic.cab.mode, 'AUTO');
			await revealCameraControls(page);
			await clickCamera(page, '#world3dChase');
			await page.evaluate(() => { window.state.progress = 1; });
			await page.waitForFunction(() => window.state.manualControlState.doorsOpen, null, { timeout: 10000 });
			assert.equal(await page.evaluate(() => window.state.currentDisplaySpeed), 0, 'automatic instruments stop during station dwell');
			assert.equal(await page.evaluate(() => window.state.manualControlState.doorsOpen), true);
			await page.waitForFunction(() => window.state.index === 1, null, { timeout: 15000 });
			await page.locator(viewport.width <= 768 ? '#world3dMobileBack' : '#world3dBack').click();
		}
		assert.ok(!requests.some(url => /cesium|3dtiles|terrain\/tiles/i.test(url)), '3D never requests Cesium or terrain tiles');
		assert.deepEqual(errors, [], 'no uncaught 3D errors');
		console.log(`Standalone 3D world passed at ${viewport.width}x${viewport.height}`);
	} finally {
		await page.close();
	}
}

async function exerciseCabDashboard(viewport) {
	const page = await browser.newPage({ viewport, hasTouch: viewport.width <= 768, deviceScaleFactor: viewport.width <= 768 ? 2 : 1 });
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	await page.route('**/*', request => new URL(request.request().url()).origin === new URL(baseURL).origin
		? request.continue() : request.abort());
	await page.addInitScript(() => localStorage.setItem('voiceAnnouncements', 'false'));
	try {
		await page.goto(baseURL, { waitUntil: 'load' });
		if (viewport.width <= 768) {
			const map = await page.locator('#map').boundingBox();
			assert.ok(map.x === 0 && map.y === 0 && map.width === viewport.width && map.height === viewport.height,
				'the mobile 2D map fills the viewport edge to edge');
		}
		await page.evaluate(async () => {
			const state = window.state;
			state.route = [0, 0.6, 1.2].map((offset, index) => ({
				latlng: { lat: 11, lng: 78 + offset }, placeName: 'ABC'[index], type: index === 1 ? 'waypoint' : 'stop'
			}));
			state.currentRouteType = 'rail';
			state.graphicsQuality = 'performance';
			state.world3dEnvironment = { ...state.world3dEnvironment, weather: 'clear', timeMode: 'custom', customTime: '12:00' };
			const manual = await import('/js/modules/manualControls.js');
			manual.showManualControlPanel();
			manual.startManualSimulation(state.route, 'train', 120, 3);
			manual.pauseSimulation();
			state.progress = 0.08;
		});
		if (viewport.width <= 768 || viewport.height <= 500) {
			const map = await page.locator('#map').boundingBox();
			const drive = await page.locator('#trainDashboard').boundingBox();
			assert.ok(drive.x >= map.x + map.width / 2 && drive.y + drive.height <= viewport.height + 1,
				'mobile controls fit beside the central map marker');
			await page.locator('#trainPause').click({ trial: true });
		}
		await page.evaluate(() => window.toggle3DMode());
		await page.waitForFunction(() => window.state.world3D?.getStats().frames > 3, null, { timeout: 60000 });
		await page.waitForFunction(() => {
			const stats = window.state.world3D.getStats();
			return stats.streaming.completed >= 2 && stats.streaming.pending === 0;
		}, null, { timeout: 60000 });
		const selectCamera = async mode => {
			if (viewport.width <= 768) await page.locator('#world3dMobileCameraSelect').selectOption(mode);
			else await clickCamera(page, `#world3d${mode[0].toUpperCase()}${mode.slice(1)}`);
		};
		await selectCamera('cab');
		if (viewport.width <= 768) {
			const toolbar = await page.locator('#toolbarBar').boundingBox();
			const controls = await page.locator('#world3dControls').boundingBox();
			assert.ok(controls.y >= toolbar.y + toolbar.height, '3D controls clear the mobile toolbar');
			for (const id of ['trainPause', 'trainStop']) {
				await page.locator(`#${id}`).click({ trial: true });
			}
		}
		const headlampMenu = page.locator('.world3d-headlamp summary');
		await headlampMenu.click();
		await page.locator('#world3dHeadlampType').selectOption('halogen');
		await page.locator('#world3dHeadlampBeam').selectOption('high');
		await page.locator('#world3dHeadlampIntensity').fill('50');
		await page.waitForFunction(() => {
			const stats = window.state.world3D.getStats();
			return stats.headlampRange === 230 && stats.headlightIntensity === 7546;
		});
		assert.ok(await page.evaluate(() => window.state.world3D.getStats().headlampCameraGap) < 0.05,
			'the headlamp beam starts at the cab camera');
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('transportSimulator_3dEnvironment_v1')).headlamp),
			{ type: 'halogen', beam: 'high', intensity: 50 });
		await page.locator('#world3dHeadlampType').selectOption('led');
		await page.locator('#world3dHeadlampBeam').selectOption('low');
		await page.locator('#world3dHeadlampIntensity').fill('100');
		await headlampMenu.click();
		assert.ok(await page.locator('#world3dMobileDrive').isVisible());
		assert.ok(!(await page.locator('#manualControlPanel').isVisible()), 'only the flat dashboard accepts driving input');
		assert.equal(await page.locator('#world3dGlass').evaluate(element =>
			getComputedStyle(element, '::before').opacity), '0.1', 'glass starts 90% transparent');
		const { pods, map } = await page.evaluate(() => ({
			pods: [...document.querySelectorAll('.world3d-cab-pod')].map(element => element.getBoundingClientRect().toJSON()),
			map: document.getElementById('map').getBoundingClientRect().toJSON()
		}));
		console.log('Dashboard layout:', JSON.stringify({ viewport, map, pods }));
		const desk = await page.locator('#trainDashboard').boundingBox();
		assert.ok(pods.every(pod => pod.right <= desk.x + 1), 'instruments do not overlap the driver lever');
		assert.ok(pods.every(pod => pod.top >= map.y + map.height * 0.6 && pod.bottom <= map.y + map.height),
			'front-facing pods stay at the bottom sides');
		await page.keyboard.press('w');
		assert.equal(await page.evaluate(() => window.state.manualControlState.demand), 0, 'pause blocks traction');
		await page.locator('#world3dCabScreens').click();
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), false);
		await page.locator('#world3dMiniMapAttribution').waitFor({ state: 'hidden' });
		await page.locator('#world3dCabScreens').click();
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), true);
		await page.locator('#world3dMiniMapAttribution .osm-credit').waitFor({ state: 'visible' });
		await page.evaluate(() => { window.set3DWindshieldColor('#334455'); window.set3DWindshieldTransparency(85); });
		assert.equal(await page.locator('#world3dGlass').evaluate(element =>
			getComputedStyle(element, '::before').opacity), '0.15');
		assert.equal(await page.locator('#world3dGlass').evaluate(element =>
			getComputedStyle(element, '::before').backgroundColor), 'rgb(51, 68, 85)');
		await page.waitForFunction(() => window.getCabMiniMapStats()?.visible);
		assert.ok(await page.locator('#world3dCabMiniMap .ol-viewport').isVisible(), 'the minimap renderer is not hidden with the suspended main map');
		const defaults = await page.evaluate(() => window.getCabMiniMapStats());
		assert.equal(defaults.layer, 'dark');
		assert.equal(defaults.zoom, 15);
		assert.ok(defaults.sourceUrls[0].includes('World_Dark_Gray_Base'));
		await page.locator('#world3dMiniMapZoomIn').click();
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().zoom), 16);
		await page.locator('#world3dMiniMapZoomOut').click();
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().zoom), 15);
		await page.evaluate(() => window.showSettingsDialog());
		await page.locator('#settingsDialog summary').filter({ hasText: /^3D World$/ }).click();
		await page.locator('#world3dMiniMapLayerSetting').selectOption('light');
		await page.locator('#world3dMiniMapZoomSetting').fill('17');
		await page.evaluate(() => window.closeSettingsDialog());
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().layer), 'light');
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().zoom), 17);
		const weatherChoices = viewport.width >= 1000
			? [['snow', 'Snow'], ['partly-cloudy', 'Partly cloudy'], ['overcast', 'Overcast'],
				['light-rain', 'Light rain'], ['thunderstorm', 'Thunderstorm'], ['haze', 'Haze']]
			: [['snow', 'Snow']];
		for (const [value, label] of weatherChoices) {
			await page.locator('#world3dQuickWeather').selectOption(value);
			assert.equal(await page.locator('#world3dWeatherSetting').inputValue(), value);
			await page.waitForFunction(label => document.getElementById('world3dWeather').textContent === `Weather: ${label}`, label);
		}
		await page.locator('#world3dQuickWeather').selectOption('clear');
		await page.locator('#world3dQuickBiome').selectOption('jungle');
		assert.equal(await page.locator('#world3dBiomeSetting').inputValue(), 'jungle');
		const vehicleUp = await page.evaluate(() => {
			window.state.map.getView().setRotation(Math.PI / 2);
			return window.getCabMiniMapStats();
		});
		assert.ok(Math.abs(vehicleUp.rotation + vehicleUp.heading) < 0.001, 'the map counter-rotates independently of the main map');
		assert.ok(Math.abs(vehicleUp.heading - Math.PI / 2) < 0.1, 'the eastbound route has an east bearing');
		assert.equal(vehicleUp.arrowRotation, 0, 'the vehicle always faces up');
		const originalRoute = await page.evaluate(() => ({
			route: window.state.route, index: window.state.index, progress: window.state.progress
		}));
		for (const [lat, lng, heading] of [[11.1, 78, 0], [10.9, 78, Math.PI], [11, 77.9, Math.PI * 1.5]]) {
			await page.evaluate(([lat, lng]) => {
				window.state.route = [{ latlng: { lat: 11, lng: 78 }, type: 'stop' }, { latlng: { lat, lng }, type: 'stop' }];
				window.state.index = 0;
				window.state.progress = 0;
			}, [lat, lng]);
			await page.waitForFunction(heading => Math.abs(window.getCabMiniMapStats().heading - heading) < 0.01, heading);
			const direction = await page.evaluate(() => window.getCabMiniMapStats());
			assert.ok(Math.abs(Math.sin(direction.rotation + direction.heading)) < 0.001 && Math.cos(direction.rotation + direction.heading) > 0.99,
				'the route follows the vehicle heading through north, south and west');
			assert.equal(direction.arrowRotation, 0);
		}
		await page.locator('#world3dMiniMapCompass').click();
		await page.waitForFunction(() => window.getCabMiniMapStats().rotation === 0);
		assert.equal(await page.locator('#world3dMiniMapCompass').getAttribute('aria-pressed'), 'true');
		assert.ok(Math.abs((await page.evaluate(() => window.getCabMiniMapStats().arrowRotation)) - Math.PI * 1.5) < 0.01);
		await page.evaluate(position => { Object.assign(window.state, position); }, originalRoute);
		await page.waitForFunction(() => Math.abs(window.getCabMiniMapStats().arrowRotation - Math.PI / 2) < 0.1);
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().rotation), 0);
		await page.locator('#world3dMiniMapCompass').click();
		await page.waitForFunction(() => window.getCabMiniMapStats().arrowRotation === 0);
		await page.evaluate(() => {
			window.stopSimulation();
			window.state.currentDisplaySpeed = 75;
		});
		await page.waitForFunction(() => document.body.classList.contains('world3d-cab-automatic') &&
			document.getElementById('world3dMobileSpeed').textContent === '75');
		assert.ok(!(await page.locator('#trainLever').isVisible()), 'automatic trips show no driving controls');
		assert.ok(!(await page.locator('#trainDoors').isVisible()));
		assert.ok(!(await page.locator('#world3dMobileAssist').isVisible()));
		assert.ok(await page.locator('#world3dCabAutoStats').isVisible());
		assert.ok(await page.locator('#world3dCabNext').isVisible());
		assert.ok(await page.locator('#world3dCabMiniMap').isVisible());
		for (const selector of ['.world3d-cab-minimap-frame']) {
			const rectangle = await page.locator(selector).boundingBox();
			assert.ok(Math.abs(rectangle.width - rectangle.height) < 1, `${selector} is square`);
		}
		for (const speed of [75, 1000, 10000]) {
			await page.evaluate(speed => { window.state.currentDisplaySpeed = speed; }, speed);
			await page.waitForFunction(speed => document.getElementById('world3dMobileSpeed').textContent === String(speed), speed);
			const readout = await page.locator('.world3d-cab-stat-screen').evaluate(element => {
				const screen = element.getBoundingClientRect();
				const contents = [...element.querySelectorAll('strong, small, .world3d-cab-stats')].filter(child => child.getBoundingClientRect().width);
				return contents.every(child => {
					const rect = child.getBoundingClientRect();
					return rect.left >= screen.left && rect.right <= screen.right && rect.top >= screen.top && rect.bottom <= screen.bottom;
				});
			});
			assert.ok(readout, `the entire ${speed} km/h readout stays inside its screen`);
		}
		await page.evaluate(() => { window.state.currentDisplaySpeed = 75; });
		await page.locator('#world3dMiniMapZoomOut').click();
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().zoom), 16, 'minimap zoom remains usable in automatic mode');
		assert.equal(await page.evaluate(() => window.getCabMiniMapStats().arrowRotation), 0);
		if (viewport.width <= 768) {
			const layout = await page.evaluate(() => ({
				bottom: document.getElementById('mapFrame').getBoundingClientRect().bottom,
				viewportHeight: innerHeight
			}));
			assert.ok(layout.bottom >= layout.viewportHeight - 14, 'mobile cab fills the available screen after Settings and automatic-mode changes');
			assert.equal((await page.locator('#map').boundingBox()).height, viewport.height, 'credits do not shrink the 3D view');
		}
		await page.evaluate(() => {
			window.setPerformanceMode(false);
			window.set3DGraphicsQuality('high');
			window.state.currentDisplaySpeed = 1000;
		});
		await page.waitForFunction(() => {
			const stats = window.state.world3D.getStats();
			return stats.quality === 'high' && !stats.highSpeedDetail && stats.postProcessing && stats.pixelRatio === Math.min(devicePixelRatio, 2);
		}, null, { timeout: 60000 });
		const highFrame = await page.evaluate(() => window.state.world3D.getStats().frames);
		await page.waitForFunction(frame => window.state.world3D.getStats().frames > frame + 2, highFrame, { timeout: 60000 });
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().pixelRatio), Math.min(viewport.width <= 768 ? 2 : 1, 2),
			'High stays sharp at high speed instead of downsampling');
		await page.evaluate(() => window.setPerformanceMode(true));
		await page.waitForFunction(() => window.state.world3D.getStats().pixelRatio <= 1 &&
			!window.state.world3D.getStats().postProcessing);
		await page.evaluate(() => window.setPerformanceMode(false));
		await page.evaluate(() => { window.state.currentDisplaySpeed = 75; window.set3DGraphicsQuality('performance'); });
		if (process.env.WORLD_SCREENSHOT_DIR) {
			await page.waitForTimeout(150);
			await page.screenshot({ path: `${process.env.WORLD_SCREENSHOT_DIR}\\cab-${viewport.width}.png` });
		}
		const frame = await page.evaluate(() => window.state.world3D.getStats().frames);
		await selectCamera('passenger');
		await page.waitForFunction(frame => {
			const stats = window.state.world3D.getStats();
			return stats.cameraMode === 'passenger' && stats.cameraFov === 68 && stats.frames > frame;
		}, frame);
		const passenger = await page.evaluate(() => window.state.world3D.getStats());
		assert.equal(passenger.cameraMode, 'passenger');
		assert.equal(passenger.passengerCar, 1);
		assert.equal(passenger.cameraFov, 68);
		assert.ok(passenger.cameraPosition.every(Number.isFinite));
		assert.ok(await page.locator('.world3d-passenger-frame').isVisible());
		assert.ok(!(await page.locator('#world3dMobileDrive').isVisible()));
		const surface = await page.locator('#world3dContainer canvas').boundingBox();
		const x = surface.x + surface.width / 2, y = surface.y + surface.height / 2;
		const beforeLook = passenger.cameraTarget;
		if (viewport.width <= 768) {
			const session = await page.context().newCDPSession(page);
			try {
				await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
				await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 40, y: y + 20 }] });
				await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			} finally {
				await session.detach();
			}
		} else {
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + 40, y + 20, { steps: 4 });
			await page.mouse.up();
		}
		await page.waitForFunction(before => {
			const stats = window.state.world3D.getStats();
			return stats.passengerLook[0] > 0.15 && Math.hypot(...stats.cameraTarget.map((value, index) => value - before[index])) > 1;
		}, beforeLook);
		await clickCamera(page, viewport.width <= 768 ? '#world3dMobileZoomIn' : '#world3dZoomIn');
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cameraFov), 62, 'passenger camera supports zoom');
		const renderedSample = await page.waitForFunction(() => {
			const copy = document.createElement('canvas');
			copy.width = copy.height = 32;
			const context = copy.getContext('2d');
			context.drawImage(document.querySelector('#world3dContainer canvas'), 0, 0, 32, 32);
			const pixels = context.getImageData(0, 0, 32, 32).data;
			const colors = new Set();
			for (let i = 0; i < pixels.length; i += 4) colors.add(`${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`);
			return colors.size > 16 && colors.size;
		}, null, { timeout: 15000 });
		const renderedColors = await renderedSample.jsonValue();
		assert.ok(renderedColors > 16, 'passenger camera renders scenery, not an empty graphics surface');
		if (process.env.WORLD_SCREENSHOT_DIR) {
			await page.screenshot({ path: `${process.env.WORLD_SCREENSHOT_DIR}\\passenger-${viewport.width}.png` });
		}
		await page.evaluate(() => window.toggle3DMode());
		await page.evaluate(() => window.set3DMiniMapOrientation('north-up'));
		await page.reload({ waitUntil: 'load' });
		assert.deepEqual(await page.evaluate(() => ({
			color: window.state.world3dEnvironment.windshieldColor,
			transparency: window.state.world3dEnvironment.windshieldTransparency,
			layer: window.state.world3dEnvironment.miniMapLayer,
			zoom: window.state.world3dEnvironment.miniMapZoom,
			orientation: window.state.world3dEnvironment.miniMapOrientation
		})), { color: '#334455', transparency: 85, layer: 'light', zoom: 16, orientation: 'north-up' }, 'glass and minimap settings survive reload');
		assert.deepEqual(errors, []);
		console.log(`Flat dashboard, glass and passenger camera passed at ${viewport.width}x${viewport.height}`);
	} finally {
		await page.close();
	}
}

try {
	for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 740, height: 360 }]) {
		if (process.argv.includes('--dashboard')) await exerciseCabDashboard(viewport);
		else await exercise(viewport);
	}
} finally {
	await browser.close();
}
