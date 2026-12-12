---
description: Run a strict adversarial review of current git changes
argument-hint: "[scope]"
---
Perform a strict, adversarial code review of ${1:-the current git diff}.

Focus on:
1. Security & sandbox bypasses (path traversal, command injection, unintended network egress)
2. Edge cases, race conditions, and resource leaks (orphan child processes, unhandled errors)
3. API contract mismatches and missing test coverage

Report concrete findings with exact file paths, line numbers, severity, and minimal fixes.
