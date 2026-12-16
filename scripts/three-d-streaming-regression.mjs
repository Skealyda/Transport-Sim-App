import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseURL = process.env.WORLD_TEST_URL || 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'msedge', headless: true,
	args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
try {
	for (const viewport of process.argv.includes('--geography') ? [] :
		[{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
		const page = await browser.newPage({ viewport });
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		page.on('console', message => {
			if (message.type() === 'error' && /THREE|WebGL|shader/i.test(message.text())) errors.push(message.text());
		});
		await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin
			? route.continue() : route.abort());
		await page.addInitScript(() => localStorage.setItem('voiceAnnouncements', 'false'));
		await page.goto(baseURL, { waitUntil: 'load' });
		await page.evaluate(async () => {
			window.set3DEnvironmentBiome('random');
			window.set3DEnvironmentBiomeChunkKm(7);
			window.set3DEnvironmentSnowCover('deep');
			const blur = document.getElementById('world3dMotionBlur');
			blur.value = 'low';
			blur.dispatchEvent(new Event('change'));
		});
		await page.reload({ waitUntil: 'load' });
		assert.deepEqual(await page.evaluate(() => ({
			biome: window.state.world3dEnvironment.biome,
			spacing: window.state.world3dEnvironment.biomeChunkKm,
			snow: window.state.world3dEnvironment.snowCover,
			blur: window.state.world3dEnvironment.motionBlur
		})), { biome: 'random', spacing: 7, snow: 'deep', blur: 'low' }, 'new environment settings survive reload');
		await page.evaluate(async () => {
			const state = window.state;
			state.route = [0, 0.6, 1.2].map((offset, index) => ({
				latlng: { lat: 11, lng: 78 + offset }, placeName: 'ABC'[index], type: index === 1 ? 'waypoint' : 'stop'
			}));
			state.currentRouteType = 'rail';
			state.index = 0;
			state.progress = 0.08;
			state.graphicsQuality = 'performance';
			state.world3dEnvironment = { ...state.world3dEnvironment, biome: 'jungle', snowCover: 'off', motionBlur: 'normal',
				timeMode: 'custom', customTime: '12:00', weather: 'clear' };
			await window.toggle3DMode();
		});
		await page.waitForFunction(() => window.state.world3D?.getStats().streaming.completed >= 2
			&& window.state.world3D.getStats().streaming.pending === 0, null, { timeout: 60000 });
		const jungle = await page.evaluate(() => window.state.world3D.getStats());
		assert.ok(jungle.trees > 500, 'jungle retains a dense forest');
		assert.equal(jungle.buildings, 0, 'jungle does not become a housing estate');
		assert.ok(jungle.triangles < 500000, `jungle triangle budget: ${jungle.triangles}`);
		assert.ok(jungle.drawCalls < 180, `jungle draw-call budget: ${jungle.drawCalls}`);
		await page.evaluate(() => window.set3DEnvironmentBiome('city'));
		await page.waitForFunction(() => window.state.world3D.getStats().buildings > 80
			&& window.state.world3D.getStats().streaming.pending === 0, null, { timeout: 60000 });
		const city = await page.evaluate(() => window.state.world3D.getStats());
		assert.ok(city.roads > 20);
		assert.ok(city.triangles < 500000, `city triangle budget: ${city.triangles}`);
		await page.evaluate(() => window.set3DEnvironmentSnowCover('deep'));
		await page.waitForFunction(() => window.state.world3D.getStats().snowDepth === 1);
		await page.evaluate(() => window.set3DEnvironmentSnowCover('off'));
		await page.waitForFunction(() => window.state.world3D.getStats().snowDepth === 0);
		const baselineP95 = await page.evaluate(() => new Promise(resolve => {
			const samples = [];
			const start = performance.now();
			let previous = 0;
			function sample(time) {
				if (previous) samples.push(time - previous);
				previous = time;
				if (time - start < 3500) requestAnimationFrame(sample);
				else {
					samples.sort((a, b) => a - b);
					resolve(samples[Math.floor(samples.length * 0.95)]);
				}
			}
			requestAnimationFrame(sample);
		}));
		await page.evaluate(() => {
			window.state.currentDisplaySpeed = 1240;
			window.state.world3D.resetStreamingStats();
			window.__motionStarted = performance.now();
			window.__motionFrames = [];
			window.__motionPrevious = 0;
			function advance(time) {
				const elapsed = time - window.__motionStarted;
				if (window.__motionPrevious) window.__motionFrames.push(time - window.__motionPrevious);
				window.__motionPrevious = time;
				window.state.progress = 0.08 + elapsed / 1000 * (1240 / 3.6) / 65491;
				if (elapsed < 16000) requestAnimationFrame(advance);
			}
			requestAnimationFrame(advance);
		});
		await page.waitForFunction(() => window.state.world3D.getStats().motionBlur === 1
			&& window.state.world3D.getStats().highSpeedDetail, null, { timeout: 15000 });
		await page.waitForTimeout(16500);
		const moving = await page.evaluate(() => {
			const samples = window.__motionFrames.slice(30).sort((a, b) => a - b);
			return { ...window.state.world3D.getStats(), p95: samples[Math.floor(samples.length * 0.95)], callbacks: samples.length };
		});
		console.log('Streaming diagnostics:', JSON.stringify({ viewport, cityTriangles: city.triangles, movingTriangles: moving.triangles,
			baselineP95, p95: moving.p95, frames: moving.callbacks, streaming: moving.streaming }));
		assert.ok(moving.streaming.completed > city.streaming.completed + 5, 'multiple stream boundaries are exercised');
		assert.ok(moving.streaming.maxSliceMs < 50, `bounded generation slices: ${moving.streaming.maxSliceMs.toFixed(1)}ms`);
		// SwiftShader is fill-rate bound even while stopped; compare against this same device's baseline.
		assert.ok(moving.p95 <= Math.max(100, baselineP95 * 1.5),
			`streaming p95 ${moving.p95.toFixed(1)}ms versus static baseline ${baselineP95.toFixed(1)}ms`);
		assert.ok(moving.triangles < city.triangles, 'extreme-speed LOD reduces rendered geometry');
		assert.ok(moving.pixelRatio <= 0.85, 'extreme speeds reduce the pixel budget');
		assert.ok(moving.sceneryCachedCells <= 40, 'scenery caching remains local rather than route-sized');
		assert.ok(moving.geometries < 350, `streamed geometry resources stay bounded: ${moving.geometries}`);
		assert.equal(moving.groundCover, 0);
		await page.evaluate(() => {
			window.state.currentDisplaySpeed = 0;
			window.state.world3D.setMode('cab');
		});
		await page.waitForFunction(() => !window.state.world3D.getStats().highSpeedDetail);
		await page.evaluate(() => window.set3DEnvironmentHud(false));
		assert.equal(await page.evaluate(() => window.state.world3D.getStats().cabDisplays), false);
		await page.evaluate(() => window.set3DEnvironmentHud(true));
		if (viewport.width === 1280) {
			const lng = await page.evaluate(() => 78 + 0.6 * window.state.progress);
			const collection = { type: 'FeatureCollection', features: [
				{ type: 'Feature', properties: { natural: 'water' }, geometry: { type: 'Polygon',
					coordinates: [[[lng, 11.0003], [lng + 0.001, 11.0003], [lng + 0.001, 11.001], [lng, 11.001], [lng, 11.0003]]] } },
				{ type: 'Feature', properties: { highway: 'secondary' }, geometry: { type: 'LineString',
					coordinates: [[lng, 11.0005], [lng + 0.001, 11.0005]] } }
			] };
			await page.locator('#world3dDataFile').setInputFiles({
				name: 'mapped.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(collection))
			});
			await page.waitForFunction(() => window.state.world3D.getStats().mappedFeatures > 0
				&& window.state.world3D.getStats().mappedRoads > 0 && window.state.world3D.getStats().streaming.pending === 0,
			null, { timeout: 60000 });
			await page.evaluate(() => {
				const blur = document.getElementById('world3dMotionBlur');
				blur.value = 'off';
				blur.dispatchEvent(new Event('change'));
				window.state.currentDisplaySpeed = 1240;
			});
			await page.waitForFunction(() => window.state.world3D.getStats().motionBlur === 0);
			// Validate the no-extra-target motion shader on the existing grading pass.
			await page.evaluate(() => { window.state.graphicsQuality = 'balanced'; window.state.world3dEnvironment.motionBlur = 'normal'; });
			await page.waitForFunction(() => window.state.world3D.getStats().postProcessing, null, { timeout: 60000 });
			await page.waitForTimeout(1000);
		}
		assert.deepEqual(errors, [], 'no uncaught gameplay or shader errors');
		console.log(JSON.stringify({ viewport, jungleTrees: jungle.trees, jungleTriangles: jungle.triangles,
			cityBuildings: city.buildings, cityTriangles: city.triangles, speedTriangles: moving.triangles,
			streamSliceMs: moving.streaming.maxSliceMs, frameP95Ms: moving.p95, completed: moving.streaming.completed }));
		await page.close();
	}
	const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
	const queries = [];
	const elevationQueries = [];
	const errors = [];
	const consoleErrors = [];
	page.on('pageerror', error => errors.push(error.message));
	page.on('console', message => {
		if (message.type() === 'error') consoleErrors.push(message.text());
		if (message.type() === 'error' && /THREE|WebGL|shader/i.test(message.text())) errors.push(message.text());
	});
	await page.route('**/*', route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.origin === new URL(baseURL).origin) return route.continue();
		if (url.hostname === 'overpass-api.de') {
			const query = new URLSearchParams(request.postData()).get('data');
			const match = query.match(/around:350,([-\d.]+),([-\d.]+)/);
			queries.push(query);
			const startLng = Number(match[2]);
			const lat = Number(match[1]) + 0.0007, lng = startLng + (startLng < 78.001 ? 0.005 : 0.009);
			const ring = [[lng, lat], [lng + 0.0002, lat], [lng + 0.0002, lat + 0.0002], [lng, lat + 0.0002], [lng, lat]];
			const wood = [[lng, lat + 0.0012], [lng + 0.003, lat + 0.0012], [lng + 0.003, lat + 0.003],
				[lng, lat + 0.003], [lng, lat + 0.0012]];
			const geometry = points => points.map(([lon, latitude]) => ({ lon, lat: latitude }));
			return route.fulfill({ json: { elements: [
				{ type: 'way', id: 1, tags: { building: 'yes' }, geometry: geometry(ring) },
				{ type: 'way', id: 2, tags: { highway: 'secondary' }, geometry: geometry([[lng, lat], [lng + 0.001, lat]]) },
				{ type: 'way', id: 3, tags: { waterway: 'stream' }, geometry: geometry([[lng, lat + 0.0005], [lng + 0.001, lat + 0.0005]]) },
				{ type: 'way', id: 4, tags: { natural: 'wood', leaf_type: 'needleleaved' }, geometry: geometry(wood) }
			] } });
		}
		if (url.hostname === 'api.open-meteo.com') {
			const longitudes = url.searchParams.get('longitude').split(',').map(Number);
			elevationQueries.push(longitudes[40]);
			return route.fulfill({ json: { elevation: longitudes.map(lng => 180 + (lng - 78) * 1110) } });
		}
		return route.abort();
	});
	await page.addInitScript(() => localStorage.setItem('voiceAnnouncements', 'false'));
	await page.goto(baseURL, { waitUntil: 'load' });
	await page.evaluate(async () => {
		const elevation = document.getElementById('world3dRealElevation');
		elevation.checked = true;
		elevation.dispatchEvent(new Event('change'));
		window.state.route = [0, 0.1].map((offset, index) => ({
			latlng: { lat: 11, lng: 78 + offset }, placeName: 'AB'[index], type: 'stop'
		}));
		window.state.currentRouteType = 'rail';
		window.state.index = 0;
		window.state.progress = 0;
		window.state.graphicsQuality = 'performance';
		await window.toggle3DMode();
	});
	try {
		await page.waitForFunction(() => {
			const stats = window.state.world3D?.getStats();
			if (!window.state.is3DMode) throw new Error('3D world stopped during geography loading');
			return stats?.mappedElevation && stats.mappedFeatures > 0 && stats.mappedRoads > 0 && stats.mappedWaterways > 0 && stats.trees > 0
				&& stats.streaming.pending === 0;
		}, null, { timeout: 60000 });
	} catch (error) {
		console.error('Geography diagnostics:', JSON.stringify({ queries: queries.length, errors, consoleErrors,
			stats: await page.evaluate(() => window.state.world3D?.getStats()) }));
		throw error;
	}
	await page.waitForFunction(() => window.state.world3D.getGeographyWindow().hasAheadElevation,
		null, { timeout: 30000 });
	assert.equal(await page.evaluate(() => {
		const window = globalThis.state.world3D.getGeographyWindow();
		return window.aheadDistance - window.distance;
	}), 5000, 'elevation look-ahead follows 5 km of the route');
	assert.ok(elevationQueries.length >= 2, 'the current and ahead elevation grids load before moving');
	assert.ok(elevationQueries[1] - elevationQueries[0] > 0.04 &&
		elevationQueries[1] - elevationQueries[0] < 0.055, 'the next grid is centered about 5 km ahead');
	await page.evaluate(() => { window.state.progress = 0.1; });
	await page.waitForFunction(() => {
		const stats = window.state.world3D.getStats();
		return stats.terrainCell === 1 && stats.trackHeight > 155 && window.state.currentTrackGrade > 0.5;
	}, null, { timeout: 30000 });
	assert.equal(await page.evaluate(() => window.state.world3D.getGeographyWindow().hasAheadElevation), true,
		'elevation stays loaded ahead after crossing a 1 km boundary');
	await page.evaluate(() => { window.state.progress = 0.6; });
	await page.waitForFunction(() => window.state.world3D.getStats().distance > 6000, null, { timeout: 30000 });
	await page.waitForTimeout(14000);
	assert.ok(queries.length >= 2 && queries[0] !== queries[queries.length - 1], 'map data follows the moving train');
	await page.waitForFunction(() => {
		const stats = window.state.world3D.getStats();
		return stats.mappedCoverageStart > 4000 && stats.mappedFeatures > 0 && stats.mappedRoads > 0 && stats.trees > 0
			&& stats.mappedWaterways > 0 && stats.streaming.pending === 0
			&& window.state.world3D.getGeographyWindow().hasAheadElevation;
	}, null, { timeout: 60000 });
	await page.evaluate(() => { window.state.progress = 0.99; });
	await page.waitForFunction(() => {
		const window = globalThis.state.world3D.getGeographyWindow();
		return window.aheadDistance - window.distance < 5000 &&
			Math.abs(window.elevationAhead.lng - 78.1) < 0.00001;
	}, null, { timeout: 15000 });
	await page.evaluate(() => {
		const elevation = document.getElementById('world3dRealElevation');
		elevation.checked = false;
		elevation.dispatchEvent(new Event('change'));
	});
	await page.waitForFunction(() => !window.state.world3D.getStats().mappedElevation, null, { timeout: 15000 });
	assert.deepEqual(errors, [], 'mapped geography produces no gameplay or shader errors');
	console.log('Moving map corridor, mapped waterways, elevation opt-in and fallback passed');
	await page.close();
} finally {
	await browser.close();
}
