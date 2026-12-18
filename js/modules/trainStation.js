import './trainStation.css';
import state from './state.js';
import {
    CAREER, autoAddCoachesForDemand, autoTrimCoaches, clearAtStop, coachRemovalBlock,
    formatMoney, getBoardingProgress, getCareerAutomation, getCareerState, getTotalPassengerCount,
    handleStationArrival, handleStationDeparture, isBoardingInProgress, isCareerActive, isGameOver,
    missedStopRefund, resetBoardingTickState, resolveMissedStop, setAtStop, showGameOverOverlay,
    updateEconomyHUD
} from './careerMode.js';
import { processPassengerArrival } from './passengerTraffic.js';
import { appendCoachVisual, removeLastCoachVisual } from './vehicle.js';

let visit = null;
let missedDialog = null;

function stationName(index) {
    return state.route[index].placeName || `Station ${index + 1}`;
}

function isStation(point) {
    return point && point.type !== 'waypoint' && point.type !== 'dummy';
}

function refreshCoaches() {
    window.refreshActiveVehicleStyles?.();
    window.updateCoachBtnState?.();
    updateEconomyHUD();
}

export function arriveTrainStation(index, auto = false) {
    if (!isStation(state.route[index]) || visit || isGameOver()) return;
    visit = { index, auto, served: false };
    if (!isCareerActive()) return;

    setAtStop(index);
    const added = autoAddCoachesForDemand(index);
    for (let i = 0; i < added; i++) appendCoachVisual();
    refreshCoaches();
    visit.revenue = getCareerState().totalRevenue;
    visit.next = state.route.findIndex((point, i) => i > index && isStation(point));
    visit.elapsed = 0;
    visit.lastUpdate = performance.now();
    visit.board = createBoard();
    renderBoard();
    visit.timer = setInterval(renderBoard, 150);
}

export function boardTrainStation(index) {
    if (visit?.index !== index || visit.served || isGameOver()) return;
    visit.served = true;
    if (isCareerActive()) {
        handleStationArrival(index);
        renderBoard();
    } else {
        processPassengerArrival(index);
        window.refreshActiveVehicleStyles?.();
    }
}

function clearVisit() {
    if (!visit) return;
    clearInterval(visit.timer);
    visit.board?.remove();
    visit = null;
    if (isCareerActive()) {
        clearAtStop();
        resetBoardingTickState();
        window.updateCoachBtnState?.();
    }
}

export function leaveUnservedStation() {
    if (!visit?.served) clearVisit();
}

export function departTrainStation(index) {
    if (visit?.index !== index || !visit.served || isBoardingInProgress()) return false;
    if (isCareerActive()) {
        const trimmed = autoTrimCoaches();
        for (let i = 0; i < trimmed; i++) removeLastCoachVisual();
        handleStationDeparture(index);
        refreshCoaches();
        if (isGameOver()) showGameOverOverlay();
    }
    clearVisit();
    return !isGameOver();
}

export function resetTrainStation() {
    clearVisit();
    missedDialog?.close();
    missedDialog?.remove();
    missedDialog = null;
}

function createBoard() {
    const board = document.createElement('section');
    board.id = 'trainStationBoard';
    board.setAttribute('aria-labelledby', 'stationName');
    board.innerHTML = `
        <div class="ts-title"><i data-lucide="train-front" aria-hidden="true"></i><strong id="stationName"></strong></div>
        <div class="ts-next">Next <strong></strong></div>
        <div class="ts-time"><span></span><time></time></div>
        <div class="ts-train" role="group" aria-label="Coach occupancy"></div>
        <div class="ts-numbers">
            <span>Alighted <b data-count="alighted"></b></span>
            <span>Boarded <b data-count="boarded"></b></span>
            <span>On board <b data-count="capacity"></b></span>
            <span>Fares <b data-count="fares"></b></span>
            <span>Balance <b data-count="balance"></b></span>
        </div>
        <div class="ts-coaches">
            <button type="button" id="stationAddCoachBtn" aria-describedby="tsCoachReason">+ Coach</button>
            <button type="button" id="stationRemoveCoachBtn" aria-describedby="tsCoachReason">− Coach</button>
        </div>
        <div id="tsCoachReason"></div>
        <div class="ts-action">
            <strong role="status"></strong><span class="ts-countdown"></span>
            <button type="button" id="stationDoorsBtn"></button>
        </div>`;
    const name = board.querySelector('#stationName');
    name.textContent = name.title = stationName(visit.index);
    const next = board.querySelector('.ts-next strong');
    next.textContent = next.title = visit.next < 0 ? 'End of line' : stationName(visit.next);
    board.querySelector('#stationDoorsBtn').onclick = () => window.toggleDoors();
    board.querySelector('#stationAddCoachBtn').onclick = () => {
        window.addCareerCoach();
        renderBoard();
    };
    board.querySelector('#stationRemoveCoachBtn').onclick = () => {
        window.removeCareerCoach();
        window.refreshActiveVehicleStyles?.();
        renderBoard();
    };
    document.body.append(board);
    window.lucide?.createIcons({ root: board });
    return board;
}

function renderBoard() {
    if (!visit?.board || !isCareerActive() || isGameOver()) {
        clearVisit();
        return;
    }
    const { board, served, auto, next } = visit;
    const { isPaused, doorsOpen, dwellRemaining, serviceComplete } = state.manualControlState;
    const career = getCareerState();
    const progress = getBoardingProgress();
    const boarding = isBoardingInProgress();
    const timedDoors = auto || getCareerAutomation().doors;
    const terminal = next < 0;
    const now = performance.now();
    if (!isPaused) visit.elapsed += now - visit.lastUpdate;
    visit.lastUpdate = now;
    const seconds = Math.floor(visit.elapsed / 1000);
    const text = (selector, value) => {
        const el = board.querySelector(selector);
        if (el.textContent !== String(value)) el.textContent = value;
    };
    text('time', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
    text('.ts-time span', doorsOpen ? 'Doors open' : 'Doors closed');
    text('[data-count=alighted]', progress.alighted);
    text('[data-count=boarded]', progress.boarded);
    text('[data-count=capacity]', `${getTotalPassengerCount()}/${career.coachCount * CAREER.MAX_PAX_PER_COACH}`);
    text('[data-count=fares]', '+' + formatMoney(career.totalRevenue - visit.revenue));
    text('[data-count=balance]', formatMoney(career.balance));
    const train = board.querySelector('.ts-train');
    if (train.childElementCount !== career.coachCount) {
        train.replaceChildren(...career.coaches.map(() => document.createElement('span')));
    }
    career.coaches.forEach((coach, i) => {
        const bar = train.children[i];
        const label = `Coach ${i + 1}: ${coach.passengers.length} of ${CAREER.MAX_PAX_PER_COACH}`;
        if (bar.title === label) return;
        bar.title = label;
        bar.role = 'meter';
        bar.setAttribute('aria-label', `Coach ${i + 1}`);
        bar.setAttribute('aria-valuenow', coach.passengers.length);
        bar.setAttribute('aria-valuemax', CAREER.MAX_PAX_PER_COACH);
        bar.style.setProperty('--occupied', `${100 * coach.passengers.length / CAREER.MAX_PAX_PER_COACH}%`);
    });

    const addBlock = career.coachCount >= CAREER.MAX_COACHES ? 'Coach limit reached' : '';
    const removeBlock = coachRemovalBlock();
    board.querySelector('#stationAddCoachBtn').disabled = isPaused || !!addBlock;
    board.querySelector('#stationRemoveCoachBtn').disabled = isPaused || !!removeBlock;
    text('#tsCoachReason', isPaused ? 'Paused' : [addBlock, removeBlock].filter(Boolean).join(' · '));

    const remaining = Math.max(0, Math.ceil(dwellRemaining || 0));
    const waiting = timedDoors && doorsOpen && !serviceComplete && remaining > 0;
    let status;
    if (isPaused) status = 'Paused';
    else if (!served) status = timedDoors ? 'Opening doors' : 'Open doors';
    else if (boarding) status = progress.alighting ? 'Alighting' : 'Boarding';
    else if (terminal && (!doorsOpen || auto)) status = 'End of line';
    else if (auto) status = 'Auto departure';
    else if (waiting) status = 'Auto close';
    else if (doorsOpen) status = timedDoors ? 'Closing doors' : 'Close doors';
    else status = 'Apply power';
    text('[role=status]', status);
    text('.ts-countdown', !isPaused && !boarding && (waiting || auto) && remaining ? ` ${remaining}s` : '');
    const doors = board.querySelector('#stationDoorsBtn');
    doors.hidden = timedDoors || (served && !doorsOpen) || isPaused || boarding;
    doors.disabled = isPaused || boarding || waiting;
    text('#stationDoorsBtn', doorsOpen ? 'Close doors' : 'Open doors');
}

export function showMissedStop(index, onContinue, onEnd) {
    if (!isCareerActive() || isGameOver() || missedDialog) return;
    leaveUnservedStation();
    const career = getCareerState();
    const { riders, refund, balance } = missedStopRefund(index);
    const dialog = document.createElement('dialog');
    missedDialog = dialog;
    dialog.id = 'missedStopDialog';
    dialog.setAttribute('aria-labelledby', 'missedStation');
    dialog.setAttribute('aria-describedby', 'missedRefund');
    dialog.innerHTML = `
        <h2 id="missedStation"></h2>
        <p id="missedRefund"></p>
        <p>Refunded passengers will leave at the next served stop. Waiting passengers are not charged.</p>
        <div class="ts-decision">
            <button type="button" id="endMissedRun">End run</button>
            <button type="button" id="continueMissedStop">Continue &amp; refund</button>
        </div>`;
    dialog.querySelector('h2').textContent = `Missed stop: ${stationName(index)}`;
    dialog.querySelector('#missedRefund').textContent =
        `${riders.length} affected · Full refund ${formatMoney(refund)} · Balance after refund ${formatMoney(balance)}`
        + (balance === 0 ? '. This refund will end your run.' : '');
    dialog.oncancel = event => event.preventDefault();
    const resolve = continueRun => {
        if (missedDialog !== dialog || getCareerState() !== career) return;
        resetTrainStation();
        resolveMissedStop(index, continueRun);
        updateEconomyHUD();
        if (isGameOver()) {
            showGameOverOverlay();
            onEnd();
        } else onContinue();
    };
    dialog.querySelector('#endMissedRun').onclick = () => resolve(false);
    dialog.querySelector('#continueMissedStop').onclick = () => resolve(true);
    document.body.append(dialog);
    dialog.showModal();
}
