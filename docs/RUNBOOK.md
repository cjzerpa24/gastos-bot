# Runbook — Gastos Bot

Operational procedures. The specification lives in `docs/PLAN.md`.

## Backups (PLAN 8.7)

**What exists**

- `Backup` workflow (`.github/workflows/backup.yml`): every Sunday at 06:00 UTC, and on demand
  (Actions → Backup → Run workflow).
- `Deploy` workflow: the same backup right before applying new D1 migrations (only when there are
  pending ones).
- Each backup is `wrangler d1 export` → `gzip` → encrypted with `age` for the public key in the
  GitHub secret `BACKUP_AGE_PUBLIC_KEY`. It is kept as a workflow artifact for **90 days**.
  The plain SQL is never uploaded.
- The script is `scripts/backup-d1.sh`.

**Keys (one time, by the human)**

```bash
age-keygen -o gastos-backup.key
```

- `age-keygen` prints the public key (`age1…`). Save it as the GitHub secret
  `BACKUP_AGE_PUBLIC_KEY` (Settings → Secrets and variables → Actions).
- Keep `gastos-backup.key` (the private key) **outside the repo**, in a password manager or
  offline. Without it, the backups cannot be read; whoever has it can read every backup.

### Restore

1. Download the artifact: Actions → the Backup (or Deploy) run → Artifacts → `d1-backup-…`.
   Unzip it to get `gastos-<timestamp>.sql.gz.age`.
2. Decrypt and decompress:

   ```bash
   age --decrypt -i gastos-backup.key gastos-20261206T060000Z.sql.gz.age | gunzip > restore.sql
   ```

3. Restore into a **local** D1 to inspect it (never over production first). Each restore needs
   an empty database: delete `.wrangler/state` first or use a fresh checkout.

   ```bash
   npx wrangler d1 execute gastos --local --file restore.sql
   ```

   ```bash
   npx wrangler d1 execute gastos --local --command "SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM expenses;"
   ```

4. To restore production, create a **new** remote database and load the backup there:

   ```bash
   npx wrangler d1 create gastos-restore
   ```

   ```bash
   npx wrangler d1 execute gastos-restore --remote --file restore.sql
   ```

5. Point the Worker at it: in `wrangler.jsonc`, change `d1_databases[0].database_name` and
   `database_id` to the new database (keep the binding `DB`), and merge the change through a
   pull request; the deploy workflow applies it. The old database stays untouched until you
   decide to delete it in the Cloudflare dashboard.
6. Remove `restore.sql` and the decrypted files when done.

The export includes the `d1_migrations` table, so `wrangler d1 migrations apply` on the restored
database only applies the migrations newer than the backup.

### Restore test log

| Date | Backup | Result |
|---|---|---|
| _pending (PLAN 8.7.5)_ | | |

## Admin alerts (PLAN 8.2.3)

Set the var `ADMIN_TELEGRAM_ID` (your numeric Telegram user id) in the Cloudflare dashboard
(Worker → Settings → Variables). You then get at most one message per problem and day when:

- a scheduled job ends in error;
- the MontosVE download fails twice in a row;
- a downloaded rate is discarded as suspicious (`RATE_SUSPICIOUS_PCT`, default 25 %);
- Workers AI runs out of its daily quota or rejects the OCR model.

Scheduled runs are recorded in the `job_runs` table:

```bash
npx wrangler d1 execute gastos --remote --command "SELECT job, run_key, status, detail FROM job_runs ORDER BY started_at DESC LIMIT 20"
```
