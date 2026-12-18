import Map from 'ol/Map.js';
import View from 'ol/View.js';
import Feature from 'ol/Feature.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import LineString from 'ol/geom/LineString.js';
import Point from 'ol/geom/Point.js';
import { Style, Stroke, Fill, RegularShape } from 'ol/style.js';
import Attribution from 'ol/control/Attribution.js';
import { fromLonLat } from 'ol/proj.js';
import { unByKey } from 'ol/Observable.js';
import { sampleRoutePosition } from '../routePosition.js';
import { calculateRotationAngle } from '../utils.js';
import { normalizeCabMiniMapSettings } from './cabAppearance.js';
import { createCabMapSource } from '../net/cabMapTiles.js';

export function createCabMiniMap(target, state) {
	const base = new TileLayer();
	const routeFeature = new Feature();
	routeFeature.setStyle(new Style({ stroke: new Stroke({ color: '#78ddd3', width: 3 }) }));
	const arrow = new RegularShape({ points: 3, radius: 8, fill: new Fill({ color: '#ffd166' }), stroke: new Stroke({ color: '#112530', width: 2 }), rotateWithView: false });
	const vehicle = new Feature(new Point([0, 0]));
	vehicle.setStyle(new Style({ image: arrow, zIndex: 2 }));
	const source = new VectorSource({ features: [routeFeature, vehicle] });
	const routeLayer = new VectorLayer({ source });
	const credits = document.getElementById('world3dMiniMapAttribution');
	const map = new Map({
		target, pixelRatio: 1, interactions: [], controls: [
			new Attribution({ target: credits, collapsible: false })
		],
		layers: [base, routeLayer],
		view: new View({ center: [0, 0], zoom: 15, minZoom: 10, maxZoom: 18, rotation: 0, constrainRotation: false })
	});
	const notice = document.getElementById('world3dMiniMapStatus');
	const compassNeedle = document.getElementById('world3dMiniMapCompassNeedle');
	let baseSource = null, tileError = null, route = null, smooth = null, lastCenter = null;
	const ownedSources = new globalThis.Map();
	let settings = normalizeCabMiniMapSettings(state.world3dEnvironment);
	let heading = 0;
	return {
		update() {
			settings = normalizeCabMiniMapSettings(state.world3dEnvironment);
			if (settings.miniMapLayer !== 'current' && !ownedSources.has(settings.miniMapLayer)) {
				ownedSources.set(settings.miniMapLayer, createCabMapSource(settings.miniMapLayer));
			}
			const configuredLayer = state.baseMapLayer;
			const nextSource = settings.miniMapLayer === 'current'
				? configuredLayer?.getSource?.() || configuredLayer?.getLayers?.().item(0)?.getSource?.() || null
				: ownedSources.get(settings.miniMapLayer);
			if (nextSource !== baseSource) {
				if (tileError) unByKey(tileError);
				baseSource = nextSource;
				base.setSource(baseSource);
				if (notice) { notice.textContent = ''; notice.hidden = true; }
				tileError = baseSource?.on('tileloaderror', () => {
					if (notice) { notice.textContent = 'Map tiles unavailable; saved route shown'; notice.hidden = false; }
				});
				if (!baseSource && notice) { notice.textContent = 'Selected map layer unavailable; saved route shown'; notice.hidden = false; }
			}
			if (map.getView().getZoom() !== settings.miniMapZoom) map.getView().setZoom(settings.miniMapZoom);
			const nextSmooth = state.manualControlState?.isManualMode && !state.manualUsesSmoothRoute ? null : state.smoothRoute;
			if (route !== state.route || smooth !== nextSmooth) {
				route = state.route;
				smooth = nextSmooth;
				const points = smooth?.length >= 3 ? smooth : route.map(point => point.latlng || point);
				routeFeature.setGeometry(new LineString(points.map(point => fromLonLat([point.lng, point.lat]))));
			}
			const index = Math.max(0, Math.min(state.index, route.length - 2));
			const position = sampleRoutePosition(route, smooth, index, state.index >= route.length - 1 ? 1 : state.progress);
			const center = fromLonLat([position.lng, position.lat]);
			const from = position.smoothIndex !== null ? smooth[Math.max(0, position.smoothIndex - 1)] : route[index].latlng || route[index];
			const to = position.smoothIndex !== null ? smooth[position.smoothIndex] : route[index + 1].latlng || route[index + 1];
			if (from.lat !== to.lat || from.lng !== to.lng) heading = calculateRotationAngle(from, to) * Math.PI / 180;
			if (!lastCenter || Math.hypot(center[0] - lastCenter[0], center[1] - lastCenter[1]) >= 1) {
				lastCenter = center;
				vehicle.getGeometry().setCoordinates(center);
				map.getView().setCenter(center);
			}
			const northUp = settings.miniMapOrientation === 'north-up';
			const rotation = northUp ? 0 : -heading;
			map.getView().setRotation(rotation);
			arrow.setRotation(northUp ? heading : 0);
			if (compassNeedle) compassNeedle.style.transform = `rotate(${rotation}rad)`;
			vehicle.changed();
		},
		setVisible(visible) {
			credits.hidden = !visible;
			if (!!map.getTarget() === visible) return;
			map.setTarget(visible ? target : undefined);
			if (visible) map.updateSize();
		},
		getStats: () => ({ rotation: map.getView().getRotation(), heading, arrowRotation: arrow.getRotation(), center: map.getView().getCenter(), visible: !!map.getTarget(), zoom: map.getView().getZoom(), layer: settings.miniMapLayer, sourceUrls: baseSource?.getUrls?.() || [] }),
		dispose() {
			credits.hidden = true;
			if (tileError) unByKey(tileError);
			map.setTarget(undefined);
			map.getLayers().clear();
			base.setSource(null);
			base.dispose();
			routeLayer.dispose();
			source.dispose();
			map.dispose();
			ownedSources.forEach(source => source.dispose());
		}
	};
}
