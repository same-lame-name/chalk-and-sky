import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	BUILTIN_SESSION_MODES,
	collectActivePluginSessionModes,
	findSessionModeOwner,
	isBuiltinSessionMode,
	isSessionModeActive,
	parsePluginManifest,
	resolveSessionMode,
	sessionModeSupportsAttachments,
	sessionModeSupportsSkyPicks,
	sessionModeWritesToSky,
	type PluginLike,
} from "../src/core/index.ts";

const baseManifest = {
	apiVersion: 1,
	id: "language-lab",
	name: "Language Lab",
	version: "1.0.0",
	minAppVersion: "0.4.1",
	category: "room" as const,
	main: "main.js",
};

function pluginEntry(overrides: Partial<PluginLike["info"]> & { phase?: PluginLike["phase"] } = {}): PluginLike {
	const { phase, ...infoOverrides } = overrides;
	const manifest = parsePluginManifest(
		{
			...baseManifest,
			sessionMode: {
				id: "language-lab",
				label: "Language Lab",
				sessionNoun: "conversation",
				dashboardViewId: "lab-home",
				writesToSky: false,
				supportsAttachments: true,
				supportsSkyPicks: false,
				placeholder: "Say hello in Japanese…",
				hostBoardChrome: true,
			},
		},
		"language-lab",
		"1.0.0",
	);
	return {
		info: {
			id: "language-lab",
			enabled: true,
			status: "active",
			manifest,
			...infoOverrides,
		},
		...(phase !== undefined ? { phase } : {}),
	};
}

describe("PluginSessionMode manifest validation & registry (Phase 1C)", () => {
	it("parses valid manifest.sessionMode declarations and rejects invalid or shadowed definitions", () => {
		const parsed = parsePluginManifest(
			{
				...baseManifest,
				sessionMode: {
					id: "proof-studio",
					label: "Proof Studio",
					sessionNoun: "proof",
					dashboardViewId: "studio-home",
					writesToSky: true,
					supportsAttachments: false,
					attachmentDisabledReason: "Proof Studio uses Lean buffers instead of uploads.",
					supportsSkyPicks: true,
					hostBoardChrome: true,
					urlLaunchPrompt: "Inspect: {url}",
				},
			},
			"language-lab",
			"1.0.0",
		);
		assert.equal(parsed.category, "room");
		assert.equal(parsed.sessionMode?.id, "proof-studio");
		assert.equal(parsed.sessionMode?.writesToSky, true);
		assert.equal(parsed.sessionMode?.supportsAttachments, false);
		assert.equal(parsed.sessionMode?.hostBoardChrome, true);

		for (const badSessionMode of [
			null,
			[],
			{ id: "teach", label: "Shadow" },
			{ id: "practice", label: "Shadow" },
			{ id: "Bad_Id", label: "Bad" },
			{ id: "ok-id", label: "   " },
			{ id: "ok-id", label: "Ok", dashboardViewId: "../escape" },
			{ id: "ok-id", label: "Ok", writesToSky: "yes" },
			{ id: "ok-id", label: "Ok", supportsAttachments: 1 },
			{ id: "ok-id", label: "Ok", hostBoardChrome: "true" },
			{ id: "ok-id", label: "Ok", placeholder: "" },
		]) {
			assert.throws(() => parsePluginManifest({ ...baseManifest, sessionMode: badSessionMode }, "language-lab", "1.0.0"));
		}
	});

	it("collects active plugin session modes without duplicates and resolves capabilities generically", () => {
		const active = pluginEntry({ phase: "active" });
		const disabled = pluginEntry({ id: "other-lab", enabled: false, status: "disabled", phase: "disabled" });
		const modes = collectActivePluginSessionModes([active, disabled]);
		assert.equal(modes.length, 1);
		assert.equal(modes[0]?.id, "language-lab");
		assert.equal(modes[0]?.pluginId, "language-lab");
		assert.equal(modes[0]?.sessionNoun, "conversation");
		assert.equal(modes[0]?.dashboardViewId, "lab-home");

		assert.equal(isBuiltinSessionMode("teach"), true);
		assert.equal(isBuiltinSessionMode("practice"), true);
		assert.equal(isBuiltinSessionMode(undefined), true);
		assert.equal(isBuiltinSessionMode("language-lab"), false);

		assert.equal(isSessionModeActive("teach", []), true);
		assert.equal(isSessionModeActive("language-lab", [active]), true);
		assert.equal(isSessionModeActive("language-lab", [pluginEntry({ enabled: false, phase: "disabled" })]), false);

		const owner = findSessionModeOwner("language-lab", [pluginEntry({ enabled: false, phase: "disabled" })]);
		assert.equal(owner?.active, false);
		assert.equal(owner?.spec.pluginName, "Language Lab");
	});

	it("exposes consistent Sky, attachment, and pick capability defaults for built-in, plugin, and uninstalled modes", () => {
		const active = pluginEntry({ phase: "active" });

		assert.equal(sessionModeWritesToSky("teach"), true);
		assert.equal(sessionModeWritesToSky(undefined), true);
		assert.equal(sessionModeWritesToSky("practice"), false);
		assert.equal(sessionModeWritesToSky("arena"), false);
		assert.equal(sessionModeWritesToSky("language-lab", [active]), false);

		assert.equal(sessionModeSupportsAttachments("teach"), true);
		assert.equal(sessionModeSupportsAttachments("practice"), true);
		assert.equal(sessionModeSupportsAttachments("language-lab", [active]), true);
		assert.equal(sessionModeSupportsAttachments("unknown-mode", []), false);

		assert.equal(sessionModeSupportsSkyPicks("teach"), true);
		assert.equal(sessionModeSupportsSkyPicks("practice"), true);
		assert.equal(sessionModeSupportsSkyPicks("arena"), false);
		assert.equal(sessionModeSupportsSkyPicks("language-lab", [active]), false);

		const fallback = resolveSessionMode("math-proof", []);
		assert.equal(fallback.builtin, false);
		assert.equal(fallback.label, "Math Proof");
		assert.equal(fallback.writesToSky, false);
		assert.equal(fallback.supportsAttachments, false);
		assert.equal(resolveSessionMode("teach"), BUILTIN_SESSION_MODES.teach);
		assert.equal(resolveSessionMode("practice"), BUILTIN_SESSION_MODES.practice);
	});
});
