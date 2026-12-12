import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSubagentArgs } from "../src/subagent.ts";

describe("subagent helpers", () => {
  it("always prefixes task text to prevent @file and --flag injection", () => {
    const args = buildSubagentArgs({ task: "Analyze src/state.ts" });
    assert.equal(args[0], "-p");
    assert.equal(args[1], "--no-session");
    assert.ok(args[args.length - 1].startsWith("[DSPi Subagent Task]"));
    assert.ok(args[args.length - 1].includes("Analyze src/state.ts"));

    const atArgs = buildSubagentArgs({ task: "@secret.txt summarize this" });
    assert.equal(atArgs[atArgs.length - 1].startsWith("@"), false);
    assert.ok(atArgs[atArgs.length - 1].includes("@secret.txt summarize this"));

    const flagArgs = buildSubagentArgs({ task: "--model evil-model do stuff" });
    assert.equal(flagArgs[flagArgs.length - 1].startsWith("--"), false);
  });

  it("enforces read-only toolset via --tools and passes model flag when requested", () => {
    const args = buildSubagentArgs({
      task: "Find all usages of JobManager",
      model: "deepseek-v4.1-flash",
      readOnly: true,
    });
    assert.ok(args.includes("--tools"));
    const toolsIdx = args.indexOf("--tools");
    assert.equal(args[toolsIdx + 1], "read,grep,find,ls");
    assert.ok(args.includes("--model"));
    const modelIdx = args.indexOf("--model");
    assert.equal(args[modelIdx + 1], "deepseek-v4.1-flash");
    const taskArg = args[args.length - 1];
    assert.ok(taskArg.includes("Read-only"));
    assert.ok(taskArg.includes("Find all usages of JobManager"));
  });
});
