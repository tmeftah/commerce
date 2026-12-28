// Usage: backup [keep] [--auto]
// Writes BACKUP_DIR/commerce-<timestamp>.db and keeps the newest <keep> files (default 30).
// BACKUP_COPY_DIR: second destination (external disk, network share…), pruned the same way.
// --auto (backup service): no new backup when a recent one exists, so restarts don't pile them up.
// Exits with 1 when the backup or its copy failed.
import { backupsToKeep } from "../lib/backup";
import { runBackupJob } from "../lib/backup-job";

const args = process.argv.slice(2);
const done = await runBackupJob({
  keep: backupsToKeep(args.find((a) => /^\d+$/.test(a)) ?? process.env.BACKUP_KEEP),
  auto: args.includes("--auto"),
  intervalMs: Number(process.env.BACKUP_INTERVAL_HOURS ?? 24) * 3600_000,
});
if (!done) process.exitCode = 1;
