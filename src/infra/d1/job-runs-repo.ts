import type { JobRunsRepo, JobStatus } from "../../app/ports";
import { toSqlTime } from "./sql-time";

export class D1JobRunsRepo implements JobRunsRepo {
  constructor(private readonly db: D1Database) {}

  async start(job: string, runKey: string, now: Date): Promise<boolean> {
    const row = await this.db
      .prepare(
        `INSERT INTO job_runs (job, run_key, status, started_at) VALUES (?1, ?2, 'running', ?3)
         ON CONFLICT (job, run_key) DO UPDATE
           SET status = 'running', started_at = excluded.started_at, finished_at = NULL
           WHERE job_runs.status <> 'ok'
         RETURNING job`,
      )
      .bind(job, runKey, toSqlTime(now))
      .first<{ job: string }>();
    return row !== null;
  }

  async resume(job: string, runKey: string, now: Date): Promise<boolean> {
    const row = await this.db
      .prepare(
        `UPDATE job_runs SET status = 'running', started_at = ?3, finished_at = NULL
         WHERE job = ?1 AND run_key = ?2 AND status <> 'ok' RETURNING job`,
      )
      .bind(job, runKey, toSqlTime(now))
      .first<{ job: string }>();
    return row !== null;
  }

  async finish(job: string, runKey: string, status: JobStatus, now: Date, detail?: string) {
    await this.db
      .prepare(
        "UPDATE job_runs SET status = ?3, finished_at = ?4, detail = ?5 WHERE job = ?1 AND run_key = ?2",
      )
      .bind(job, runKey, status, toSqlTime(now), detail?.slice(0, 500) ?? null)
      .run();
  }

  async mark(job: string, runKey: string, now: Date): Promise<boolean> {
    const res = await this.db
      .prepare(
        `INSERT INTO job_runs (job, run_key, status, started_at, finished_at)
         VALUES (?1, ?2, 'ok', ?3, ?3) ON CONFLICT (job, run_key) DO NOTHING`,
      )
      .bind(job, runKey, toSqlTime(now))
      .run();
    return res.meta.changes > 0;
  }

  async markMany(job: string, runKeys: string[], now: Date): Promise<string[]> {
    if (runKeys.length === 0) return [];
    const values = runKeys.map((_, i) => `(?1, ?${String(i + 3)}, 'ok', ?2, ?2)`).join(", ");
    const { results } = await this.db
      .prepare(
        `INSERT INTO job_runs (job, run_key, status, started_at, finished_at) VALUES ${values}
         ON CONFLICT (job, run_key) DO NOTHING RETURNING run_key`,
      )
      .bind(job, toSqlTime(now), ...runKeys)
      .all<{ run_key: string }>();
    return results.map((r) => r.run_key);
  }

  async recentStatuses(jobs: string[], limit: number): Promise<JobStatus[]> {
    if (jobs.length === 0) return [];
    const marks = jobs.map((_, i) => `?${String(i + 2)}`).join(", ");
    const { results } = await this.db
      .prepare(
        `SELECT status FROM job_runs WHERE job IN (${marks}) AND finished_at IS NOT NULL
         ORDER BY started_at DESC LIMIT ?1`,
      )
      .bind(limit, ...jobs)
      .all<{ status: JobStatus }>();
    return results.map((r) => r.status);
  }
}
