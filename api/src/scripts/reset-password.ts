// Usage: reset-password <username> <new-password>
import { eq } from "drizzle-orm";
import { sessions, users } from "../core/schema";
import { db } from "../db/client";
import { hashPassword } from "../lib/password";

const [username, password] = process.argv.slice(2);
if (!username || !password || password.length < 8) {
  console.error("Usage: reset-password <username> <new-password (8+ chars)>");
  process.exit(1);
}
const u = db.select().from(users).where(eq(users.username, username.toLowerCase())).get();
if (!u) {
  console.error(`User not found: ${username}`);
  process.exit(1);
}
db.update(users).set({ passwordHash: await hashPassword(password), mustChangePassword: false, isActive: true }).where(eq(users.id, u.id)).run();
db.delete(sessions).where(eq(sessions.userId, u.id)).run();
console.log(`Password reset for ${u.username}.`);
