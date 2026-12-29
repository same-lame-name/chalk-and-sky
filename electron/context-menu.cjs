"use strict";

/**
 * Native right-click spellcheck & edit context menu for editable fields (#1183).
 * Only attaches when `params.isEditable` is true and never overrides custom
 * renderer menus that already called `event.preventDefault()`.
 */
function attachContextMenu(win, Menu) {
	if (!win || !win.webContents || !Menu) return;
	win.webContents.on("context-menu", (event, params) => {
		if (event.defaultPrevented || !params?.isEditable) return;
		const template = [];
		const suggestions = Array.isArray(params.dictionarySuggestions) ? params.dictionarySuggestions : [];
		if (suggestions.length > 0) {
			for (const suggestion of suggestions.slice(0, 6)) {
				template.push({
					label: suggestion,
					click: () => win.webContents.replaceMisspelling(suggestion),
				});
			}
			template.push({ type: "separator" });
		}
		if (params.misspelledWord) {
			template.push({
				label: "Add to dictionary",
				click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
			});
			template.push({ type: "separator" });
		}
		template.push(
			{ role: "cut", enabled: Boolean(params.editFlags?.canCut) },
			{ role: "copy", enabled: Boolean(params.editFlags?.canCopy) },
			{ role: "paste", enabled: Boolean(params.editFlags?.canPaste) },
			{ type: "separator" },
			{ role: "selectAll", enabled: Boolean(params.editFlags?.canSelectAll) },
		);
		Menu.buildFromTemplate(template).popup({ window: win });
	});
}

module.exports = { attachContextMenu };
