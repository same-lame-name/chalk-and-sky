"use strict";

/**
 * Zoom- and display-workArea-clamped window expansion when opening the sidebar
 * from a narrow window. Keeps the expanded window fully inside the active
 * display's workArea instead of pushing its right edge off-screen.
 */
function computeExpandedWindowBounds(bounds, workArea, minCssWidth, zoomFactor = 1) {
	const safeZoom = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
	const neededWidth = Math.ceil(minCssWidth * safeZoom);
	if (!bounds || bounds.width >= neededWidth) return null;

	const maxWidth = workArea && Number.isFinite(workArea.width) && workArea.width > 0
		? workArea.width
		: neededWidth;
	const nextWidth = Math.min(neededWidth, maxWidth);
	if (nextWidth <= bounds.width) return null;

	let nextX = bounds.x;
	if (workArea && Number.isFinite(workArea.x) && Number.isFinite(workArea.width)) {
		const rightEdge = workArea.x + workArea.width;
		if (nextX + nextWidth > rightEdge) {
			nextX = Math.max(workArea.x, rightEdge - nextWidth);
		}
		if (nextX < workArea.x) nextX = workArea.x;
	}
	return { x: Math.round(nextX), y: bounds.y, width: Math.round(nextWidth), height: bounds.height };
}

module.exports = { computeExpandedWindowBounds };
