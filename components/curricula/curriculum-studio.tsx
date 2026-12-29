"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Chat, type ChatLiveTelemetry } from "@/components/chat";
import { type CompanionPanelItem } from "@/components/companion-sidebar";
import { DeleteCurriculumDialog } from "@/components/delete-curriculum-dialog";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { useFileDropTarget } from "@/components/file-drop-context";
import { useInteractionLayers } from "@/components/interaction-layers";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useNavigationTitle, useOptionalNavigationHistory } from "@/components/platform/navigation-history";
import {
	attachCurriculumDroppedFiles,
	formatAttachmentPersistError,
	persistCurriculumDocuments,
	stashUnitDraftPrefill,
} from "@/components/platform/start-curriculum";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";
import { CurriculaPathIcon } from "@/components/room-rail";
import { useServerEvent } from "@/components/server-events";
import { parseSessionSeed } from "@/components/session-seed";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { highlightArrivalElement, waitForArrivalElement } from "@/components/platform/arrival-spotlight";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import {
	cliContextWindowOf,
	isSessionBeforeReset,
	isUnitCompletedStatus,
	measuredContextTokens,
	resolveSidebarMode,
	type StagedAttachment,
	type CurriculaColorOverrides,
	type CurriculaViewMode,
	type CurriculumSessionRole,
	type CurriculumSnapshot,
	type CurriculumUnit,
	type LhMessage,
	type SidebarMode,
	type UserSettings,
} from "@/src/core";
import { CurriculumAtlas } from "./curriculum-atlas";
import { CurriculumDraftStudio } from "./curriculum-draft-studio";
import { CurriculumMobileAccordion } from "./curriculum-mobile-accordion";
import { CurriculumPatchBanner } from "./curriculum-patch-banner";
import { CurriculumShapingOutline } from "./curriculum-shaping-outline";
import { CurriculumStepSidebar } from "./curriculum-step-sidebar";
import { CurriculumTopBar, type ActiveStudioView } from "./curriculum-top-bar";

export interface CurriculumStudioProps {
	initialSnapshot: CurriculumSnapshot;
	architectSeedJson: string;
	initialSpacedRevisits?: boolean;
	initialDefaultView?: CurriculaViewMode;
	initialCurriculaColors?: CurriculaColorOverrides;
	initialStepSheetWidthPx?: number | null;
}

/**
 * Unified Native Curriculum Studio (`workbench.db v12`):
 * - Draft Posture: `<CurriculumDraftStudio>` full-bleed `<Chat />` + shaping outline + full map.
 * - Active / Completed Posture: `<CurriculumTopBar>` + `[Path | Discuss]` + in-room `[Folio | Syllabus]`
 *   + `<CurriculumStepSidebar>` + live `Discuss` telemetry + zero-reload deep links.
 */
export function CurriculumStudio({
	initialSnapshot,
	architectSeedJson,
	initialSpacedRevisits = false,
	initialDefaultView = "atlas",
	initialCurriculaColors = {},
	initialStepSheetWidthPx = null,
}: CurriculumStudioProps) {
	const router = useRouter();
	const searchParams = useSearchParams();
	const interactions = useInteractionLayers();
	const navHistory = useOptionalNavigationHistory();
	const initialSeed = useMemo(() => parseSessionSeed(architectSeedJson), [architectSeedJson]);

	const tabParam = searchParams?.get("tab");
	const sideThreadParam = searchParams?.get("sideThread") || undefined;

	const [snapshot, setSnapshot] = useState<CurriculumSnapshot>(initialSnapshot);
	const [spacedRevisits, setSpacedRevisits] = useState<boolean>(initialSpacedRevisits);
	const [pathView, setPathView] = useState<CurriculaViewMode>(initialDefaultView);
	const [curriculaColors, setCurriculaColors] = useState<CurriculaColorOverrides>(initialCurriculaColors);
	const [activeView, setActiveView] = useState<ActiveStudioView>(
		tabParam === "discuss" ? "discuss" : "path",
	);
	const [shapingFullMapOpen, setShapingFullMapOpen] = useState(false);
	const [nowMs] = useState(() => Date.now());

	// Step selection (right sheet closed at rest; `?unit=` only frames on Atlas).
	const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
	const lastSelectedUnitIdRef = useRef<string | null>(null);
	const tileRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

	const [activating, setActivating] = useState(false);
	const [architectBusy, setArchitectBusy] = useState(false);
	const [patchBusy, setPatchBusy] = useState(false);
	const [patchError, setPatchError] = useState<string | null>(null);
	const [launchingAction, setLaunchingAction] = useState<
		"lesson" | "practice" | "skip_challenge" | "fresh_lesson" | "fresh_practice" | null
	>(null);

	// Live Discuss chat mount, deep-link side-thread, & live telemetry.
	const [discussMounted, setDiscussMounted] = useState(tabParam === "discuss");
	const [discussMessagesOverride, setDiscussMessagesOverride] = useState<LhMessage[] | null>(null);
	const [discussSideThreadId, setDiscussSideThreadId] = useState<string | undefined>(sideThreadParam);
	const [discussFocusToken, setDiscussFocusToken] = useState(0);
	const [discussTelemetry, setDiscussTelemetry] = useState<ChatLiveTelemetry | null>(null);
	const discussNeedsFreshSeedRef = useRef(false);

	// Composer seed for Shaping (`Ask to tweak`) & Active Discuss (`Discuss this step`).
	const [composerSeed, setComposerSeed] = useState<{ text: string; nonce: number } | null>(null);
	const seedNonceRef = useRef(0);

	// Viewport & sidebar mode (narrow widths adapt to Syllabus).
	const [isNarrow, setIsNarrow] = useState(false);
	const [sidebarMode, setSidebarMode] = useState<SidebarMode>("inline");
	const [sidebarMounted, setSidebarMounted] = useState(false);

	// In-room Delete dialog state & Atlas drop notice.
	const [deletingOpen, setDeletingOpen] = useState(false);
	const [dropNotice, setDropNotice] = useState<string | null>(null);

	const { curriculum, units, sessions, sources, upNextUnitIds } = snapshot;
	const isDraft = curriculum.status === "draft";
	const focusUnitParam = searchParams?.get("unit") || null;

	useNavigationTitle(curriculum.title);

	useEffect(() => {
		if (window.scrollY !== 0) window.scrollTo(0, 0);
		const syncViewport = () => {
			const w = window.innerWidth;
			setIsNarrow(w < 760);
			setSidebarMode(resolveSidebarMode(w));
		};
		syncViewport();
		setSidebarMounted(true);
		window.addEventListener("resize", syncViewport);
		return () => window.removeEventListener("resize", syncViewport);
	}, []);

	useEffect(() => {
		if (!dropNotice) return;
		const t = window.setTimeout(() => setDropNotice(null), 4000);
		return () => window.clearTimeout(t);
	}, [dropNotice]);

	useSettingsSaved((section) => {
		if (section !== "curricula") return;
		fetch("/api/settings", { cache: "no-store" })
			.then((r) => (r.ok ? (r.json() as Promise<{ settings?: UserSettings | null }>) : null))
			.then((data) => {
				if (!data?.settings?.curricula) return;
				setSpacedRevisits(data.settings.curricula.spacedRevisits ?? false);
				setPathView(data.settings.curricula.defaultView ?? "atlas");
				setCurriculaColors(data.settings.curricula.colors ?? {});
			})
			.catch(() => {});
	});

	const handleChangePathView = useCallback((next: CurriculaViewMode) => {
		setPathView(next);
		void fetch("/api/settings/curricula", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ defaultView: next }),
		})
			.then((r) => {
				if (r.ok) notifySettingsSaved("curricula");
			})
			.catch(() => {});
	}, []);

	const refreshSnapshot = useCallback(async () => {
		try {
			const res = await fetch(`/api/curricula/${encodeURIComponent(curriculum.id)}`, {
				cache: "no-store",
			});
			if (!res.ok) return;
			const next = (await res.json()) as CurriculumSnapshot;
			setSnapshot(next);
		} catch {
			// Ignore transient SSE refresh errors.
		}
	}, [curriculum.id]);

	useServerEvent("curriculum-changed", (ev) => {
		if (ev.curriculumId && ev.curriculumId !== curriculum.id) return;
		void refreshSnapshot();
	});

	useEffect(() => {
		if (selectedUnitId && !units.some((u) => u.id === selectedUnitId)) {
			setSelectedUnitId(null);
		}
	}, [selectedUnitId, units]);

	const selectedUnit = useMemo(
		() => (selectedUnitId ? units.find((u) => u.id === selectedUnitId) ?? null : null),
		[selectedUnitId, units],
	);

	const handleSelectUnit = useCallback((unitId: string | null) => {
		if (unitId) lastSelectedUnitIdRef.current = unitId;
		setSelectedUnitId(unitId);
	}, []);

	const closeStepSheetAndRestoreFocus = useCallback(() => {
		const returnId = lastSelectedUnitIdRef.current;
		setSelectedUnitId(null);
		if (returnId) {
			requestAnimationFrame(() => {
				tileRefs.current.get(returnId)?.focus();
			});
		}
	}, []);

	// Escape closes docked desktop Step sheet cleanly via InteractionLayers & restores tile focus.
	useEffect(() => {
		if (isDraft || activeView !== "path" || !selectedUnit || sidebarMode !== "inline") return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			if (interactions.getActiveModal() || interactions.getTopLayer()?.kind === "popup") return;
			interactions.claimEscape(e);
			e.stopPropagation();
			closeStepSheetAndRestoreFocus();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isDraft, activeView, selectedUnit, sidebarMode, interactions, closeStepSheetAndRestoreFocus]);

	const syncStudioTabHref = useCallback(
		(nextView: ActiveStudioView, opts?: { preserveHash?: boolean }) => {
			if (typeof window === "undefined") return;
			const expectedPath = `/curricula/${encodeURIComponent(curriculum.id)}`;
			const url = new URL(window.location.href);
			if (nextView === "discuss") {
				url.searchParams.set("tab", "discuss");
			} else {
				url.searchParams.delete("tab");
				url.searchParams.delete("sideThread");
			}
			const hash = opts?.preserveHash ? url.hash : "";
			const nextHref = `${url.pathname}${url.search}${hash}`;
			if (navHistory) {
				navHistory.syncCurrentHref(nextHref, expectedPath);
			} else {
				try {
					window.history.replaceState(window.history.state, "", nextHref);
				} catch {
					/* ignore */
				}
			}
		},
		[curriculum.id, navHistory],
	);

	const openDiscussView = useCallback(
		async (opts?: { seedText?: string; messageId?: string; sideThreadId?: string }) => {
			setSelectedUnitId(null);
			if (!discussMounted && discussNeedsFreshSeedRef.current) {
				try {
					const res = await fetch(`/api/chats/${encodeURIComponent(curriculum.architectChatId)}`, {
						cache: "no-store",
					});
					if (res.ok) {
						const data = (await res.json()) as { chat?: { messages?: LhMessage[] }; messages?: LhMessage[] };
						const msgs = data.chat?.messages ?? data.messages;
						if (Array.isArray(msgs)) setDiscussMessagesOverride(msgs);
					}
				} catch {
					// Fallback to initial seed if fetch fails.
				} finally {
					discussNeedsFreshSeedRef.current = false;
				}
			}
			if (opts?.sideThreadId) {
				setDiscussSideThreadId(opts.sideThreadId);
			}
			setDiscussMounted(true);
			setActiveView("discuss");
			syncStudioTabHref("discuss", { preserveHash: Boolean(opts?.messageId) });
			if (opts?.seedText) {
				const nonce = ++seedNonceRef.current;
				setComposerSeed({ text: opts.seedText, nonce });
			} else if (!opts?.messageId && !opts?.sideThreadId) {
				setDiscussFocusToken((t) => t + 1);
			}
			if (opts?.sideThreadId || opts?.messageId) {
				requestAnimationFrame(() => {
					if (opts.sideThreadId) {
						window.dispatchEvent(
							new CustomEvent("lh:open-side-thread", { detail: { threadId: opts.sideThreadId } }),
						);
					}
					if (opts.messageId) {
						const targetId = `message-${opts.messageId}`;
						waitForArrivalElement(
							() => document.getElementById(targetId),
							(el) => {
								window.dispatchEvent(
									new CustomEvent("lh:message-hash-jump", { detail: { messageId: opts.messageId } }),
								);
								highlightArrivalElement(el, { kind: "source", durationMs: 2200 });
							},
							2200,
						);
					}
				});
			}
		},
		[curriculum.architectChatId, discussMounted, syncStudioTabHref],
	);

	// React to `?tab=discuss` / `?sideThread=` URL changes and zero-reload `lh:curriculum-open-discuss`.
	useEffect(() => {
		if (tabParam === "discuss") {
			const hash = typeof window !== "undefined" ? window.location.hash : "";
			const messageId = hash.startsWith("#message-")
				? decodeURIComponent(hash.slice("#message-".length))
				: undefined;
			void openDiscussView({ messageId, sideThreadId: sideThreadParam });
		}
	}, [tabParam, sideThreadParam, openDiscussView]);

	useEffect(() => {
		const onOpenDiscuss = (ev: Event) => {
			const detail = (ev as CustomEvent<{ messageId?: string; sideThreadId?: string }>).detail;
			void openDiscussView({
				messageId: detail?.messageId,
				sideThreadId: detail?.sideThreadId,
			});
		};
		window.addEventListener("lh:curriculum-open-discuss", onOpenDiscuss);
		return () => window.removeEventListener("lh:curriculum-open-discuss", onOpenDiscuss);
	}, [openDiscussView]);

	useFileDropTarget({
		active: !isDraft && activeView === "path",
		priority: 60,
		policy: "chat",
		label: "Drop books, notes, or folders to add to Materials",
		onAcceptFiles: (files, directories) => {
			void attachCurriculumDroppedFiles({
				curriculumId: curriculum.id,
				files,
				directories,
				resolvePath: typeof window !== "undefined" ? window.lh?.getPathForFile : undefined,
			}).then(({ addedCount, notice }) => {
				if (notice) setDropNotice(notice);
				if (addedCount > 0) void refreshSnapshot();
			});
		},
		onPasteFiles: (files) => {
			void attachCurriculumDroppedFiles({
				curriculumId: curriculum.id,
				files,
				resolvePath: typeof window !== "undefined" ? window.lh?.getPathForFile : undefined,
			}).then(({ addedCount, notice }) => {
				if (notice) setDropNotice(notice);
				if (addedCount > 0) void refreshSnapshot();
			});
		},
	});

	const handleBeforeSendAttachments = useCallback(
		async (items: readonly StagedAttachment[]) => {
			const result = await persistCurriculumDocuments(curriculum.id, items);
			if (result.attached > 0) void refreshSnapshot();
			if (result.failed.length > 0) {
				const msg = formatAttachmentPersistError(result.failed);
				setDropNotice(msg);
				throw new Error(msg);
			}
			if (result.notices.length > 0) setDropNotice(result.notices[0]!);
			return result.indexedItems;
		},
		[curriculum.id, refreshSnapshot],
	);

	const commitRenameValue = useCallback(
		async (rawNext: string) => {
			const trimmed = rawNext.trim();
			if (!trimmed || trimmed === curriculum.title) return;
			setSnapshot((prev) => ({ ...prev, curriculum: { ...prev.curriculum, title: trimmed } }));
			await fetch(`/api/curricula/${encodeURIComponent(curriculum.id)}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ title: trimmed }),
			}).catch(() => {});
		},
		[curriculum.id, curriculum.title],
	);

	const handleActivate = useCallback(async () => {
		if (activating || architectBusy || units.length === 0) return;
		setActivating(true);
		try {
			const res = await fetch(`/api/curricula/${encodeURIComponent(curriculum.id)}/activate`, {
				method: "POST",
			});
			const next = (await res.json().catch(() => null)) as (CurriculumSnapshot & { error?: string }) | null;
			if (!res.ok || !next?.curriculum) {
				setDropNotice(next?.error ?? `Could not begin this path (${res.status}).`);
				return;
			}
			discussNeedsFreshSeedRef.current = true;
			setShapingFullMapOpen(false);
			setSelectedUnitId(null);
			setActiveView("path");
			setSnapshot(next);
		} catch {
			setDropNotice("Could not begin this path. Please try again.");
		} finally {
			setActivating(false);
		}
	}, [activating, architectBusy, curriculum.id, units.length]);

	const handlePatchAction = useCallback(
		async (action: "apply" | "discard") => {
			if (patchBusy) return;
			setPatchBusy(true);
			setPatchError(null);
			try {
				const res = await fetch(`/api/curricula/${encodeURIComponent(curriculum.id)}/patch`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ action }),
				});
				const data = (await res.json().catch(() => null)) as (CurriculumSnapshot & { error?: string }) | null;
				if (!res.ok || !data) {
					setPatchError(data?.error ?? `Could not ${action} update (${res.status}).`);
					return;
				}
				setSnapshot(data);
			} finally {
				setPatchBusy(false);
			}
		},
		[curriculum.id, patchBusy],
	);

	const handleLaunchUnit = useCallback(
		async (
			unit: CurriculumUnit,
			role: CurriculumSessionRole,
			opts?: { fresh?: boolean; problemId?: string },
		) => {
			if (launchingAction !== null) return;
			setLaunchingAction(
				opts?.fresh && role === "lesson"
					? "fresh_lesson"
					: opts?.fresh && role === "practice"
						? "fresh_practice"
						: role,
			);
			try {
				const endpoint =
					role === "lesson"
						? "start-lesson"
						: role === "skip_challenge"
							? "start-skip-challenge"
							: "start-practice";
				const body: Record<string, unknown> = {};
				if (opts?.fresh) body.fresh = true;
				if (opts?.problemId) body.problemId = opts.problemId;
				const res = await fetch(
					`/api/curricula/${encodeURIComponent(curriculum.id)}/units/${encodeURIComponent(unit.id)}/${endpoint}`,
					{
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(body),
					},
				);
				if (!res.ok) return;
				const data = (await res.json()) as {
					chatId?: string;
					resumed?: boolean;
					suggestedOpeningPrompt?: string;
				};
				if (data.chatId) {
					if (!data.resumed && data.suggestedOpeningPrompt) {
						stashUnitDraftPrefill(data.chatId, data.suggestedOpeningPrompt);
					}
					const chatHref = `/chat/${encodeURIComponent(data.chatId)}`;
					notifyNavigationPending(chatHref);
					router.push(chatHref);
				}
			} finally {
				setLaunchingAction(null);
			}
		},
		[curriculum.id, launchingAction, router],
	);

	const handleUnitPatch = useCallback(
		async (unitId: string, body: Record<string, unknown>) => {
			await fetch(
				`/api/curricula/${encodeURIComponent(curriculum.id)}/units/${encodeURIComponent(unitId)}`,
				{
					method: "PATCH",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body),
				},
			);
			void refreshSnapshot();
		},
		[curriculum.id, refreshSnapshot],
	);

	const handleBypassUnit = useCallback(
		async (unitId: string) => {
			await fetch(
				`/api/curricula/${encodeURIComponent(curriculum.id)}/units/${encodeURIComponent(unitId)}/bypass`,
				{ method: "POST" },
			);
			void refreshSnapshot();
		},
		[curriculum.id, refreshSnapshot],
	);

	const handleDeletedCurriculum = useCallback(
		(deletedId: string) => {
			setDeletingOpen(false);
			navHistory?.tombstone(`/curricula/${encodeURIComponent(deletedId)}`);
			notifyNavigationPending("/");
			router.replace("/");
		},
		[navHistory, router],
	);

	const activeArchitectMessages = discussMessagesOverride ?? initialSeed.initialMessages;
	const fallbackContextTokens = useMemo(
		() => measuredContextTokens(activeArchitectMessages),
		[activeArchitectMessages],
	);
	const fallbackCliContextWindow = useMemo(
		() => cliContextWindowOf(activeArchitectMessages),
		[activeArchitectMessages],
	);

	const { dueRevisitUnitIds, nextUpcomingRevisitLabel } = useMemo(() => {
		const dueIds: string[] = [];
		let earliestUpcomingDays: number | null = null;
		const msPerDay = 86_400_000;
		for (const u of units) {
			if (u.revisitFlaggedReason) {
				dueIds.push(u.id);
				continue;
			}
			if (spacedRevisits && isUnitCompletedStatus(u.status) && u.revisitDueAt) {
				const dueMs = Date.parse(u.revisitDueAt);
				if (!Number.isFinite(dueMs)) continue;
				if (dueMs <= nowMs) dueIds.push(u.id);
				else {
					const days = Math.max(1, Math.ceil((dueMs - nowMs) / msPerDay));
					if (earliestUpcomingDays === null || days < earliestUpcomingDays) earliestUpcomingDays = days;
				}
			}
		}
		const label =
			spacedRevisits && dueIds.length === 0 && earliestUpcomingDays !== null
				? earliestUpcomingDays === 1
					? "Next revisit in 1 day"
					: `Next revisit in ${earliestUpcomingDays} days`
				: null;
		return { dueRevisitUnitIds: dueIds, nextUpcomingRevisitLabel: label };
	}, [units, spacedRevisits, nowMs]);

	const handleJumpToRevisit = useCallback(() => {
		if (dueRevisitUnitIds.length === 0) return;
		const curIdx = selectedUnitId ? dueRevisitUnitIds.indexOf(selectedUnitId) : -1;
		handleSelectUnit(dueRevisitUnitIds[(curIdx + 1) % dueRevisitUnitIds.length]!);
	}, [dueRevisitUnitIds, selectedUnitId, handleSelectUnit]);

	const unitIdsWithPriorLesson = useMemo(() => {
		const resetByUnitId = new Map(units.map((u) => [u.id, u.resetAtMs]));
		const set = new Set<string>();
		for (const s of sessions) {
			if (s.role === "lesson" && !isSessionBeforeReset(s.createdAt, resetByUnitId.get(s.unitId))) {
				set.add(s.unitId);
			}
		}
		return set;
	}, [sessions, units]);
	const hasPriorLessonOf = useCallback(
		(unitId: string) => unitIdsWithPriorLesson.has(unitId),
		[unitIdsWithPriorLesson],
	);

	const curriculaColorStyle = useMemo(
		() =>
			({
				"--curr-active": curriculaColors.active || "var(--ink)",
				"--curr-solid": curriculaColors.solid || "var(--tick)",
				"--curr-revisit": curriculaColors.revisit || "var(--caution)",
				"--curr-prereq": curriculaColors.prerequisite || "var(--chalk-soft)",
				"--curr-unlock": curriculaColors.unlocks || "var(--ink)",
			}) as React.CSSProperties,
		[curriculaColors],
	);

	const shapingCompanionPanels = useMemo<readonly CompanionPanelItem[]>(() => {
		if (!isDraft || units.length === 0) return [];
		return [
			{
				id: "curriculum-draft-outline",
				label: "Draft path",
				title: "Draft path",
				icon: <CurriculaPathIcon className="size-3.5" />,
				content: (
					<CurriculumShapingOutline
						milestones={curriculum.milestones}
						units={units}
						onOpenFullMap={() => setShapingFullMapOpen(true)}
						onAskToTweak={(unit) => {
							const nonce = ++seedNonceRef.current;
							setComposerSeed({ text: `About “${unit.title}”: `, nonce });
						}}
					/>
				),
			},
		];
	}, [isDraft, curriculum.milestones, units]);

	const deleteDialog = (
		<DeleteCurriculumDialog
			curriculum={deletingOpen ? { id: curriculum.id, title: curriculum.title } : null}
			onClose={() => setDeletingOpen(false)}
			onDeleted={handleDeletedCurriculum}
		/>
	);

	if (isDraft) {
		return (
			<>
				<CurriculumDraftStudio
					initialSeed={initialSeed}
					curriculum={curriculum}
					units={units}
					sources={sources}
					problemsByUnit={snapshot.problemsByUnit}
					upNextUnitIds={upNextUnitIds}
					shapingFullMapOpen={shapingFullMapOpen}
					pathView={pathView}
					onChangePathView={handleChangePathView}
					onRequestDelete={() => setDeletingOpen(true)}
					activating={activating}
					architectBusy={architectBusy}
					shapingCompanionPanels={shapingCompanionPanels}
					composerSeed={composerSeed}
					onSeedComposer={(text) => {
						const nonce = ++seedNonceRef.current;
						setComposerSeed({ text, nonce });
					}}
					onCloseFullMap={() => setShapingFullMapOpen(false)}
					onActivate={() => void handleActivate()}
					onRefreshSnapshot={() => void refreshSnapshot()}
					onRenameTitle={(next) => void commitRenameValue(next)}
					onBusyChange={setArchitectBusy}
					onBeforeSendAttachments={handleBeforeSendAttachments}
				/>
				{deleteDialog}
			</>
		);
	}

	const completedCount = units.filter((u) => isUnitCompletedStatus(u.status)).length;
	const exploredOnlyCount = units.filter((u) => u.status === "explored").length;
	const showListInPath = isNarrow || pathView === "list";
	const stepSheetOpen = activeView === "path" && selectedUnit !== null;

	return (
		<div
			data-testid="curriculum-active-studio"
			style={curriculaColorStyle}
			className="relative flex h-dvh w-full flex-col overflow-hidden bg-[var(--board)]"
		>
			<RoomArrivalCurtain label="Opening the curriculum…" />

			<CurriculumTopBar
				curriculum={curriculum}
				completedCount={completedCount}
				totalUnits={units.length}
				exploredOnlyCount={exploredOnlyCount}
				nextUpcomingRevisitLabel={nextUpcomingRevisitLabel}
				activeView={activeView}
				pathView={pathView}
				isNarrow={isNarrow}
				sources={sources}
				turns={discussTelemetry?.turns ?? initialSeed.initialTurns}
				contextTokens={discussTelemetry?.contextTokens ?? fallbackContextTokens}
				cliContextWindow={discussTelemetry?.cliContextWindow ?? fallbackCliContextWindow}
				pricing={discussTelemetry?.pricing ?? initialSeed.initialPricing}
				initialModels={initialSeed.initialModels}
				initialChatSettings={initialSeed.initialChatSettings}
				onSelectView={(v) => {
					if (v === "discuss") {
						void openDiscussView();
					} else {
						setActiveView("path");
						syncStudioTabHref("path");
					}
				}}
				onChangePathView={handleChangePathView}
				onCommitRename={(next) => void commitRenameValue(next)}
				onRequestDelete={() => setDeletingOpen(true)}
				onRefreshSnapshot={() => void refreshSnapshot()}
			/>

			<DisclosureMotion open={curriculum.pendingPatch !== null}>
				{curriculum.pendingPatch ? (
					<CurriculumPatchBanner
						curriculumId={curriculum.id}
						milestones={curriculum.milestones}
						units={units}
						patch={curriculum.pendingPatch}
						busy={patchBusy}
						error={patchError}
						showPreviewOnPath={activeView === "discuss"}
						onPreviewOnPath={() => {
							setActiveView("path");
							syncStudioTabHref("path");
						}}
						onApply={() => void handlePatchAction("apply")}
						onDiscard={() => void handlePatchAction("discard")}
					/>
				) : null}
			</DisclosureMotion>

			<div className="relative flex min-h-0 flex-1 overflow-hidden">
				<div
					data-testid="curriculum-path-layer"
					aria-hidden={activeView !== "path"}
					className={cn(
						"relative flex min-h-0 flex-1 overflow-hidden",
						activeView !== "path" && "hidden",
					)}
				>
					<div className="relative min-h-0 min-w-0 flex-1">
						{showListInPath ? (
							<CurriculumMobileAccordion
								curriculumId={curriculum.id}
								goal={curriculum.goal}
								milestones={curriculum.milestones}
								units={units}
								upNextUnitIds={upNextUnitIds}
								selectedUnitId={selectedUnitId}
								focusUnitId={focusUnitParam}
								pendingPatch={curriculum.pendingPatch}
								spacedRevisitsEnabled={spacedRevisits}
								dueRevisitCount={dueRevisitUnitIds.length}
								onJumpToRevisit={handleJumpToRevisit}
								sheetOpen={stepSheetOpen}
								onLaunchUnit={(unit, role) => void handleLaunchUnit(unit, role)}
								hasPriorLessonOf={hasPriorLessonOf}
								launchingAction={launchingAction}
								onSelectUnit={handleSelectUnit}
								tileRefs={tileRefs}
							/>
						) : (
							<CurriculumAtlas
								curriculumId={curriculum.id}
								goal={curriculum.goal}
								milestones={curriculum.milestones}
								units={units}
								upNextUnitIds={upNextUnitIds}
								selectedUnitId={selectedUnitId}
								focusUnitId={focusUnitParam}
								pendingPatch={curriculum.pendingPatch}
								spacedRevisitsEnabled={spacedRevisits}
								dueRevisitCount={dueRevisitUnitIds.length}
								onJumpToRevisit={handleJumpToRevisit}
								sheetOpen={stepSheetOpen}
								onLaunchUnit={(unit, role) => void handleLaunchUnit(unit, role)}
								hasPriorLessonOf={hasPriorLessonOf}
								launchingAction={launchingAction}
								onSelectUnit={handleSelectUnit}
								tileRefs={tileRefs}
							/>
						)}
					</div>

					<CurriculumStepSidebar
						currentRevision={curriculum.currentRevision}
						milestones={curriculum.milestones}
						selectedUnit={selectedUnit}
						allUnits={units}
						upNextUnitIds={upNextUnitIds}
						sessions={sessions}
						problemsByUnit={snapshot.problemsByUnit}
						skyNodeNames={snapshot.skyNodeNames}
						spacedRevisitsEnabled={spacedRevisits}
						nowMs={nowMs}
						sidebarMode={sidebarMode}
						sidebarMounted={sidebarMounted}
						initialWidthPx={initialStepSheetWidthPx}
						launchingAction={launchingAction}
						hasPriorLessonOf={hasPriorLessonOf}
						onClose={closeStepSheetAndRestoreFocus}
						onLaunchUnit={(unit, role, opts) => void handleLaunchUnit(unit, role, opts)}
						onUnitPatch={(unitId, body) => void handleUnitPatch(unitId, body)}
						onBypassUnit={(unitId) => void handleBypassUnit(unitId)}
						onDiscussStep={(unit) => void openDiscussView({ seedText: `About “${unit.title}”: ` })}
						onSelectUnit={(id) => handleSelectUnit(id)}
					/>
				</div>

				{discussMounted && (
					<div
						data-testid="curriculum-discuss-layer"
						aria-hidden={activeView !== "discuss"}
						className={cn(
							"min-h-0 flex-1 overflow-hidden",
							activeView !== "discuss" && "hidden",
						)}
					>
						<Chat
							{...initialSeed}
							initialMessages={discussMessagesOverride ?? initialSeed.initialMessages}
							initialSideThreadId={discussSideThreadId ?? initialSeed.initialSideThreadId}
							title={curriculum.title}
							disableCurtain
							surfaceActive={activeView === "discuss"}
							shortcutPath={`/curricula/${encodeURIComponent(curriculum.id)}`}
							headerSlot={null}
							containerClassName="flex h-full min-h-0"
							composerPlaceholder={VOICE.placeholders.discuss}
							composerSeed={composerSeed}
							autoFocusToken={discussFocusToken}
							onBeforeSendAttachments={handleBeforeSendAttachments}
							onTelemetryChange={setDiscussTelemetry}
						/>
					</div>
				)}
			</div>

			{dropNotice && (
				<div
					role="status"
					aria-live="polite"
					data-testid="atlas-drop-notice"
					className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] px-4 py-2 font-ui text-xs text-[var(--chalk)] shadow-lg"
				>
					{dropNotice}
				</div>
			)}

			{deleteDialog}
		</div>
	);
}
