import XYZ from 'ol/source/XYZ.js';
import { esriAttributions } from '../mapAttribution.js';

export function createCabMapSource(layer) {
	const service = layer === 'light' ? 'Canvas/World_Light_Gray_Base' : 'Canvas/World_Dark_Gray_Base';
	return new XYZ({
		url: `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`,
		maxZoom: 16,
		attributions: esriAttributions(service)
	});
}
