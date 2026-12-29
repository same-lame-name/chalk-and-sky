"use client";

import { useEffect, useRef, useState } from "react";
import type { ImageContent } from "@earendil-works/pi-ai";
import { downloadFile } from "@/components/artifacts/download";
import { ChalkWaveSlot } from "@/components/chalk-wave-slot";
import { pxToRem } from "@/src/core";
import { useSessionMermaid, type SessionImage } from "./session-overlay";

// Use session prose metrics, not the compact labels surrounding thinking/images.
const previewSize = "calc(var(--lh-prose-size) * var(--lh-prose-leading) * 5)";

/** Explicit native image data or content-addressed blob reference. Paths are never interpreted here. */
export type SubmittedImageInput = Readonly<ImageContent> & {
	readonly blobId?: string;
	readonly width?: number;
	readonly height?: number;
};

function positiveFinite(v: unknown): v is number {
	return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function imageExtForMime(mimeType: string): string {
	if (/png/i.test(mimeType)) return "png";
	if (/webp/i.test(mimeType)) return "webp";
	if (/gif/i.test(mimeType)) return "gif";
	if (/svg/i.test(mimeType)) return "svg";
	return "jpg";
}

function SubmittedImageItem({
	image,
	onOpen,
}: {
	image: SubmittedImageInput;
	onOpen?: (img: SessionImage) => void;
}) {
	const isAsyncBlob = Boolean(image.blobId);
	const src = image.blobId
		? `/api/blobs/${encodeURIComponent(image.blobId)}`
		: `data:${image.mimeType};base64,${image.data}`;
	const hasDims = positiveFinite(image.width) && positiveFinite(image.height);
	const ratio = hasDims ? image.width! / image.height! : undefined;
	const ratioStr = ratio !== undefined ? String(Math.round(ratio * 10000) / 10000) : undefined;

	// Inline data URLs are already in memory (zero network latency); blob URLs
	// hydrate asynchronously over `/api/blobs/<hash>` inside a reserved ChalkWaveSlot.
	const [decoded, setDecoded] = useState(!isAsyncBlob);
	const imgRef = useRef<HTMLImageElement | null>(null);
	useEffect(() => {
		if (!isAsyncBlob) {
			setDecoded(true);
			return;
		}
		if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
			setDecoded(true);
		}
	}, [isAsyncBlob, src]);

	const imgNode = (
		// Native accepted bytes have no remote optimization or re-encoding.
		// eslint-disable-next-line @next/next/no-img-element
		<img
			ref={imgRef}
			src={src}
			alt="Submitted image"
			width={hasDims ? image.width : undefined}
			height={hasDims ? image.height : undefined}
			draggable={false}
			onLoad={isAsyncBlob ? () => setDecoded(true) : undefined}
			onError={isAsyncBlob ? () => setDecoded(true) : undefined}
			className="block h-auto max-w-full opacity-100"
			style={{
				maxHeight: previewSize,
				maxWidth: `min(100%, ${previewSize})`,
				...(hasDims ? { aspectRatio: `${image.width} / ${image.height}` } : {}),
			}}
		/>
	);

	// Exact fluid box width matching `<img style={{ maxHeight: previewSize, maxWidth: min(100%, previewSize) }}>`
	// across desktop, reading zoom, and mobile widths (0px CLS).
	const slotWidth =
		hasDims && ratioStr
			? `min(100%, ${previewSize}, ${pxToRem(image.width!)}, calc(${previewSize} * ${ratioStr}))`
			: `min(100%, ${previewSize})`;

	const content = isAsyncBlob ? (
		<div style={!decoded ? { width: slotWidth } : undefined} className="max-w-full">
			<ChalkWaveSlot
				loaded={decoded}
				preset="image"
				aspectRatio={hasDims ? `${image.width} / ${image.height}` : undefined}
				maxHeight={previewSize}
				maxWidth={slotWidth}
				captionReserve={false}
				testId="submitted-image-slot"
			>
				{imgNode}
			</ChalkWaveSlot>
		</div>
	) : (
		imgNode
	);

	return (
		<figure className="mx-auto my-3 w-fit max-w-full">
			{onOpen ? (
				<button
					type="button"
					className="block max-w-full cursor-zoom-in"
					aria-label="Open submitted image fullscreen"
					onClick={(event) => {
						const element = event.currentTarget.querySelector("img");
						const w = element?.naturalWidth || image.width;
						const h = element?.naturalHeight || image.height;
						if (w && h) {
							const filename = `image.${imageExtForMime(image.mimeType)}`;
							const onDownload = () => {
								if (image.blobId) {
									void fetch(src)
										.then((r) => (r.ok ? r.arrayBuffer() : null))
										.then((buf) => {
											if (buf) downloadFile(filename, new Uint8Array(buf), image.mimeType);
										})
										.catch(() => {});
								} else if (image.data) {
									const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
									downloadFile(filename, bytes, image.mimeType);
								}
							};
							onOpen({ src, width: w, height: h, onDownload });
						}
					}}
				>
					{content}
				</button>
			) : (
				content
			)}
		</figure>
	);
}

export function SubmittedImages({ images }: { images?: readonly SubmittedImageInput[] }) {
	const viewer = useSessionMermaid();
	if (!images?.length) return null;
	return (
		<div className="w-full space-y-3" data-testid="submitted-images">
			{images.map((image, index) => (
				<SubmittedImageItem
					key={image.blobId ? `${image.blobId}-${index}` : index}
					image={image}
					onOpen={viewer?.openImage}
				/>
			))}
		</div>
	);
}
