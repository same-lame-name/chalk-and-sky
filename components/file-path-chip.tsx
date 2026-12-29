import React, { Fragment } from "react";
import {
	File,
	FileArchive,
	FileAudio,
	FileCode,
	FileImage,
	FileSpreadsheet,
	FileText,
	FileVideo,
	Folder,
} from "lucide-react";
import { filePathLabel, isDirectoryReference, parseComposerTokens, splitAttachedFileBlocks } from "@/src/core";
import { CitationChip } from "./citation-chip";
import { ClassroomText } from "./classroom-text";
import { hasBlockMarkdown } from "./inline-math-text";

function fileIcon(label: string) {
	const extension = label.split(".").at(-1)?.toLowerCase();
	if (/^(png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic)$/.test(extension ?? "")) return FileImage;
	if (/^(mp3|wav|ogg|flac|m4a|aac)$/.test(extension ?? "")) return FileAudio;
	if (/^(mp4|mov|webm|mkv|avi)$/.test(extension ?? "")) return FileVideo;
	if (/^(zip|gz|tar|bz2|xz|7z|rar)$/.test(extension ?? "")) return FileArchive;
	if (/^(csv|tsv|xlsx?|ods)$/.test(extension ?? "")) return FileSpreadsheet;
	if (/^(js|jsx|ts|tsx|py|rb|rs|go|c|cpp|h|java|json|html|css|sh|yaml|yml)$/.test(extension ?? "")) return FileCode;
	if (/^(pdf|txt|md|mdx|rtf|docx?|odt|tex|epub)$/.test(extension ?? "")) return FileText;
	return File;
}

export interface FilePathChipProps {
	path: string;
	/** Editors can make the chip atomic; transcript renderers can omit this. */
	contentEditable?: false;
	className?: string;
}

/** Pure presentation: no links, open actions, HTML injection or path probing. */
export function FilePathChip({ path, contentEditable, className }: FilePathChipProps) {
	const label = filePathLabel(path);
	const Icon = isDirectoryReference(path) ? Folder : fileIcon(label);
	return (
		<span
			role="img"
			aria-label={path}
			title={path}
			contentEditable={contentEditable}
			className={`inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 align-middle font-ui text-xs text-[var(--chalk)]${className ? ` ${className}` : ""}`}
		>
			<Icon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />
			<span className="min-w-0 truncate">{label}</span>
		</span>
	);
}

/** Calm classroom pill for a browser-attached text/PDF document submitted with a message. */
export function AttachedFilePill({ name }: { name: string }) {
	const Icon = fileIcon(name);
	return (
		<span
			data-testid="attached-file-pill"
			title={name}
			className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-ui text-xs text-[var(--chalk)]"
		>
			<Icon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />
			<span className="min-w-0 truncate">{name}</span>
		</span>
	);
}

/** Ordinary learner text stays ordinary text; only quoted paths, attached documents, and tutor
 *  citations become chips. */
export function PathText({ text }: { text: string }) {
	const { text: bodyText, attachedFiles } = splitAttachedFileBlocks(text);
	return (
		<>
			{attachedFiles.length > 0 && (
				<span className="mb-1.5 flex flex-wrap gap-1.5">
					{attachedFiles.map((file, idx) => (
						<AttachedFilePill key={`${file.name}-${idx}`} name={file.name} />
					))}
				</span>
			)}
			{bodyText && parseComposerTokens(bodyText).map((part) => (
				<Fragment key={part.start}>
					{part.kind === "path" ? <FilePathChip path={part.path} />
						: part.kind === "citation" ? <CitationChip citation={part.citation} variant="transcript" />
						: hasBlockMarkdown(part.text) ? (
							<ClassroomText
								variant="block"
								mode="static"
								className="lh-student text-[length:inherit]! leading-[inherit]! whitespace-normal [&_p]:my-1.5 [&_pre]:my-2"
							>
								{part.text}
							</ClassroomText>
						)
						: <ClassroomText variant="inline">{part.text}</ClassroomText>}
				</Fragment>
			))}
		</>
	);
}
