/** Child-process fixture (#403): `create` writes one atomic JSON record;
 *  `crash <id>` dies right before that record's rename would land; `read <id>`
 *  reports what fresh boots see. Runs on the caller's LH_DATA_DIR. */
import fs from "node:fs";
import path from "node:path";
const [mode, id = ""] = process.argv.slice(2);
const { writeFileAtomicSync } = await import("../../src/store/atomic-write.ts");
const { PATHS } = await import("../../config.ts");
fs.mkdirSync(PATHS.chats, { recursive: true });
const fileFor = (key: string) => path.join(PATHS.chats, `${key}.json`);
if (mode === "create") {
	const key = "chat_crash_fixture";
	writeFileAtomicSync(fileFor(key), JSON.stringify({ id: key, messages: [{ role: "user", content: "first", timestamp: 1 }] }));
	console.log(key);
} else if (mode === "crash") {
	const rename = fs.renameSync;
	fs.renameSync = (...args: Parameters<typeof rename>) => {
		if (String(args[1]).endsWith(`${id}.json`)) process.exit(77);
		return rename(...args);
	};
	writeFileAtomicSync(fileFor(id), JSON.stringify({ id, messages: [{ role: "user", content: "second", timestamp: 2 }] }));
} else {
	const files = fs.readdirSync(PATHS.chats);
	const chat = JSON.parse(fs.readFileSync(fileFor(id), "utf8"));
	const listed = files.filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -".json".length));
	console.log(JSON.stringify({ chat, listed, files }));
}
