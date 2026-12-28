// Usage: backup [keep] [--auto]
// Writes BACKUP_DIR/commerce-<timestamp>.db and keeps the newest <keep> files (default 30).
// BACKUP_COPY_DIR: second destination (external disk, network share…), pruned the same way.
// --auto (backup service): does nothing when a recent backup exists, so restarts don't pile them up.
import { config } from "../config";
import { backupDatabase, backupsToKeep, copyBackup, latestBackupAge, pruneBackups } from "../lib/backup";

const args = process.argv.slice(2);
const keep = backupsToKeep(args.find((a) => /^\d+$/.test(a)) ?? process.env.BACKUP_KEEP);
const intervalMs = Number(process.env.BACKUP_INTERVAL_HOURS ?? 24) * 3600_000;
const age = latestBackupAge();

if (args.includes("--auto") && age != null && age < intervalMs / 2) {
  console.log("A recent backup exists: nothing to do.");
} else {
  const file = await backupDatabase();
  console.log(`Backup written: ${file}`);
  const removed = pruneBackups(keep);
  if (removed.length) console.log(`Pruned ${removed.length} old backup(s).`);
  if (config.backupCopyDir) {
    const { copy, sameDisk } = copyBackup(file, config.backupCopyDir);
    console.log(`Copied to: ${copy}`);
    if (sameDisk) console.warn("WARNING: the copy is on the same disk as the backups; it would be lost with it.");
    pruneBackups(keep, config.backupCopyDir);
  }
}
