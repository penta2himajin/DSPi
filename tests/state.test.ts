import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_HARNESS_STATE,
  normalizeHarnessState,
  parseMode,
  parseSandboxPolicy,
  type HarnessState,
} from "../src/state.ts";

describe("HarnessState", () => {
  it("provides safe defaults with zero telemetry", () => {
    assert.equal(DEFAULT_HARNESS_STATE.mode, "normal");
    assert.equal(DEFAULT_HARNESS_STATE.sandbox, "workspace-write");
    assert.equal(DEFAULT_HARNESS_STATE.zeroTelemetry, true);
    assert.equal(DEFAULT_HARNESS_STATE.planSummary, undefined);
    assert.deepEqual(DEFAULT_HARNESS_STATE.approvedPlanSteps, []);
  });

  it("parses valid modes and rejects unknown modes", () => {
    assert.equal(parseMode("normal"), "normal");
    assert.equal(parseMode("PLAN"), "plan");
    assert.equal(parseMode(" creator "), "creator");
    assert.equal(parseMode("invalid"), undefined);
  });

  it("parses sandbox policies including short aliases", () => {
    assert.equal(parseSandboxPolicy("read-only"), "read-only");
    assert.equal(parseSandboxPolicy("ro"), "read-only");
    assert.equal(parseSandboxPolicy("workspace-write"), "workspace-write");
    assert.equal(parseSandboxPolicy("ws"), "workspace-write");
    assert.equal(parseSandboxPolicy("full-access"), "full-access");
    assert.equal(parseSandboxPolicy("full"), "full-access");
    assert.equal(parseSandboxPolicy("danger"), undefined);
  });

  it("normalizes corrupted or partial persisted state safely", () => {
    const restored = normalizeHarnessState({
      mode: "plan",
      sandbox: "bogus" as unknown as HarnessState["sandbox"],
      approvedPlanSteps: ["step 1", 42 as unknown as string],
    });
    assert.equal(restored.mode, "plan");
    assert.equal(restored.sandbox, "workspace-write");
    assert.equal(restored.zeroTelemetry, true);
    assert.deepEqual(restored.approvedPlanSteps, ["step 1"]);
  });
});
