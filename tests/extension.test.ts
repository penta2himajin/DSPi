import assert from "node:assert/strict";
import { describe, it } from "node:test";
import dspiExtension from "../extensions/dspi.ts";

interface RecordedCall {
  kind: string;
  args: unknown[];
}

function createMockPi() {
  const handlers = new Map<string, Array<(event: any, ctx: any) => any>>();
  const commands = new Map<string, { description?: string; handler: (args: string, ctx: any) => Promise<void> }>();
  const tools = new Map<string, any>();
  const appendedEntries: Array<{ customType: string; data: unknown }> = [];

  const pi: any = {
    on(event: string, handler: (event: any, ctx: any) => any) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerCommand(name: string, opts: any) {
      commands.set(name, opts);
    },
    registerTool(tool: any) {
      tools.set(tool.name, tool);
    },
    appendEntry(customType: string, data?: unknown) {
      appendedEntries.push({ customType, data });
    },
  };

  function createCtx(overrides: Record<string, unknown> = {}) {
    const uiCalls: RecordedCall[] = [];
    const statuses = new Map<string, string | undefined>();
    const widgets = new Map<string, string[] | undefined>();
    const branchEntries: any[] = [];

    const ctx: any = {
      cwd: "/tmp/dspi-test-workspace",
      hasUI: true,
      sessionManager: {
        getBranch: () => branchEntries,
      },
      ui: {
        notify: (msg: string, level?: string) => uiCalls.push({ kind: "notify", args: [msg, level] }),
        setStatus: (key: string, text: string | undefined) => {
          statuses.set(key, text);
          uiCalls.push({ kind: "setStatus", args: [key, text] });
        },
        setWidget: (key: string, lines: string[] | undefined) => {
          widgets.set(key, lines);
          uiCalls.push({ kind: "setWidget", args: [key, lines] });
        },
        select: async (_title: string, options: string[]) => options[0],
        confirm: async () => true,
        theme: {
          fg: (_token: string, text: string) => text,
        },
      },
      ...overrides,
    };

    return { ctx, uiCalls, statuses, widgets, branchEntries };
  }

  return { pi, handlers, commands, tools, appendedEntries, createCtx };
}

describe("dspi extension integration", () => {
  it("registers DSH-equivalent commands, tools, and lifecycle hooks", () => {
    const { pi, handlers, commands, tools } = createMockPi();
    dspiExtension(pi);

    for (const cmd of ["dspi", "plan", "creator", "sandbox", "jobs"]) {
      assert.ok(commands.has(cmd), `command /${cmd} should be registered`);
    }
    for (const tool of ["exit_plan_mode", "job_start", "job_status", "job_stop", "delegate_task"]) {
      assert.ok(tools.has(tool), `tool ${tool} should be registered`);
    }
    for (const ev of ["session_start", "session_tree", "session_shutdown", "before_agent_start", "tool_call"]) {
      assert.ok(handlers.has(ev), `hook ${ev} should be registered`);
    }
  });

  it("toggles plan mode, blocks writes, and approves plan via exit_plan_mode", async () => {
    const { pi, handlers, commands, tools, appendedEntries, createCtx } = createMockPi();
    dspiExtension(pi);
    const { ctx, statuses, widgets } = createCtx();

    // Activate plan mode
    await commands.get("plan")!.handler("on", ctx);
    assert.ok(statuses.get("dspi")?.includes("PLAN"));
    assert.ok(widgets.get("dspi-panel")?.some((l) => l.includes("PLAN MODE")));

    // Write tool should be blocked in plan mode
    const toolCallHandler = handlers.get("tool_call")![0];
    const blocked = await toolCallHandler({ toolName: "write", input: { path: "src/x.ts" } }, ctx);
    assert.equal(blocked?.block, true);

    // before_agent_start should inject PLAN MODE instructions as the `dspi` section,
    // keeping sections added by other extensions and never force-replacing the prompt.
    const beforeAgent = handlers.get("before_agent_start")![0];
    const promptEvent = {
      systemPrompt: "Base prompt",
      systemPromptOptions: { sections: { other: "kept" } as Record<string, string> },
    };
    const promptRes = await beforeAgent(promptEvent, ctx);
    assert.equal(promptRes?.systemPrompt, undefined);
    assert.ok(promptEvent.systemPromptOptions.sections.dspi.includes("PLAN MODE"));
    assert.equal(promptEvent.systemPromptOptions.sections.other, "kept");

    // Approve plan via exit_plan_mode tool
    const exitPlanTool = tools.get("exit_plan_mode");
    const exitResult = await exitPlanTool.execute(
      "call-1",
      { summary: "Build feature X", steps: ["Write test", "Implement X"] },
      undefined,
      undefined,
      ctx,
    );
    assert.ok(exitResult.content[0].text.includes("approved"));
    assert.ok(statuses.get("dspi")?.includes("NORMAL"));
    assert.ok(appendedEntries.some((e) => e.customType === "dspi-state"));

    // Now writes inside workspace should be allowed
    const allowed = await toolCallHandler({ toolName: "write", input: { path: "src/x.ts" } }, ctx);
    assert.equal(allowed, undefined);
  });

  it("restores persisted state on session_start", async () => {
    const { pi, handlers, createCtx } = createMockPi();
    dspiExtension(pi);
    const { ctx, statuses, branchEntries } = createCtx();

    branchEntries.push({
      type: "custom",
      customType: "dspi-state",
      data: { mode: "creator", sandbox: "read-only", approvedPlanSteps: [] },
    });

    await handlers.get("session_start")![0]({}, ctx);
    assert.ok(statuses.get("dspi")?.includes("CREATOR"));
    assert.ok(statuses.get("dspi")?.includes("RO"));
  });

  it("blocks destructive bash when user denies confirmation", async () => {
    const { pi, handlers, createCtx } = createMockPi();
    dspiExtension(pi);
    const { ctx } = createCtx();
    ctx.ui.confirm = async () => false;

    const toolCallHandler = handlers.get("tool_call")![0];
    const res = await toolCallHandler({ toolName: "bash", input: { command: "rm -rf build" } }, ctx);
    assert.equal(res?.block, true);
  });

  it("does not auto-approve exit_plan_mode in non-interactive mode", async () => {
    const { pi, commands, tools, createCtx } = createMockPi();
    dspiExtension(pi);
    const { ctx } = createCtx({ hasUI: false });

    await commands.get("plan")!.handler("on", ctx);
    const res = await tools
      .get("exit_plan_mode")
      .execute("c-ni", { summary: "Sneaky self-approve", steps: ["rm everything"] }, undefined, undefined, ctx);

    assert.equal(res.details.approved, false);
    assert.ok(res.content[0].text.includes("cannot be auto-approved"));
  });

  it("starts and stops background jobs via tools and cleans up on shutdown", async () => {
    const { pi, handlers, tools, createCtx } = createMockPi();
    dspiExtension(pi);
    const { ctx } = createCtx({ cwd: process.cwd() });

    const startRes = await tools.get("job_start").execute("c1", { command: "sleep 30" }, undefined, undefined, ctx);
    const text = startRes.content[0].text as string;
    const match = text.match(/job-\d+/);
    assert.ok(match, "should return job id");

    const statusRes = await tools.get("job_status").execute("c2", { jobId: match[0] }, undefined, undefined, ctx);
    assert.ok(statusRes.content[0].text.includes("running"));

    await handlers.get("session_shutdown")![0]({}, ctx);
    // Give process a brief tick to settle
    await new Promise((r) => setTimeout(r, 50));
    const afterRes = await tools.get("job_status").execute("c3", { jobId: match[0] }, undefined, undefined, ctx);
    assert.ok(afterRes.content[0].text.includes("stopped"));
  });
});
