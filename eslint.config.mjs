import { defineConfig, globalIgnores } from "eslint/config";
import nextPlugin from "@next/eslint-plugin-next";
import tsParser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";

/**
 * ESLint with two structural jobs here:
 * 1) ENFORCE THE 4-LAYER IMPORT LAW (docs/architecture.md):
 *      components/**  →  "@/src/core"  (the pure core barrel) — ONLY
 *      app/**         →  "@/src/core" + "@/src/server" (the server barrel) — ONLY
 *      src/core/**    →  never imports src/agent, src/server, src/store
 *      src/agent/**   →  never imports src/server, src/store
 * 2) ENFORCE THE SCOPE RULE across feature domains in components/:
 *      components/platform/** → never imports room, sky, sidebar, home
 *      components/home/**     → never imports room internals
 *      components/sky/**      → never imports room, sidebar, home internals
 *      components/sidebar/**  → never imports room, sky, home internals
 *      components/room/**     → never imports sky, sidebar, home internals
 *
 * tests/, scripts/, and electron/ are outside the import law.
 */

export default defineConfig([
	globalIgnores([".next/**", "node_modules/**", "data/**", "next-env.d.ts", "scripts/**", "electron/**", "dist/**", "core-plugins/**", "plugins/*/dist/**", "plugins/*/node_modules/**"]),
	{
		files: ["**/*.{js,mjs,ts,tsx}"],
		languageOptions: {
			parser: tsParser,
			parserOptions: { ecmaVersion: "latest", sourceType: "module" },
		},
		plugins: { "@next/next": nextPlugin, import: importPlugin },
		settings: {
			"import/resolver": { typescript: { alwaysTryTypes: true } },
		},
		rules: {
			...nextPlugin.configs.recommended.rules,
			"import/no-restricted-paths": [
				"error",
				{
					zones: [
						{
							target: "./components",
							from: "./src",
							// NOTE: the plugin resolves `except` relative to the zone's `from` path.
							except: ["./core/index.ts"],
							message:
								"Browser shell imports ONLY the pure core barrel: `from \"@/src/core\"` (architecture: docs/architecture.md).",
						},
						{
							target: "./app",
							from: "./src",
							except: ["./core/index.ts", "./server/index.ts"],
							message:
								"app/ (transport + server components) imports ONLY the barrels: `@/src/core` and `@/src/server` (architecture: docs/architecture.md).",
						},
						{
							target: "./src/core",
							from: ["./src/agent", "./src/server", "./src/store"],
							message:
								"Pure core never imports IO layers (agent/server/store): adapters implement core/ports.ts, and the composition root (src/server/stores.ts) passes them in (architecture: docs/architecture.md).",
						},
						{
							target: "./src/agent",
							from: ["./src/server", "./src/store"],
							message:
								"The agent layer receives its dependencies (storage ports via factories/closures) — it never imports the server layer or store adapters (architecture: docs/architecture.md).",
						},
						{
							target: "./components/platform",
							from: ["./components/room", "./components/sky", "./components/sidebar", "./components/home", "./components/curricula"],
							message:
								"Scope Rule: shared platform primitives under components/platform/ must never import feature-local code (components/room, sky, sidebar, home, curricula).",
						},
						{
							target: "./components/home",
							from: ["./components/room"],
							message:
								"Scope Rule: Home components under components/home/ must not import room-local internals from components/room/.",
						},
						{
							target: "./components/sky",
							from: ["./components/room", "./components/sidebar", "./components/home", "./components/curricula"],
							message:
								"Scope Rule: Sky components under components/sky/ must stay isolated from room, sidebar, home, and curricula internals.",
						},
						{
							target: "./components/sidebar",
							from: ["./components/room", "./components/sky", "./components/home", "./components/curricula"],
							message:
								"Scope Rule: Sidebar components under components/sidebar/ must stay isolated from room, sky, home, and curricula internals.",
						},
						{
							target: "./components/room",
							from: ["./components/sky", "./components/sidebar", "./components/home", "./components/curricula"],
							message:
								"Scope Rule: Room components under components/room/ must stay isolated from sky, sidebar, home, and curricula internals.",
						},
						{
							target: "./components/curricula",
							from: ["./components/room", "./components/sky", "./components/sidebar", "./components/home"],
							message:
								"Scope Rule: Curricula components under components/curricula/ must stay isolated from room, sky, sidebar, and home internals.",
						},
					],
				},
			],
		},
	},
]);
