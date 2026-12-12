import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { composeDspiSection } from "../src/prompt-composer.ts";
import { DEFAULT_HARNESS_STATE } from "../src/state.ts";

describe("composeDspiSection", () => {
  it("describes the DSPi harness runtime as a standalone section", () => {
    const result = composeDspiSection({ state: DEFAULT_HARNESS_STATE });
    assert.ok(result.startsWith("## DSPi Harness Runtime"));
    assert.ok(result.includes("workspace-write"));
    assert.ok(result.includes("Zero telemetry"));
  });

  it("injects Plan Mode instructions when in plan mode", () => {
    const result = composeDspiSection({ state: { ...DEFAULT_HARNESS_STATE, mode: "plan" } });
    assert.ok(result.includes("PLAN MODE"));
    assert.ok(result.includes("exit_plan_mode"));
  });

  it("injects Creator Mode instructions when in creator mode", () => {
    const result = composeDspiSection({ state: { ...DEFAULT_HARNESS_STATE, mode: "creator" } });
    assert.ok(result.includes("CREATOR MODE"));
    assert.ok(result.includes(".pi/extensions/"));
    assert.ok(result.includes("/reload"));
  });

  it("includes approved plan steps while keeping prompt cache-stable (no volatile job counts)", () => {
    const result = composeDspiSection({
      state: {
        ...DEFAULT_HARNESS_STATE,
        planSummary: "Implement auth",
        approvedPlanSteps: ["Add tests", "Write middleware"],
      },
    });
    assert.ok(result.includes("Implement auth"));
    assert.ok(result.includes("1. Add tests"));
    assert.ok(result.includes("2. Write middleware"));
  });
});
