// Distances in metres; all public speeds in km/h.
export function buildDriverProfile(route, segmentKm, peaks, decelG) {
	const positions = [0];
	const stops = [];
	for (let i = 0; i < route.length; i++) {
		if ((route[i].type || 'stop') === 'stop') stops.push(i);
		if (i + 1 < route.length) positions.push(positions[i] + segmentKm(i) * 1000);
	}
	const decel = decelG * 9.81;
	const exits = [];
	let limit = Infinity;
	for (let i = positions.length - 2; i >= 0; i--) {
		exits[i] = limit;
		const length = positions[i + 1] - positions[i];
		if (length > 0) limit = Math.min(peaks[i] / 3.6, Math.sqrt(limit ** 2 + 2 * decel * length));
	}
	return { positions, stops, peaks, exits, decel, next: 0, position: 0, lap: 0, stopLap: 0 };
}

export function setTrainDemand(control, value) {
	control.demand = Math.max(-100, Math.min(100, value));
	control.cruiseSpeed = control.cruiseEnabled && !control.demand && control.currentSpeed > 0
		? control.currentSpeed : null;
	control.acceleration = Math.max(0, control.demand);
	control.brakeLevel = Math.max(0, -control.demand);
	control.isBraking = control.brakeLevel > 0;
}

// Include the distance travelled during this tick in the braking envelope:
// vNext^2 <= exit^2 + 2a * (distance - (v + vNext) * dt / 2).
function approachLimit(distance, exit, speed, decel, dt) {
	const halfStep = decel * dt / 2;
	return Math.max(0, Math.sqrt(Math.max(0, exit ** 2 + 2 * decel * distance
		- 2 * halfStep * speed + halfStep ** 2)) - halfStep);
}

export function trainStep(control, dt, { accel, decel, drag, emergency, locked, assist }) {
	const speed = control.currentSpeed / 3.6;
	const demand = control.demand / 100;
	let limit = control.maxSpeed / 3.6;
	let reason = '';
	if (assist) {
		const { segment, exit, remaining, curve, stop } = assist;
		limit = Math.min(limit, segment / 3.6, approachLimit(remaining, exit, speed, decel, dt));
		reason = 'Limit';
		if (curve / 3.6 < limit) {
			limit = curve / 3.6;
			reason = 'Curve';
		}
		const approach = approachLimit(stop, 0, speed, decel, dt);
		if (approach < limit) {
			limit = approach;
			reason = 'Station braking';
		}
	}
	let next = demand > 0 ? speed + demand * accel * dt
		: demand < 0 ? speed - Math.min(9.81, -demand * decel + drag) * dt
		: control.cruiseSpeed !== null ? Math.min(speed, control.cruiseSpeed / 3.6) : speed - drag * dt;
	let assistance = next > limit ? reason : '';
	next = Math.max(0, Math.min(next, Math.max(limit, speed - decel * dt)));
	if (emergency) {
		next = Math.max(0, speed - Math.min(9.81, Math.max(accel, decel) * 1.2 + drag) * dt);
		assistance = 'Emergency stop';
	} else if (locked) {
		next = 0;
		assistance = locked;
	}
	const distance = (next + speed) * dt / 2;
	if (assist && distance >= assist.stop - 0.001) next = 0;
	const acceleration = (next - speed) / dt;
	return {
		speed: Math.min(control.maxSpeed, next * 3.6), distance: Math.min(distance, assist?.stop ?? Infinity),
		limit: emergency || locked ? 0 : Math.min(control.maxSpeed, limit * 3.6), assistance,
		power: Math.min(100, Math.max(0, acceleration / accel * 100)),
		brake: emergency ? 100 : Math.min(100, Math.max(0, (-acceleration - (demand < 0 ? drag : 0)) / decel * 100)) *
			(demand < 0 || assistance ? 1 : 0),
		powered: next > speed || (next > 0 && next === speed && (demand > 0 || control.cruiseSpeed !== null))
	};
}
