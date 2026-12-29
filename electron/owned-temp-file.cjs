"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

/**
 * Atomic, exclusive-create (O_EXCL, mode 0o600) file replacement so partial
 * writes or symlink races never corrupt userData state files (e.g. window-state.json).
 */
function writeOwnedTempFileAtomic(targetPath, data) {
	const dir = path.dirname(targetPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "wx", 0o600);
		fs.writeFileSync(fd, data, "utf8");
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmpPath, targetPath);
	} catch (error) {
		if (fd !== null) {
			try { fs.closeSync(fd); } catch { /* ignore */ }
		}
		try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
		throw error;
	}
}

module.exports = { writeOwnedTempFileAtomic };
