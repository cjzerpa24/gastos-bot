/**
 * Admin password reset (PLAN §2.5, "Clave olvidada (MVP)"). Run manually:
 *
 *   npx tsx scripts/reset-password.ts <email|phone> --local
 *   npx tsx scripts/reset-password.ts <email|phone> --remote   ⚠️ production
 *
 * Prompts for the new password without echoing it, hashes it with the same PBKDF2 code as
 * the Worker, updates that single user and revokes their sessions. Never logs the password.
 */
import { execFileSync } from "node:child_process";
import { parseIdentifier, validatePassword } from "../src/domain/credentials";
import { hashPassword } from "../src/infra/crypto/password";

const ITERATIONS = Number(process.env.PBKDF2_ITERATIONS ?? "100000");

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      // A chunk may hold several keys (typing fast or pasting), so walk it char by char.
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") process.exit(130);
        if (ch === "\u007f") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/** Single-quoted SQL literal (values come from validated input only). */
const sql = (v: string) => `'${v.replace(/'/g, "''")}'`;

async function main(): Promise<void> {
  const [rawId, target] = process.argv.slice(2);
  if (!rawId || (target !== "--local" && target !== "--remote")) {
    console.error("Usage: npx tsx scripts/reset-password.ts <email|phone> --local|--remote");
    process.exit(1);
  }
  const id = parseIdentifier(rawId);
  if (!id.ok) {
    console.error("Invalid email or phone.");
    process.exit(1);
  }
  const password = await readHidden("New password: ");
  const valid = validatePassword(password, id.value);
  if (!valid.ok) {
    console.error(
      `Invalid password (${valid.error}). 8-64 letters and digits, at least one of each.`,
    );
    process.exit(1);
  }
  if ((await readHidden("Repeat: ")) !== password) {
    console.error("Passwords do not match.");
    process.exit(1);
  }

  const h = await hashPassword(password, ITERATIONS);
  const column = id.value.kind === "email" ? "email" : "phone";
  const where = `${column} = ${sql(id.value.value)}`;
  const command = [
    `UPDATE users SET password_hash = ${sql(h.hash)}, password_salt = ${sql(h.salt)}, password_iterations = ${h.iterations} WHERE ${where};`,
    `UPDATE sessions SET revoked_at = datetime('now') WHERE revoked_at IS NULL AND user_id = (SELECT id FROM users WHERE ${where});`,
    `UPDATE web_sessions SET revoked_at = datetime('now') WHERE revoked_at IS NULL AND user_id = (SELECT id FROM users WHERE ${where});`,
    `UPDATE password_resets SET used_at = datetime('now') WHERE used_at IS NULL AND user_id = (SELECT id FROM users WHERE ${where});`,
  ].join(" ");

  execFileSync("npx", ["wrangler", "d1", "execute", "gastos", target, "--command", command], {
    stdio: ["inherit", "ignore", "inherit"],
  });
  console.log(
    `Password reset for ${column} (${target}). Sessions revoked; the user must /login again.`,
  );
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
