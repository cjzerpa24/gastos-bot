import type { Identifier } from "../../domain/credentials";
import { normalizeFullName, type FullNameError } from "../../domain/full-name";
import { err, ok, type Result } from "../../domain/result";
import type { UserRecord } from "../ports";
import type { AuthDeps } from "./deps";

export async function getProfile(
  deps: Pick<AuthDeps, "users">,
  userId: number,
): Promise<UserRecord | null> {
  return deps.users.findById(userId);
}

export type AddIdentifierError = "already_set" | "taken" | "not_found";

export async function addIdentifier(
  deps: Pick<AuthDeps, "users">,
  userId: number,
  id: Identifier,
  phoneVerified = false,
): Promise<Result<true, AddIdentifierError>> {
  const user = await deps.users.findById(userId);
  if (!user) return err("not_found");
  if (id.kind === "email") {
    if (user.email) return err("already_set");
    return (await deps.users.setEmail(userId, id.value)) ? ok(true) : err("taken");
  }
  // A phone can be added when missing, or upgraded to verified via the contact button.
  if (user.phone && !(phoneVerified && !user.phoneVerified && user.phone === id.value)) {
    return err("already_set");
  }
  return (await deps.users.setPhone(userId, id.value, phoneVerified)) ? ok(true) : err("taken");
}

export type SetFullNameError = FullNameError | "not_found";

/**
 * Sets the account's full name (validated and normalized), or removes it with `null`.
 * Returns the stored value.
 */
export async function setFullName(
  deps: Pick<AuthDeps, "users">,
  userId: number,
  raw: string | null,
): Promise<Result<string | null, SetFullNameError>> {
  const user = await deps.users.findById(userId);
  if (!user) return err("not_found");
  let name: string | null = null;
  if (raw !== null) {
    const r = normalizeFullName(raw);
    if (!r.ok) return r;
    name = r.value;
  }
  await deps.users.setFullName(userId, name);
  return ok(name);
}
