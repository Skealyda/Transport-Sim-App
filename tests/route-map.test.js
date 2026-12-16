import { afterEach, describe, expect, it, vi } from 'vitest';
import Feature from 'ol/Feature.js';
import Collection from 'ol/Collection.js';
import * as geom from 'ol/geom.js';
import * as proj from 'ol/proj.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import * as style from 'ol/style.js';
import state from '../js/modules/state.js';
import { drawRoute, fetchRoadRoute, toggleModifyOnMap } from '../js/modules/routeManager.js';

vi.mock('../js/modules/hud.js', () => ({ updateRouteInfo: vi.fn() }));
vi.mock('../js/modules/careerMode.js', () => ({
	createStationPlatforms: vi.fn(),
	removeStationPlatforms: vi.fn()
}));

const original = { ...state };
afterEach(() => {
	Object.assign(state, original);
	vi.unstubAllGlobals();
});

function setup(type, route) {
	const source = new VectorSource();
	Object.assign(state, {
		route, vectorSource: source, vectorLayer: { getSource: () => source },
		map: null, currentRouteType: type, trainCoaches: [], trainCouplings: [],
		roadRouteGeometryKey: null, careerMode: false
	});
	vi.stubGlobal('ol', { Feature, geom, proj, style });
	vi.stubGlobal('window', { currentRouteType: type });
	vi.stubGlobal('document', { getElementById: () => null });
	return source;
}

describe('2D route rendering', () => {
	it.each(['rail', 'hyperloop'])('keeps %s markers at their route points and distinguishes their types', type => {
		const route = [
			{ latlng: { lat: 0, lng: 0 }, placeName: 'Start', type: 'stop' },
			{ latlng: { lat: 0.01, lng: 0.01 }, placeName: 'Station', type: 'stop' },
			{ latlng: { lat: 0.02, lng: 0.01 }, placeName: 'Pass', type: 'waypoint' },
			{ latlng: { lat: 0.03, lng: 0.01 }, placeName: '', type: 'dummy' },
			{ latlng: { lat: 0.04, lng: 0.02 }, placeName: 'Start', type: 'stop' }
		];
		const source = setup(type, route);
		drawRoute();
		const markers = source.getFeatures().filter(feature => Number.isInteger(feature.get('routePointIndex')));
		expect(markers).toHaveLength(route.length);
		for (const marker of markers) {
			const point = route[marker.get('routePointIndex')];
			expect(marker.getGeometry().getCoordinates()).toEqual(proj.fromLonLat([point.latlng.lng, point.latlng.lat]));
		}
		const waypoint = markers.find(marker => marker.get('routePointIndex') === 2);
		expect(waypoint.getStyle().getImage()).toBeInstanceOf(style.Circle);
		expect(markers.find(marker => marker.get('routePointIndex') === 3).getStyle().getText()).toBeNull();
		for (let i = 1; i < route.length - 1; i++) {
			const point = state.smoothRoute.find(p => p.originalIndex === i);
			expect(point.lat).toBeCloseTo(route[i].latlng.lat, 10);
			expect(point.lng).toBeCloseTo(route[i].latlng.lng, 10);
		}
	});

	it('does not reuse road geometry after route points change', async () => {
		const route = [0, 0.001, 0.002].map(lng => ({ latlng: { lat: 0, lng }, type: 'stop' }));
		const source = setup('road', route);
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ routes: [{ geometry: { coordinates: [[0, 0], [0.001, 0.0005], [0.002, 0]] }, legs: [] }] })
		}));
		state.route = await fetchRoadRoute(route);
		drawRoute();
		let line = source.getFeatures().find(feature => feature.getGeometry() instanceof geom.LineString);
		expect(line.getGeometry().getCoordinates()).toHaveLength(3);
		state.route.pop();
		drawRoute();
		line = source.getFeatures().find(feature => feature.getGeometry() instanceof geom.LineString);
		expect(line.getGeometry().getLastCoordinate()).toEqual(proj.fromLonLat([0.001, 0.0005]));
	});

	it('shows only the editable preview and restores the previous layer visibility', () => {
		const route = [0, 0.001].map(lng => ({ latlng: { lat: 0, lng }, type: 'stop' }));
		const source = setup('rail', route);
		const layer = new VectorLayer({ source });
		state.vectorLayer = layer;
		state.map = {
			addLayer: vi.fn(), removeLayer: vi.fn(), addInteraction: vi.fn(), removeInteraction: vi.fn(),
			on: vi.fn(() => ({})), getView: () => ({ fit: vi.fn() })
		};
		window.editingRouteData = { points: route };
		ol.Collection = Collection;
		ol.source = { Vector: VectorSource };
		ol.layer = { Vector: VectorLayer };
		ol.interaction = { Modify: class { on() {} } };
		ol.Observable = { unByKey: vi.fn() };

		toggleModifyOnMap();
		expect(state.mapRouteEditing).toBe(true);
		expect(layer.getVisible()).toBe(false);
		toggleModifyOnMap();
		expect(state.mapRouteEditing).toBe(false);
		expect(layer.getVisible()).toBe(true);

		layer.setVisible(false);
		toggleModifyOnMap();
		toggleModifyOnMap();
		expect(layer.getVisible()).toBe(false);
	});
});
