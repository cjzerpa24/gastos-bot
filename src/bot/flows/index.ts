import type { BotContext } from "../context";
import {
  CHANGE_PASSWORD_FLOW,
  CHANGE_PASSWORD_SECRET_STEPS,
  handleChangePasswordStep,
} from "./change-password";
import { handleLoginStep, LOGIN_FLOW, LOGIN_SECRET_STEPS } from "./login";
import { handleProfileStep, PROFILE_FLOW } from "./profile";
import { handleRecoverStep, RECOVER_FLOW, RECOVER_SECRET_STEPS } from "./recover";
import { handleRegisterStep, REGISTER_FLOW, REGISTER_SECRET_STEPS } from "./register";

export interface FlowDef {
  /** Usable without an active session. */
  public: boolean;
  /** Steps whose incoming message is a secret (deleted even on errors/expiry). */
  secretSteps: readonly string[];
  handle(ctx: BotContext, step: string, data: Record<string, unknown>): Promise<void>;
}

const flows = new Map<string, FlowDef>([
  [REGISTER_FLOW, { public: true, secretSteps: REGISTER_SECRET_STEPS, handle: handleRegisterStep }],
  [LOGIN_FLOW, { public: true, secretSteps: LOGIN_SECRET_STEPS, handle: handleLoginStep }],
  [RECOVER_FLOW, { public: true, secretSteps: RECOVER_SECRET_STEPS, handle: handleRecoverStep }],
  [
    CHANGE_PASSWORD_FLOW,
    { public: false, secretSteps: CHANGE_PASSWORD_SECRET_STEPS, handle: handleChangePasswordStep },
  ],
  [
    PROFILE_FLOW,
    { public: false, secretSteps: [], handle: (ctx, step) => handleProfileStep(ctx, step) },
  ],
]);

export function registerFlow(name: string, def: FlowDef): void {
  flows.set(name, def);
}

export function getFlow(name: string): FlowDef | undefined {
  return flows.get(name);
}

export function isSecretStep(flow: string, step: string): boolean {
  return getFlow(flow)?.secretSteps.includes(step) ?? false;
}
