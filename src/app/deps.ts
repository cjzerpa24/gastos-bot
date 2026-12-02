import type { AuthDeps } from "./auth/deps";
import type { ConversationsRepo, ExpensesRepo, RatesRepo } from "./ports";

/** Everything the bot layer needs. Extended in later phases (expenses, rates). */
export interface AppDeps extends AuthDeps {
  conversations: ConversationsRepo;
  expenses: ExpensesRepo;
  rates: RatesRepo;
}
