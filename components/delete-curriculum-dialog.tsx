"use client";

import { useEffect, useState } from "react";
import { BrailleSpinner } from "@/components/braille-spinner";
import {
	ClassroomDialogCard,
	DialogCancelButton,
	DialogCheckboxRow,
	DialogConfirmButton,
	DialogInlineError,
} from "@/components/classroom-dialog-card";
import { ClassroomText } from "@/components/classroom-text";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { HostDialog } from "@/components/host-dialog";
import { VOICE } from "@/components/teacher-voice";
import type { CurriculumDeletionImpact, CurriculumSummary } from "@/src/core";

function formatSittingCounts(lessons: number, practice: number): string {
	const parts: string[] = [];
	if (lessons > 0) parts.push(`${lessons} ${lessons === 1 ? "lesson" : "lessons"}`);
	if (practice > 0) parts.push(`${practice} ${practice === 1 ? "practice sitting" : "practice sittings"}`);
	return parts.join(" and ");
}

export function DeleteCurriculumDialog({
	curriculum,
	onClose,
	onDeleted,
}: {
	curriculum: Pick<CurriculumSummary, "id" | "title"> | null;
	onClose: () => void;
	onDeleted: (id: string) => void;
}) {
	const [impact, setImpact] = useState<CurriculumDeletionImpact | null>(null);
	const [impactStatus, setImpactStatus] = useState<"loading" | "ready" | "error">("loading");
	const [deleteSessions, setDeleteSessions] = useState(false);
	const [deleteSkyNodes, setDeleteSkyNodes] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!curriculum) {
			setImpact(null);
			setImpactStatus("loading");
			setDeleteSessions(false);
			setDeleteSkyNodes(false);
			setBusy(false);
			setError(null);
			return;
		}
		setImpact(null);
		setImpactStatus("loading");
		setDeleteSessions(false);
		setDeleteSkyNodes(false);
		setError(null);
		const controller = new AbortController();
		fetch(`/api/curricula/${encodeURIComponent(curriculum.id)}?deletionImpact=1`, {
			cache: "no-store",
			signal: controller.signal,
		})
			.then((r) => (r.ok ? (r.json() as Promise<CurriculumDeletionImpact>) : Promise.reject(new Error(`HTTP ${r.status}`))))
			.then((data) => {
				if (controller.signal.aborted) return;
				setImpact(data);
				setImpactStatus("ready");
			})
			.catch(() => {
				if (controller.signal.aborted) return;
				setImpact(null);
				setImpactStatus("error");
			});
		return () => controller.abort();
	}, [curriculum]);

	if (!curriculum) return null;

	const totalLinked = impactStatus === "ready" ? (impact?.linkedLessonCount ?? 0) + (impact?.linkedPracticeCount ?? 0) : 0;
	const exclusiveSky = impactStatus === "ready" ? (impact?.exclusiveSkyNodeCount ?? 0) : 0;

	const handleDelete = async () => {
		if (busy || impactStatus === "loading") return;
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`/api/curricula/${encodeURIComponent(curriculum.id)}`, {
				method: "DELETE",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					deleteSessions,
					deleteSkyNodes: deleteSessions && deleteSkyNodes,
				}),
			});
			const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
			if (!res.ok) {
				setError(data?.error ?? `Couldn't delete right now (${res.status}).`);
				setBusy(false);
				return;
			}
			onDeleted(curriculum.id);
		} catch {
			setError(VOICE.deleteDialog.errors.network);
			setBusy(false);
		}
	};

	const frame = (
		<ClassroomDialogCard
			dialogTestId="delete-curriculum-dialog"
			title={VOICE.deleteDialog.curriculumTitle}
			titleTone="destructive"
			footer={
				<>
					<DialogCancelButton testId="delete-curriculum-cancel" disabled={busy} onClick={onClose} />
					<DialogConfirmButton
						testId="confirm-delete-curriculum"
						disabled={busy || impactStatus === "loading"}
						label={busy ? VOICE.deleteDialog.deleting : VOICE.deleteDialog.confirmCurriculum}
						tone="destructive"
						onClick={() => void handleDelete()}
					/>
				</>
			}
		>
			<div>
				<span className="block break-words font-ui text-sm font-medium text-[var(--chalk)]">
					<ClassroomText variant="inline">{curriculum.title}</ClassroomText>
				</span>
			</div>
			<p className="mt-2">
				{totalLinked > 0
					? VOICE.deleteDialog.curriculumBodyWithLinked
					: VOICE.deleteDialog.curriculumBodyNoLinked}
			</p>
			{impactStatus === "loading" && (
				<div
					role="status"
					data-testid="delete-curriculum-impact-loading"
					className="mt-4 flex min-h-[4.5rem] items-center gap-2 rounded-xl border border-[var(--line)]/60 bg-[var(--board)]/50 px-4 py-3 font-ui text-xs text-[var(--dust)]"
				>
					<BrailleSpinner decorative className="text-[var(--ink)]" />
					<span>{VOICE.deleteDialog.curriculumCheckingImpact}</span>
				</div>
			)}
			{impactStatus === "error" && (
				<p
					data-testid="delete-curriculum-impact-fallback"
					className="mt-3 font-ui text-xs leading-relaxed text-[var(--dust-faint)]"
				>
					{VOICE.deleteDialog.curriculumImpactFallback}
				</p>
			)}
			{impactStatus === "ready" && totalLinked > 0 && (
				<div className="mt-4 space-y-2.5">
					<DialogCheckboxRow
						testId="delete-curriculum-sessions"
						checkboxTestId="delete-curriculum-sessions-checkbox"
						checked={deleteSessions}
						disabled={busy}
						onChange={(next) => {
							setDeleteSessions(next);
							if (!next) setDeleteSkyNodes(false);
						}}
						title={`Also delete its ${formatSittingCounts(impact?.linkedLessonCount ?? 0, impact?.linkedPracticeCount ?? 0)}`}
						description="Removes the linked transcripts permanently from Lessons and Practice."
					/>

					<DisclosureMotion open={deleteSessions && exclusiveSky > 0}>
						{deleteSessions && exclusiveSky > 0 ? (
							<DialogCheckboxRow
								testId="delete-curriculum-sky"
								checkboxTestId="delete-curriculum-sky-checkbox"
								checked={deleteSkyNodes}
								disabled={busy}
								onChange={setDeleteSkyNodes}
								title={`Also remove ${exclusiveSky} ${exclusiveSky === 1 ? "idea" : "ideas"} those lessons added to your Sky`}
								description="Ideas and connections that only came from these lessons will be removed. Anything also covered elsewhere stays."
							/>
						) : null}
					</DisclosureMotion>
				</div>
			)}
			{error && (
				<DialogInlineError
					message={error}
					onRetry={() => void handleDelete()}
					busy={busy}
					testId="delete-curriculum-error"
					retryTestId="delete-curriculum-retry"
				/>
			)}
		</ClassroomDialogCard>
	);

	return (
		<HostDialog
			open
			frame={frame}
			aria-label="Delete curriculum"
			onClose={() => {
				if (busy) return "blocked";
				onClose();
				return "closed";
			}}
		>
			{frame.props.children}
		</HostDialog>
	);
}
