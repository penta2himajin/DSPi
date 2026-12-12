import type { HarnessState } from "./state.ts";

export interface PromptComposerInput {
  state: HarnessState;
}

/** The DSPi section of the system prompt; Pi wraps it as `<dspi>` and diffs it against the previous turn. */
export function composeDspiSection(input: PromptComposerInput): string {
  const { state } = input;
  const sections: string[] = [];

  sections.push(
    [
      "## DSPi Harness Runtime",
      `- Mode: ${state.mode}`,
      `- Sandbox policy: ${state.sandbox}`,
      "- Privacy: Zero telemetry (no DeepSeek telemetry/beacon endpoints; model-neutral local harness)",
    ].join("\n"),
  );

  if (state.mode === "plan") {
    sections.push(
      [
        "### PLAN MODE (Read-Only Exploration)",
        "You are currently in Plan Mode:",
        "- Explore the repository using read-only tools and read-only bash commands.",
        "- Do NOT attempt to write/edit files or run mutating shell commands.",
        "- Once you have a clear, concrete implementation plan, call the `exit_plan_mode` tool with a concise summary and ordered steps so the user can approve or request changes.",
      ].join("\n"),
    );
  } else if (state.mode === "creator") {
    sections.push(
      [
        "### CREATOR MODE (Self-Extending Harness)",
        "You are currently in Creator Mode:",
        "- Help the user build, test, and refine Pi extensions (`.pi/extensions/*.ts`), skills (`.pi/skills/*/SKILL.md`), prompt templates (`.pi/prompts/*.md`), and themes (`.pi/themes/*.json`).",
        "- Prefer small, focused modules and verify changes with tests.",
        "- Remind the user to run `/reload` after creating or updating extensions/skills so Pi hot-reloads them immediately.",
      ].join("\n"),
    );
  }

  if (state.sandbox === "read-only") {
    sections.push(
      "### Sandbox Constraint\nSandbox is `read-only`. File modifications, mutating shell commands, and non-read-only tools are blocked until the user switches sandbox policy.",
    );
  } else if (state.sandbox === "workspace-write") {
    sections.push(
      "### Sandbox Constraint\nSandbox is `workspace-write`. `write`/`edit` tools are restricted to the workspace and protected files (`.env*`, `.envrc`, `.git/*`, credential dirs) are blocked. Destructive bash commands require explicit user approval.",
    );
  }

  if (state.planSummary || state.approvedPlanSteps.length > 0) {
    const planLines = ["### Approved Plan"];
    if (state.planSummary) {
      planLines.push(`Summary: ${state.planSummary}`);
    }
    state.approvedPlanSteps.forEach((step, idx) => {
      planLines.push(`${idx + 1}. ${step}`);
    });
    sections.push(planLines.join("\n"));
  }

  return sections.join("\n\n");
}
