"use client";

import { cn } from "@/lib/utils";
import { transcriptMath } from "@/components/transcript-math";
import { rehypeGluePunctuation } from "@/components/md-nobreak";
import { gapBlanksHandlers } from "@/components/md-gap-blanks";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import type { ComponentProps, HTMLAttributes } from "react";
import type { LhViewMessage } from "@/src/core";
import { memo } from "react";
import remarkBreaks from "remark-breaks";
import {
  Block,
  defaultRehypePlugins,
  Streamdown,
  type BlockProps,
  type PluginConfig,
  type StreamdownProps,
} from "streamdown";
import { mdComponents } from "@/components/md-blocks";
import { remarkCitations, repairMathForDisplay, transformMathDelimiters } from "@/src/core";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: LhViewMessage["role"];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      "group flex w-full max-w-[95%] flex-col gap-2",
      from === "user" ? "is-user ml-auto justify-end" : "is-assistant",
      className
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      "is-user:dark flex w-fit min-w-0 max-w-full flex-col gap-2 text-sm",
      "group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
      "group-[.is-assistant]:text-foreground",
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageResponseProps = ComponentProps<typeof Streamdown> & {
  /** Text still arriving. Only then are unfinished Markdown constructs
   * repaired: on finished text the repair misreads the `[` of an interval
   * like $[n,\infty)$ as an unfinished link and appends
   * "](streamdown:incomplete-link)". */
  streaming?: boolean;
};

// Type-only version skew: @streamdown/code bundles shiki@3 types while
// streamdown@2.5 expects shiki@4 types. Both work at runtime (each ships its
// own highlighter); the cast papers over the .d.ts mismatch.
//
// Standard dollar authoring (owner, 2026-10-12): $...$ inline, $$ fenced
// on separate lines for display. transformMathDelimiters stays as the
// compatibility reader for old \(...\)/\[...\] content; its two-dollar
// output remains valid alongside native single-dollar math.
//
// remark-breaks rides in the cjk plugin's remarkPluginsAfter slot (public
// PluginConfig API): Streamdown's bare `remarkPlugins` PROP would REPLACE the
// defaults ([remark-gfm, codeMeta]), silently dropping GFM and code-fence
// metastring parsing. The slot appends after the defaults, which is the
// standard remark-gfm → remark-breaks order.
export const streamdownPlugins = {
  cjk: {
    ...cjk,
    remarkPluginsAfter: [...cjk.remarkPluginsAfter, remarkBreaks, remarkCitations],
  },
  code,
  math: transcriptMath,
} as unknown as PluginConfig;

// Remend's incomplete-HTML heuristic mistakes `<b` in `$a<b$` for a
// partial tag and deletes the remaining source before math can tokenize.
// Preserve that text (unfinished prose HTML may show literally); Streamdown's
// separate sanitization/hardening and all other Markdown repairs stay enabled.
export const streamdownRemend = { htmlTags: false, handlers: gapBlanksHandlers() };

// Model output must not load remote images: a rendered
// ![x](https://host/?d=...) sends data out with no click. Streamdown's
// default harden step allows every image prefix, so this keeps its
// raw → sanitize → harden pipeline and changes one option.
// Punctuation glue (components/md-nobreak.ts) runs last in this list:
// after sanitize/harden (its class survives) and before rehype-katex.
const [hardenPlugin, hardenOptions] = defaultRehypePlugins.harden as [unknown, Record<string, unknown>];
export const streamdownRehypePlugins = [
  ...Object.values({
    ...defaultRehypePlugins,
    harden: [hardenPlugin, { ...hardenOptions, allowedImagePrefixes: [] }],
  }),
  rehypeGluePunctuation,
] as NonNullable<StreamdownProps["rehypePlugins"]>;

function samePluginList(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (prev === next) return true;
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== next[i]) return false;
  }
  return true;
}

function sameComponentsMap(
  prev: BlockProps["components"],
  next: BlockProps["components"],
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return false;
  for (const key of prevKeys) {
    if (prev[key] !== next[key]) return false;
  }
  return true;
}

/**
 * Memoized Streamdown block wrapper (Initiative 18 — Law 4):
 * Streamdown 2.5's internal `rehypePlugins` memo depends on `isAnimating` and
 * allocates a fresh array reference `[...k, math.rehypePlugin]` when a turn
 * settles (`isAnimating: true -> false`), which defeats Streamdown's default
 * reference-equality `Block` comparator and re-parses every settled block.
 * Comparing plugin arrays element-by-element ensures settled blocks `0..N-2`
 * perform ZERO re-renders and ZERO remounts at turn-end while any tail block
 * whose `content` or `isIncomplete` changed updates cleanly in place.
 */
export const StableStreamdownBlock = memo(
  (props: BlockProps) => <Block {...props} />,
  (prev, next) =>
    prev.content === next.content &&
    prev.shouldNormalizeHtmlIndentation === next.shouldNormalizeHtmlIndentation &&
    prev.index === next.index &&
    prev.isIncomplete === next.isIncomplete &&
    prev.dir === next.dir &&
    prev.animatePlugin === next.animatePlugin &&
    sameComponentsMap(prev.components, next.components) &&
    samePluginList(prev.rehypePlugins as readonly unknown[] | undefined, next.rehypePlugins as readonly unknown[] | undefined) &&
    samePluginList(prev.remarkPlugins as readonly unknown[] | undefined, next.remarkPlugins as readonly unknown[] | undefined),
);
StableStreamdownBlock.displayName = "StableStreamdownBlock";

export const MessageResponse = memo(
  ({
    className,
    children,
    streaming,
    mode,
    parseIncompleteMarkdown,
    animated,
    BlockComponent = StableStreamdownBlock,
    ...props
  }: MessageResponseProps) => {
    const renderMode = mode ?? (streaming || props.isAnimating ? "streaming" : "static");
    // When `streaming` is explicitly provided (e.g. `SmoothStreamBlock` keeping
    // `mode="streaming"` pinned across settle), incomplete-markdown repair tracks
    // active streaming/animation so settled math intervals like `$[n,\infty)$`
    // are never corrupted by `remend` AND settled blocks never remount.
    const repair =
      parseIncompleteMarkdown !== undefined
        ? parseIncompleteMarkdown
        : streaming !== undefined
          ? streaming || Boolean(props.isAnimating)
          : renderMode === "streaming";
    // Streamdown's outer memo compares `isAnimating` and `mode`, but not
    // `parseIncompleteMarkdown` alone. Keep `repairKey` constant (`"default"`)
    // for the normal streaming->settled transition so Streamdown updates in
    // place via `isAnimating: true -> false` with zero remount; only explicit
    // caller overrides of `parseIncompleteMarkdown` key-switch.
    const repairKey = parseIncompleteMarkdown === undefined ? "default" : String(parseIncompleteMarkdown);
    // Cadenced ~38ms phrase arrival in `useSmoothStream` owns smooth visual
    // pacing; disabling default word-fade avoids double-animation flutter,
    // prevents per-word span churn on settle, and keeps Streamdown's
    // `startTransition` scheduling enabled.
    const wordFade = animated !== undefined ? animated : false;

    const content =
      typeof children === "string"
        ? transformMathDelimiters(children)
        : children;

    return (
      <Streamdown
        key={repairKey}
        className={cn(
          "lh-prose size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
          className
        )}
        BlockComponent={BlockComponent}
        components={mdComponents}
        linkSafety={{ enabled: false }}
        plugins={streamdownPlugins}
        rehypePlugins={streamdownRehypePlugins}
        remend={streamdownRemend}
        mode={renderMode}
        parseIncompleteMarkdown={repair}
        animated={wordFade}
        {...props}
      >
        {content}
      </Streamdown>
    );
  },
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    prevProps.streaming === nextProps.streaming &&
    prevProps.isAnimating === nextProps.isAnimating &&
    prevProps.mode === nextProps.mode &&
    prevProps.parseIncompleteMarkdown === nextProps.parseIncompleteMarkdown &&
    prevProps.animated === nextProps.animated &&
    prevProps.BlockComponent === nextProps.BlockComponent &&
    prevProps.className === nextProps.className
);

MessageResponse.displayName = "MessageResponse";

/** Recovery is a tool-text presentation concern, not a shape/answer-data
 * transform. Ordinary assistant/user prose keeps MessageResponse unchanged. */
export const ToolContentResponse = memo(
  ({ children, ...props }: MessageResponseProps) => {
    return (
      <MessageResponse {...props}>
        {typeof children === "string" ? repairMathForDisplay(children) : children}
      </MessageResponse>
    );
  },
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    prevProps.streaming === nextProps.streaming &&
    prevProps.isAnimating === nextProps.isAnimating &&
    prevProps.mode === nextProps.mode &&
    prevProps.parseIncompleteMarkdown === nextProps.parseIncompleteMarkdown &&
    prevProps.animated === nextProps.animated &&
    prevProps.BlockComponent === nextProps.BlockComponent &&
    prevProps.className === nextProps.className
);
ToolContentResponse.displayName = "ToolContentResponse";
