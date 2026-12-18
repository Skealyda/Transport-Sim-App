import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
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
	const { initTrainGamepad, pollTrainGamepad, resetTrainGamepad, trainRumble } = await import('../js/modules/trainGamepad.js');
	initTrainGamepad(controls);
	return {
		pad, controls, getGamepads, trainRumble, resetTrainGamepad,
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
	expect(controls.drive.mock.calls).toEqual([[50], [-100], [0]]);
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
