import { describe, expect, it } from 'vitest';
import { buildDriverProfile, setTrainDemand, trainStep } from '../js/modules/trainDriving.js';

const rates = { accel: 1, decel: 0.5, drag: 0.02 };
const driver = () => ({ currentSpeed: 0, maxSpeed: 120, cruiseEnabled: true, cruiseSpeed: null, demand: 0 });

describe('train driving', () => {
	it('holds the speed reached after braking, but coasts with cruise disabled', () => {
		const control = driver();
		setTrainDemand(control, 100);
		control.currentSpeed = trainStep(control, 10, rates).speed;
		setTrainDemand(control, 0);
		expect(trainStep(control, 10, rates).speed).toBe(36);
		setTrainDemand(control, -100);
		control.currentSpeed = trainStep(control, 10, rates).speed;
		setTrainDemand(control, 0);
		expect(trainStep(control, 10, rates).speed).toBe(18);
		control.cruiseEnabled = false;
		setTrainDemand(control, 0);
		const coast = trainStep(control, 10, rates);
		expect(coast.speed).toBeLessThan(18);
		expect(coast.powered).toBe(false);
		expect(coast.brake).toBe(0);
	});

	it('blocks traction at open doors and gives emergency priority over power', () => {
		const control = driver();
		setTrainDemand(control, 100);
		expect(trainStep(control, 1, { ...rates, locked: 'Doors open' }).distance).toBe(0);
		control.currentSpeed = 40;
		const emergency = trainStep(control, 1, { ...rates, emergency: true });
		expect(emergency.speed).toBeLessThan(40);
		expect(emergency.brake).toBe(100);
		expect(emergency.powered).toBe(false);
	});

	it.each([15, 30, 60, 120])('brakes across a waypoint to the platform at %i FPS with power held', fps => {
		const profile = buildDriverProfile([{}, { type: 'waypoint' }, {}], i => [0.8, 0.2][i], [95, 50], rates.decel / 9.81);
		const control = driver();
		setTrainDemand(control, 100);
		let metres = 0;
		for (let n = 0; n < 200 * fps; n++) {
			const i = metres >= 800 ? 1 : 0;
			const step = trainStep(control, 1 / fps, { ...rates, assist: {
				segment: profile.peaks[i], exit: profile.exits[i], remaining: profile.positions[i + 1] - metres,
				curve: Infinity, stop: profile.positions[profile.stops[1]] - metres
			} });
			if (i === 1 && step.speed > 50.01) throw new Error(`Exceeded segment limit at ${metres} m`);
			metres += step.distance;
			control.currentSpeed = step.speed;
			if (!step.speed) break;
		}
		expect(metres).toBeGreaterThan(999);
		expect(metres).toBeLessThanOrEqual(1000);
		expect(control.currentSpeed).toBe(0);
	});
});
