import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute, type ImageFileResult } from "../tool-execute.ts";
import { loadLearnerImage } from "./learner-image.ts";
import type { ShowImageDetails } from "../../core/contracts.ts";
import type { ChatStore } from "../../core/ports.ts";

/**
 * show_image (issue #363): put one of the learner's image files into the
 * lesson as-is — the instant, model-free twin of `visual` with an image.
 * Teacher only, always on like the learner-filesystem set.
 *
 * The picture lands in the record only (`details` → the tool part's
 * output → ImageCard). The teacher's result is ONE text line (owner
 * decision): the image is never re-sent on later turns; read is how the
 * teacher looks at it.
 */

const showImageInput = Type.Object({
	path: Type.String({ minLength: 1, description: "Learner image path (relative or absolute)." }),
	caption: Type.Optional(Type.String({ description: "Optional short caption." })),
});

export function createShowImageTool(ctx: { chatId: string; chatStore: Pick<ChatStore, "saveImageSnapshot"> }): AgentTool<typeof showImageInput> {
	return {
		name: "show_image",
		label: "show_image",
		description:
			"Display a learner image (jpg/png/gif/webp/bmp) instantly in the session without echoing the image back to you (use `read` to inspect it).",
		parameters: showImageInput,
		execute: serverExecute("show_image", showImageInput, async ({ path, caption }, { signal }): Promise<ImageFileResult> => {
			const image = await loadLearnerImage(path, signal);
			ctx.chatStore.saveImageSnapshot(ctx.chatId, image.snapshotId, image);
			const trimmed = caption?.trim();
			const details: ShowImageDetails = {
				path: image.path,
				...(trimmed ? { caption: trimmed } : {}),
				mimeType: image.mimeType,
				snapshotId: image.snapshotId,
				width: image.width,
				height: image.height,
			};
			return { text: `Shown to the learner: ${image.path} (${image.width}×${image.height}).`, details };
		}),
	};
}
