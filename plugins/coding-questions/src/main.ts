import type {
  PluginFrontendContext,
  PluginProblemRenderer,
  PluginQuestionRenderer,
  PluginSettingsSchema,
  PluginWidgetHandle,
} from "learnharness-plugin-api";
import { QUESTION_TYPE_ID, PROBLEM_TYPE_ID, type CodingPayload, type CodingQuestionPayload } from "./contract.ts";
import { mountAnswered, mountAnswerEditor, mountSubmissionEditor } from "./editor.ts";
import { mountTestResult } from "./result-view.ts";
import { mountModelSolution } from "./solution-view.ts";
import { mountSavedQuestion } from "./question-view.ts";
import { readTestResult, type CodingTestResult } from "./test-result.ts";
import {
  availableLanguagesFromReport,
  DEFAULT_SETTINGS,
  extraPathError,
  languageDisplayLabel,
  parseSettings,
  type CodingSettings,
  type DetectedRuntime,
  type RuntimeProbeReport,
} from "./settings.ts";

function mountRecordedTests(
  container: HTMLElement,
  ctx: PluginFrontendContext,
  outcome: { result: unknown } | { error: string },
  signal: AbortSignal,
  headerContainer?: HTMLElement,
  defaultOpen = false,
): () => void {
  const result = "result" in outcome ? readTestResult(outcome.result) : null;
  const failure: CodingTestResult = {
    status: "error", exitCode: null, stdout: "", stderr: "", stdoutTruncated: false, stderrTruncated: false,
    message: "error" in outcome ? outcome.error : "Saved test result is unavailable.",
  };
  return mountTestResult(container, ctx.ui, result ?? failure, signal, headerContainer, { defaultOpen });
}

function isRuntimeReport(value: unknown): value is RuntimeProbeReport {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.platform === "string" && typeof record.probedAt === "string" && Array.isArray(record.runtimes);
}

function formatRuntimeBadge(runtime: DetectedRuntime): string {
  return runtime.version === "available" ? runtime.name : `${runtime.name} ${runtime.version}`;
}

interface SettingsStore {
  get(): CodingSettings;
  apply(next: CodingSettings): void;
  subscribe(listener: (next: CodingSettings) => void): () => void;
  getReport(): RuntimeProbeReport | null;
  setReport(report: RuntimeProbeReport): void;
}

function mountSettingsView(
  container: HTMLElement,
  ctx: PluginFrontendContext,
  signal: AbortSignal,
  settingsStore: SettingsStore,
): () => void {
  if (signal.aborted) return () => {};
  const doc = container.ownerDocument;
  const root = doc.createElement("div");
  root.className = "lh-coding-settings";

  // 1. Local Runtimes Status + Refresh control
  const runtimesSection = doc.createElement("div");
  runtimesSection.className = "lh-coding-settings__section";
  const header = doc.createElement("div");
  header.className = "lh-coding-settings__header";
  const heading = doc.createElement("div");
  heading.className = "lh-coding-settings__title";
  heading.textContent = "Detected local runtimes";
  const refreshHost = doc.createElement("div");
  header.append(heading, refreshHost);

  const badgesHost = doc.createElement("div");
  badgesHost.className = "lh-coding-settings__runtimes";
  badgesHost.setAttribute("role", "status");
  badgesHost.setAttribute("aria-live", "polite");

  const trust = doc.createElement("p");
  trust.className = "lh-coding-settings__trust";
  trust.textContent = "Tests run locally with your user permissions (not sandboxed). API keys and app secrets are stripped from test environments.";

  runtimesSection.append(header, badgesHost, trust);

  // 2. Workspace Posture & Additional PATH Directories (via controlled host settings rows)
  const pathHost = doc.createElement("div");
  pathHost.className = "lh-coding-settings__path";

  root.append(runtimesSection, pathHost);
  container.append(root);

  let disposed = false;
  let probing = false;
  let lastProbeFailed = false;
  let lastReport: RuntimeProbeReport | null = settingsStore.getReport();
  const badgeHandles: Array<{ dispose(): void }> = [];
  let settingsRowsHandle: PluginWidgetHandle<PluginSettingsSchema> | undefined;
  let refreshButtonHandle: ReturnType<PluginFrontendContext["ui"]["mountRefreshButton"]> | undefined;
  let unsubNotify: (() => void) | undefined;
  let unsubSettings: (() => void) | undefined;

  const clearBadges = () => {
    for (const handle of badgeHandles.splice(0)) {
      try { handle.dispose(); } catch { /* ignore */ }
    }
    badgesHost.replaceChildren();
  };

  const buildRows = (value: CodingSettings, report: RuntimeProbeReport | null): PluginSettingsSchema => {
    const languageOptions: Array<{ value: string; label: string }> = [
      { value: "ask", label: "Ask me" },
      { value: "auto", label: "Auto (match topic)" },
    ];
    const detectedLanguages = report ? availableLanguagesFromReport(report) : [];
    for (const lang of detectedLanguages) {
      languageOptions.push({ value: lang.id, label: lang.label });
    }
    if (
      value.preferredLanguage !== "ask" &&
      value.preferredLanguage !== "auto" &&
      !detectedLanguages.some(lang => lang.id === value.preferredLanguage)
    ) {
      languageOptions.push({
        value: value.preferredLanguage,
        label: report
          ? `${languageDisplayLabel(value.preferredLanguage)} (not found on PATH)`
          : languageDisplayLabel(value.preferredLanguage),
      });
    }

    return {
      rows: [
        {
          key: "preferredLanguage",
          type: "dropdown",
          label: "Preferred language",
          description: "Choose a verified local language by default, ask once per session, or match the topic automatically.",
          value: value.preferredLanguage,
          options: languageOptions,
          async onChange(preferredLanguage: string) {
            const updated = parseSettings(await ctx.call("set-preferred-language", { preferredLanguage }));
            settingsStore.apply(updated);
          },
        },
        {
          key: "defaultWorkspace",
          type: "dropdown",
          label: "Default workspace",
          description: "Choose whether coding questions and practice problems open side-by-side in the Split Workbench or in the compact bottom dock. You can expand or tuck anytime.",
          value: value.defaultWorkspace,
          options: [
            { value: "workbench", label: "Split workspace" },
            { value: "compact", label: "Compact dock" },
          ],
          async onChange(defaultWorkspace: string) {
            const updated = parseSettings(await ctx.call("set-default-workspace", { defaultWorkspace }));
            settingsStore.apply(updated);
          },
        },
        {
          key: "extraPath",
          type: "text",
          label: "Additional PATH directories",
          description: "Optional folders prepended to PATH when probing and running tests (separate with ; on Windows or : on macOS/Linux).",
          value: value.extraPath,
          validate: extraPathError,
          async onChange(extraPath: string) {
            const updated = parseSettings(await ctx.call("set-extra-path", { extraPath }));
            settingsStore.apply(updated);
            void runProbe(true);
          },
        },
      ],
    };
  };

  const syncRows = (next: CodingSettings) => {
    if (disposed || signal.aborted) return;
    const schema = buildRows(next, lastReport);
    if (settingsRowsHandle) settingsRowsHandle.update(schema);
    else settingsRowsHandle = ctx.ui.mountSettingsRows(pathHost, schema, { signal });
  };

  const renderRuntimes = (state: { loading?: boolean; error?: string; report?: RuntimeProbeReport }) => {
    if (disposed || signal.aborted) return;
    clearBadges();
    if (state.loading) {
      const msg = doc.createElement("span");
      msg.className = "lh-coding-settings__note";
      msg.textContent = "Checking installed compilers and interpreters…";
      badgesHost.append(msg);
      return;
    }
    if (state.error) {
      const msg = doc.createElement("span");
      msg.className = "lh-coding-settings__error";
      msg.textContent = state.error;
      badgesHost.append(msg);
      return;
    }
    if (state.report) {
      lastReport = state.report;
      settingsStore.setReport(state.report);
      syncRows(settingsStore.get());
    }
    const runtimes = state.report?.runtimes ?? [];
    if (runtimes.length === 0) {
      const msg = doc.createElement("span");
      msg.className = "lh-coding-settings__note";
      msg.textContent = "No common local runtimes detected on PATH. Add compiler or interpreter folders below.";
      badgesHost.append(msg);
      return;
    }
    for (const runtime of runtimes) {
      const slot = doc.createElement("span");
      slot.className = "lh-coding-settings__badge";
      badgesHost.append(slot);
      badgeHandles.push(ctx.ui.mountBadge(slot, { text: formatRuntimeBadge(runtime) }, { signal }));
    }
  };

  const setRefreshState = (busy: boolean, failed: boolean) => {
    lastProbeFailed = failed;
    refreshButtonHandle?.update({
      refreshing: busy,
      failed,
    });
  };

  const runProbe = async (force: boolean) => {
    if (disposed || signal.aborted || probing) return;
    probing = true;
    // Only spin the Refresh runtimes button on an explicit user refresh (or PATH edit),
    // never on the passive cache-read that populates the tab on mount.
    if (force) setRefreshState(true, false);
    else if (!lastReport) renderRuntimes({ loading: true });
    let failed = false;
    try {
      const raw = await ctx.call("probe-runtimes", { refresh: force });
      if (disposed || signal.aborted) return;
      if (isRuntimeReport(raw)) {
        renderRuntimes({ report: raw });
      } else {
        failed = true;
        renderRuntimes({ error: "Could not read local runtime status." });
      }
    } catch (error) {
      if (disposed || signal.aborted) return;
      failed = true;
      renderRuntimes({ error: error instanceof Error ? error.message : "Could not check local runtimes." });
    } finally {
      probing = false;
      if (!disposed && !signal.aborted) setRefreshState(false, failed);
    }
  };

  refreshButtonHandle = ctx.ui.mountRefreshButton(refreshHost, {
    refreshing: false,
    failed: lastProbeFailed,
    idleLabel: "Refresh runtimes",
    busyLabel: "Checking…",
    doneLabel: "Runtimes updated",
    onRefresh: () => runProbe(true),
  }, { signal });

  if (lastReport) renderRuntimes({ report: lastReport });
  syncRows(settingsStore.get());
  unsubSettings = settingsStore.subscribe(syncRows);

  if (typeof ctx.onNotification === "function") {
    unsubNotify = ctx.onNotification(event => {
      if (disposed || signal.aborted || event.pluginId !== ctx.manifest?.id) return;
      if (event.topic === "runtimes-changed" && isRuntimeReport(event.data)) {
        renderRuntimes({ report: event.data });
      }
    });
  }

  void ctx.call("get-settings").then(raw => {
    if (!disposed && !signal.aborted) settingsStore.apply(parseSettings(raw));
  }).catch(() => {});
  void runProbe(false);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    unsubSettings?.();
    unsubNotify?.();
    clearBadges();
    try { refreshButtonHandle?.dispose(); } catch { /* ignore */ }
    try { settingsRowsHandle?.dispose(); } catch { /* ignore */ }
    root.remove();
  };
  signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}

export function activate(ctx: PluginFrontendContext): () => void {
  // Track question/problem IDs edited in this window so freshly submitted
  // failed/error runs auto-open Test output once while historical loads stay collapsed.
  const recentlyEditedQuestions = new Set<string>();
  const recentlyEditedProblems = new Set<string>();

  // Activation-scoped settings cache so `workspacePosture` reflects the persisted
  // learner preference in live rooms immediately without waiting for Settings to open.
  let active = true;
  let currentSettings: CodingSettings = { ...DEFAULT_SETTINGS };
  let cachedRuntimeReport: RuntimeProbeReport | null = null;
  const settingsListeners = new Set<(next: CodingSettings) => void>();
  const settingsStore: SettingsStore = {
    get: () => currentSettings,
    apply(next) {
      if (!active || ctx.signal?.aborted) return;
      if (next.revision < currentSettings.revision) return;
      const postureChanged = next.defaultWorkspace !== currentSettings.defaultWorkspace;
      currentSettings = next;
      for (const listener of settingsListeners) {
        try { listener(next); } catch { /* ignore */ }
      }
      if (postureChanged && typeof ctx.refreshRenderers === "function") {
        ctx.refreshRenderers();
      }
    },
    subscribe(listener) {
      settingsListeners.add(listener);
      return () => { settingsListeners.delete(listener); };
    },
    getReport: () => cachedRuntimeReport,
    setReport(report) {
      cachedRuntimeReport = report;
    },
  };

  let unsubSettingsNotify: (() => void) | undefined;
  if (typeof ctx.onNotification === "function") {
    unsubSettingsNotify = ctx.onNotification(event => {
      if (!active || ctx.signal?.aborted || event.pluginId !== ctx.manifest?.id) return;
      if (event.topic === "settings-changed") {
        try { settingsStore.apply(parseSettings(event.data)); } catch { /* ignore */ }
      } else if (event.topic === "runtimes-changed" && isRuntimeReport(event.data)) {
        cachedRuntimeReport = event.data;
      }
    });
  }
  if (typeof ctx.call === "function") {
    void ctx.call("get-settings").then(raw => {
      if (active && !ctx.signal?.aborted) settingsStore.apply(parseSettings(raw));
    }).catch(() => {});
  }

  const unregisterQuestion = ctx.registerQuestionRenderer({
    id: QUESTION_TYPE_ID,
    supportedContractVersions: [1],
    // Honor the learner's persisted default workspace posture across both Lessons and Practice (1-click Expand / Compact remains available).
    workspacePosture: () => currentSettings.defaultWorkspace,
    mountAnswerEditor(container, props) {
      return mountAnswerEditor(container, {
        ...props,
        onChange(state) {
          if (state.status === "ready") recentlyEditedQuestions.add(props.questionId);
          props.onChange(state);
        },
      });
    },
    mountAnswered(container, props) {
      if (props.signal.aborted) return;
      const isFreshSubmission = recentlyEditedQuestions.delete(props.questionId);
      let questionCleanup: (() => void) | undefined;
      let codeCleanup: (() => void) | undefined;
      let resultCleanup: (() => void) | undefined;
      let solutionCleanup: (() => void) | undefined;
      const dispose = () => {
        try { questionCleanup?.(); }
        finally { try { codeCleanup?.(); } finally { try { resultCleanup?.(); } finally { solutionCleanup?.(); } } }
      };
      try {
        questionCleanup = mountSavedQuestion(container, ctx.ui, props.input.question, props.signal);
        if (props.signal.aborted) return dispose;
        codeCleanup = mountAnswered(container, props);
        if (props.grading !== undefined) {
          resultCleanup = mountRecordedTests(props.footerContainer ?? container, ctx, props.grading, props.signal, props.headerContainer, isFreshSubmission);
        }
        solutionCleanup = mountModelSolution(props.footerContainer ?? container, ctx.ui, props.input.payload.modelSolution, props.signal);
        return dispose;
      } catch (error) { dispose(); throw error; }
    },
  } satisfies PluginQuestionRenderer<CodingQuestionPayload, string>);
  const unregisterProblem = ctx.registerProblemRenderer({
    id: PROBLEM_TYPE_ID,
    supportedContractVersions: [1],
    workspacePosture: () => currentSettings.defaultWorkspace,
    mountSubmissionEditor(container, props) {
      return mountSubmissionEditor(container, {
        ...props,
        onChange(state) {
          if (state.status === "ready") recentlyEditedProblems.add(props.problemId);
          props.onChange(state);
        },
      });
    },
    mountSubmitted(container, props) {
      if (props.signal.aborted) return;
      const isFreshSubmission = recentlyEditedProblems.delete(props.problemId);
      let codeCleanup: (() => void) | undefined;
      let resultCleanup: (() => void) | undefined;
      const dispose = () => { try { codeCleanup?.(); } finally { resultCleanup?.(); } };
      try {
        codeCleanup = mountAnswered(container, { input: props.input, answer: props.submission, signal: props.signal });
        if (props.processing !== undefined) {
          resultCleanup = mountRecordedTests(props.footerContainer ?? container, ctx, props.processing, props.signal, props.headerContainer, isFreshSubmission);
        }
        return dispose;
      } catch (error) { dispose(); throw error; }
    },
  } satisfies PluginProblemRenderer<CodingPayload, string>);
  const unregisterSettings =
    typeof ctx.registerSettings === "function"
      ? ctx.registerSettings((container, signal) => mountSettingsView(container, ctx, signal, settingsStore))
      : undefined;
  return () => {
    active = false;
    unsubSettingsNotify?.();
    settingsListeners.clear();
    recentlyEditedQuestions.clear();
    recentlyEditedProblems.clear();
    try { unregisterSettings?.(); }
    finally {
      try { unregisterProblem(); }
      finally { unregisterQuestion(); }
    }
  };
}
