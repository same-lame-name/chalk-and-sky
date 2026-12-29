"use strict";
const { trustedSender } = require("./chatgpt-ipc.cjs");

/** Path reference only: fixed directory or study-document file dialog, no enumeration or access grant.
 * Keep the mode whitelist and all trust checks in the main process. */
async function pickAttachmentPath(event, mode, { BrowserWindow, dialog, trustedAppWindows, origin }) {
	const win = BrowserWindow.fromWebContents(event.sender);
	if (!trustedAppWindows.has(win) || !trustedSender(event, origin, BrowserWindow)) throw new Error("Untrusted desktop request.");
	if (mode === "folder") {
		const result = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
		return result.canceled ? null : result.filePaths[0] ?? null;
	}
	if (mode === "file") {
		const result = await dialog.showOpenDialog(win, {
			properties: ["openFile"],
			filters: [
				{
					name: "Study Documents",
					extensions: ["pdf", "docx", "epub", "md", "markdown", "txt", "html", "htm"],
				},
				{ name: "All Files", extensions: ["*"] },
			],
		});
		return result.canceled ? null : result.filePaths[0] ?? null;
	}
	throw new Error("Unsupported attachment picker mode.");
}

module.exports = { pickAttachmentPath };
