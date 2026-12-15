// Map artwork and 3D rolling stock use different scales, but the platform
// always ends just ahead of the locomotive's stopping point.
export function platformSpan(front, rear, minimumLength, clearance) {
	const end = front + clearance;
	return { start: end - Math.max(minimumLength, front + rear + 2 * clearance), end };
}

export const TRAIN_CROWD_CANVAS_WIDTH = 100;

export function getVehicleZoomScale(currentZoom) {
	const t = Math.max(0, Math.min(1, (currentZoom - 5) / 11));
	return 0.04 + (0.056 - 0.04) * t * t * (3 - 2 * t);
}

export function trainIconLayout(count, view, sizeMultiplier, career) {
	const metresPerPixel = view ? view.getResolution() * getVehicleZoomScale(view.getZoom()) * sizeMultiplier : 1 / 30;
	const lengths = [];
	const offsets = [];
	for (let i = 0; i < count; i++) {
		const caboose = !career && count > 1 && i === count - 1;
		// Visible train.png body is 1481 px; the career canvas draws a smaller body at 12x.
		const bodyPixels = career ? (TRAIN_CROWD_CANVAS_WIDTH - 2) * 12 : 1481 * (caboose ? 0.9 : 1);
		lengths.push(bodyPixels * metresPerPixel);
	}
	const gap = lengths[0] * 0.045;
	for (let i = 0; i < count; i++) {
		offsets.push(i === 0 ? 0 : offsets[i - 1] + lengths[i - 1] / 2 + gap + lengths[i] / 2);
	}
	return { lengths, offsets, gap };
}
