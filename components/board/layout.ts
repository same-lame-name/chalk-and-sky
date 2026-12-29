/**
 * BOARD GEOMETRY (REVAMP-SPEC §3.4, F3). One place for the measures the
 * board is built on, so items never hard-code widths.
 *
 * COLUMN: the reading column (comfortable 46rem default; Focused 39rem / Wide 62rem via --lh-col-w).
 * DOCK: the ledge and the docks matching COLUMN (+3rem for padding/breathing room).
 * DOCK_W_PX: baseline px width used for marginalia math.
 */
export const COLUMN = "mx-auto w-full max-w-[var(--lh-col-w,46rem)] px-6";
export const DOCK = "mx-auto w-full max-w-[calc(var(--lh-col-w,46rem)+3rem)] px-4";
/** Canonical composer/dock width shared across Home, `/chat/new`, `/curricula/new`, and active rooms. */
export const BOARD_DOCK = DOCK;
/** Canonical bottom-floor clearance shared across Main Dock, Home, Sky, Draft rooms,
 *  Plugin session ledges, and docked Side-Chat so every bottom composer aligns on one baseline. */
export const BOARD_DOCK_FLOOR = "pb-5";
/** Docked right-pane padding keeping the Side-Chat composer flush with BOARD_DOCK_FLOOR. */
export const DOCKED_SIDE_THREAD_PADDING = "px-3 pt-3 pb-5";
export const DOCK_W_PX = 46 * 16;
/** The plan corner appears from this width (EXPERIENCE-PLAN "The plan"). */
export const PLAN_CORNER_MIN_PX = 1180;
