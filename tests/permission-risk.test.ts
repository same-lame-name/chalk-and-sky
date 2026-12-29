import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { riskOf } from "../components/acp-permission-prompt";

describe("May-I card risk inference (until E2 forwards `kind`)", () => {
	it("reads are read, writes and commands are not", () => {
		assert.equal(riskOf("read_file"), "read");
		assert.equal(riskOf("grep"), "read");
		assert.equal(riskOf("run_command"), "run");
		assert.equal(riskOf("bash"), "run");
		assert.equal(riskOf("write_file"), "change");
		assert.equal(riskOf("edit"), "change");
	});
	it("unknown tools are treated with caution, never as safe reads", () => {
		assert.equal(riskOf("frobnicate"), "other");
	});
});
