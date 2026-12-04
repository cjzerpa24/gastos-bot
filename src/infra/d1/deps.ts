import type { AppDeps } from "../../app/deps";
import type { Env } from "../../env";
import { buildAuthDeps } from "./auth-deps";
import { D1BudgetsRepo } from "./budgets-repo";
import { D1CatalogRepo } from "./catalog-repo";
import { D1ConversationsRepo } from "./conversations-repo";
import { D1ExpensesRepo } from "./expenses-repo";
import { D1JobRunsRepo } from "./job-runs-repo";
import { D1MarketRatesRepo } from "./market-rates-repo";
import { D1RatesRepo } from "./rates-repo";
import { D1RecurringRepo } from "./recurring-repo";
import { D1ScheduledReadsRepo } from "./scheduled-reads-repo";
import { D1UsageCountersRepo } from "./usage-counters-repo";

export function buildDeps(env: Env, now: () => Date = () => new Date()): AppDeps {
  return {
    ...buildAuthDeps(env, now),
    conversations: new D1ConversationsRepo(env.DB),
    expenses: new D1ExpensesRepo(env.DB),
    rates: new D1RatesRepo(env.DB),
    marketRates: new D1MarketRatesRepo(env.DB),
    catalog: new D1CatalogRepo(env.DB),
    budgets: new D1BudgetsRepo(env.DB),
    jobRuns: new D1JobRunsRepo(env.DB),
    scheduledReads: new D1ScheduledReadsRepo(env.DB),
    usage: new D1UsageCountersRepo(env.DB),
    recurring: new D1RecurringRepo(env.DB),
  };
}
