// Usage: backup [keep] [--auto]
// Writes BACKUP_DIR/commerce-<timestamp>.db and keeps the newest <keep> files (default 30).
// BACKUP_COPY_DIR: second destination (external disk, network share…), pruned the same way.
// --auto (backup service): no new backup when a recent one exists, so restarts don't pile them up.
// --hours: only writes the hours between two backups, checked, for the loop of the service.
// Exits with 1 when the backup or its copy failed.
import { backupHours, backupsToKeep } from "../lib/backup";
import { runBackupJob } from "../lib/backup-job";

const args = process.argv.slice(2);
if (args.includes("--hours")) {
  console.log(backupHours(process.env.BACKUP_INTERVAL_HOURS));
  process.exit(0);
}
const done = await runBackupJob({
  keep: backupsToKeep(args.find((a) => /^\d+$/.test(a)) ?? process.env.BACKUP_KEEP),
  auto: args.includes("--auto"),
  intervalMs: backupHours(process.env.BACKUP_INTERVAL_HOURS) * 3600_000,
});
if (!done) process.exitCode = 1;
