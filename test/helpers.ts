import { env } from "cloudflare:workers";
import type { NewExpense, NewUser } from "../src/app/ports";
import { D1UsersRepo } from "../src/infra/d1/users-repo";

let seq = 1_000;
/** Unique Telegram ids so tests never collide, even if storage is shared. */
export function nextTgId(): number {
  seq += 1;
  return 900_000_000 + seq * 7 + Math.floor(Math.random() * 7);
}

export const fakeHash = { hash: "aGFzaA==", salt: "c2FsdA==", iterations: 1000 };

export async function insertUser(overrides: Partial<NewUser> = {}) {
  const tg = overrides.telegramUserId ?? nextTgId();
  const user = await new D1UsersRepo(env.DB).create({
    telegramUserId: tg,
    email: `u${tg}@example.com`,
    phone: null,
    phoneVerified: false,
    password: fakeHash,
    ...overrides,
  });
  if (!user) throw new Error("insertUser failed");
  return user;
}

export const minutes = (n: number) => n * 60_000;

export function expense(userId: number, overrides: Partial<NewExpense> = {}): NewExpense {
  return {
    userId,
    spentOn: "2026-12-02",
    description: "almuerzo",
    category: "Alimentación",
    currency: "USD",
    amountCents: 2500,
    rateMilli: 305_000,
    amountUsdCents: 2500,
    amountVesCents: 762_500,
    paymentMethod: "Efectivo USD",
    status: "Pagado",
    note: null,
    ...overrides,
  };
}
