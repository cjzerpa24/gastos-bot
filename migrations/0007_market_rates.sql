-- Daily market reference rates (PLAN 6.2), shared by all users (public data, no user_id):
-- BCV USD/VES and EUR/VES, Binance P2P USDT/VES. Fetched from MontosVE by the scheduled job.
-- rate_date: BCV effective date ("fecha valor"); P2P: Caracas day of the sample.
CREATE TABLE market_rates (
  rate_date TEXT NOT NULL,
  market TEXT NOT NULL CHECK (market IN ('bcv', 'binance_p2p')),
  pair TEXT NOT NULL CHECK (pair IN ('USD/VES', 'EUR/VES', 'USDT/VES')),
  rate_milli INTEGER NOT NULL CHECK (rate_milli > 0),
  source_updated_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (rate_date, market, pair)
);
