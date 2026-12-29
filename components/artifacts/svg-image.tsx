import { cn } from "@/lib/utils";
import { svgImageSource } from "../../lib/svg-image-source";

// Preserve the component module's existing public export.
export { svgImageSource };

/** Keep generated SVG in an image document, outside the app's CSS and ID scope.
 * This is a display boundary, not a sanitizer for the original SVG download. */
export function SvgImage({
	svg,
	alt = "Figure",
	className,
	width,
	height,
	stripRootWhiteBackdrop = false,
	darkAdapted = false,
}: {
	svg: string;
	alt?: string;
	className?: string;
	width?: number;
	height?: number;
	/** Display-only: strip a legacy full-bleed white backdrop `<rect>` or root background style. */
	stripRootWhiteBackdrop?: boolean;
	/** Apply calibrated dark-mode tone mapping (`.lh-svg-dark-adapt`, zero `#000000` crush). */
	darkAdapted?: boolean;
}) {
	const displaySource = svgImageSource(
		svg,
		stripRootWhiteBackdrop ? { stripRootWhiteBackdrop: true } : undefined,
	);
	return (
		// The source is already an in-memory vector image; no Next image optimization.
		// eslint-disable-next-line @next/next/no-img-element
		<img
			src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(displaySource)}`}
			alt={alt}
			className={cn(darkAdapted && "lh-svg-dark-adapt", className)}
			width={width}
			height={height}
			draggable={false}
		/>
	);
}
