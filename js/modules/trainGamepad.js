import state from './state.js';

const STORAGE_KEY = 'transportSimulator_trainGamepad_v1';
const labels = {
	power: 'Power', brake: 'Brake', lever: 'Power / brake',
	doors: 'Doors', horn: 'Horn', emergency: 'Emergency brake', cruise: 'Cruise'
};
const actions = ['emergency', 'doors', 'horn', 'cruise'];
const effects = {
	doors: { duration: 85, weakMagnitude: 0.45, strongMagnitude: 0.1 },
	assist: { duration: 160, weakMagnitude: 0.35, strongMagnitude: 0.5 },
	emergency: { duration: 350, weakMagnitude: 0.85, strongMagnitude: 1 }
};
const vibrationFields = {
	TractionVibration: 'tractionVibration',
	BrakeVibration: 'brakeVibration'
};
const RUMBLE_INTERVAL = 80;
const RUMBLE_DURATION = 105;
const TEST_RUMBLE = { duration: 500, weakMagnitude: 1, strongMagnitude: 1 };

function defaults() {
	return {
		device: 'auto', mode: 'separate', deadZone: 10, vibration: true,
		tractionVibration: 100, brakeVibration: 100, triggerResponse: 'fine',
		bindings: {
			power: { button: 7 }, brake: { button: 6 }, lever: { axis: 1, invert: true, fullRange: false },
			doors: { button: 0 }, horn: { button: 2 }, emergency: { button: 1 }, cruise: { button: 3 }
		}
	};
}

function bindingsFor(settings) {
	return settings.mode === 'centered' ? ['lever', ...actions] : ['power', 'brake', ...actions];
}

function conflict(settings) {
	const used = new Map();
	for (const name of bindingsFor(settings)) {
		const { button, axis } = settings.bindings[name];
		const key = button == null ? `axis${axis}` : `button${button}`;
		if (used.has(key)) return `${labels[used.get(key)]} and ${labels[name]} share a control. Remap one to save and drive.`;
		used.set(key, name);
	}
	return '';
}

function validIndex(value) {
	return Number.isInteger(value) && value >= 0 && value < 256;
}

function validPercent(value) {
	return Number.isInteger(value) && value >= 0 && value <= 100;
}

function loadSettings() {
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
		if (!saved || !['centered', 'separate'].includes(saved.mode)
			|| !Number.isInteger(saved.deadZone) || saved.deadZone < 0 || saved.deadZone > 50
			|| typeof saved.vibration !== 'boolean' || typeof saved.device !== 'string'
			|| !/^(auto$|off$|\d+:)/.test(saved.device)) return defaults();
		for (const name of Object.keys(labels)) {
			const binding = saved.bindings?.[name];
			if (!binding) return defaults();
			if (binding.button != null) {
				if (name === 'lever' || !validIndex(binding.button) || binding.axis != null) return defaults();
			} else if (actions.includes(name) || !validIndex(binding.axis)
				|| typeof binding.invert !== 'boolean' || typeof binding.fullRange !== 'boolean'
				|| (name === 'lever' && binding.fullRange)) return defaults();
		}
		if (!conflict(saved)) {
			const settings = { ...defaults(), ...saved };
			for (const field of Object.values(vibrationFields)) {
				if (!validPercent(settings[field])) settings[field] = 100;
			}
			if (settings.triggerResponse !== 'linear') settings.triggerResponse = 'fine';
			return settings;
		}
	} catch { /* Local storage may be blocked. */ }
	return defaults();
}

let settings, controls, currentPad, capture, previewFrame, activeRumble;
let armed = false;
let blurred = false;
let usable = false;
let lastDemand = 0;
let lastButtons = new Set();
let driveRumble = '';
let rumbleStarted = 0;
let nextRumble = 0;
let cueUntil = 0;
let hapticsFailed = false;
let hapticsTest = '';
let storageFailed = false;
let warning = '';
const ui = id => document.getElementById(`trainGamepad${id}`);
const padKey = pad => pad && `${pad.index}:${pad.id}`;

function readDevices() {
	try {
		return Array.from(navigator.getGamepads()).filter(pad => pad && pad.connected !== false);
	} catch {
		return null; // Missing API or blocked by Permissions Policy.
	}
}

function selectPad(devices) {
	const pad = settings.device === 'auto' ? devices?.[0] : devices?.find(item => padKey(item) === settings.device);
	if (padKey(pad) !== padKey(currentPad)) {
		resetTrainGamepad();
		usable = false;
		capture = null;
		hapticsFailed = false;
		hapticsTest = '';
	}
	currentPad = pad;
	return pad;
}

function buttonValue(button) {
	return typeof button === 'number' ? button : button?.value ?? (button?.pressed ? 1 : undefined);
}

function heldButtons(pad) {
	const held = new Set();
	pad.buttons.forEach((button, index) => {
		if (button?.pressed || buttonValue(button) > 0.5) held.add(index);
	});
	return held;
}

function demandFor(pad) {
	if (!pad?.buttons || warning) return null;
	const values = {};
	for (const name of bindingsFor(settings)) {
		const { button, axis, invert, fullRange } = settings.bindings[name];
		let value = button != null ? buttonValue(pad.buttons[button]) : pad.axes?.[axis];
		if (!Number.isFinite(value) || value < (button != null ? 0 : -1) || value > 1) return null;
		if (invert) value = -value;
		if (fullRange) value = (value + 1) / 2;
		values[name] = value;
	}
	const dead = settings.deadZone / 100;
	const effort = (value, analogTrigger) => {
		const travel = Math.max(0, value - dead) / (1 - dead);
		const linear = Math.round(100 * travel);
		if (!linear || !analogTrigger || settings.triggerResponse === 'linear') return linear;
		return Math.max(1, Math.round(100 * travel ** 1.5));
	};
	const standard = pad.mapping === 'standard' && settings.mode === 'separate';
	const power = effort(values.lever ?? values.power, standard && [6, 7].includes(settings.bindings.power.button));
	const brake = effort(values.lever == null ? values.brake : -values.lever,
		standard && [6, 7].includes(settings.bindings.brake.button));
	return brake ? -brake : power;
}

function supportsDualRumble(actuator) {
	return typeof actuator?.playEffect === 'function'
		&& (!actuator.effects || actuator.effects.includes('dual-rumble'));
}

function actuatorFor(pad) {
	const supportsRumble = actuator => supportsDualRumble(actuator) || typeof actuator?.pulse === 'function';
	return supportsRumble(pad?.vibrationActuator) ? pad.vibrationActuator
		: pad?.hapticActuators?.find(supportsRumble);
}

async function playRumble(actuator, effect) {
	const request = { actuator };
	activeRumble = request;
	try {
		const result = supportsDualRumble(actuator)
			? await actuator.playEffect('dual-rumble', effect)
			: await actuator.pulse(Math.max(effect.strongMagnitude, effect.weakMagnitude), effect.duration);
		if (activeRumble !== request || result === 'preempted') return 'interrupted';
		if (result === 'complete' || result === true) return 'complete';
	} catch {
		if (activeRumble !== request) return 'interrupted';
	}
	hapticsFailed = true;
	return 'failed';
}

export function trainRumble(event) {
	const actuator = actuatorFor(currentPad);
	// Door and emergency handlers reset the lever before confirming the action.
	if (!usable || !settings.vibration || !actuator || !Object.hasOwn(effects, event) || hapticsFailed) return;
	driveRumble = '';
	cueUntil = performance.now() + effects[event].duration;
	return playRumble(actuator, effects[event]);
}

function stopRumble() {
	const actuator = activeRumble?.actuator;
	activeRumble = null;
	if (hapticsTest === 'playing') hapticsTest = 'interrupted';
	driveRumble = '';
	cueUntil = 0;
	if (!actuator) return;
	try {
		const stop = typeof actuator.reset === 'function' ? actuator.reset()
			: typeof actuator.pulse === 'function' ? actuator.pulse(0, 0)
			: actuator.playEffect('dual-rumble', { duration: 0, strongMagnitude: 0, weakMagnitude: 0 });
		stop?.catch?.(() => {
			if (usable && actuator === actuatorFor(currentPad)) hapticsFailed = true;
		});
	} catch {
		if (usable && actuator === actuatorFor(currentPad)) hapticsFailed = true;
	}
}

export function updateTrainDrivingRumble({ power, brake, speed, blocked }) {
	const actuator = actuatorFor(currentPad);
	const braking = lastDemand < 0 && brake > 0 && speed > 0;
	const traction = lastDemand > 0 && power > 0 && brake === 0;
	if (blocked || !armed || !usable || !settings.vibration || hapticsFailed || !actuator
		|| !((braking && settings.brakeVibration > 0) || (traction && settings.tractionVibration > 0))) {
		if (driveRumble) stopRumble();
		return;
	}
	const kind = braking ? 'brake' : 'traction';
	const now = performance.now();
	if (now < cueUntil || (kind === driveRumble && now < nextRumble)) return;
	if (kind !== driveRumble) rumbleStarted = now;
	driveRumble = kind;
	nextRumble = now + RUMBLE_INTERVAL;
	const elapsed = now - rumbleStarted;
	const strength = braking
		? (brake / 100) * (settings.brakeVibration / 100) * Math.min(1, speed / 8)
		: (power / 100) * (settings.tractionVibration / 100) * Math.min(1, 0.25 + elapsed / 320);
	const texture = braking ? 0.72 + 0.28 * Math.cos(elapsed * Math.PI / (2 * RUMBLE_INTERVAL)) : 1;
	void playRumble(actuator, {
		duration: RUMBLE_DURATION,
		strongMagnitude: strength * (braking ? 0.8 : 0.3),
		weakMagnitude: strength * texture * (braking ? 0.9 : 0.2)
	});
}

export function resetTrainGamepad() {
	if (armed) {
		armed = false;
		document.body.classList.remove('train-gamepad-active');
	}
	stopRumble();
	if (lastDemand !== 0) {
		lastDemand = 0;
		controls.drive(0);
	}
}

export function pollTrainGamepad(enabled) {
	if (previewFrame != null) return; // Settings already released the driving controls.
	if (!enabled || !controls || blurred || document.hidden) {
		usable = false;
		resetTrainGamepad();
		return;
	}
	const pad = selectPad(readDevices());
	const demand = demandFor(pad);
	usable = demand != null;
	if (!usable) {
		resetTrainGamepad();
		return;
	}
	const held = heldButtons(pad);
	if (!armed) {
		if (demand !== 0) return;
		armed = true;
		document.body.classList.add('train-gamepad-active');
		lastButtons = held;
		return;
	}

	for (const name of actions) {
		const index = settings.bindings[name].button;
		if (held.has(index) && !lastButtons.has(index)) {
			if (name === 'cruise') controls.toggleCruise();
			else controls[name]();
			if (!armed || name === 'emergency') {
				lastButtons = held;
				return;
			}
		}
	}
	lastButtons = held;
	// Idle pads never write neutral over a keyboard or on-screen lever command.
	if (demand !== lastDemand) {
		if (driveRumble && Math.sign(demand) !== Math.sign(lastDemand)) stopRumble();
		lastDemand = demand;
		controls.drive(demand);
	}
}

export function syncCruiseSetting() {
	const checkbox = ui('Cruise');
	if (checkbox) checkbox.checked = state.manualControlState.cruiseEnabled;
}

function saveSettings() {
	resetTrainGamepad();
	capture = null;
	warning = conflict(settings);
	if (warning) return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
		storageFailed = false;
	} catch {
		storageFailed = true;
	}
}

function startCapture(name) {
	resetTrainGamepad();
	capture = capture?.name === name || !currentPad ? null : {
		name, held: heldButtons(currentPad), axes: Array.from(currentPad.axes)
	};
}

function captureBinding(pad, held) {
	const { name, axes } = capture;
	const button = [...held].find(index => !capture.held.has(index));
	capture.held = held;
	if (name !== 'lever' && validIndex(button)) {
		settings.bindings[name] = { button };
	} else if (!actions.includes(name)) {
		const axis = pad.axes.findIndex((value, index) => Math.abs(value - axes[index]) > 0.55);
		if (!validIndex(axis)) return;
		// Pedals may rest at either end of their range; sticks rest at zero.
		settings.bindings[name] = {
			axis, invert: pad.axes[axis] < axes[axis], fullRange: name !== 'lever' && Math.abs(axes[axis]) > 0.75
		};
	} else return;
	saveSettings();
}

function renderBindings() {
	const rows = bindingsFor(settings).map(name => {
		const item = settings.bindings[name];
		const row = document.createElement('div');
		const button = document.createElement('button');
		button.type = 'button';
		button.dataset.gamepadBind = name;
		button.addEventListener('click', () => startCapture(name));
		row.append(button);
		if (item.axis != null) {
			const label = document.createElement('label');
			const invert = document.createElement('input');
			invert.type = 'checkbox';
			invert.checked = item.invert;
			invert.setAttribute('aria-label', `Invert ${labels[name]}`);
			invert.addEventListener('change', () => {
				item.invert = invert.checked;
				saveSettings();
			});
			label.append(invert, 'Invert');
			row.append(label);
		}
		return row;
	});
	ui('Bindings').replaceChildren(...rows);
}

function updateText(element, text) {
	if (element.textContent !== text) element.textContent = text;
}

function updateDeviceList(devices) {
	const select = ui('Device');
	const options = new Map([['auto', 'Automatic · first connected'], ['off', 'Off · use on-screen controls']]);
	for (const pad of devices ?? []) options.set(padKey(pad), `${pad.index + 1} · ${pad.id}`);
	if (!options.has(settings.device)) options.set(settings.device, 'Selected controller disconnected');
	if (select.options.length !== options.size || [...select.options].some(option => options.get(option.value) !== option.text)) {
		select.replaceChildren(...[...options].map(([value, text]) => new Option(text, value)));
		select.value = settings.device;
	}
}

function updateHaptics(pad) {
	const supported = !!actuatorFor(pad);
	const test = ui('TestVibration');
	test.disabled = !supported || !settings.vibration || blurred || document.hidden || hapticsTest === 'playing';
	let status = '';
	if (pad && !settings.vibration) status = 'Vibration is off.';
	else if (pad && !supported) status = 'This browser does not expose vibration for this controller. Try USB or the included receiver in PC (XInput) mode.';
	else if (hapticsFailed) status = 'The controller did not accept the vibration command. Reconnect it or try USB or the included receiver in PC (XInput) mode, then test again.';
	else if (hapticsTest === 'playing') status = 'Testing vibration…';
	else if (hapticsTest === 'complete') status = 'The controller accepted the test. If you felt nothing, its motors are off or not responding: check its vibration setting and battery, or try a USB data cable.';
	else if (hapticsTest === 'interrupted') status = 'Vibration test interrupted.';
	updateText(ui('Haptics'), status);
}

async function testVibration() {
	const pad = selectPad(readDevices());
	const actuator = actuatorFor(pad);
	if (actuator && settings.vibration && !blurred && !document.hidden && hapticsTest !== 'playing') {
		hapticsFailed = false;
		hapticsTest = 'playing';
		updateHaptics(pad);
		const playback = playRumble(actuator, TEST_RUMBLE);
		const request = activeRumble;
		const result = await playback;
		if (activeRumble === request) hapticsTest = result;
	}
	updateHaptics(currentPad);
}

function preview() {
	const devices = readDevices();
	updateDeviceList(devices);
	const pad = selectPad(devices);
	const held = pad ? heldButtons(pad) : new Set();
	if (pad && capture && !blurred) {
		captureBinding(pad, held);
		if (!capture) renderBindings();
	}
	const demand = demandFor(pad);
	let status = 'Press a controller button with this page focused so the browser can detect it.';
	if (!devices) status = 'Gamepad access unavailable. Try a supported browser on HTTPS or localhost.';
	else if (settings.device === 'off') status = 'Controller input off.';
	else if (pad) status = demand == null ? 'Mapping unavailable. Remap the controls or reset below.' : `Connected · ${pad.id}`;
	updateText(ui('Status'), status);
	updateHaptics(pad);
	updateText(ui('Warning'), warning || (storageFailed ? 'Unable to save. Changes apply for this session only.' : ''));
	const pressed = [...held].map(index => `Button ${index}`);
	const previewText = demand == null ? 'No drive input' : demand === 0 ? 'Neutral' : `${demand > 0 ? 'Power' : 'Brake'} ${Math.abs(demand)}%`;
	updateText(ui('Preview'), [previewText, ...pressed].join(' · '));
	for (const button of ui('Bindings').querySelectorAll('button')) {
		const name = button.dataset.gamepadBind;
		const binding = settings.bindings[name];
		const waiting = capture?.name === name;
		let description = binding.button != null ? `Button ${binding.button}` : `Axis ${binding.axis}`;
		if (pad?.mapping === 'standard' && binding.button != null) {
			description = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT'][binding.button] ?? description;
		}
		updateText(button, `${labels[name]} · ${waiting ? 'Listening…' : description}`);
		if (button.disabled !== !pad) button.disabled = !pad;
		if (button.getAttribute('aria-pressed') !== String(waiting)) button.setAttribute('aria-pressed', String(waiting));
	}
	previewFrame = requestAnimationFrame(preview);
}

function setupSettings() {
	const section = document.getElementById('joystickSettingsSection');
	const dialog = document.getElementById('settingsDialog');
	if (!section || !dialog) return;
	function refresh() {
		ui('Mode').value = settings.mode;
		ui('Vibration').checked = settings.vibration;
		for (const [id, field] of Object.entries(vibrationFields)) {
			ui(id).value = settings[field];
			updateText(ui(`${id}Value`), `${settings[field]}%`);
		}
		ui('TriggerResponse').value = settings.triggerResponse;
		ui('DeadZone').value = settings.deadZone;
		updateText(ui('DeadZoneValue'), `${settings.deadZone}%`);
		syncCruiseSetting();
		renderBindings();
	}
	ui('Cruise').addEventListener('change', () => {
		controls.toggleCruise();
		syncCruiseSetting();
	});
	ui('DeadZone').addEventListener('input', event => {
		settings.deadZone = Number(event.target.value);
		updateText(ui('DeadZoneValue'), `${settings.deadZone}%`);
		saveSettings();
	});
	ui('Device').addEventListener('change', event => {
		settings.device = event.target.value;
		saveSettings();
	});
	ui('Mode').addEventListener('change', event => {
		settings.mode = event.target.value;
		saveSettings();
		refresh();
	});
	ui('Vibration').addEventListener('change', event => {
		settings.vibration = event.target.checked;
		saveSettings();
		hapticsTest = '';
	});
	ui('TestVibration').addEventListener('click', testVibration);
	for (const [id, field] of Object.entries(vibrationFields)) {
		ui(id).addEventListener('input', event => {
			settings[field] = Number(event.target.value);
			updateText(ui(`${id}Value`), `${settings[field]}%`);
			saveSettings();
		});
	}
	ui('TriggerResponse').addEventListener('change', event => {
		settings.triggerResponse = event.target.value;
		saveSettings();
	});
	ui('Reset').addEventListener('click', () => {
		const { mode, bindings, deadZone } = defaults();
		settings = { ...settings, mode, bindings, deadZone };
		saveSettings();
		refresh();
	});
	function visibilityChanged() {
		if (dialog.style.display !== 'none' && section.open) {
			if (previewFrame != null) return;
			usable = false;
			resetTrainGamepad();
			refresh();
			preview();
		} else {
			if (previewFrame != null) stopRumble();
			cancelAnimationFrame(previewFrame);
			previewFrame = null;
			capture = null;
		}
	}
	section.addEventListener('toggle', visibilityChanged);
	new MutationObserver(visibilityChanged).observe(dialog, { attributes: true, attributeFilter: ['style'] });
	visibilityChanged();
}

export function initTrainGamepad(callbacks) {
	controls = callbacks;
	settings = loadSettings();
	setupSettings();
	window.addEventListener('gamepaddisconnected', event => {
		if (currentPad?.index !== event.gamepad.index) return;
		usable = false;
		resetTrainGamepad();
		capture = null;
		currentPad = null;
		hapticsFailed = false;
		hapticsTest = '';
	});
	window.addEventListener('blur', () => {
		blurred = true;
		usable = false;
		capture = null;
		resetTrainGamepad();
	});
	window.addEventListener('focus', () => { blurred = false; });
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) {
			usable = false;
			capture = null;
			resetTrainGamepad();
		}
	});
}
