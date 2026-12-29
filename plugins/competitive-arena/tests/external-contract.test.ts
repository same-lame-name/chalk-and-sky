import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatLaunchCommand, shellQuoteWin32 } from "../src/external-contract.ts";

describe("external-contract Windows quoting (H-1.7)", () => {
	it("uses Windows double-quoting (never POSIX single quotes) and rejects cmd.exe metacharacters", () => {
		const cmd = formatLaunchCommand(
			"nvim -- {file} {arenaDir}",
			{
				arenaDir: "C:\\Users\\Ada Lovelace\\arena",
				manifestPath: "C:\\Users\\Ada Lovelace\\manifest.json",
				practiceDir: "C:\\Users\\Ada Lovelace\\practice",
				firstFile: "C:\\Users\\Ada Lovelace\\practice\\sol.cpp",
			},
			"win32",
		);
		assert.ok(!cmd.includes("'"), `win32 launch command must never contain POSIX single quotes: ${cmd}`);
		assert.equal(cmd, 'nvim -- "C:\\Users\\Ada Lovelace\\practice\\sol.cpp" "C:\\Users\\Ada Lovelace\\arena"');

		for (const bad of [
			'C:\\tmp\\a" & calc.exe',
			"C:\\tmp\\%COMSPEC%",
			"C:\\tmp\\!VAR!",
			"C:\\tmp\\a&b",
			"C:\\tmp\\a|b",
			"C:\\tmp\\a>b",
			"C:\\tmp\\a^b",
			"C:\\tmp\\line1\nline2",
		]) {
			assert.throws(() => shellQuoteWin32(bad), /unsafe|newline|control/i, `must reject: ${bad}`);
		}
	});
});
