---
description: Explore the codebase and propose an approval-gated plan (DSPi Plan Mode)
argument-hint: "<goal>"
---
Analyze the codebase for the following goal without modifying any files yet:

Goal: ${@:-Review the current workspace and propose the next implementation steps}

1. Inspect the relevant files and tests.
2. Identify risks, constraints, and edge cases.
3. Call `exit_plan_mode` with a concise summary and ordered steps so I can approve before execution.
