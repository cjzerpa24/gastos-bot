import type { AuthDeps } from "./auth/deps";
import type {
  BudgetsRepo,
  CatalogRepo,
  ConversationsRepo,
  ExpensesRepo,
  JobRunsRepo,
  MarketRatesRepo,
  RatesRepo,
  RecurringRepo,
  ScheduledReadsRepo,
  UsageCountersRepo,
} from "./ports";

/** Everything the bot layer needs. Extended in later phases (expenses, rates). */
export interface AppDeps extends AuthDeps {
  conversations: ConversationsRepo;
  expenses: ExpensesRepo;
  rates: RatesRepo;
  marketRates: MarketRatesRepo;
  catalog: CatalogRepo;
  budgets: BudgetsRepo;
  jobRuns: JobRunsRepo;
  scheduledReads: ScheduledReadsRepo;
  usage: UsageCountersRepo;
  recurring: RecurringRepo;
}
