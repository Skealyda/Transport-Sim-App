import { afterEach, describe, expect, it, vi } from 'vitest';
import state from '../js/modules/state.js';
import { createStationPlatforms, removeStationPlatforms } from '../js/modules/careerMode.js';
import { startPassengerTraffic, stopPassengerTraffic, processPassengerArrival } from '../js/modules/passengerTraffic.js';
import { trainIconLayout } from '../js/modules/railPlatform.js';
import View from 'ol/View.js';
import * as style from 'ol/style.js';
import Point from 'ol/geom/Point.js';

class LineString {
	constructor(coordinates) { this.coordinates = coordinates; }
	setCoordinates(coordinates) { this.coordinates = coordinates; }
}

class Feature {
	constructor({ geometry }) { this.geometry = geometry; this.values = {}; }
	get(key) { return this.values[key]; }
	set(key, value) { this.values[key] = value; }
	getGeometry() { return this.geometry; }
	setStyle(style) { this.style = style; }
}

describe('2D rail station platforms', () => {
	const original = {};
	let features;

	afterEach(() => {
		stopPassengerTraffic();
		removeStationPlatforms();
		Object.assign(state, original);
		vi.unstubAllGlobals();
	});

	it('creates full platforms at route endpoints and skips waypoints and dummy points', () => {
		for (const key of ['route', 'smoothRoute', 'vectorSource', 'currentRouteType', 'world3D', 'trainCoaches', 'map']) original[key] = state[key];
		features = [];
		state.route = [
			{ latlng: { lat: 0, lng: 0 }, placeName: 'Start', type: 'stop' },
			{ latlng: { lat: 0, lng: 1 }, placeName: 'Pass', type: 'waypoint' },
			{ latlng: { lat: 0, lng: 2 }, placeName: 'Middle', type: 'stop' },
			{ latlng: { lat: 0, lng: 3 }, placeName: '', type: 'dummy' },
			{ latlng: { lat: 0, lng: 4 }, placeName: 'Start', type: 'stop' }
		];
		state.smoothRoute = [];
		state.currentRouteType = 'rail';
		state.map = null;
		state.trainCoaches = Array.from({ length: 10 }, () => ({}));
		state.vectorSource = {
			addFeature: feature => features.push(feature),
			hasFeature: feature => features.includes(feature),
			removeFeature: feature => { features = features.filter(candidate => candidate !== feature); }
		};
		vi.stubGlobal('ol', {
			Feature,
			geom: { LineString },
			proj: { fromLonLat: ([lng, lat]) => [lng * 1000, lat * 1000] }
		});

		createStationPlatforms();

		expect(features).toHaveLength(3);
		expect(features.map(feature => feature.get('careerPlatformIdx'))).toEqual([0, 2, 4]);
		const { lengths, offsets } = trainIconLayout(10, null, 1, false);
		for (const [feature, stopX] of [[features[0], 0], [features[2], 4000]]) {
			expect(feature.get('stationPath').coords[0][0]).toBeLessThan(stopX - offsets.at(-1) - lengths.at(-1) / 2);
			expect(feature.get('stationPath').coords.at(-1)[0]).toBeGreaterThan(stopX + lengths[0] / 2);
		}
		const middle = features[1].get('stationPath');
		expect(middle.coords[0][0]).toBeLessThan(2000);
		expect(middle.coords.at(-1)[0]).toBeGreaterThan(2000);
		expect(features[1].style(features[1], 1000)).toBeNull();
	});

	it('refreshes the 2D crowd and forwards the actual stop flow to 3D', () => {
		for (const key of ['route', 'smoothRoute', 'vectorSource', 'currentRouteType', 'world3D']) original[key] = state[key];
		features = [];
		state.route = [
			{ latlng: { lat: 0, lng: 0 }, placeName: 'Start', type: 'stop' },
			{ latlng: { lat: 0, lng: 1 }, placeName: 'Finish', type: 'stop' }
		];
		state.smoothRoute = [];
		state.currentRouteType = 'rail';
		state.vectorSource = {
			addFeature: feature => features.push(feature),
			hasFeature: feature => features.includes(feature),
			removeFeature: feature => { features = features.filter(candidate => candidate !== feature); }
		};
		const animatePassengerFlow = vi.fn();
		state.world3D = { animatePassengerFlow };
		vi.stubGlobal('ol', {
			Feature,
			geom: { LineString },
			proj: { fromLonLat: ([lng, lat]) => [lng, lat] }
		});
		startPassengerTraffic(state.route);
		createStationPlatforms();
		const waitingBeforeArrival = features[0].get('crowdDots').length;

		const flow = processPassengerArrival(0);

		expect(flow.boarded).toBe(waitingBeforeArrival);
		expect(features[0].get('crowdDots')).toHaveLength(0);
		expect(animatePassengerFlow).toHaveBeenCalledWith({ stopIndex: 0, ...flow });
	});

	it('hides overview platforms only in preview and preserves train-sized platforms in gameplay', () => {
		for (const key of ['route', 'smoothRoute', 'vectorSource', 'currentRouteType', 'trainCoaches', 'map', 'vehicleSizeMultiplier', 'stationSizeMultiplier', 'stationSimulationActive']) original[key] = state[key];
		features = [];
		const view = new View({ center: [100000, 0], zoom: 14 });
		state.route = [0, 1, 2].map((lng, i) => ({
			latlng: { lat: 0, lng }, placeName: `Station ${i}`, type: 'stop'
		}));
		state.smoothRoute = [];
		state.currentRouteType = 'rail';
		state.trainCoaches = Array.from({ length: 10 }, () => ({}));
		state.vehicleSizeMultiplier = 1;
		state.stationSizeMultiplier = 1.2;
		state.stationSimulationActive = false;
		state.map = { getView: () => view };
		state.vectorSource = {
			addFeature: feature => features.push(feature),
			hasFeature: feature => features.includes(feature),
			removeFeature: feature => { features = features.filter(candidate => candidate !== feature); }
		};
		vi.stubGlobal('ol', {
			Feature, style,
			geom: { LineString, Point },
			proj: { fromLonLat: ([lng, lat]) => [lng * 100000, lat * 100000] }
		});

		createStationPlatforms();
		const middle = features[1];
		for (const zoom of [13, 14, 15]) {
			view.setZoom(zoom);
			expect(middle.style(middle, view.getResolution())).toBeNull();
		}
		view.setZoom(14);
		state.stationSimulationActive = true;
		expect(middle.style(middle, view.getResolution())).not.toBeNull();
		for (const zoom of [14, 16, 19]) {
			view.setZoom(zoom);
			middle.style(middle, view.getResolution());
			const path = middle.get('stationPath');
			const { lengths, offsets } = trainIconLayout(10, view, 1, false);
			expect(path.coords[0][0]).toBeLessThan(100000 - offsets.at(-1) - lengths.at(-1) / 2);
			expect(path.coords.at(-1)[0]).toBeGreaterThan(100000 + lengths[0] / 2);
		}
		state.stationSimulationActive = false;
		view.setZoom(16);
		expect(middle.style(middle, view.getResolution())).not.toBeNull();
		view.setZoom(14);
		expect(middle.style(middle, view.getResolution())).toBeNull();
	});
});
