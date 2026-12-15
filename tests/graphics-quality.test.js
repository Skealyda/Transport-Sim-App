import { describe, expect, it } from 'vitest';
import {
	defaultGraphicsQuality,
	nextAdaptivePixelRatio,
	normalizeGraphicsQuality,
	readGraphicsTelemetry,
	resolveGraphicsQuality
} from '../js/modules/graphicsQuality.js';

describe('3D graphics quality configuration', () => {
	it('uses browser-safe defaults and validates presets', () => {
		expect(defaultGraphicsQuality({ mobile: true, hardwareConcurrency: 8 })).toBe('performance');
		expect(defaultGraphicsQuality({ mobile: false, hardwareConcurrency: 2 })).toBe('performance');
		expect(defaultGraphicsQuality({ mobile: false, hardwareConcurrency: 8 })).toBe('balanced');
		expect(normalizeGraphicsQuality('ultra')).toBeNull();
	});

	it('caps resolution and expensive parameters in Performance Mode', () => {
		const config = resolveGraphicsQuality('high', {
			devicePixelRatio: 3,
			viewportWidth: 1440,
			performanceMode: true
		});
		expect(config.pixelRatio).toBe(1);
		expect(config.shadows).toBe(false);
		expect(config.maxViewDistance).toBe(1500);
		expect(config.sceneDetail).toBe(0.55);
		expect(config.maxAnisotropy).toBe(1);
		expect(config.postProcessing).toBe(false);
		expect(config.reflections).toBe(false);
		expect(config.groundCoverDensity).toBe(0.35);
	});

	it('keeps post-processing off only when performance is selected', () => {
		expect(resolveGraphicsQuality('performance').postProcessing).toBe(false);
		expect(resolveGraphicsQuality('balanced').postProcessing).toBe(true);
		expect(resolveGraphicsQuality('high', { mobile: true }).postProcessing).toBe(true);
		expect(resolveGraphicsQuality('high').groundCoverDensity).toBeGreaterThan(resolveGraphicsQuality('performance').groundCoverDensity);
	});

	it('applies rendering distance independently of graphics quality and honours the battery-saving cap', () => {
		const near = resolveGraphicsQuality('high', { renderDistance: '900' });
		const far = resolveGraphicsQuality('high', { renderDistance: '2400' });
		expect(near).toMatchObject({ maxViewDistance: 900, quality: 'high', postProcessing: true });
		expect(far.maxViewDistance).toBe(2400);
		expect(near.fogFar).toBeLessThan(far.fogFar);
		expect(near.fogNear).toBeLessThan(near.fogFar);
		expect(resolveGraphicsQuality('high', { renderDistance: '2400', performanceMode: true }).maxViewDistance).toBe(1500);
		expect(resolveGraphicsQuality('high', { renderDistance: 'junk' })).toEqual(resolveGraphicsQuality('high'));
	});

	it('honors High on phones without adaptive resolution or detail downgrades', () => {
		const mobile = resolveGraphicsQuality('high', { mobile: true, viewportWidth: 390, devicePixelRatio: 3 });
		expect(mobile).toEqual(resolveGraphicsQuality('high', { devicePixelRatio: 3 }));
		expect(mobile).toMatchObject({
			pixelRatio: 2, minPixelRatio: 2, maxPixelRatio: 2,
			shadows: true, postProcessing: true, sceneDetail: 1.25, performanceCapped: false
		});
		expect(nextAdaptivePixelRatio(2, mobile, { frameTimeMs: 100 })).toBe(2);
		const standardDisplay = resolveGraphicsQuality('high', { devicePixelRatio: 1 });
		expect(standardDisplay.pixelRatio).toBe(1);
		expect(nextAdaptivePixelRatio(1, standardDisplay, { frameTimeMs: 100 })).toBe(1);
	});

	it('exposes scene detail, view distance and adaptive pixel-ratio bounds', () => {
		const config = resolveGraphicsQuality('high', { devicePixelRatio: 3 });
		expect(config.maxViewDistance).toBeGreaterThan(resolveGraphicsQuality('balanced').maxViewDistance);
		expect(config.sceneDetail).toBeGreaterThan(1);
		const adaptive = resolveGraphicsQuality('balanced', { devicePixelRatio: 3 });
		expect(nextAdaptivePixelRatio(1.4, adaptive, { frameTimeMs: 30, targetFps: 60 })).toBeCloseTo(1.35);
		expect(nextAdaptivePixelRatio(0.8, adaptive, { frameTimeMs: 10, targetFps: 60 })).toBeCloseTo(0.85);
		expect(nextAdaptivePixelRatio(0.8, adaptive, { frameTimeMs: 18, targetFps: 60 })).toBe(0.8);
	});

	it('provides draw-call and triangle telemetry without requiring a renderer', () => {
		expect(readGraphicsTelemetry(null, resolveGraphicsQuality('performance'))).toMatchObject({
			quality: 'performance',
			drawCalls: 0,
			triangles: 0
		});
		expect(readGraphicsTelemetry({ info: { render: { calls: 12, triangles: 3456 } } }, resolveGraphicsQuality('balanced')))
			.toMatchObject({ drawCalls: 12, triangles: 3456 });
	});
});
