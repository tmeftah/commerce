// Usage: backup [keep]  — writes BACKUP_DIR/commerce-<timestamp>.db and keeps the newest <keep> files (default 30).
import { backupDatabase, pruneBackups } from "../lib/backup";

const keep = Number(process.argv[2] ?? process.env.BACKUP_KEEP ?? 30);
const file = await backupDatabase();
const removed = pruneBackups(keep);
console.log(`Backup written: ${file}`);
if (removed.length) console.log(`Pruned ${removed.length} old backup(s).`);
