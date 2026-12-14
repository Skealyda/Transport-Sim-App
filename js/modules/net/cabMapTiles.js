import XYZ from 'ol/source/XYZ.js';

export function createCabMapSource(layer) {
	const service = layer === 'light' ? 'World_Light_Gray_Base' : 'World_Dark_Gray_Base';
	return new XYZ({
		url: `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${service}/MapServer/tile/{z}/{y}/{x}`,
		maxZoom: 16,
		attributions: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS User Community'
	});
}
