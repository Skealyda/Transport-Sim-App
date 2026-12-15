export const OSM_ATTRIBUTION = '<a class="osm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap</a>';
export const THUNDERFOREST_ATTRIBUTION = [
    '<a href="https://www.thunderforest.com" target="_blank" rel="noopener">&copy; Thunderforest</a>',
    '<a class="osm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap contributors</a>'
];

const ESRI_BRANDING = '<span class="esri-branding">Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a></span>';
const CANVAS_SOURCES = 'Esri, HERE, Garmin, and the GIS User Community';
const ESRI_SOURCES = {
    'Canvas/World_Dark_Gray_Base': CANVAS_SOURCES,
    'Canvas/World_Dark_Gray_Reference': CANVAS_SOURCES,
    'Canvas/World_Light_Gray_Base': CANVAS_SOURCES,
    'Canvas/World_Light_Gray_Reference': CANVAS_SOURCES,
    'Reference/World_Boundaries_and_Places': CANVAS_SOURCES,
    World_Imagery: 'Esri, Vantor, Earthstar Geographics, and the GIS User Community',
    World_Street_Map: 'Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, and the GIS User Community',
    World_Topo_Map: 'Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community'
};

export function esriAttributions(service) {
    const sources = ESRI_SOURCES[service];
    if (!sources) throw new Error(`Missing attribution for Esri service ${service}`);
    const imagery = service === 'World_Imagery';
    const label = imagery ? 'Imagery sources' : 'Map sources';
    return [
        ESRI_BRANDING,
        ...(imagery ? [] : [OSM_ATTRIBUTION]),
        `<div class="esri-sources${imagery ? ' esri-imagery-sources' : ''}">
            <span class="esri-source-names">${label}: ${sources}</span>
            <details class="esri-source-details" name="map-sources">
                <summary>${label}</summary>
                <div>${sources}</div>
            </details>
        </div>`
    ];
}
