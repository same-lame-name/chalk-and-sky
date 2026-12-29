"use client";

import { useSessionMermaid } from "@/components/session-overlay";
import { downloadFile } from "@/components/artifacts/download";
import { ToolCallCard } from "@/components/artifacts/tool-call-card";
import { ExhibitStage } from "@/components/exhibit-stage";
import { resolveExhibitStageBand, type ArtifactPartProps, type ImageSnapshot, type ShowImageDetails } from "@/src/core";
import { useImageSnapshot } from "./use-image-snapshot";

/**
 * The show_image card (Initiative 20 — Unified Exhibit Stage):
 * Renders learner-provided images inside one persistent full-reading-width
 * `<ExhibitStage kind="image" sizing="fixed-band" />` with centered `object-contain`
 * framing and the canonical bottom utility rail (`Image · caption · Download · Expand`).
 * Photos never invert and never show a theme plate toggle.
 */

function isShowImageDetails(value: unknown): value is ShowImageDetails {
	const v = value as Partial<ShowImageDetails> | null | undefined;
	return (
		typeof v?.snapshotId === "string" &&
		/^[a-f0-9]{64}$/.test(v.snapshotId) &&
		(v.mimeType === "image/png" || v.mimeType === "image/jpeg") &&
		typeof v.path === "string" &&
		typeof v.width === "number" &&
		typeof v.height === "number"
	);
}

/** The learner's file name, without its directory. Pure. */
function baseName(path: string): string {
	return path.split(/[\\/]/).pop() || "image";
}

/** The download name: the file's stem with the STORED format's extension
 *  (a converted or shrunk image is no longer the original bytes). Pure. */
export function imageDownloadName(image: Pick<ShowImageDetails, "path" | "mimeType">): string {
	const stem = baseName(image.path).replace(/\.[^.]*$/, "") || "image";
	return `${stem}.${image.mimeType === "image/png" ? "png" : "jpg"}`;
}

/** The image as a standalone SVG document — the shape the fullscreen
 *  overlay (an SVG viewer, sized by viewBox) takes. Pure. */
export function imageSvgDocument(image: ImageSnapshot): string {
	const { width, height } = image;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image href="data:${image.mimeType};base64,${image.data}" width="${width}" height="${height}"/></svg>`;
}

export function ImageCard({ part }: ArtifactPartProps) {
	if (part.state !== "output-available") return <ToolCallCard part={part} />;
	const image = part.output;
	if (!isShowImageDetails(image)) {
		return (
			<div className="my-4 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-4 font-ui text-sm text-[var(--dust)]">
				Image shown, but it could not be displayed.
			</div>
		);
	}
	return <StoredImageCard details={image} />;
}

function StoredImageCard({ details }: { details: ShowImageDetails }) {
	const { image, failed } = useImageSnapshot(details.snapshotId);
	const overlay = useSessionMermaid();
	if (failed && !image) {
		return (
			<div className="my-4 font-ui text-sm text-[var(--dust)]" role="status">
				Image snapshot could not be loaded.
			</div>
		);
	}
	const loaded = Boolean(image);
	const band = resolveExhibitStageBand({
		preset: "image",
		naturalWidth: details.width > 0 ? details.width : undefined,
		naturalHeight: details.height > 0 ? details.height : undefined,
	});
	const save = image
		? () => {
				const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
				downloadFile(imageDownloadName({ path: details.path, mimeType: image.mimeType }), bytes, image.mimeType);
			}
		: undefined;
	const openOverlay =
		image && overlay
			? () =>
					overlay.openFigure(imageSvgDocument(image), {
						darkAdapted: false,
						plateTone: "canvas",
						stripRootWhiteBackdrop: false,
						title: "Image",
						caption: details.caption,
						onDownload: save,
					})
			: undefined;

	return (
		<ExhibitStage
			kind="image"
			sizing="fixed-band"
			band={band}
			loaded={loaded}
			label="Image"
			caption={details.caption}
			captionTestId="image-caption"
			pendingLabel="Loading image…"
			testId={loaded ? "image-card" : "image-card-loading"}
			download={
				save
					? {
							onClick: save,
							label: "Download image",
							hint: "Download image",
							testId: "image-download",
						}
					: undefined
			}
			expand={
				openOverlay
					? {
							onClick: openOverlay,
							label: "Open image fullscreen",
							hint: "Expand",
							testId: "image-open",
						}
					: undefined
			}
			onCanvasExpand={openOverlay}
		>
			{image ? (
				// An in-memory image from the record; no Next image optimization.
				// eslint-disable-next-line @next/next/no-img-element
				<img
					src={`data:${image.mimeType};base64,${image.data}`}
					alt={details.caption ?? baseName(details.path)}
					width={image.width}
					height={image.height}
					className="block h-auto w-auto max-h-full max-w-full rounded-md object-contain"
					draggable={false}
				/>
			) : undefined}
		</ExhibitStage>
	);
}

/** Resolved presentation shared by standalone previews and unit tests. */
export function ImagePresentation({ image }: { image: ImageSnapshot & Pick<ShowImageDetails, "path" | "caption"> }) {
	const overlay = useSessionMermaid();
	const band = resolveExhibitStageBand({
		preset: "image",
		naturalWidth: image.width > 0 ? image.width : undefined,
		naturalHeight: image.height > 0 ? image.height : undefined,
	});
	const save = () => {
		const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
		downloadFile(imageDownloadName(image), bytes, image.mimeType);
	};
	const openOverlay = overlay
		? () =>
				overlay.openFigure(imageSvgDocument(image), {
					darkAdapted: false,
					plateTone: "canvas",
					stripRootWhiteBackdrop: false,
					title: "Image",
					caption: image.caption,
					onDownload: save,
				})
		: undefined;
	return (
		<ExhibitStage
			kind="image"
			sizing="fixed-band"
			band={band}
			loaded
			label="Image"
			caption={image.caption}
			captionTestId="image-caption"
			testId="image-card"
			download={{
				onClick: save,
				label: "Download image",
				hint: "Download image",
				testId: "image-download",
			}}
			expand={
				openOverlay
					? {
							onClick: openOverlay,
							label: "Open image fullscreen",
							hint: "Expand",
							testId: "image-open",
						}
					: undefined
			}
			onCanvasExpand={openOverlay}
		>
			{/* An in-memory image from the record; no Next image optimization. */}
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img
				src={`data:${image.mimeType};base64,${image.data}`}
				alt={image.caption ?? baseName(image.path)}
				width={image.width}
				height={image.height}
				className="block h-auto w-auto max-h-full max-w-full rounded-md object-contain"
				draggable={false}
			/>
		</ExhibitStage>
	);
}
