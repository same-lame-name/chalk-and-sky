"use strict";

/**
 * Application menu + History menu (Back/Forward across Electron & macOS).
 * Extracted from electron/main.cjs to keep the shell modular and below 900 LOC.
 */
function buildApplicationMenuTemplate({ app, BrowserWindow, checkForUpdatesFromMenu, applyZoom, zoomStep }) {
	const focusedWin = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
	const sendNav = (direction) => {
		const win = focusedWin();
		if (win && !win.isDestroyed()) {
			try { win.webContents.send("lh:navigate", direction); } catch { /* window closed */ }
		}
	};
	const isMac = process.platform === "darwin";
	return [
		{
			label: app.name,
			submenu: [
				{ role: "about" },
				// Manual checks report their result in Settings → General.
				{ label: "Check for Updates…", click: () => checkForUpdatesFromMenu() },
				{ type: "separator" },
				{ role: "hide" },
				{ role: "hideOthers" },
				{ type: "separator" },
				{ role: "quit" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "undo" },
				{ role: "redo" },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "selectAll" },
			],
		},
		{
			label: "History",
			submenu: [
				{
					label: "Back",
					accelerator: isMac ? "Command+[" : "Alt+Left",
					click: () => sendNav("back"),
				},
				{
					label: "Forward",
					accelerator: isMac ? "Command+]" : "Alt+Right",
					click: () => sendNav("forward"),
				},
			],
		},
		{
			label: "View",
			submenu: [
				{ role: "reload" },
				...(!app.isPackaged || process.env.LH_ENABLE_DEVTOOLS === "1" ? [{ role: "toggleDevTools" }] : []),
				{ type: "separator" },
				// OWNED zoom (see applyZoom): the roles change zoomLevel
				// silently; these broadcast the factor and re-seat the
				// traffic lights. The renderer's --lh-zoom depends on
				// hearing every change.
				{
					label: "Actual Size",
					accelerator: "CommandOrControl+0",
					click: () => {
						const win = focusedWin();
						if (win) applyZoom(win, 1);
					},
				},
				{
					label: "Zoom In",
					accelerator: "CommandOrControl+Plus",
					click: () => {
						const win = focusedWin();
						if (win) zoomStep(win, +1);
					},
				},
				{
					label: "Zoom Out",
					accelerator: "CommandOrControl+-",
					click: () => {
						const win = focusedWin();
						if (win) zoomStep(win, -1);
					},
				},
				{ type: "separator" },
				{ role: "togglefullscreen" },
			],
		},
		{ role: "windowMenu" },
	];
}

function installMenu(deps) {
	const { Menu } = deps;
	Menu.setApplicationMenu(Menu.buildFromTemplate(buildApplicationMenuTemplate(deps)));
}

module.exports = { buildApplicationMenuTemplate, installMenu };
