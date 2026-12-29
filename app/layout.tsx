import type { Metadata } from "next";
import {
	Fira_Code,
	Google_Sans,
	Google_Sans_Flex,
	IBM_Plex_Mono,
	IBM_Plex_Sans,
	Iosevka_Charon_Mono,
	JetBrains_Mono,
	Literata,
	Shantell_Sans,
} from "next/font/google";
import { connection } from "next/server";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import { GeneralPreferencesProvider } from "@/components/settings/general-preferences";
import UpdateBanner from "@/components/update-banner";
import { NavigationPendingProvider } from "@/components/navigation-pending";
import { PluginsProvider } from "@/components/plugins";
import { resolveSettings } from "@/src/core";
import { readInitialPluginSlotManifests, readSettingsRecordCached, readThemeBoot } from "@/src/server";

// Default five-voice classroom type system (preloaded for zero-FOUT frame 0):
//   Teacher & titles  = Literata (optical-size screen serif + KaTeX harmony)
//   Interface chrome  = Google Sans (clean, welcoming geometric humanist chrome)
//   Student voice     = Google Sans Flex (warm, readable optical-size partner for answers)
//   Code & data       = JetBrains Mono (ligatures + tabular numerals)
//   Maps & sketches   = Shantell Sans (warm hand-lettered sketch voice)
const mono = JetBrains_Mono({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-jetbrains" });
const serif = Literata({ subsets: ["latin"], weight: "variable", style: ["normal", "italic"], variable: "--font-literata" });
const sketch = Shantell_Sans({ subsets: ["latin"], weight: "variable", style: ["normal", "italic"], variable: "--font-shantell" });
const googleSans = Google_Sans({
	subsets: ["latin"],
	weight: "variable",
	style: ["normal", "italic"],
	adjustFontFallback: false,
	fallback: ["Google Sans Fallback"],
	variable: "--font-google-sans",
});
const googleSansFlex = Google_Sans_Flex({
	subsets: ["latin"],
	weight: "variable",
	adjustFontFallback: false,
	fallback: ["Google Sans Flex Fallback"],
	variable: "--font-google-sans-flex",
});

// Curated optional faces (bundled offline, preload: false so startup pays 0 bytes):
const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: "variable", style: ["normal", "italic"], preload: false, variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600", "700"], style: ["normal", "italic"], preload: false, variable: "--font-plex-mono" });
const iosevka = Iosevka_Charon_Mono({
	subsets: ["latin"],
	weight: ["400", "500", "700"],
	style: ["normal", "italic"],
	preload: false,
	adjustFontFallback: false,
	fallback: ["Iosevka Charon Mono Fallback"],
	variable: "--font-iosevka",
});
const firaCode = Fira_Code({ subsets: ["latin"], weight: "variable", preload: false, variable: "--font-fira-code" });

export const metadata: Metadata = {
	title: "Chalk & Sky",
	description: "A personal tutor with a memory: lessons, practice, and a sky of what you know.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
	// The theme AND centralized typography are server-rendered — class AND
	// CSS variables — so no first frame ever flashes the wrong font or theme.
	await connection();
	const { appearance, theme, vars, reducedMotion } = readThemeBoot();
	const initialGeneral = resolveSettings(readSettingsRecordCached()).general;
	const initialSlotManifests = readInitialPluginSlotManifests();
	return (
		<html
			lang="en"
			className={`${theme.mode} ${mono.variable} ${sans.variable} ${plexMono.variable} ${serif.variable} ${sketch.variable} ${googleSans.variable} ${googleSansFlex.variable} ${iosevka.variable} ${firaCode.variable}`}
			data-lh-reduced-motion={reducedMotion ? "true" : undefined}
			style={vars as React.CSSProperties}
			suppressHydrationWarning
		>
			<body className="min-h-dvh antialiased">
			<ServerEventsProvider>
				<PluginsProvider initialSlotManifests={initialSlotManifests}>
					<GeneralPreferencesProvider initialGeneral={initialGeneral}>
						<AppearanceProvider initialAppearance={appearance} initialTheme={theme}>
							<SidebarProvider>
								<ActivityProvider>
									<NavigationPendingProvider />
									<AppShell>{children}</AppShell>
								</ActivityProvider>
							</SidebarProvider>
						</AppearanceProvider>
					</GeneralPreferencesProvider>
				</PluginsProvider>
			</ServerEventsProvider>
			<UpdateBanner />
		</body>
		</html>
	);
}
