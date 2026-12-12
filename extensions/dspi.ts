import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { JobManager } from "../src/jobs.ts";
import { composeDspiSection } from "../src/prompt-composer.ts";
import { evaluateToolPolicy } from "../src/sandbox.ts";
import {
  DEFAULT_HARNESS_STATE,
  normalizeHarnessState,
  parseMode,
  parseSandboxPolicy,
  type HarnessMode,
  type HarnessState,
  type SandboxPolicy,
} from "../src/state.ts";
import { runPiSubagent } from "../src/subagent.ts";

const STATE_ENTRY_TYPE = "dspi-state";
const STATUS_KEY = "dspi";
const WIDGET_KEY = "dspi-panel";
const GLOBAL_JOBS_KEY = Symbol.for("dspi.jobManager");

function getSharedJobManager(): JobManager {
  const g = globalThis as Record<symbol, JobManager | undefined>;
  if (!g[GLOBAL_JOBS_KEY]) {
    g[GLOBAL_JOBS_KEY] = new JobManager();
  }
  return g[GLOBAL_JOBS_KEY]!;
}

function sandboxBadge(policy: SandboxPolicy): string {
  if (policy === "read-only") return "RO";
  if (policy === "workspace-write") return "WS";
  return "FULL";
}

function modeBadge(mode: HarnessMode): string {
  return mode.toUpperCase();
}

export default function dspiExtension(pi: ExtensionAPI): void {
  let state: HarnessState = { ...DEFAULT_HARNESS_STATE, approvedPlanSteps: [] };
  let activeCtx: ExtensionContext | undefined;

  const jobs = getSharedJobManager();
  jobs.setOnChange(() => {
    if (activeCtx) renderUI(activeCtx);
  });

  function persistState(): void {
    pi.appendEntry(STATE_ENTRY_TYPE, state);
  }

  function restoreState(ctx: ExtensionContext): void {
    const entries = ctx.sessionManager.getBranch();
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (entry.type === "custom" && entry.customType === STATE_ENTRY_TYPE) {
        state = normalizeHarnessState(entry.data);
        return;
      }
    }
    state = normalizeHarnessState({
      mode: process.env.DSPI_MODE,
      sandbox: process.env.DSPI_SANDBOX,
    });
  }

  function renderUI(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    const theme = ctx.ui.theme;
    const runningCount = jobs.listRunning().length;

    const modeColor =
      state.mode === "plan" ? "warning" : state.mode === "creator" ? "accent" : "success";
    const sbColor =
      state.sandbox === "read-only"
        ? "warning"
        : state.sandbox === "full-access"
          ? "error"
          : "muted";

    const parts = [
      theme.fg("accent", "DSPi"),
      theme.fg(modeColor, `[${modeBadge(state.mode)}]`),
      theme.fg(sbColor, `[${sandboxBadge(state.sandbox)}]`),
      theme.fg("dim", "[0-tel]"),
    ];
    if (runningCount > 0) {
      parts.push(theme.fg("accent", `[jobs:${runningCount}]`));
    }
    ctx.ui.setStatus(STATUS_KEY, parts.join(" "));

    const widgetLines: string[] = [];
    if (state.mode === "plan") {
      widgetLines.push(
        theme.fg("warning", "◆ PLAN MODE (read-only) — explore & call exit_plan_mode when ready"),
      );
    } else if (state.mode === "creator") {
      widgetLines.push(
        theme.fg("accent", "◆ CREATOR MODE — build .pi/extensions & .pi/skills, then run /reload"),
      );
    }

    if (state.approvedPlanSteps.length > 0 && state.mode !== "plan") {
      const title = state.planSummary ? `Plan: ${state.planSummary}` : "Approved Plan";
      widgetLines.push(theme.fg("success", `✓ ${title} (${state.approvedPlanSteps.length} steps)`));
    }

    const runningJobs = jobs.listRunning();
    for (const job of runningJobs.slice(0, 3)) {
      const preview = job.command.length > 56 ? `${job.command.slice(0, 53)}...` : job.command;
      widgetLines.push(theme.fg("muted", `⚙ ${job.id} [running] ${preview}`));
    }
    if (runningJobs.length > 3) {
      widgetLines.push(theme.fg("dim", `  +${runningJobs.length - 3} more running jobs (/jobs)`));
    }

    ctx.ui.setWidget(WIDGET_KEY, widgetLines.length > 0 ? widgetLines : undefined, {
      placement: "aboveEditor",
    });
  }

  function updateState(patch: Partial<HarnessState>, ctx: ExtensionContext): void {
    state = { ...state, ...patch, zeroTelemetry: true };
    persistState();
    renderUI(ctx);
  }

  // --- Lifecycle Hooks ------------------------------------------------------

  pi.on("session_start", (_event, ctx) => {
    activeCtx = ctx;
    restoreState(ctx);
    renderUI(ctx);
  });

  pi.on("session_tree", (_event, ctx) => {
    activeCtx = ctx;
    restoreState(ctx);
    renderUI(ctx);
  });

  pi.on("session_shutdown", (event) => {
    const reason = (event as { reason?: string } | undefined)?.reason;
    if (reason !== "reload") {
      jobs.stopAll();
    }
    activeCtx = undefined;
  });

  pi.on("before_agent_start", (event, ctx) => {
    activeCtx = ctx;
    renderUI(ctx);
    // Write a section instead of returning `systemPrompt`: a returned prompt force-replaces
    // sections other extensions add and defeats Pi's section diffing (prompt cache).
    event.systemPromptOptions.sections.dspi = composeDspiSection({ state });
  });

  pi.on("tool_call", async (event, ctx) => {
    activeCtx = ctx;
    const decision = evaluateToolPolicy(
      {
        toolName: event.toolName,
        input: (event.input ?? {}) as Record<string, unknown>,
      },
      {
        mode: state.mode,
        sandbox: state.sandbox,
        cwd: ctx.cwd,
      },
    );

    if (decision.decision === "block") {
      if (ctx.hasUI) {
        ctx.ui.notify(`DSPi blocked ${event.toolName}: ${decision.reason}`, "warning");
      }
      return { block: true, reason: decision.reason };
    }

    if (decision.decision === "confirm") {
      if (!ctx.hasUI) {
        return {
          block: true,
          reason: `${decision.reason} (blocked in non-interactive mode)`,
        };
      }
      const approved = await ctx.ui.confirm("DSPi Action Approval", decision.reason);
      if (!approved) {
        return { block: true, reason: "Blocked by user in DSPi approval dialog." };
      }
    }

    return undefined;
  });

  // --- Commands -------------------------------------------------------------

  pi.registerCommand("dspi", {
    description: "Show DSPi harness status and commands",
    handler: async (_args, ctx) => {
      activeCtx = ctx;
      const lines = [
        `DSPi Harness Status`,
        `  Mode:      ${state.mode}`,
        `  Sandbox:   ${state.sandbox}`,
        `  Telemetry: disabled (zero-telemetry)`,
        `  Jobs:      ${jobs.listRunning().length} running / ${jobs.list().length} total`,
        `  Commands:  /plan, /creator, /sandbox, /jobs`,
      ];
      ctx.ui.notify(lines.join("\n"), "info");
      renderUI(ctx);
    },
  });

  pi.registerCommand("plan", {
    description: "Toggle or configure Plan Mode (/plan [on|off|clear])",
    handler: async (args, ctx) => {
      activeCtx = ctx;
      const arg = args.trim().toLowerCase();
      if (arg === "clear") {
        updateState({ planSummary: undefined, approvedPlanSteps: [] }, ctx);
        ctx.ui.notify("Cleared saved plan.", "info");
        return;
      }
      const nextMode: HarnessMode =
        arg === "on" ? "plan" : arg === "off" ? "normal" : state.mode === "plan" ? "normal" : "plan";
      updateState({ mode: nextMode }, ctx);
      ctx.ui.notify(
        nextMode === "plan"
          ? "Plan Mode ON (read-only exploration; call exit_plan_mode when ready)."
          : "Plan Mode OFF (returned to Normal mode).",
        "info",
      );
    },
  });

  pi.registerCommand("creator", {
    description: "Toggle Creator Mode for building Pi extensions & skills (/creator [on|off])",
    handler: async (args, ctx) => {
      activeCtx = ctx;
      const arg = args.trim().toLowerCase();
      const nextMode: HarnessMode =
        arg === "on"
          ? "creator"
          : arg === "off"
            ? "normal"
            : state.mode === "creator"
              ? "normal"
              : "creator";
      updateState({ mode: nextMode }, ctx);
      ctx.ui.notify(
        nextMode === "creator"
          ? "Creator Mode ON (build extensions/skills in .pi/, then run /reload)."
          : "Creator Mode OFF (returned to Normal mode).",
        "info",
      );
    },
  });

  pi.registerCommand("sandbox", {
    description: "Switch sandbox policy (/sandbox [read-only|workspace-write|full-access])",
    handler: async (args, ctx) => {
      activeCtx = ctx;
      const arg = args.trim();
      let selected: SandboxPolicy | undefined = arg ? parseSandboxPolicy(arg) : undefined;

      if (!selected && arg) {
        const modeCheck = parseMode(arg);
        ctx.ui.notify(
          modeCheck
            ? `Unknown sandbox "${arg}". Did you mean /${modeCheck}?`
            : `Unknown sandbox policy "${arg}". Use: read-only, workspace-write, full-access.`,
          "warning",
        );
        return;
      }

      if (!selected && ctx.hasUI) {
        const choice = await ctx.ui.select("Select DSPi Sandbox Policy", [
          "workspace-write (recommended: writes inside workspace, confirm destructive bash)",
          "read-only (strict exploration only)",
          "full-access (no write/bash restrictions; telemetry still blocked)",
        ]);
        if (!choice) return;
        selected = parseSandboxPolicy(choice.split(" ")[0] ?? "");
      }

      if (!selected) return;
      updateState({ sandbox: selected }, ctx);
      ctx.ui.notify(`Sandbox policy set to: ${selected}`, "info");
    },
  });

  pi.registerCommand("jobs", {
    description: "Manage DSPi background jobs (/jobs [list|logs <id>|stop <id>|stop-all])",
    handler: async (args, ctx) => {
      activeCtx = ctx;
      const [sub = "list", target] = args.trim().split(/\s+/);

      if (sub === "stop-all") {
        jobs.stopAll();
        ctx.ui.notify("Stopped all running background jobs.", "info");
        renderUI(ctx);
        return;
      }

      if (sub === "stop" && target) {
        const ok = jobs.stop(target);
        ctx.ui.notify(ok ? `Stopped ${target}.` : `Job ${target} is not running.`, ok ? "info" : "warning");
        renderUI(ctx);
        return;
      }

      if (sub === "logs" && target) {
        const job = jobs.get(target);
        if (!job) {
          ctx.ui.notify(`Job ${target} not found.`, "warning");
          return;
        }
        const tail = job.logs.slice(-20).join("\n") || "(no output yet)";
        ctx.ui.notify(`${job.id} [${job.status}] ${job.command}\n${tail}`, "info");
        return;
      }

      const all = jobs.list();
      if (all.length === 0) {
        ctx.ui.notify("No background jobs recorded in this session.", "info");
        return;
      }
      const summary = all
        .map((j) => `${j.id} [${j.status}${j.exitCode !== null ? `:${j.exitCode}` : ""}] ${j.command}`)
        .join("\n");
      ctx.ui.notify(summary, "info");
    },
  });

  // --- Tools ----------------------------------------------------------------

  pi.registerTool({
    name: "exit_plan_mode",
    label: "Exit Plan Mode",
    promptSnippet: "Present a concrete plan for user approval and exit Plan Mode",
    description:
      "Present a concrete implementation plan for user approval and transition out of Plan Mode.",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", description: "One-line summary of the plan" },
        steps: {
          type: "array",
          items: { type: "string" },
          description: "Ordered list of implementation steps",
        },
      },
      required: ["summary", "steps"],
    } as any,
    async execute(_toolCallId, params: any, _signal, _onUpdate, ctx) {
      activeCtx = ctx;
      const summary = typeof params?.summary === "string" ? params.summary.trim() : "Implementation Plan";
      const steps: string[] = Array.isArray(params?.steps)
        ? params.steps.filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
        : [];

      const formattedPlan = [
        `Plan: ${summary}`,
        ...steps.map((step, i) => `  ${i + 1}. ${step}`),
      ].join("\n");

      if (!ctx.hasUI) {
        return {
          content: [
            {
              type: "text",
              text: `Plan cannot be auto-approved in non-interactive mode (no UI for user confirmation). Stay in Plan Mode.\n${formattedPlan}`,
            },
          ],
          details: { approved: false, summary, steps },
        };
      }

      const choice = await ctx.ui.select(
        `${formattedPlan}\n\nHow would you like to proceed?`,
        [
          "Approve plan & start execution (Normal mode)",
          "Request revisions (stay in Plan mode)",
          "Reject plan & exit Plan mode",
        ],
      );

      if (choice?.startsWith("Approve")) {
        updateState({ mode: "normal", planSummary: summary, approvedPlanSteps: steps }, ctx);
        return {
          content: [
            {
              type: "text",
              text: `Plan approved by user. Switched to Normal mode. Proceed with:\n${formattedPlan}`,
            },
          ],
          details: { approved: true, summary, steps },
        };
      }

      if (choice?.startsWith("Reject")) {
        updateState({ mode: "normal", planSummary: undefined, approvedPlanSteps: [] }, ctx);
        return {
          content: [{ type: "text", text: "Plan rejected by user. Exited Plan Mode without executing." }],
          details: { approved: false, rejected: true },
        };
      }

      if (!choice) {
        return {
          content: [
            {
              type: "text",
              text: "Approval dialog cancelled by user (stayed in Plan Mode). Wait for further instructions.",
            },
          ],
          details: { approved: false, cancelled: true },
        };
      }

      return {
        content: [
          {
            type: "text",
            text: "User requested revisions and kept Plan Mode active. Ask for feedback or refine the plan.",
          },
        ],
        details: { approved: false, revise: true },
      };
    },
  });

  pi.registerTool({
    name: "job_start",
    label: "Start Background Job",
    promptSnippet: "Start a long-running background shell job in a zero-telemetry environment",
    description:
      "Start a long-running shell command in the background (zero-telemetry environment) and return its job ID.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run in the background" },
      },
      required: ["command"],
    } as any,
    async execute(_toolCallId, params: any, _signal, _onUpdate, ctx) {
      activeCtx = ctx;
      const command = typeof params?.command === "string" ? params.command.trim() : "";
      if (!command) {
        return {
          content: [{ type: "text", text: "Error: command is required." }],
          details: { error: true },
        };
      }
      const snapshot = jobs.start(command, ctx.cwd);
      return {
        content: [
          {
            type: "text",
            text: `Started ${snapshot.id} [${snapshot.status}]: ${snapshot.command}`,
          },
        ],
        details: snapshot,
      };
    },
  });

  pi.registerTool({
    name: "job_status",
    label: "Background Job Status",
    promptSnippet: "Inspect background job status and recent logs",
    description: "Inspect status and recent output logs for a background job, or list all jobs.",
    parameters: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "Optional job ID (e.g. job-1). Omit to list all jobs." },
        tailLines: { type: "number", description: "Number of recent log lines to return (default 30)." },
      },
    } as any,
    async execute(_toolCallId, params: any) {
      const jobId = typeof params?.jobId === "string" ? params.jobId.trim() : "";
      const tailLines =
        typeof params?.tailLines === "number" && params.tailLines > 0
          ? Math.min(200, Math.floor(params.tailLines))
          : 30;

      if (!jobId) {
        const all = jobs.list();
        const text =
          all.length === 0
            ? "No background jobs."
            : all.map((j) => `${j.id} [${j.status}] ${j.command}`).join("\n");
        return { content: [{ type: "text", text }], details: { jobs: all } };
      }

      const job = jobs.get(jobId);
      if (!job) {
        return { content: [{ type: "text", text: `Job ${jobId} not found.` }], details: { found: false } };
      }
      const tail = job.logs.slice(-tailLines).join("\n") || "(no output)";
      return {
        content: [
          {
            type: "text",
            text: `${job.id} [${job.status}${job.exitCode !== null ? ` exit=${job.exitCode}` : ""}]\nCommand: ${job.command}\n---\n${tail}`,
          },
        ],
        details: job,
      };
    },
  });

  pi.registerTool({
    name: "job_stop",
    label: "Stop Background Job",
    promptSnippet: "Stop a running background job by ID",
    description: "Stop a running background job by ID.",
    parameters: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "Job ID to stop (e.g. job-1)" },
      },
      required: ["jobId"],
    } as any,
    async execute(_toolCallId, params: any) {
      const jobId = typeof params?.jobId === "string" ? params.jobId.trim() : "";
      const stopped = jobs.stop(jobId);
      return {
        content: [
          {
            type: "text",
            text: stopped ? `Stopped ${jobId}.` : `Job ${jobId} is not running or does not exist.`,
          },
        ],
        details: { jobId, stopped },
      };
    },
  });

  pi.registerTool({
    name: "delegate_task",
    label: "Delegate Subagent Task",
    promptSnippet: "Delegate an isolated subtask to a headless zero-telemetry Pi subagent",
    description:
      "Delegate an isolated subtask to a headless Pi subagent (`pi -p --no-session`) with zero-telemetry environment.",
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "Clear task instructions for the subagent" },
        model: { type: "string", description: "Optional model ID override for the subagent" },
        readOnly: {
          type: "boolean",
          description: "If true, instructs the subagent to stay strictly read-only",
        },
      },
      required: ["task"],
    } as any,
    async execute(_toolCallId, params: any, signal, onUpdate, ctx) {
      activeCtx = ctx;
      const task = typeof params?.task === "string" ? params.task.trim() : "";
      if (!task) {
        return {
          content: [{ type: "text", text: "Error: task is required." }],
          details: { error: true },
        };
      }

      const readOnly =
        Boolean(params?.readOnly) || state.mode === "plan" || state.sandbox === "read-only";
      let streamed = "";

      const result = await runPiSubagent({
        task,
        cwd: ctx.cwd,
        model: typeof params?.model === "string" ? params.model : undefined,
        readOnly,
        mode: state.mode,
        sandbox: state.sandbox,
        signal,
        onChunk: (chunk) => {
          streamed += chunk;
          onUpdate?.({
            content: [{ type: "text", text: streamed.slice(-1500) }],
            details: { streaming: true },
          });
        },
      });

      const body =
        result.output ||
        (result.stderr ? `[subagent stderr]\n${result.stderr}` : "(subagent produced no output)");

      return {
        content: [{ type: "text", text: body }],
        details: { exitCode: result.exitCode, readOnly },
      };
    },
  });
}
