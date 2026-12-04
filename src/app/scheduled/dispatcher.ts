import { formatDate, todayCaracas } from "../../domain/dates";
import type { JobRunsRepo } from "../ports";

/** What a job reports back. `done: false` leaves the run open so a later cron continues it. */
export interface JobOutcome {
  detail?: string;
  done?: boolean;
}

export interface Job {
  name: string;
  /** Idempotency key; defaults to today's Caracas date. */
  runKey?: string;
  /** Only re-run an earlier run of this key that failed or did not finish (never start one). */
  retryOnly?: boolean;
  /**
   * Alert the admin only after this many consecutive errors among `alertFamily` (default 1:
   * every error). E.g. the morning and evening rate fetches share a family.
   */
  alertAfter?: number;
  alertFamily?: string[];
  run(): Promise<JobOutcome | undefined>;
}

/** Sends a message to the admin, or does nothing when no admin is configured. */
export type AdminNotifier = (text: string) => Promise<void>;

export interface DispatchDeps {
  jobRuns: JobRunsRepo;
  now: () => Date;
}

export type JobResult = {
  job: string;
  status: "skipped" | "ok" | "partial" | "error";
  detail?: string;
};

/** At most one admin alert per key and Caracas day. Never throws. */
export async function alertAdmin(
  deps: DispatchDeps,
  notify: AdminNotifier | null,
  key: string,
  text: string,
): Promise<boolean> {
  if (!notify) return false;
  const now = deps.now();
  try {
    if (!(await deps.jobRuns.mark(`alert:${key}`, todayCaracas(now), now))) return false;
    await notify(text);
    return true;
  } catch {
    return false;
  }
}

function errorDetail(e: unknown): string {
  return (e instanceof Error ? e.message : "unknown_error").slice(0, 200);
}

/**
 * Runs the jobs in order. A job already `ok` for its key is skipped; a failing job is recorded
 * as `error` (a later cron retries it) and does not stop the ones after it.
 */
export async function dispatch(
  deps: DispatchDeps,
  jobs: Job[],
  notify: AdminNotifier | null = null,
): Promise<JobResult[]> {
  const results: JobResult[] = [];
  for (const job of jobs) {
    const key = job.runKey ?? todayCaracas(deps.now());
    const go = job.retryOnly
      ? await deps.jobRuns.resume(job.name, key, deps.now())
      : await deps.jobRuns.start(job.name, key, deps.now());
    if (!go) {
      results.push({ job: job.name, status: "skipped" });
      continue;
    }
    try {
      const out = (await job.run()) ?? {};
      const done = out.done ?? true;
      await deps.jobRuns.finish(job.name, key, done ? "ok" : "running", deps.now(), out.detail);
      results.push({ job: job.name, status: done ? "ok" : "partial", detail: out.detail });
    } catch (e) {
      const detail = errorDetail(e);
      await deps.jobRuns.finish(job.name, key, "error", deps.now(), detail);
      results.push({ job: job.name, status: "error", detail });
      const after = job.alertAfter ?? 1;
      const recent =
        after <= 1 ? [] : await deps.jobRuns.recentStatuses(job.alertFamily ?? [job.name], after);
      if (after <= 1 || (recent.length >= after && recent.every((s) => s === "error"))) {
        await alertAdmin(
          deps,
          notify,
          job.name,
          `⚠️ Gastos Bot: el trabajo «${job.name}» falló (${formatDate(todayCaracas(deps.now()))}).\nDetalle: ${detail}`,
        );
      }
    }
  }
  return results;
}
