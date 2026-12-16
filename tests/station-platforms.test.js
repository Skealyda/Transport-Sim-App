import { afterEach, describe, expect, it, vi } from 'vitest';
import state from '../js/modules/state.js';
import { createStationPlatforms, removeStationPlatforms } from '../js/modules/careerMode.js';
import { startPassengerTraffic, stopPassengerTraffic, processPassengerArrival } from '../js/modules/passengerTraffic.js';
import { trainIconLayout } from '../js/modules/railPlatform.js';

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

	it('bounds platforms to the route and skips waypoints and dummy points', () => {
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
		expect(features[0].get('stationPath').coords[0][0]).toBe(0);
		expect(features[2].get('stationPath').coords.at(-1)[0]).toBe(4000);
		const middle = features[1].get('stationPath');
		expect(middle.coords[0][0]).toBeLessThan(2000 - offsets.at(-1) - lengths.at(-1) / 2);
		expect(middle.coords.at(-1)[0]).toBeGreaterThan(2000 + lengths[0] / 2);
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
});
