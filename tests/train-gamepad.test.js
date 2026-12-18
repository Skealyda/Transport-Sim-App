import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.resetModules();
});

async function setup(preferences) {
	const pad = {
		id: 'Test controller', index: 0, mapping: 'standard',
		axes: [0, 0], buttons: Array.from({ length: 8 }, () => ({ value: 0 }))
	};
	const getGamepads = vi.fn(() => [pad]);
	const classes = new Set();
	vi.stubGlobal('navigator', { getGamepads });
	vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(preferences) });
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal('document', Object.assign(new EventTarget(), {
		getElementById: () => null,
		body: { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } }
	}));
	const controls = { drive: vi.fn(), doors: vi.fn(), horn: vi.fn(), emergency: vi.fn(), toggleCruise: vi.fn() };
	const { initTrainGamepad, pollTrainGamepad, resetTrainGamepad, trainRumble, updateTrainDrivingRumble } = await import('../js/modules/trainGamepad.js');
	initTrainGamepad(controls);
	return {
		pad, controls, getGamepads, trainRumble, resetTrainGamepad, updateTrainDrivingRumble,
		active: () => classes.has('train-gamepad-active'),
		poll: (enabled = true) => pollTrainGamepad(enabled)
	};
}

it('ignores drift and idle samples, scales triggers and gives braking priority', async () => {
	const { pad, poll, controls, getGamepads } = await setup();
	pad.buttons[7].value = 0.08;
	poll();
	poll();
	expect(controls.drive).not.toHaveBeenCalled();
	pad.buttons[7].value = 0.55;
	poll();
	pad.buttons[6].value = 1;
	poll();
	pad.buttons[7].value = pad.buttons[6].value = 0;
	poll();
	getGamepads.mockReturnValue([null]);
	poll();
	expect(controls.drive.mock.calls).toEqual([[35], [-100], [0]]);
});

it('fires each action on a fresh press only, never on held buttons at startup or resume', async () => {
	const { pad, poll, controls } = await setup();
	for (const [index, name] of ['doors', 'emergency', 'horn', 'toggleCruise'].entries()) {
		pad.buttons[index].value = 1;
		poll();
		poll();
		expect(controls[name]).not.toHaveBeenCalled();
		pad.buttons[index].value = 0;
		poll();
		pad.buttons[index].value = 1;
		poll();
		poll();
		expect(controls[name]).toHaveBeenCalledTimes(1);
		poll(false);
		pad.buttons[index].value = 0;
	}
});

it('releases once on disconnect and requires neutral after reconnect, focus loss and pause', async () => {
	const { pad, poll, controls, active } = await setup();
	poll();
	expect(active()).toBe(true);
	pad.buttons[7].value = 1;
	poll();
	window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
	expect(active()).toBe(false);
	expect(controls.drive.mock.calls).toEqual([[100], [0]]);
	for (const interrupt of [
		() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); },
		() => poll(false)
	]) {
		poll();
		expect(controls.drive).toHaveBeenLastCalledWith(0);
		pad.buttons[7].value = 0;
		poll();
		pad.buttons[7].value = 1;
		poll();
		expect(controls.drive).toHaveBeenLastCalledWith(100);
		interrupt();
		expect(controls.drive).toHaveBeenLastCalledWith(0);
	}
});

it('restores fallback controls for missing bindings or a blocked API', async () => {
	const { pad, getGamepads, poll, active, controls } = await setup();
	poll();
	pad.buttons[7].value = 1;
	poll();
	pad.buttons.length = 4;
	poll();
	expect(active()).toBe(false);
	getGamepads.mockImplementation(() => { throw new Error('Access denied'); });
	poll();
	expect(controls.drive.mock.calls).toEqual([[100], [0]]);
});

const preferences = {
	device: 'auto', mode: 'centered', deadZone: 20, vibration: false,
	bindings: {
		power: { axis: 0, invert: true, fullRange: true }, brake: { axis: 1, invert: false, fullRange: true },
		lever: { axis: 1, invert: true, fullRange: false },
		doors: { button: 0 }, horn: { button: 2 }, emergency: { button: 1 }, cruise: { button: 3 }
	}
};
const triggers = {
	...preferences, mode: 'separate', deadZone: 10, vibration: true,
	bindings: { ...preferences.bindings, power: { button: 7 }, brake: { button: 6 } }
};

it.each([['fine', 35], ['linear', 50]])('applies the %s curve to analog RT and LT and retains brake priority', async (triggerResponse, partial) => {
	const { pad, poll, controls } = await setup({ ...triggers, triggerResponse });
	poll();
	pad.buttons[7] = { value: 0.55, pressed: false };
	poll();
	pad.buttons[6] = { value: 0.1, pressed: false };
	poll();
	pad.buttons[6].value = 0.11;
	poll();
	pad.buttons[6].value = 0.55;
	poll();
	pad.buttons[6].value = pad.buttons[7].value = 1;
	poll();
	pad.buttons[6].value = 0;
	poll();
	expect(controls.drive.mock.calls).toEqual([[partial], [-1], [-partial], [-100], [100]]);
});

it('loads centered stick inversion, dead zone and vibration preference', async () => {
	const { pad, poll, controls, trainRumble } = await setup(preferences);
	pad.vibrationActuator = { playEffect: vi.fn() };
	for (const value of [0.19, -0.6, 1]) {
		pad.axes[1] = value;
		poll();
	}
	await trainRumble('doors');
	expect(pad.vibrationActuator.playEffect).not.toHaveBeenCalled();
	expect(controls.drive.mock.calls).toEqual([[50], [-100]]);
});

it('normalizes independent pedals resting at opposite ends of their axes', async () => {
	const { pad, poll, controls } = await setup({ ...preferences, mode: 'separate' });
	pad.axes = [1, -1];
	poll();
	pad.axes = [-1, -1];
	poll();
	pad.axes = [-1, 0.2];
	poll();
	expect(controls.drive.mock.calls).toEqual([[100], [-50]]);
});

it('waits for the selected device instead of accepting another controller', async () => {
	const { pad, poll, controls, getGamepads, active } = await setup({ ...preferences, device: '2:Joystick' });
	poll();
	expect(active()).toBe(false);
	const selected = { ...pad, index: 2, id: 'Joystick', axes: [0, 0] };
	getGamepads.mockReturnValue([pad, null, selected]);
	poll();
	pad.axes[1] = 1;
	selected.axes[1] = -1;
	poll();
	getGamepads.mockReturnValue([pad]);
	poll();
	expect(controls.drive.mock.calls).toEqual([[100], [0]]);
	expect(active()).toBe(false);
});

it('rejects saved bindings that reuse an emergency button', async () => {
	const { pad, poll, controls } = await setup({
		...preferences, bindings: { ...preferences.bindings, doors: { button: 1 } }
	});
	poll();
	pad.buttons[0].value = 1;
	poll();
	expect(controls.doors).toHaveBeenCalledOnce();
	expect(controls.emergency).not.toHaveBeenCalled();
});

it('confirms actions after a lever reset and safely stops or rejects vibration', async () => {
	const { pad, poll, trainRumble, resetTrainGamepad, active } = await setup();
	poll();
	await trainRumble('doors');
	const playEffect = vi.fn().mockResolvedValue('complete');
	const reset = vi.fn();
	pad.vibrationActuator = { playEffect, reset };
	resetTrainGamepad();
	await trainRumble('emergency');
	expect(playEffect).toHaveBeenCalledWith('dual-rumble', expect.objectContaining({ strongMagnitude: 1 }));
	poll(false);
	expect(reset).toHaveBeenCalledOnce();
	poll();
	playEffect.mockRejectedValue(new Error('Unsupported'));
	await trainRumble('assist');
	expect(active()).toBe(true);
});

it('ramps traction, pulses stronger braking, tapers near a stop and cancels on release', async () => {
	const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
	const { pad, poll, updateTrainDrivingRumble } = await setup();
	const playEffect = vi.fn().mockResolvedValue('complete'), reset = vi.fn();
	pad.vibrationActuator = { playEffect, reset };
	const output = () => playEffect.mock.lastCall[1];
	const traction = { power: 100, brake: 0, speed: 20 };
	updateTrainDrivingRumble(traction);
	poll();
	updateTrainDrivingRumble(traction);
	expect(playEffect).not.toHaveBeenCalled();
	pad.buttons[7].value = 1;
	poll();
	updateTrainDrivingRumble(traction);
	const initial = output().strongMagnitude;
	clock.mockReturnValue(20);
	updateTrainDrivingRumble(traction);
	expect(playEffect).toHaveBeenCalledOnce();
	clock.mockReturnValue(320);
	updateTrainDrivingRumble(traction);
	const fullTraction = output().strongMagnitude;
	expect(fullTraction).toBeGreaterThan(initial);
	pad.buttons[6].value = 1;
	poll();
	const braking = { power: 0, brake: 100, speed: 20 };
	updateTrainDrivingRumble(braking);
	const fullBrake = output();
	expect(fullBrake.strongMagnitude).toBeGreaterThan(fullTraction);
	clock.mockReturnValue(480);
	updateTrainDrivingRumble(braking);
	expect(output().strongMagnitude).toBe(fullBrake.strongMagnitude);
	expect(output().weakMagnitude).toBeLessThan(fullBrake.weakMagnitude);
	clock.mockReturnValue(560);
	updateTrainDrivingRumble({ ...braking, speed: 2 });
	expect(output().strongMagnitude).toBeCloseTo(fullBrake.strongMagnitude / 4);
	updateTrainDrivingRumble({ ...braking, speed: 0 });
	expect(reset).toHaveBeenCalledTimes(2);
	pad.buttons[6].value = 0;
	poll();
	updateTrainDrivingRumble(traction);
	pad.buttons[7].value = 0;
	poll();
	expect(reset).toHaveBeenCalledTimes(3);
});

it('honors independent vibration strengths and yields to existing cues on pulse-only controllers', async () => {
	const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
	const { pad, poll, trainRumble, updateTrainDrivingRumble } = await setup({
		...triggers, tractionVibration: 0, brakeVibration: 50
	});
	const pulse = vi.fn().mockResolvedValue(true);
	pad.hapticActuators = [{ pulse }];
	poll();
	pad.buttons[7].value = 1;
	poll();
	updateTrainDrivingRumble({ power: 100, brake: 0, speed: 20 });
	expect(pulse).not.toHaveBeenCalled();
	pad.buttons[6].value = 1;
	poll();
	const braking = { power: 0, brake: 100, speed: 20 };
	updateTrainDrivingRumble(braking);
	expect(pulse.mock.lastCall[0]).toBeCloseTo(0.45);
	await trainRumble('assist');
	expect(pulse).toHaveBeenLastCalledWith(0.5, 160);
	clock.mockReturnValue(100);
	updateTrainDrivingRumble(braking);
	expect(pulse).toHaveBeenCalledTimes(2);
	clock.mockReturnValue(160);
	updateTrainDrivingRumble(braking);
	expect(pulse.mock.lastCall[0]).toBeCloseTo(0.45);
	clock.mockReturnValue(320);
	updateTrainDrivingRumble(braking);
	expect(pulse.mock.lastCall[0]).toBeCloseTo(0.4);
	poll(false);
	expect(pulse).toHaveBeenLastCalledWith(0, 0);
});

it('uses a legacy rumble actuator when the primary actuator has no compatible effect', async () => {
	const { pad, poll, trainRumble } = await setup();
	const playEffect = vi.fn(), pulse = vi.fn().mockResolvedValue(true);
	pad.vibrationActuator = { effects: ['trigger-rumble'], playEffect };
	pad.hapticActuators = [{}, { pulse }];
	poll();
	await trainRumble('emergency');
	expect(playEffect).not.toHaveBeenCalled();
	expect(pulse).toHaveBeenCalledWith(1, 350);
});

it('does not mute the controller when rumble is preempted or a stopped request rejects', async () => {
	const { pad, poll, trainRumble, resetTrainGamepad } = await setup();
	let rejectStopped;
	const playEffect = vi.fn()
		.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectStopped = reject; }))
		.mockResolvedValueOnce('preempted')
		.mockResolvedValue('complete');
	pad.vibrationActuator = { playEffect, reset: vi.fn() };
	poll();
	const stopped = trainRumble('doors');
	resetTrainGamepad();
	rejectStopped(new Error('Stopped'));
	await stopped;
	await trainRumble('doors');
	await trainRumble('emergency');
	expect(playEffect).toHaveBeenCalledTimes(3);
});
