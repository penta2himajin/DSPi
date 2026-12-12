import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JobManager } from "../src/jobs.ts";

describe("JobManager", () => {
  it("starts a background job, captures output, and records completion", async () => {
    const mgr = new JobManager();
    const job = mgr.start("echo hello-dspi", process.cwd());
    assert.match(job.id, /^job-/);

    await mgr.waitForExit(job.id, 5000);
    const snapshot = mgr.get(job.id);
    assert.ok(snapshot);
    assert.equal(snapshot.status, "completed");
    assert.equal(snapshot.exitCode, 0);
    assert.ok(snapshot.logs.join("").includes("hello-dspi"));
  });

  it("stops a running job cleanly", async () => {
    const mgr = new JobManager();
    const job = mgr.start("sleep 30", process.cwd());
    assert.equal(mgr.listRunning().length, 1);

    const stopped = mgr.stop(job.id);
    assert.equal(stopped, true);

    await mgr.waitForExit(job.id, 5000);
    const snapshot = mgr.get(job.id);
    assert.ok(snapshot);
    assert.equal(snapshot.status, "stopped");
    assert.equal(mgr.listRunning().length, 0);
  });

  it("stops all running jobs on dispose", async () => {
    const mgr = new JobManager();
    const j1 = mgr.start("sleep 30", process.cwd());
    const j2 = mgr.start("sleep 30", process.cwd());
    assert.equal(mgr.listRunning().length, 2);

    mgr.stopAll();
    await Promise.all([mgr.waitForExit(j1.id, 5000), mgr.waitForExit(j2.id, 5000)]);
    assert.equal(mgr.listRunning().length, 0);
  });

  it("escalates to SIGKILL when a job ignores SIGTERM and avoids per-chunk onChange spam", async () => {
    let changes = 0;
    const mgr = new JobManager({
      onChange: () => {
        changes++;
      },
      killGraceMs: 120,
    });
    const job = mgr.start("trap '' TERM; echo line1; echo line2; sleep 30", process.cwd());
    await new Promise((r) => setTimeout(r, 100));
    mgr.stop(job.id);
    const exited = await mgr.waitForExit(job.id, 3000);
    assert.equal(exited, true);
    assert.equal(mgr.get(job.id)?.status, "stopped");
    assert.ok(changes <= 4, `expected lifecycle-only onChange notifications, got ${changes}`);
  });
});
