import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import state from '../js/modules/state.js';
import {
    CAREER, getTotalPassengerCount, handleStationArrival, handleStationDeparture,
    initCareerMode, isBoardingInProgress, missedStopRefund, removeCoach, resetCareerMode,
    resolveMissedStop, saveHighScore, setAtStop, updateCareerFrame
} from '../js/modules/careerMode.js';
import { resetTrainStation, showMissedStop } from '../js/modules/trainStation.js';

const rider = (destIndex, fare) => ({ destIndex, fare, remainingKm: 1 });

describe('Career station accounting', () => {
    let career, storage, original;
    beforeEach(() => {
        vi.useFakeTimers();
        storage = new Map();
        vi.stubGlobal('localStorage', { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
        vi.stubGlobal('window', {});
        vi.stubGlobal('document', { getElementById: () => null });
        original = { route: state.route, segmentDistances: state.segmentDistances, manualControlState: state.manualControlState };
        state.route = ['A', 'B', 'C', 'D'].map((placeName, lng) => ({ latlng: { lat: 0, lng }, placeName }));
        state.manualControlState = { isPaused: false };
        career = initCareerMode(2);
        career.stationPassengers = {};
    });
    afterEach(() => {
        resetTrainStation();
        resetCareerMode();
        Object.assign(state, original);
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('charges paid fares once across consecutive misses and unloads refunded riders before boarding without delivery credit', () => {
        career.coaches[0].passengers = [rider(1, 30), rider(2, 45)];
        career.coaches[1].passengers = [rider(1, 80), rider(3, 10)];
        career.stationPassengers[1] = [rider(2, 200)];
        const starting = career.balance;
        expect(missedStopRefund(1)).toMatchObject({ refund: 110, balance: starting - 110 });
        expect(career.balance).toBe(starting);
        resolveMissedStop(1, true);
        expect(missedStopRefund(1).refund).toBe(0);
        resolveMissedStop(2, true);
        expect(career).toMatchObject({ missedStops: 2, refundCosts: 155, totalCosts: 155, balance: starting - 155 });
        expect(getTotalPassengerCount()).toBe(4);
        updateCareerFrame(1, 1, false);
        career.stationPassengers[3] = [rider(0, 60)];
        handleStationArrival(3);
        vi.advanceTimersByTime(8000);
        expect(getTotalPassengerCount()).toBe(0);
        expect(career.totalPassengersServed).toBe(1);
        vi.advanceTimersByTime(2000);
        handleStationDeparture(3);
        expect(career.totalRevenue).toBe(60);
        expect(career.totalCosts).toBe(165); // rough ride penalty only for the delivered rider
    });

    it('keeps seats occupied, rejects unsafe removal and leaves overflow at the platform', () => {
        career.coaches[0].passengers = Array.from({ length: CAREER.MAX_PAX_PER_COACH }, () => rider(3, 15));
        career.coaches[1].passengers = [rider(1, 5)];
        resolveMissedStop(1, true);
        setAtStop(2);
        expect(removeCoach()).toBe(false);
        career.stationPassengers[2] = Array.from({ length: 32 }, () => rider(3, 10));
        handleStationArrival(2);
        state.manualControlState.isPaused = true;
        vi.advanceTimersByTime(30000);
        expect(getTotalPassengerCount()).toBe(31);
        state.manualControlState.isPaused = false;
        vi.advanceTimersByTime(500);
        expect(getTotalPassengerCount()).toBe(30);
        expect(removeCoach()).toBe(false);
        vi.advanceTimersByTime(20000);
        expect(isBoardingInProgress()).toBe(false);
        expect(getTotalPassengerCount()).toBe(60);
        expect(career.stationPassengers[2]).toHaveLength(2);
        expect(career.totalPassengersServed).toBe(0);
        expect(career.totalRevenue).toBe(300);
    });

    it('boards for the canonical loop origin, replenishes later runs and cancels old timers on restart', () => {
        state.route[3] = state.route[0];
        career = initCareerMode(1);
        expect(career.stationPassengers[2][0].destIndex).toBe(0);
        career.stationPassengers[2] = [rider(0, 20)];
        handleStationArrival(2);
        vi.advanceTimersByTime(2000);
        handleStationDeparture(2);
        expect(career.stationPassengers[2].length).toBeGreaterThan(0);
        handleStationArrival(0);
        vi.advanceTimersByTime(2000);
        expect(career.totalPassengersServed).toBe(1);
        resetCareerMode();
        const fresh = initCareerMode(1);
        vi.advanceTimersByTime(60000);
        expect(fresh.totalRevenue).toBe(0);
        expect(getTotalPassengerCount()).toBe(0);
        expect(isBoardingInProgress()).toBe(false);
    });

    it.each([
        ['endMissedRun', 100, 'missed-service', 0],
        ['continueMissedStop', 100, '', 40],
        ['continueMissedStop', 20, 'bankrupt', 40]
    ])('resolves %s with balance %i only after an explicit decision', (button, balance, reason, cost) => {
        const controls = { '#endMissedRun': {}, '#continueMissedStop': {}, h2: {}, '#missedRefund': {} };
        const dialog = {
            setAttribute() {}, querySelector: key => controls[key],
            showModal() {}, close() {}, remove() {}
        };
        Object.assign(document, { createElement: () => dialog, body: { append() {} } });
        const resume = vi.fn(), end = vi.fn();
        career.balance = balance;
        career.coaches[0].passengers = [rider(1, 40)];
        showMissedStop(1, resume, end);
        expect(career.balance).toBe(balance);
        expect(career.missedStops).toBe(0);
        const choose = controls[`#${button}`].onclick;
        choose();
        choose();
        expect(career).toMatchObject({ gameOverReason: reason, totalCosts: cost, missedStops: 1, balance: Math.max(0, balance - cost) });
        expect(end).toHaveBeenCalledTimes(reason ? 1 : 0);
        expect(resume).toHaveBeenCalledTimes(reason ? 0 : 1);
        if (reason) {
            saveHighScore();
            expect(JSON.parse(storage.get('careerHighScores'))).toEqual([expect.objectContaining({ reason })]);
        }
    });
});
