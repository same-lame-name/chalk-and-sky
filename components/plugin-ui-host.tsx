"use client";

import { Component, Suspense, lazy, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "lucide-react";
import type { PluginBadgeProps, PluginButtonProps, PluginDialogProps, PluginMenuProps, PluginRefreshButtonProps, PluginRichTextProps, PluginSidePanelHandle, PluginSidePanelProps, PluginSurfaceProps, PluginSurfaceTarget, PluginUi, PluginWidgetHandle, PluginWidgetOptions } from "@/src/core";
import { ClassroomText } from "@/components/classroom-text";
import { Hint } from "@/components/ui/hint";
import type { Dictation } from "@/components/dictation";
import { PluginComposer, PluginDictation, PluginStandardComposer } from "@/components/plugin-composer";
import { PluginModelPicker, PluginThinkingPicker } from "@/components/plugin-model-picker";
import { PluginSettingsRows } from "@/components/plugin-settings-rows";
import { RefreshActionButton } from "@/components/settings/refresh-models-button";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { PluginTree, validatePluginTree } from "@/components/plugin-tree";
import { MenuShell } from "@/components/menu-shell";
import { HostDialog } from "@/components/host-dialog";
import { SafeSvgIcon } from "@/components/platform/safe-svg-icon";
import { findCurrentSurfaceBoundary, requireSurfaceBoundary } from "./plugin-surface-targets";
import { PluginSurface } from "./plugin-surface-shell";
import { createSidebarRegistryStore, type SidebarRegistryStore } from "./sidebar-registry";
import { isInteractionElementVisible, useInteractionLayers, type CloseOutcome, type CloseReason } from "@/components/interaction-layers";
export { PluginSettingsRows } from "@/components/plugin-settings-rows";

const LazyPluginKnowledgePicker = lazy(() =>
	import("@/components/plugin-knowledge-picker").then((m) => ({ default: m.PluginKnowledgePicker })),
);
const LazyPluginWorkerResultSurface = lazy(() =>
	import("@/components/plugin-worker-result").then((m) => ({ default: m.PluginWorkerResultSurface })),
);
const LazyHostMarkdown = lazy(() =>
	import("@/components/host-markdown").then((m) => ({ default: m.HostMarkdown })),
);

export interface PluginUiFactoryOptions { signal: AbortSignal; pluginId?: string; onError?: (error: unknown) => void }
interface Runtime {
	signal: AbortSignal;
	report(error: unknown): void;
	dispose(): void;
}
interface WidgetEntry {
	id: number;
	surface: boolean;
	target: HTMLElement;
	props: unknown;
	runtime: Runtime;
	render(props: never, runtime: Runtime): ReactNode;
}

function invoke(callback: (() => void | Promise<void>) | undefined, report: Runtime["report"]) {
	try { void Promise.resolve(callback?.()).catch(report); } catch (error) { report(error); }
}

function validateRichText(props: PluginRichTextProps) {
	if (typeof props.text !== "string") throw new TypeError("Rich text content must be a string.");
	if (props.variant !== undefined && props.variant !== "block" && props.variant !== "inline" && props.variant !== "preview") {
		throw new TypeError("Rich text variant must be 'block', 'inline', or 'preview'.");
	}
	if (props.maxChars !== undefined && (typeof props.maxChars !== "number" || !Number.isFinite(props.maxChars) || props.maxChars <= 0)) {
		throw new TypeError("Rich text maxChars must be a positive finite number.");
	}
}

function validateButtonColors(colors: PluginButtonProps["colors"]) {
	if (colors === undefined) return;
	const states = ["hover", "active", "focusVisible", "disabled"];
	function validate(value: unknown, path: string, root = false, focus = false) {
		if (!value || typeof value !== "object" || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
			throw new TypeError(`${path} must be a color object.`);
		}
		for (const key of Reflect.ownKeys(value)) {
			if (typeof key !== "string") throw new TypeError(`${path} has an unsupported color slot.`);
			const slot = (value as Record<string, unknown>)[key];
			if (root && states.includes(key)) {
				if (slot !== undefined) validate(slot, `${path}.${key}`, false, key === "focusVisible");
			} else if (["background", "text", "border"].includes(key) || (focus && key === "ring")) {
				if (slot !== undefined && (typeof slot !== "string" || !slot.trim() || !globalThis.CSS?.supports("color", slot))) {
					throw new TypeError(`${path}.${key} must be a valid CSS color.`);
				}
			} else throw new TypeError(`${path}.${key} is not a supported color slot.`);
		}
	}
	validate(colors, "Button colors", true);
}

function validateButton({ icon, iconOnly, label, colors }: PluginButtonProps) {
	if (icon !== undefined && typeof icon !== "string") throw new TypeError("Button icon must be SVG markup.");
	if (iconOnly !== undefined && typeof iconOnly !== "boolean") throw new TypeError("Button iconOnly must be a boolean.");
	if (iconOnly && (!icon?.trim() || typeof label !== "string" || !label.trim())) {
		throw new TypeError("Icon-only buttons require a nonblank label and icon.");
	}
	validateButtonColors(colors);
}

function validateRefreshButton(props: PluginRefreshButtonProps) {
	if (typeof props.refreshing !== "boolean") throw new TypeError("Refresh button refreshing must be a boolean.");
	if (props.failed !== undefined && typeof props.failed !== "boolean") throw new TypeError("Refresh button failed must be a boolean.");
	if (props.showDoneOnSuccess !== undefined && typeof props.showDoneOnSuccess !== "boolean") {
		throw new TypeError("Refresh button showDoneOnSuccess must be a boolean.");
	}
	if (props.disabled !== undefined && typeof props.disabled !== "boolean") throw new TypeError("Refresh button disabled must be a boolean.");
	for (const key of ["idleLabel", "busyLabel", "doneLabel"] as const) {
		if (props[key] !== undefined && typeof props[key] !== "string") {
			throw new TypeError(`Refresh button ${key} must be a string.`);
		}
	}
}

function validateBadge({ text, color }: PluginBadgeProps) {
	if (typeof text !== "string") throw new TypeError("Badge text must be a string.");
	if (color !== undefined && (typeof color !== "string" || !color.trim() ||
		!globalThis.CSS?.supports("color", color) ||
		!globalThis.CSS.supports("background-color", `color-mix(in oklab, ${color} 15%, transparent)`))) {
		throw new TypeError("Badge color must be a valid CSS color supporting a background tint.");
	}
}

function validateSurfaceBackground({ background }: PluginSurfaceProps) {
	if (background !== undefined && background !== "dimmed" && background !== "opaque") {
		throw new TypeError('Surface background must be "dimmed" or "opaque".');
	}
}

function validateSidePanel(props: PluginSidePanelProps) {
	if (props.side !== "left" && props.side !== "right") {
		throw new TypeError('Side panel side must be "left" or "right".');
	}
	if (typeof props.title !== "string" || !props.title.trim()) {
		throw new TypeError("Side panel title must be a non-empty string.");
	}
	if (props.width !== undefined && props.width !== "default" && props.width !== "wide") {
		throw new TypeError('Side panel width must be "default" or "wide".');
	}
	if (props.icon !== undefined && typeof props.icon !== "string") {
		throw new TypeError("Side panel icon must be SVG markup.");
	}
}

/** Imperative plugin calls become portals in the host tree, never isolated React roots. */
export function createPluginUiStore() {
	let serial = 0;
	let sidePanelSerial = 0;
	let snapshot: readonly WidgetEntry[] = [];
	const listeners = new Set<() => void>();
	const sidePanels: SidebarRegistryStore = createSidebarRegistryStore();
	const publish = () => { for (const listener of listeners) listener(); };
	const store = {
		sidePanels,
		subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
		getSnapshot() { return snapshot; },
		createUi({ signal: lifetime, pluginId, onError }: PluginUiFactoryOptions): PluginUi {
			const report = (error: unknown) => {
				if (lifetime.aborted) return;
				try { if (onError) onError(error); else console.error("Plugin UI failed", error); }
				catch (reportError) { console.error("Plugin UI error reporter failed", reportError); }
			};
			// Identity is this UI owner's exact element, not a plugin id or selector.
			const menus = new WeakMap<HTMLElement, { close(): boolean }>();
			function mount<Props>(container: HTMLElement, props: Props, options: PluginWidgetOptions, render: (props: Props, runtime: Runtime) => ReactNode, nativeSignal?: AbortSignal, surface = false, validate?: (props: Props) => void, contentRecords: readonly string[] = [], onMount?: (runtime: Runtime, current: () => Props) => void): PluginWidgetHandle<Props> {
				const scope = new AbortController();
				const target = container.ownerDocument.createElement("div");
				target.dataset.pluginUiWidget = "";
				// Surface portal wrappers are transparent to the shared local paint stack.
				if (surface) target.style.display = "contents";
				let current = props;
				let disposed = false;
				const id = ++serial;
				const dispose = () => {
					if (disposed) return;
					disposed = true;
					lifetime.removeEventListener("abort", dispose);
					options.signal.removeEventListener("abort", dispose);
					nativeSignal?.removeEventListener("abort", dispose);
					scope.abort();
					snapshot = snapshot.filter((entry) => entry.id !== id);
					target.remove();
					publish();
				};
				const runtime: Runtime = { signal: scope.signal, report, dispose };
				// Resolve callbacks from the latest controlled props, even when update()
				// happens inside an async transcript callback before React's next render.
				type CallbackPathPart = string | number | { key: string };
				function protect(value: unknown, path: CallbackPathPart[] = []): unknown {
					if (typeof value === "function" && String(path.at(-1)).startsWith("on")) {
						return (...args: unknown[]) => {
							if (scope.signal.aborted) return;
							let callback: unknown = current;
							for (const part of path) {
								if (typeof part === "object") {
									callback = Array.isArray(callback) ? callback.find((item: unknown) =>
										item !== null && typeof item === "object" && "key" in item && item.key === part.key) : undefined;
								} else {
									callback = callback !== null && (typeof callback === "object" || typeof callback === "function")
										? (callback as Record<string | number, unknown>)[part] : undefined;
								}
							}
							return typeof callback === "function" ? callback(...args) : undefined;
						};
					}
					if (Array.isArray(value)) return value.map((child: unknown, index) => {
						// Rendered rows/menu items retain their identity across synchronous
						// reorders. A removed item's old control must never invoke its successor.
						const identity = child !== null && typeof child === "object" && "key" in child && typeof child.key === "string"
							? { key: child.key } : index;
						return protect(child, [...path, identity]);
					});
					if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
						// Content dictionaries have arbitrary author-defined keys. An
						// "on..." cell is a mount function, not an event callback.
						return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, contentRecords.includes(key) ? child : protect(child, [...path, key])]));
					}
					return value;
				}
				const entry = (): WidgetEntry => ({ id, surface, target, props: protect(current), runtime, render: render as WidgetEntry["render"] });
				if (lifetime.aborted || options.signal.aborted || nativeSignal?.aborted) { disposed = true; scope.abort(); }
				else {
					validate?.(current);
					onMount?.(runtime, () => current);
					container.append(target);
					lifetime.addEventListener("abort", dispose, { once: true });
					options.signal.addEventListener("abort", dispose, { once: true });
					nativeSignal?.addEventListener("abort", dispose, { once: true });
					snapshot = [...snapshot, entry()];
					publish();
				}
				return {
					update(next) {
						if (disposed) return;
						const updated = { ...current, ...next };
						validate?.(updated);
						current = updated;
						snapshot = snapshot.map((item) => item.id === id ? entry() : item);
						publish();
					},
					dispose,
				};
			}
			return {
				mountModelPicker: (target, props, options) => mount(target, props, options, (props, runtime) => <PluginModelPicker {...props} onError={runtime.report} />),
				mountThinkingPicker: (target, props, options) => mount(target, props, options, (props, runtime) => <PluginThinkingPicker {...props} onError={runtime.report} />),
				mountKnowledgePicker: (target, props, options) => mount(target, props, options, (props, runtime) => <Suspense fallback={null}><LazyPluginKnowledgePicker {...props} signal={runtime.signal} onError={runtime.report} /></Suspense>),
				mountComposer: (target, props, options) => mount(target, props, options, (props, runtime) => <PluginComposer {...props} onError={runtime.report} />),
				mountStandardComposer: (target, props, options) => mount(target, props, options, (props, runtime) => <PluginStandardComposer {...props} signal={runtime.signal} onError={runtime.report} />),
				mountDictation: (target, props, options) => {
					const actions: { current: Dictation | null } = { current: null };
					const handle = mount(target, props, options, (props, runtime) => <PluginDictation {...props} actionRef={actions} signal={runtime.signal} onError={runtime.report} />);
					return { ...handle,
						toggle: () => { if (!lifetime.aborted && !options.signal.aborted) actions.current?.toggle(); },
						cancel: () => actions.current?.cancel(),
						finish: () => actions.current?.finish() ?? Promise.resolve(),
						dispose: () => { actions.current?.cancel(); actions.current = null; handle.dispose(); },
					};
				},
				mountButton: (target, props, options) => mount(target, props, options, (props, runtime) => <Button type="button"
					variant={props.variant} colors={props.colors} size={props.size} disabled={props.disabled} title={props.title}
					aria-label={props.iconOnly ? props.label : undefined} onClick={() => invoke(props.onClick, runtime.report)}>
					{props.icon && <SafeSvgIcon svg={props.icon} dataSlot="button-icon" />}
					{!props.iconOnly && props.label}
				</Button>, undefined, false, validateButton),
				mountRefreshButton: (target, props, options) => mount(target, props, options, (props, runtime) => (
					<RefreshActionButton
						refreshing={props.refreshing}
						failed={props.failed}
						onRefresh={() => invoke(props.onRefresh, runtime.report)}
						idleLabel={props.idleLabel}
						busyLabel={props.busyLabel}
						doneLabel={props.doneLabel}
						showDoneOnSuccess={props.showDoneOnSuccess}
						disabled={props.disabled}
						testId="plugin-refresh-button"
					/>
				), undefined, false, validateRefreshButton),
				mountBadge: (target, props, options) => mount(target, props, options, props => <StatusBadge {...props} />, undefined, false, validateBadge),
				mountSettingsRows: (target, props, options) => mount(target, props, options, (schema, runtime) => <PluginSettingsRows schema={schema} onError={runtime.report} />),
				mountMarkdown: (target, props, options) => mount(target, props, options, props => <Suspense fallback={null}><LazyHostMarkdown text={props.text} allowPluginCodeBlocks /></Suspense>),
				mountRichText: (target, props, options) => mount(target, props, options, props => {
					const variant = props.variant ?? "block";
					if (variant === "inline" || variant === "preview") {
						return <ClassroomText variant={variant} maxChars={props.maxChars}>{props.text}</ClassroomText>;
					}
					return <Suspense fallback={null}><LazyHostMarkdown text={props.text} allowPluginCodeBlocks /></Suspense>;
				}, undefined, false, validateRichText),
				mountTree: (target, tree, options) => mount(target, tree, options, (tree, runtime) => <PluginTree {...tree} signal={runtime.signal} onError={runtime.report}
					renderContent={content => <PluginContent content={content} runtime={runtime} />} />, undefined, false, validatePluginTree, ["cells"]),
				mountWorkerResult: (target, props, options) => mount(target, props, options, (props, runtime) => <Suspense fallback={null}><LazyPluginWorkerResultSurface label={props.label} status={props.status} text={props.text} presentation={props.presentation}>
					{props.content && <PluginContent content={props.content} runtime={runtime} />}
				</LazyPluginWorkerResultSurface></Suspense>),
				openMenu: (anchor, props, options) => {
					// A menu is an anchored interactive child, not another visual stack
					// sibling. It cannot outlive its surface and reportal to the body.
					if (lifetime.aborted || options.signal.aborted || !anchor.isConnected) return { update() {}, dispose() {} };
					const existing = menus.get(anchor);
					if (existing) { existing.close(); return { update() {}, dispose() {} }; }
					const owner = [...snapshot].reverse().find(entry => entry.surface && entry.target.contains(anchor));
					let closeMenu = () => false;
					return mount(anchor.ownerDocument.body, props, options, (props, runtime) => <PluginMenu anchor={anchor} {...props} runtime={runtime} closeMenu={closeMenu} />, owner?.runtime.signal, false, undefined, [], (runtime, current) => {
						let closing = false;
						const forget = () => { if (menus.get(anchor) === menu) menus.delete(anchor); };
						const menu = { close() {
							if (closing || runtime.signal.aborted) return false;
							closing = true;
							// Release before callbacks: reentrant opens own a fresh entry, and
							// disposing this old widget must not erase their registration.
							forget();
							invoke(current().onClose, runtime.report);
							runtime.dispose();
							return true;
						} };
						closeMenu = menu.close;
						menus.set(anchor, menu); // Before publish, including synchronous subscribers.
						runtime.signal.addEventListener("abort", forget, { once: true });
					});
				},
				openDialog: (props, options) => {
					const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
					return mount(document.body, props, options, (props, runtime) => <PluginDialog {...props} opener={opener} runtime={runtime} />);
				},
				openSurface: (targetOrProps: PluginSurfaceTarget | PluginSurfaceProps, propsOrOptions: PluginSurfaceProps | PluginWidgetOptions, explicitOptions?: PluginWidgetOptions) => {
					const options = explicitOptions ?? propsOrOptions as PluginWidgetOptions;
					// Abort wins over page capture and validation, matching existing inert handles.
					if (lifetime.aborted || options.signal.aborted) return { update() {}, dispose() {} };
					const props = (explicitOptions ? propsOrOptions : targetOrProps) as PluginSurfaceProps;
					const boundary = requireSurfaceBoundary(explicitOptions ? targetOrProps as PluginSurfaceTarget : findCurrentSurfaceBoundary(document)?.target);
					const opener = boundary.body.ownerDocument.activeElement;
					const handle = mount(boundary.stack!.querySelector<HTMLElement>("[data-session-surface-mounts]")!, props, options,
						(props, runtime) => <PluginSurface pluginId={pluginId} title={props.title} background={props.background} onClose={props.onClose} runtime={runtime} boundary={boundary}
							opener={opener instanceof HTMLElement ? opener : null}>
							<PluginContent content={props.content} runtime={runtime} className="h-full w-full" />
						</PluginSurface>, boundary.signal, true, validateSurfaceBackground);
					return handle;
				},
				registerSidePanel: (props: PluginSidePanelProps, options: PluginWidgetOptions): PluginSidePanelHandle => {
					if (lifetime.aborted || options.signal.aborted) {
						return { update() {}, dispose() {}, open() {}, close() {}, toggle() {} };
					}
					validateSidePanel(props);
					const panelId = props.id?.trim()
						? `plugin:${pluginId ?? "plugin"}:${props.id.trim()}`
						: `plugin:${pluginId ?? "plugin"}:${++sidePanelSerial}`;
					let currentProps = props;
					let disposed = false;
					const hostElement = document.createElement("div");
					hostElement.className = "flex min-h-0 flex-1 flex-col";
					hostElement.dataset.pluginSidePanel = panelId;
					const mountHandle = mount(
						hostElement,
						props,
						options,
						(panelProps, runtime) => (
							<PluginContent content={panelProps.content} runtime={runtime} className="flex min-h-0 flex-1 flex-col p-3" />
						),
						undefined,
						false,
						validateSidePanel,
					);
					const unregister = sidePanels.register({
						id: panelId,
						side: props.side,
						title: props.title.trim(),
						label: props.label?.trim() || props.title.trim(),
						iconSvg: props.icon,
						badge: props.badge,
						width: props.width,
						source: "plugin",
						pluginId,
						hostElement,
						defaultOpen: props.defaultOpen,
						onOpenChange: props.onOpenChange ? (open) => invoke(() => currentProps.onOpenChange?.(open), report) : undefined,
					});
					const cleanup = () => {
						if (disposed) return;
						disposed = true;
						unregister();
						mountHandle.dispose();
					};
					lifetime.addEventListener("abort", cleanup, { once: true });
					options.signal.addEventListener("abort", cleanup, { once: true });
					if (props.defaultOpen) {
						sidePanels.dispatchCommand({ type: "open", side: props.side, id: panelId });
					}
					return {
						update(next) {
							if (disposed) return;
							const merged = { ...currentProps, ...next };
							validateSidePanel(merged);
							currentProps = merged;
							mountHandle.update(next);
							sidePanels.update(panelId, {
								side: merged.side,
								title: merged.title.trim(),
								label: merged.label?.trim() || merged.title.trim(),
								iconSvg: merged.icon,
								badge: merged.badge,
								width: merged.width,
								defaultOpen: merged.defaultOpen,
								onOpenChange: merged.onOpenChange ? (open) => invoke(() => currentProps.onOpenChange?.(open), report) : undefined,
							});
						},
						dispose: cleanup,
						open() {
							if (!disposed) sidePanels.dispatchCommand({ type: "open", side: currentProps.side, id: panelId });
						},
						close() {
							if (!disposed) sidePanels.dispatchCommand({ type: "close", side: currentProps.side, id: panelId });
						},
						toggle() {
							if (!disposed) sidePanels.dispatchCommand({ type: "toggle", side: currentProps.side, id: panelId });
						},
					};
				},
			};
		},
	};
	return store;
}
export type PluginUiStore = ReturnType<typeof createPluginUiStore>;

class WidgetErrorBoundary extends Component<{ children: ReactNode; runtime: Runtime }, { failed: boolean }> {
	state = { failed: false };
	static getDerivedStateFromError() { return { failed: true }; }
	componentDidCatch(error: unknown) { this.props.runtime.report(error); this.props.runtime.dispose(); }
	render() { return this.state.failed ? null : this.props.children; }
}

function WidgetRender({ entry }: { entry: WidgetEntry }) {
	return entry.render(entry.props as never, entry.runtime);
}

export function PluginUiHost({ store }: { store: PluginUiStore }) {
	const entries = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
	return <>{entries.map((entry) => createPortal(
		<WidgetErrorBoundary key={entry.id} runtime={entry.runtime}><WidgetRender entry={entry} /></WidgetErrorBoundary>,
		entry.target, String(entry.id),
	))}</>;
}

function PluginMenu({ anchor, items, label, preferredSide = "down", closeMenu, runtime }: PluginMenuProps & { anchor: HTMLElement; runtime: Runtime; closeMenu(): boolean }) {
	const root = useRef<HTMLDivElement>(null);
	const anchorRef = useRef(anchor);
	const controller = useInteractionLayers();
	const close = (reason: CloseReason = "action"): CloseOutcome => {
		if (!closeMenu()) return "closed";
		const owner = controller.ownerOf(anchor);
		if (reason === "escape" && isInteractionElementVisible(anchor) && (!owner || controller.isLayerEligible(owner.id))) anchor.focus();
		return "closed";
	};
	const closeRef = useRef(close);
	closeRef.current = close;
	useEffect(() => {
		const pointer = (event: PointerEvent) => {
			if (!controller.isElementEligible(root.current)) return;
			if (event.target instanceof Node && !root.current?.contains(event.target) && !anchor.contains(event.target)) closeRef.current("outside");
		};
		document.addEventListener("pointerdown", pointer);
		return () => document.removeEventListener("pointerdown", pointer);
	}, [anchor, controller]);
	return <MenuShell anchorRef={anchorRef} testid="plugin-menu" onClose={close} preferredSide={preferredSide} menuClass="flex w-56 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl">
		<div ref={root} role="menu" aria-label={label}>{items.map((item) => <button type="button" role="menuitem" key={item.key} disabled={item.disabled}
			className="flex w-full cursor-pointer rounded-lg px-2 py-1.5 text-left text-card-foreground transition-colors hover:bg-muted disabled:cursor-default disabled:opacity-40"
			onClick={() => {
				try { void Promise.resolve(item.onSelect()).then(() => close()).catch(runtime.report); } catch (error) { runtime.report(error); }
			}}>{item.label}</button>)}</div>
	</MenuShell>;
}

function PluginContent({ content, runtime, className }: Pick<PluginDialogProps, "content"> & { runtime: Runtime; className?: string }) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const scope = new AbortController();
		let cleanup: void | (() => void);
		let cleaned = false;
		const dispose = () => {
			if (cleaned) return;
			cleaned = true; scope.abort();
			try { cleanup?.(); } catch (error) { runtime.report(error); }
			root.current?.replaceChildren();
		};
		runtime.signal.addEventListener("abort", dispose, { once: true });
		if (runtime.signal.aborted) dispose();
		else if (typeof content === "function") {
			try {
				void Promise.resolve(content(root.current!, scope.signal)).then((result) => {
					if (cleaned) { try { result?.(); } catch (error) { runtime.report(error); } }
					else cleanup = result;
				}).catch(runtime.report);
			} catch (error) { runtime.report(error); }
		} else root.current!.append(content);
		return () => { runtime.signal.removeEventListener("abort", dispose); dispose(); };
	}, [content, runtime]);
	return <div ref={root} className={className} />;
}

function PluginDialog({ title, content, onClose, runtime, opener }: PluginDialogProps & { runtime: Runtime; opener: HTMLElement | null }) {
	const controller = useInteractionLayers();
	const ownerId = useRef(controller.ownerOf(opener)?.id ?? null);
	const closing = useRef(false);
	const latestOnClose = useRef(onClose);
	latestOnClose.current = onClose;
	const close = (): CloseOutcome => {
		if (closing.current || runtime.signal.aborted) return "closed";
		closing.current = true;
		invoke(latestOnClose.current, runtime.report);
		runtime.dispose();
		return "closed";
	};
	return <HostDialog open onClose={close} ownerId={ownerId.current} aria-label={title}
		backdropVariant="frosted"
		frame={<div data-plugin-ui-dialog="" tabIndex={-1} className="relative mx-4 flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border bg-card shadow-lg outline-none" />}>
		<div data-plugin-ui-dialog-scroll="" className="min-h-0 overflow-y-auto p-5">
			<PluginContent content={content} runtime={runtime} />
		</div>
		<Hint label="Close" binding="escape" side="left">
			<button type="button" aria-label="Close dialog" onClick={close}
				className="absolute right-2.5 top-2.5 z-10 flex size-7 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]">
				<XIcon className="size-3.5" aria-hidden="true" />
			</button>
		</Hint>
	</HostDialog>;
}
