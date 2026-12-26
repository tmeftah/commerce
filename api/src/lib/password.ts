import { randomBytes, scrypt as _scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const N = 16384, r = 8, p = 1, LEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, LEN, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, rr, pp, salt, hash] = stored.split("$");
  if (algo !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length, {
    N: Number(n), r: Number(rr), p: Number(pp),
  });
  return timingSafeEqual(actual, expected);
}

export const newToken = () => randomBytes(32).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Passwords shipped in .env.example, the compose files or the code: fine for a trial, not for real data. */
export const DEFAULT_PASSWORDS = ["change-me-now", "admin1234", "demo1234", "admin123"];

const COMMON_PASSWORDS = ["password", "password1", "motdepasse", "azertyuiop", "azerty123", "qwertyuiop", "qwerty123", "12345678", "123456789", "1234567890", "87654321", "commerce"];

/** Passwords anyone would try first. */
export function isWeakPassword(password: string, username: string): boolean {
  const p = password.toLowerCase();
  return DEFAULT_PASSWORDS.includes(p) || COMMON_PASSWORDS.includes(p) || p.replace(/\d+$/, "") === username.toLowerCase() || /^(.)\1*$/.test(p);
}

/** Takes as long as a real check, so that the answer time doesn't tell which usernames exist. */
let decoy: Promise<string> | null = null;
export const verifyNothing = async (password: string) => void (await verifyPassword(password, await (decoy ??= hashPassword(newToken()))));
