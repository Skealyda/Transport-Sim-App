import { describe, expect, it } from 'vitest';
import { createStreamingQueue } from '../js/modules/three-d/streaming.js';
import { configuredMotionBlur, highSpeedDetail, speedBlurStrength } from '../js/modules/three-d/motionBlur.js';

describe('bounded scene streaming', () => {
	it('spreads builds over frames and only commits when the generator finishes', () => {
		let time = 0;
		let committed = false;
		const queue = createStreamingQueue(() => time);
		function* build() {
			for (let i = 0; i < 10; i++) { time += 1; yield; }
			committed = true;
		}
		queue.set('scene', build());
		queue.step(3);
		expect(time).toBe(3);
		expect(committed).toBe(false);
		while (queue.has('scene')) queue.step(3);
		expect(committed).toBe(true);
		expect(queue.stats().maxSliceMs).toBe(3);
	});

	it('cancels replaced work and releases staged resources on disposal', () => {
		let cancelled = 0;
		let oldCommitted = false;
		const queue = createStreamingQueue(() => 0);
		function* old() { yield; oldCommitted = true; }
		queue.set('scene', old(), () => cancelled++);
		queue.set('scene', old(), () => cancelled++);
		expect(cancelled).toBe(1);
		queue.clear();
		expect(cancelled).toBe(2);
		expect(oldCommitted).toBe(false);
		expect(queue.stats().pending).toBe(0);
	});
});

describe('extreme-speed resource budget', () => {
	it('fades blur in smoothly up to 1000 km/h and honours reduced motion', () => {
		expect(speedBlurStrength(120)).toBe(0);
		expect(speedBlurStrength(420)).toBeCloseTo(0.5);
		expect(speedBlurStrength(720)).toBe(1);
		expect(speedBlurStrength(1500)).toBe(1);
		expect(speedBlurStrength(1000, true)).toBe(0);
	});
	it('uses hysteresis so speed fluctuations do not constantly rebuild the world', () => {
		expect(highSpeedDetail(650)).toBe(true);
		expect(highSpeedDetail(600)).toBe(false);
		expect(highSpeedDetail(600, true)).toBe(true);
		expect(highSpeedDetail(550, true)).toBe(false);
	});
	it('applies the selected blur intensity and respects reduced motion', () => {
		expect(configuredMotionBlur(1240, false, 'off')).toBe(0);
		expect(configuredMotionBlur(1240, false, 'low')).toBe(0.5);
		expect(configuredMotionBlur(1240, false, 'strong')).toBe(1.5);
		expect(configuredMotionBlur(1240, true, 'strong')).toBe(0);
		expect(configuredMotionBlur(1240, false, 'invalid')).toBe(1);
	});
});
