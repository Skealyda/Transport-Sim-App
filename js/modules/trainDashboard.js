import state from './state.js';
import { buildCabTelemetry } from './three-d/cabControls.js';

const driveKeys = new Map([['w', 100], ['arrowup', 100], ['s', -100], ['arrowdown', -100]]);
const shortcuts = new Map([['h', 'horn'], ['d', 'doors'], ['c', 'toggleCruise'], ['e', 'emergency'], ['p', 'pause']]);
const held = new Set();
const dialogs = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [id$="Dialog"]';
let actions, dashboard, lever, actionButtons;
let pointerId = null;
let pointerDemand = 0;
let demand = 0;

function driving() {
	return state.manualControlState.isManualMode && document.body.classList.contains('train-driver');
}

function isEditing(target) {
	return target?.isContentEditable || target?.closest?.(`input, select, textarea, [role="textbox"], ${dialogs}`);
}

function dialogOpen() {
	return Array.from(document.querySelectorAll(dialogs)).some(dialog => dialog.getClientRects().length);
}

function dispatch(name) {
	if (!driving() || dialogOpen()) return;
	if (name === 'pause' && state.manualControlState.isPaused) name = 'resume';
	if (state.manualControlState.isPaused && name !== 'resume' && name !== 'stop') return;
	if (name === 'autopilot' && (state.careerMode || state.semiAutoMode)) return;
	actions[name]();
	updateTrainDashboard();
}

function applyDemand() {
	const control = state.manualControlState;
	if (!driving() || control.isPaused || control.doorsOpen) return;
	let next = pointerDemand;
	for (const key of held) {
		const value = driveKeys.get(key);
		if (value < 0 || next >= 0) next = value;
	}
	if (next === demand) return;
	demand = next;
	actions.drive(next);
	updateTrainDashboard();
}

function releasePointer() {
	const id = pointerId;
	pointerId = null;
	pointerDemand = 0;
	if (id !== null && lever.hasPointerCapture(id)) lever.releasePointerCapture(id);
}

// Simulation interlocks already clear the driver's demand. Do not feed a new
// neutral command back into the simulation while it is applying a lock.
export function resetTrainDashboard() {
	held.clear();
	releasePointer();
	demand = 0;
}

export function releaseTrainInput() {
	const active = demand !== 0;
	resetTrainDashboard();
	if (active && driving()) actions.drive(0);
	updateTrainDashboard();
}

function moveLever(event) {
	if (pointerId !== event.pointerId) return;
	const { top, height } = lever.getBoundingClientRect();
	// Leave room for the grip at each end and a small detent around zero.
	const position = (top + height / 2 - event.clientY) / Math.max(1, height / 2 - 38);
	pointerDemand = Math.abs(position) < 0.05 ? 0 : Math.round(100 * Math.max(-1, Math.min(1, position)));
	applyDemand();
}

function keydown(event) {
	if (!driving() || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
		event.isComposing || isEditing(event.target)) return;
	const key = event.key.toLowerCase();
	if (!shortcuts.has(key) && !driveKeys.has(key)) return;
	if (dialogOpen()) return;
	event.preventDefault();
	if (event.repeat) return;
	if (shortcuts.has(key)) {
		dispatch(shortcuts.get(key));
	} else if (!state.manualControlState.isPaused && !state.manualControlState.doorsOpen) {
		held.add(key);
		applyDemand();
	}
}

export const trainCabActions = {
	drive(value) {
		pointerDemand = value;
		applyDemand();
	},
	doors: () => dispatch('doors'),
	horn: () => dispatch('horn'),
	emergency: () => dispatch('emergency'),
	autopilot: () => dispatch('autopilot'),
	toggleCruise: () => dispatch('toggleCruise')
};

export function initTrainDashboard(callbacks) {
	actions = callbacks;
	dashboard = document.getElementById('trainDashboard');
	lever = document.getElementById('trainLever');
	actionButtons = dashboard.querySelectorAll('button[data-cab-action]');
	actionButtons.forEach(button => {
		button.addEventListener('click', () => dispatch(button.dataset.cabAction));
	});
	document.getElementById('trainPause').addEventListener('click', () => dispatch('pause'));
	document.getElementById('trainStop').addEventListener('click', () => dispatch('stop'));
	document.getElementById('trainCompact').addEventListener('click', event => {
		const compact = dashboard.classList.toggle('is-compact');
		event.currentTarget.setAttribute('aria-pressed', String(compact));
		event.currentTarget.textContent = compact ? '+' : '−';
	});
	lever.addEventListener('pointerdown', event => {
		if (event.button !== 0 || pointerId !== null || !driving() || state.manualControlState.isPaused ||
			state.manualControlState.doorsOpen || dialogOpen()) return;
		event.preventDefault();
		lever.focus({ preventScroll: true });
		pointerId = event.pointerId;
		lever.setPointerCapture(pointerId);
		moveLever(event);
	});
	lever.addEventListener('pointermove', moveLever);
	for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
		lever.addEventListener(type, event => {
			if (pointerId !== event.pointerId) return;
			releasePointer();
			applyDemand();
		});
	}
	document.addEventListener('keydown', keydown);
	document.addEventListener('keyup', event => {
		if (held.delete(event.key.toLowerCase())) applyDemand();
	});
	document.addEventListener('focusin', event => {
		if (driving() && isEditing(event.target)) releaseTrainInput();
	});
	window.addEventListener('blur', releaseTrainInput);
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) releaseTrainInput();
	});
	updateTrainDashboard();
}

function effortLabel(control, telemetry) {
	if (control.isPaused) return 'Paused';
	if (telemetry.emergency) return 'Emergency brake';
	if (control.doorsOpen) return 'Doors open';
	if (control.autopilotActive) return 'Autopilot';
	if (telemetry.brake > 0) return `Brake ${Math.round(telemetry.brake)}%`;
	if (!control.demand && control.cruiseEnabled && control.cruiseSpeed > 0) return `Holding ${Math.round(control.cruiseSpeed)}`;
	if (telemetry.power > 0) return `Power ${Math.round(telemetry.power)}%`;
	return telemetry.speed > 0 ? 'Coasting' : 'Stopped';
}

function text(id, value) {
	const element = document.getElementById(id);
	if (element.textContent !== String(value)) element.textContent = value;
}

function aria(element, name, value) {
	if (element.getAttribute(name) !== String(value)) element.setAttribute(name, String(value));
}

export function updateTrainDashboard() {
	if (!dashboard) return;
	const visible = driving();
	if (dashboard.hidden === visible) dashboard.hidden = !visible;
	if (!visible) {
		document.body.classList.remove('world3d-controls-hidden');
		resetTrainDashboard();
		return;
	}
	if (pointerId !== null && document.body.classList.contains('train-gamepad-active')) {
		releasePointer();
		applyDemand();
	}
	const control = state.manualControlState;
	const telemetry = buildCabTelemetry(state);
	const input = Math.round(control.demand || 0);
	if (lever.getAttribute('aria-valuenow') !== String(input)) {
		lever.style.setProperty('--train-position', String(0.5 - input / 200));
		lever.setAttribute('aria-valuenow', String(input));
		lever.setAttribute('aria-valuetext', input ? `${input > 0 ? 'Power' : 'Brake'} ${Math.abs(input)}%` : 'Neutral');
		text('trainGrip', input ? `${Math.abs(input)}%` : 'N 0%');
	}
	aria(lever, 'aria-disabled', control.isPaused || control.doorsOpen);
	text('trainMode', telemetry.mode);
	text('trainSpeed', Math.round(telemetry.speed));
	text('trainLimit', Math.round(telemetry.limit));
	text('trainNextStop', telemetry.nextStop);
	text('trainDistance', telemetry.distance);
	text('trainEffort', effortLabel(control, telemetry));
	text('trainAssistance', telemetry.assistance);
	text('trainDoors', control.doorsOpen ? 'Close doors' : 'Open doors');
	text('trainCruise', control.cruiseEnabled ? 'Cruise on' : 'Cruise off');
	text('trainPause', control.isPaused ? 'Resume' : 'Pause');
	aria(document.getElementById('trainDoors'), 'aria-pressed', control.doorsOpen);
	aria(document.getElementById('trainCruise'), 'aria-pressed', control.cruiseEnabled);
	const autopilot = document.getElementById('trainAutopilot');
	const hideAutopilot = !!(state.careerMode || state.semiAutoMode);
	if (autopilot.hidden !== hideAutopilot) autopilot.hidden = hideAutopilot;
	aria(autopilot, 'aria-pressed', control.autopilotActive);
	actionButtons.forEach(button => {
		if (button.disabled !== control.isPaused) button.disabled = control.isPaused;
	});
}
