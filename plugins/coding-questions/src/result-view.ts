import type { PluginFrontendContext } from "learnharness-plugin-api";
import { createCopyButton } from "./copy-button.ts";
import { mountDisclosure } from "./disclosure.ts";
import { parseTestOutputDigest, type TestDigestCase } from "./test-digest.ts";
import type { CodingTestResult } from "./test-result.ts";

const DEFAULT_VISIBLE_CASES = 6;

function buildCopyPayload(result: CodingTestResult): string {
  const parts: string[] = [];
  if (result.message) parts.push(result.message);
  if (result.stdout !== "") parts.push(result.stdout);
  if (result.stderr !== "") parts.push(result.stderr);
  return parts.join(parts.length > 1 ? "\n" : "");
}

function renderCaseRow(doc: Document, item: TestDigestCase): HTMLLIElement {
  const row = doc.createElement("li");
  row.className = "lh-coding-digest__row";
  row.dataset.caseStatus = item.status;

  const head = doc.createElement("div");
  head.className = "lh-coding-digest__row-head";

  const dot = doc.createElement("span");
  dot.className = "lh-coding-digest__dot";
  dot.setAttribute("aria-hidden", "true");

  const label = doc.createElement("span");
  label.className = "lh-coding-digest__case-label";
  label.textContent = item.label;

  head.append(dot, label);

  if (item.input) {
    const inputEl = doc.createElement("code");
    inputEl.className = "lh-coding-digest__input";
    inputEl.textContent = item.input;
    head.append(inputEl);
  }
  row.append(head);

  if (item.expected !== undefined && item.got !== undefined) {
    const diff = doc.createElement("div");
    diff.className = "lh-coding-digest__diff";

    const expPill = doc.createElement("span");
    expPill.className = "lh-coding-digest__pill lh-coding-digest__pill--expected";
    const expKey = doc.createElement("span");
    expKey.className = "lh-coding-digest__pill-key";
    expKey.textContent = "Expected";
    const expVal = doc.createElement("code");
    expVal.className = "lh-coding-digest__pill-val";
    expVal.textContent = item.expected;
    expPill.append(expKey, expVal);

    const gotPill = doc.createElement("span");
    gotPill.className = "lh-coding-digest__pill lh-coding-digest__pill--got";
    const gotKey = doc.createElement("span");
    gotKey.className = "lh-coding-digest__pill-key";
    gotKey.textContent = "Got";
    const gotVal = doc.createElement("code");
    gotVal.className = "lh-coding-digest__pill-val";
    gotVal.textContent = item.got;
    gotPill.append(gotKey, gotVal);

    diff.append(expPill, gotPill);
    row.append(diff);
  } else if (item.detail) {
    const detail = doc.createElement("div");
    detail.className = "lh-coding-digest__detail";
    detail.textContent = item.detail;
    row.append(detail);
  }

  return row;
}

/**
 * The badge uses the host heading; output renders inside ONE flush recessed
 * `--board-deep` well beneath a hairline top rule (zero nested cards), with
 * human labels (`Test results` / `Errors`), a structured `Digest | Raw` view
 * when recognizable test cases are present, and a quiet `Copy` button.
 */
export function mountTestResult(
  container: HTMLElement,
  ui: Pick<PluginFrontendContext["ui"], "mountBadge">,
  result: CodingTestResult,
  signal: AbortSignal,
  headerContainer?: HTMLElement,
  options?: { defaultOpen?: boolean },
): () => void {
  if (signal.aborted) return () => {};
  const doc = container.ownerDocument;
  const root = doc.createElement("div");
  root.className = "lh-coding-test-result";
  root.dataset.testStatus = result.status;
  const badgeRoot = doc.createElement("span");
  badgeRoot.className = "lh-coding-test-result__badge";
  badgeRoot.dataset.testStatus = result.status;
  (headerContainer ?? root).append(badgeRoot);
  container.append(root);

  let badge: ReturnType<PluginFrontendContext["ui"]["mountBadge"]> | undefined;
  let outputCleanup: (() => void) | undefined;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    try { outputCleanup?.(); }
    finally {
      try { badge?.dispose(); }
      finally { badgeRoot.remove(); root.remove(); }
    }
  };
  signal.addEventListener("abort", dispose, { once: true });

  try {
    badge = ui.mountBadge(
      badgeRoot,
      {
        text:
          result.status === "passed"
            ? "Tests passed"
            : result.status === "failed"
              ? "Tests failed"
              : "Could not run tests",
        ...(result.status === "passed"
          ? { color: "var(--tick)" }
          : result.status === "failed"
            ? { color: "var(--miss)" }
            : {}),
      },
      { signal },
    );
    if (disposed) {
      badge.dispose();
      return dispose;
    }

    const hasOutput =
      result.stdout !== "" ||
      result.stderr !== "" ||
      Boolean(result.message) ||
      result.stdoutTruncated ||
      result.stderrTruncated;

    if (hasOutput) {
      outputCleanup = mountDisclosure(
        root,
        "test-output",
        "Test output",
        signal,
        body => {
          const cleanups: Array<() => void> = [];
          const digest = parseTestOutputDigest(result.stdout, result.stderr);
          const hasStdout = result.stdout !== "";
          const hasStderr = result.stderr !== "";
          const showDigestMode = hasStdout && digest.hasStructuredCases;

          const well = doc.createElement("div");
          well.className = "lh-coding-output-well";
          well.dataset.testStatus = result.status;

          if (result.message) {
            const message = doc.createElement("p");
            message.className = "lh-coding-output-message";
            message.textContent = result.message;
            well.append(message);
          }

          if (hasStdout) {
            const bar = doc.createElement("div");
            bar.className = "lh-coding-output-well__bar";

            const heading = doc.createElement("div");
            heading.className = "lh-coding-output-strip__label";
            const statusDot = doc.createElement("span");
            statusDot.className = "lh-coding-output-well__dot";
            statusDot.setAttribute("aria-hidden", "true");
            const headingText = doc.createElement("span");
            headingText.textContent = digest.summary ?? "Test results";
            heading.append(statusDot, headingText);

            const controls = doc.createElement("div");
            controls.className = "lh-coding-output-well__controls";

            const contentHost = doc.createElement("div");
            contentHost.className = "lh-coding-output-well__body";

            let activeView: "digest" | "raw" = showDigestMode ? "digest" : "raw";
            let showAllCases = false;
            let bodyListenerCleanups: Array<() => void> = [];

            const clearBodyListeners = () => {
              for (const fn of bodyListenerCleanups.splice(0)) fn();
            };

            const renderStdoutBody = () => {
              clearBodyListeners();
              contentHost.replaceChildren();
              if (activeView === "digest" && showDigestMode) {
                const failing = digest.cases.filter(c => c.status === "failed");
                const prioritized = failing.length > 0 ? failing : digest.cases;
                const visible = showAllCases
                  ? prioritized
                  : prioritized.slice(0, DEFAULT_VISIBLE_CASES);

                const list = doc.createElement("ol");
                list.className = "lh-coding-digest__list";
                list.setAttribute("data-testid", "coding-test-digest");
                for (const item of visible) {
                  list.append(renderCaseRow(doc, item));
                }
                contentHost.append(list);

                if (prioritized.length > DEFAULT_VISIBLE_CASES) {
                  const moreBtn = doc.createElement("button");
                  moreBtn.type = "button";
                  moreBtn.className = "lh-coding-digest__more";
                  moreBtn.setAttribute("data-testid", "coding-digest-show-all");
                  moreBtn.textContent = showAllCases
                    ? "Show fewer"
                    : `Show all ${prioritized.length} cases`;
                  const onMore = () => {
                    showAllCases = !showAllCases;
                    renderStdoutBody();
                  };
                  moreBtn.addEventListener("click", onMore);
                  bodyListenerCleanups.push(() => moreBtn.removeEventListener("click", onMore));
                  contentHost.append(moreBtn);
                }
              } else {
                const pre = doc.createElement("pre");
                pre.className = "lh-coding-output-strip__pre";
                pre.textContent = result.stdout;
                contentHost.append(pre);
              }
            };

            if (showDigestMode) {
              const tablist = doc.createElement("div");
              tablist.className = "lh-coding-output-tabs";
              tablist.setAttribute("role", "tablist");
              tablist.setAttribute("aria-label", "Test results view");

              const digestTab = doc.createElement("button");
              digestTab.type = "button";
              digestTab.className = "lh-coding-output-tabs__tab";
              digestTab.setAttribute("role", "tab");
              digestTab.setAttribute("data-testid", "coding-output-tab-digest");
              digestTab.textContent = "Digest";

              const rawTab = doc.createElement("button");
              rawTab.type = "button";
              rawTab.className = "lh-coding-output-tabs__tab";
              rawTab.setAttribute("role", "tab");
              rawTab.setAttribute("data-testid", "coding-output-tab-raw");
              rawTab.textContent = "Raw";

              const syncTabs = () => {
                const isDigest = activeView === "digest";
                digestTab.setAttribute("aria-selected", isDigest ? "true" : "false");
                digestTab.tabIndex = isDigest ? 0 : -1;
                rawTab.setAttribute("aria-selected", isDigest ? "false" : "true");
                rawTab.tabIndex = isDigest ? -1 : 0;
              };

              const selectView = (next: "digest" | "raw", moveFocus = false) => {
                if (activeView !== next) {
                  activeView = next;
                  syncTabs();
                  renderStdoutBody();
                }
                if (moveFocus) (next === "digest" ? digestTab : rawTab).focus();
              };

              const onDigestClick = () => selectView("digest");
              const onRawClick = () => selectView("raw");
              const onTabKeyDown = (event: KeyboardEvent) => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  selectView(activeView === "digest" ? "raw" : "digest", true);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  selectView("digest", true);
                } else if (event.key === "End") {
                  event.preventDefault();
                  selectView("raw", true);
                }
              };

              digestTab.addEventListener("click", onDigestClick);
              rawTab.addEventListener("click", onRawClick);
              digestTab.addEventListener("keydown", onTabKeyDown);
              rawTab.addEventListener("keydown", onTabKeyDown);
              cleanups.push(() => {
                digestTab.removeEventListener("click", onDigestClick);
                rawTab.removeEventListener("click", onRawClick);
                digestTab.removeEventListener("keydown", onTabKeyDown);
                rawTab.removeEventListener("keydown", onTabKeyDown);
              });

              syncTabs();
              tablist.append(digestTab, rawTab);
              controls.append(tablist);
            }

            const copyBtn = createCopyButton(doc, {
              className: "lh-coding-output-copy",
              ariaLabel: "Copy test output",
              testId: "coding-output-copy-button",
              readText: () => buildCopyPayload(result),
              signal,
            });
            cleanups.push(() => copyBtn.dispose());
            controls.append(copyBtn.element);

            bar.append(heading, controls);
            well.append(bar, contentHost);
            renderStdoutBody();
            cleanups.push(clearBodyListeners);
          }

          if (result.stdoutTruncated) {
            const notice = doc.createElement("p");
            notice.className = "lh-coding-output-notice";
            notice.textContent = "Test results truncated at 64 KiB.";
            well.append(notice);
          }

          if (hasStderr) {
            const errSection = doc.createElement("div");
            errSection.className = "lh-coding-output-section lh-coding-output-section--errors";

            const errBar = doc.createElement("div");
            errBar.className = "lh-coding-output-well__bar";

            const errLabel = doc.createElement("div");
            errLabel.className = "lh-coding-output-strip__label";
            errLabel.textContent = "Errors";
            errBar.append(errLabel);

            if (!hasStdout) {
              const errCopy = createCopyButton(doc, {
                className: "lh-coding-output-copy",
                ariaLabel: "Copy error output",
                testId: "coding-output-copy-button",
                readText: () => buildCopyPayload(result),
                signal,
              });
              cleanups.push(() => errCopy.dispose());
              errBar.append(errCopy.element);
            }

            errSection.append(errBar);

            const errBody = doc.createElement("div");
            errBody.className = "lh-coding-output-well__body";

            if (digest.primaryErrorLine) {
              const lead = doc.createElement("p");
              lead.className = "lh-coding-output-error-lead";
              lead.setAttribute("data-testid", "coding-error-lead");
              lead.textContent = digest.primaryErrorLine;
              errBody.append(lead);
            }

            const errPre = doc.createElement("pre");
            errPre.className = "lh-coding-output-strip__pre";
            errPre.textContent = result.stderr;
            errBody.append(errPre);
            errSection.append(errBody);
            well.append(errSection);
          }

          if (result.stderrTruncated) {
            const notice = doc.createElement("p");
            notice.className = "lh-coding-output-notice";
            notice.textContent = "Errors truncated at 64 KiB.";
            well.append(notice);
          }

          body.append(well);
          return () => {
            for (const fn of cleanups.splice(0)) fn();
          };
        },
        { defaultOpen: Boolean(options?.defaultOpen && result.status !== "passed") },
      );
      if (disposed) outputCleanup();
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
