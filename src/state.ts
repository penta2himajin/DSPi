export type HarnessMode = "normal" | "plan" | "creator";

export type SandboxPolicy = "read-only" | "workspace-write" | "full-access";

export interface HarnessState {
  mode: HarnessMode;
  sandbox: SandboxPolicy;
  zeroTelemetry: true;
  planSummary?: string;
  approvedPlanSteps: string[];
}

export const DEFAULT_HARNESS_STATE: Readonly<HarnessState> = Object.freeze({
  mode: "normal",
  sandbox: "workspace-write",
  zeroTelemetry: true,
  planSummary: undefined,
  approvedPlanSteps: [],
});

export function parseMode(value: string): HarnessMode | undefined {
  const normalized = value.trim().toLowerCase();
  if (normalized === "normal" || normalized === "plan" || normalized === "creator") {
    return normalized;
  }
  return undefined;
}

export function parseSandboxPolicy(value: string): SandboxPolicy | undefined {
  const normalized = value.trim().toLowerCase();
  if (normalized === "read-only" || normalized === "ro") return "read-only";
  if (normalized === "workspace-write" || normalized === "ws") return "workspace-write";
  if (normalized === "full-access" || normalized === "full") return "full-access";
  return undefined;
}

export function normalizeHarnessState(raw: unknown): HarnessState {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_HARNESS_STATE, approvedPlanSteps: [] };
  }
  const obj = raw as Record<string, unknown>;
  const mode = typeof obj.mode === "string" ? parseMode(obj.mode) ?? "normal" : "normal";
  const sandbox =
    typeof obj.sandbox === "string"
      ? parseSandboxPolicy(obj.sandbox) ?? "workspace-write"
      : "workspace-write";
  const planSummary =
    typeof obj.planSummary === "string" && obj.planSummary.trim().length > 0
      ? obj.planSummary.trim()
      : undefined;
  const approvedPlanSteps = Array.isArray(obj.approvedPlanSteps)
    ? obj.approvedPlanSteps.filter((step): step is string => typeof step === "string" && step.trim().length > 0)
    : [];

  return {
    mode,
    sandbox,
    zeroTelemetry: true,
    planSummary,
    approvedPlanSteps,
  };
}
