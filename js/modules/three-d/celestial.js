const DEG = Math.PI / 180;
const OBLIQUITY = 23.4397 * DEG;

function daysSinceJ2000(date) {
	return date.getTime() / 86400000 - 10957.5;
}

function siderealRadians(days, lng) {
	return (280.16 + 360.9856235 * days + lng) * DEG;
}

function horizontal(rightAscension, declination, days, lat, lng) {
	const hourAngle = siderealRadians(days, lng) - rightAscension;
	const phi = lat * DEG;
	const up = Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle);
	const east = -Math.cos(declination) * Math.sin(hourAngle);
	const north = Math.cos(phi) * Math.sin(declination) - Math.sin(phi) * Math.cos(declination) * Math.cos(hourAngle);
	return { east, north, up };
}

// Low-precision lunar position (about 1° accuracy), enough to place the moon disc and moonlight.
export function lunarDirection(date, lat, lng) {
	const days = daysSinceJ2000(date);
	const meanLongitude = (218.316 + 13.176396 * days) * DEG;
	const meanAnomaly = (134.963 + 13.064993 * days) * DEG;
	const meanDistance = (93.272 + 13.22935 * days) * DEG;
	const longitude = meanLongitude + 6.289 * DEG * Math.sin(meanAnomaly);
	const latitude = 5.128 * DEG * Math.sin(meanDistance);
	const rightAscension = Math.atan2(
		Math.sin(longitude) * Math.cos(OBLIQUITY) - Math.tan(latitude) * Math.sin(OBLIQUITY),
		Math.cos(longitude)
	);
	const declination = Math.asin(Math.sin(latitude) * Math.cos(OBLIQUITY) + Math.cos(latitude) * Math.sin(OBLIQUITY) * Math.sin(longitude));
	return horizontal(rightAscension, declination, days, lat, lng);
}

// Lit fraction of the disc from the sun-moon angle as seen from the observer.
export function moonIllumination(sun, moon) {
	const dot = sun.east * moon.east + sun.north * moon.north + sun.up * moon.up;
	return Math.max(0, Math.min(1, (1 - dot) / 2));
}

// Column-major 3x3 that rotates equatorial unit vectors into scene axes (x east, y up, z south).
export function celestialToScene(date, lat, lng) {
	const sidereal = siderealRadians(daysSinceJ2000(date), lng);
	const phi = lat * DEG;
	const sinL = Math.sin(sidereal), cosL = Math.cos(sidereal);
	const sinP = Math.sin(phi), cosP = Math.cos(phi);
	const enu = [
		[-sinL, -sinP * cosL, cosP * cosL],
		[cosL, -sinP * sinL, cosP * sinL],
		[0, cosP, sinP]
	];
	return enu.flatMap(([east, north, up]) => [east, up, -north]);
}
