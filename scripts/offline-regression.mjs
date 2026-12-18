import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseURL = process.env.WORLD_TEST_URL || 'http://localhost:4173';
const browser = await chromium.launch({
	channel: 'msedge', headless: true,
	args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader']
});
try {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	page.on('console', message => {
		if (message.type() === 'error' && /THREE|WebGL|shader/i.test(message.text())) errors.push(message.text());
	});
	await page.addInitScript(() => {
		localStorage.setItem('voiceAnnouncements', 'false');
		window.pad = { id: 'Offline pad', index: 0, buttons: Array(12).fill(0), axes: [0, 0] };
		Object.defineProperty(navigator, 'getGamepads', { value: () => [window.pad] });
	});
	await page.goto(baseURL, { waitUntil: 'load' });
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload({ waitUntil: 'load' });
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('transportSimulatorWebApp_routes_v1')));
	assert.ok(Object.keys(saved.routes).length > 0, 'bundled routes seed the device');
	await page.evaluate(() => window.showSettingsDialog());
	await page.locator('#joystickSettingsSection summary').click();
	await page.locator('#trainGamepadTractionVibration').fill('37');
	await page.locator('#trainGamepadBrakeVibration').fill('64');
	await page.locator('#trainGamepadTriggerResponse').selectOption('linear');
	const cruiseBinding = page.locator('[data-gamepad-bind="cruise"]');
	await cruiseBinding.click();
	await page.evaluate(() => { window.pad.buttons[5] = 1; });
	await page.waitForFunction(() => document.querySelector('[data-gamepad-bind="cruise"]').textContent.includes('Button 5'));
	await context.setOffline(true);
	await page.reload({ waitUntil: 'load' });
	await page.waitForFunction(() => typeof window.toggle3DMode === 'function');
	const restored = await page.evaluate(() => JSON.parse(localStorage.getItem('transportSimulatorWebApp_routes_v1')));
	assert.deepEqual(Object.keys(restored.routes), Object.keys(saved.routes), 'saved routes survive offline reload');
	assert.equal(JSON.stringify(restored.routes), JSON.stringify(saved.routes), 'saved route data is unchanged');
	assert.equal(restored.seededAt, saved.seededAt, 'routes are not seeded again');
	await page.evaluate(() => window.showSettingsDialog());
	await page.locator('#joystickSettingsSection summary').click();
	await page.waitForFunction(() => document.getElementById('trainGamepadTractionVibration').value === '37');
	assert.equal(await page.locator('#trainGamepadBrakeVibration').inputValue(), '64');
	assert.equal(await page.locator('#trainGamepadTriggerResponse').inputValue(), 'linear');
	const testVibration = page.getByRole('button', { name: 'Test vibration' });
	await page.waitForFunction(() => document.getElementById('trainGamepadHaptics').textContent.includes('does not expose vibration'));
	assert.ok(await testVibration.isDisabled());
	await page.evaluate(() => {
		window.pad.hapticActuators = [{
			pulse(strength, duration) {
				window.lastVibration = { strength, duration };
				return Promise.resolve(window.acceptVibration === true);
			}
		}];
	});
	await testVibration.click();
	await page.waitForFunction(() => document.getElementById('trainGamepadHaptics').textContent.includes('did not accept'));
	await page.evaluate(() => { window.acceptVibration = true; });
	await testVibration.click();
	await page.waitForFunction(() => document.getElementById('trainGamepadHaptics').textContent.includes('completed the test'));
	assert.deepEqual(await page.evaluate(() => window.lastVibration), { strength: 1, duration: 500 });
	await page.evaluate(() => window.closeSettingsDialog());
	await page.evaluate(() => {
		const state = window.state;
		state.route = [0, 0.02, 0.04].map((offset, index) => ({
			latlng: { lat: 11, lng: 78 + offset }, placeName: 'ABC'[index],
			type: index === 1 ? 'waypoint' : 'stop'
		}));
		state.currentRouteType = 'rail';
		state.world3dEnvironment = { ...state.world3dEnvironment, timeMode: 'custom', customTime: '12:00', weather: 'clear' };
		window.showSimulateDialog();
	});
	await page.locator('label[for="manualMode"]').click();
	await page.locator('#transportMode').selectOption('train');
	await page.locator('#simulateDialog .btn-primary-compact').click();
	await page.waitForFunction(() => document.body.classList.contains('train-gamepad-active'));
	assert.equal(await page.evaluate(() => window.state.manualControlState.cruiseEnabled), false, 'new drivers default to Coast offline');
	await page.evaluate(() => { window.pad.buttons[5] = 1; });
	await page.waitForFunction(() => window.state.manualControlState.cruiseEnabled);
	await page.evaluate(() => { window.pad = null; });
	await page.locator('#trainLever').waitFor({ state: 'visible' });
	console.log('Offline controller remap, cruise toggle and disconnect fallback passed');
	await page.waitForFunction(() => window.state.movingFeature?.getStyle()?.getImage()?.getImageState() === 2);
	const trainIcon = await page.evaluate(() => {
		const image = window.state.movingFeature.getStyle().getImage();
		return { size: image.getSize(), scale: image.getScale() };
	});
	assert.ok(trainIcon.size[0] * trainIcon.scale >= 50, 'offline train icon is loaded and visible');
	await page.locator('#toggle3DBtn').click();
	await page.waitForFunction(() => window.state.world3D?.getStats().frames > 3, null, { timeout: 60000 });
	assert.equal(await page.evaluate(() => window.state.world3D.getStats().cameraMode), 'cab');
	await page.keyboard.down('w');
	await page.waitForFunction(() => window.state.world3D.getStats().cabTelemetry.speed > 1, null, { timeout: 30000 });
	await page.keyboard.up('w');
	assert.ok(await page.evaluate(() => window.state.manualControlState.cruiseSpeed > 0));
	await page.waitForFunction(() => window.getCabMiniMapStats()?.visible);
	assert.ok(await page.locator('#world3dCabMiniMap .ol-viewport').isVisible(), 'offline minimap remains visible');
	assert.equal(await page.evaluate(() => window.getCabMiniMapStats().arrowRotation), 0, 'offline minimap keeps the vehicle facing up');
	assert.ok(await page.evaluate(() => {
		const stats = window.getCabMiniMapStats();
		return Math.abs(stats.rotation + stats.heading) < 0.001;
	}), 'offline minimap counter-rotates the saved route');
	await page.locator('#world3dMiniMapCompass').click();
	await page.waitForFunction(() => window.getCabMiniMapStats().rotation === 0);
	assert.ok(Math.abs((await page.evaluate(() => window.getCabMiniMapStats().arrowRotation)) - Math.PI / 2) < 0.1);
	await page.evaluate(() => window.set3DEnvironmentWeather('thunderstorm'));
	await page.waitForFunction(() => document.getElementById('world3dWeather').textContent === 'Weather: Thunderstorm');
	await page.waitForFunction(() => document.getElementById('world3dMiniMapStatus').textContent.includes('unavailable'));
	const maps = await page.evaluate(async () => {
		const cache = await caches.open('transport-map-tiles');
		const entries = await cache.keys();
		const cachedTile = entries[0] && await cache.match(entries[0]);
		const newTileAvailable = await fetch('https://tile.openstreetmap.org/19/0/0.png').then(response => response.ok, () => false);
		return { cachedTiles: entries.length, cachedTileAvailable: !!cachedTile, newTileAvailable };
	});
	assert.equal(maps.newTileAvailable, false, 'new map data still needs connectivity');
	await page.evaluate(async () => {
		await window.toggle3DMode();
		const state = window.state;
		state.route = [-122.52, -122.49].map(lng => ({ latlng: { lat: 37.81, lng }, type: 'waypoint' }));
		state.index = 0;
		state.progress = 0;
		state.smoothRoute = [];
		state.manualControlState.isManualMode = false;
		state.graphicsQuality = 'performance';
		state.world3dEnvironment.railScenery = { ...state.world3dEnvironment.railScenery, flyoverFrequency: 'off' };
		for (const [id, value] of [['world3dTerrainDetail', 'low'], ['world3dGrassPattern', 'off']]) {
			const control = document.getElementById(id);
			control.value = value;
			control.dispatchEvent(new Event('change'));
		}
		await window.toggle3DMode();
	});
	await page.waitForFunction(() => {
		const stats = window.state.world3D?.getStats();
		return stats?.oceanVisible && stats.oceanSpans > 0 && stats.terrainVertices > 0 && stats.streaming.pending === 0;
	}, null, { timeout: 60000 });
	const coastal = await page.evaluate(() => window.state.world3D.getStats());
	assert.ok(coastal.trackHeight >= 10, 'coastal route crosses the water at flyover height offline');
	assert.equal(coastal.mountains, false, 'open ocean has no generated mountain backdrop');
	assert.equal(coastal.grassPattern, 'off');
	await page.evaluate(() => {
		const detail = document.getElementById('world3dTerrainDetail');
		detail.value = 'high';
		detail.dispatchEvent(new Event('change'));
	});
	await page.waitForFunction(vertices => window.state.world3D.getStats().terrainVertices > vertices * 4,
		coastal.terrainVertices, { timeout: 60000 });
	await page.evaluate(() => { window.state.progress = 0.6; });
	await page.waitForFunction(cell => window.state.world3D.getStats().terrainCell > cell,
		coastal.terrainCell, { timeout: 60000 });
	await page.evaluate(async () => {
		await window.toggle3DMode();
		const state = window.state;
		state.route = [79.18, 79.22].map(lng => ({ latlng: { lat: 9.283, lng }, type: 'waypoint' }));
		state.index = 0;
		state.progress = 0.5;
		state.smoothRoute = [];
		await window.toggle3DMode();
	});
	await page.waitForFunction(() => {
		const stats = window.state.world3D?.getStats();
		return stats?.oceanVisible && stats.oceanSpans > 0 && stats.trackHeight >= 10 &&
			stats.terrainVertices > 0 && stats.streaming.pending === 0;
	}, null, { timeout: 60000 });
	assert.deepEqual(errors, [], 'no uncaught offline gameplay errors');
	console.log('Offline app-shell reload, saved routes, 2D train icon, lazy 3D assets, cab HUD and train movement passed');
	console.log('Offline coastal flyover, water shader, terrain detail and 1 km terrain streaming passed');
	console.log('Offline Pamban strait and marine flyover passed');
	console.log('Offline map availability:', JSON.stringify(maps));
	await context.close();
} finally {
	await browser.close();
}
