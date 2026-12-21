import { BROWSER_UA } from './newsfeeds.js';
import { PORTFOLIO_POLICY } from './portfolio-policy.js';
import { OFFICIAL_INDEX_NAMES, fetchOfficialIndexHistory } from './index-history.js';
import { RISK_OFFICIAL_INDICES } from './risk.js';
import { shareSplitsFor, splitMultiplierSince } from './share-splits.js';

// The stocks this tool tracks, mapped to their yfinance/Yahoo ticker.
// Keep this aligned with TRACKED_SYMBOLS in src/lib/tracked-stocks.js.
export const TRACKED_STOCKS = {
  SKYGOLD: 'SKYGOLD.NS',
  ANTHEM: 'ANTHEM.NS',
  KMEW: 'KMEW.NS',
  KRISHNADEF: 'KRISHNADEF.NS',
  CREDITACC: 'CREDITACC.NS',
  // BSE SME listing only; Yahoo has no .NS quote for it.
  CNCRD: 'CNCRD.BO',
  HSCL: 'HSCL.NS',
  SHREEREF: 'SHREEREF.BO',
  RATNAVEER: 'RATNAVEER.NS',
  ADVAIT: 'ADVAIT.NS',
  MANAKCOAT: 'MANAKCOAT.NS',
};

const PEER_TICKERS = [...new Set(Object.values(PORTFOLIO_POLICY.approvedPeers).flat().map((peer) => peer.ticker))];

// Must match the BENCHMARKS map in index.js.
export const MARKET_BENCHMARKS = {
  NIFTY500: { ticker: '^CRSLDX', label: 'Nifty 500' },
  NIFTY50: { ticker: '^NSEI', label: 'Nifty 50' },
  SENSEX: { ticker: '^BSESN', label: 'Sensex' },
  NIFTY_MIDCAP: { ticker: '^NSEMDCP50', label: 'Nifty Midcap 50' },
  NIFTY_SMALLCAP: { ticker: 'NIFTYSMLCAP250.NS', label: 'Nifty Smallcap 250' },
};

export const BENCHMARK_TICKERS = Object.fromEntries(
  Object.entries(MARKET_BENCHMARKS).filter(([key]) => key !== 'NIFTY500').map(([key, benchmark]) => [key, benchmark.ticker])
);

export const BENCHMARK_LABELS = Object.fromEntries(
  Object.entries(MARKET_BENCHMARKS).map(([key, benchmark]) => [key, benchmark.label])
);

// Indices used only by the "Analyze" 3-criteria signal (see analyze.js) — is a
// holding beating Nifty 500 and its own sector over the trailing year? Not shown
// on the public benchmark-comparison chart, so kept separate from BENCHMARK_TICKERS.
export const NIFTY_500_TICKER = MARKET_BENCHMARKS.NIFTY500.ticker;

// No sector-index ticker exists for every holding (SKYGOLD/Jewellery, KMEW/Marine
// have no clean NSE sector index on Yahoo) — those are left out and the analyze
// endpoint treats "sector outperformance" as not-applicable for them, rather than
// guessing a loose proxy. DEFENCE.NS is an ETF (Mirae Asset BSE India Defence),
// the closest available stand-in for an actual defence sector index. FINIETF.NS
// (ICICI Prudential Nifty Financial Services Ex-Bank ETF) replaces the raw
// ^CNXFIN index ticker, which Yahoo only carries a single day of price history
// for — useless for a 1-year comparison, unlike this ETF's ~1.5 years.
export const SECTOR_INDEX_TICKERS = {
  ANTHEM: '^CNXPHARMA',
  KRISHNADEF: 'DEFENCE.NS',
  CREDITACC: 'FINIETF.NS',
};

// Human-readable label for whichever ticker above is actually being compared
// against — shown in the Analyze UI so "vs Sector" doesn't leave it a mystery
// which index/ETF that number came from.
export const SECTOR_INDEX_NAMES = {
  ANTHEM: 'Nifty Pharma',
  KRISHNADEF: 'BSE India Defence (ETF)',
  CREDITACC: 'Nifty Financial Services Ex-Bank (ETF)',
};

const YEAR_SECONDS = 365 * 24 * 60 * 60;

// Yahoo's own chart JSON endpoint (the one yfinance wraps) — no session/cookie
// needed, just a browser User-Agent. Unofficial and can break without notice;
// callers treat an empty result as "skip this ticker today," not fatal.
// Uses explicit period1/period2 (not the range=1y/2y/5y shorthand) so we get an
// exact N-year window — Yahoo has no "3y" bucket in the shorthand set.
async function fetchYahooHistory(ticker, years, startDate, split) {
  try {
    const period2 = Math.floor(Date.now() / 1000);
    const requestedStart = startDate ? Math.floor(Date.parse(`${startDate}T00:00:00Z`) / 1000) : null;
    const period1 = requestedStart || period2 - years * YEAR_SECONDS;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${period1}&period2=${period2}&interval=1d`;
    const res = await fetch(split ? `${url}&events=splits` : url, { headers: { 'User-Agent': BROWSER_UA } });
    if (!res.ok) return [];

    const data = await res.json();
    const result = data?.chart?.result?.[0];
    if (!result) return [];
    if (split && !Object.values(result.events?.splits || {}).some((event) =>
      event.numerator / event.denominator === split.multiplier &&
      new Date(event.date * 1000).toISOString().slice(0, 10) === split.exDate
    )) return [];

    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    const round = (n) => (n == null ? null : Math.round(n * 100) / 100);
    const rows = [];
    for (let i = 0; i < timestamps.length; i++) {
      if (quote.close?.[i] == null) continue;
      rows.push({
        date: new Date(timestamps[i] * 1000).toISOString().slice(0, 10),
        open: round(quote.open?.[i]),
        high: round(quote.high?.[i]),
        low: round(quote.low?.[i]),
        close: round(quote.close[i]),
        volume: quote.volume?.[i] ?? null,
      });
    }
    return split && !rows.some((row) => row.date >= split.exDate) ? [] : rows;
  } catch {
    return [];
  }
}

async function upsertPrices(env, ticker, kind, rows, fetchedAt, splitExDate) {
  if (!rows.length) return 0;
  // ON CONFLICT DO UPDATE (not INSERT OR IGNORE) so a schema change like adding
  // open/high/low backfills existing rows on the next run, rather than leaving
  // them permanently null because the date was already stored.
  const stmts = rows.map((r) =>
    env.DB
      .prepare(
        `INSERT INTO price_history (symbol, kind, price_date, open, high, low, close, volume, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(symbol, price_date) DO UPDATE SET
           open = excluded.open, high = excluded.high, low = excluded.low,
           close = excluded.close, volume = excluded.volume, fetched_at = excluded.fetched_at
         WHERE price_history.open IS NOT excluded.open
            OR price_history.high IS NOT excluded.high
            OR price_history.low IS NOT excluded.low
            OR price_history.close IS NOT excluded.close
            OR price_history.volume IS NOT excluded.volume
            OR price_history.fetched_at < ?`
      )
      .bind(ticker, kind, r.date, r.open, r.high, r.low, r.close, r.volume, fetchedAt, splitExDate)
  );
  const results = await env.DB.batch(stmts);
  return results.reduce((sum, result) => sum + Number(result.meta?.changes || 0), 0);
}

// Yahoo occasionally omits older candles. Preserve those cached dates in the
// same share units as the refreshed series using the basis at the last fetch.
async function rebaseMissingCandles(env, ticker, symbol, split, rows) {
  const refreshedDates = new Set(rows.map((row) => row.date));
  const { results } = await env.DB.prepare(
    `SELECT price_date AS date, open, high, low, close, volume, fetched_at
     FROM price_history WHERE symbol = ? AND price_date < ? AND fetched_at < ?`
  ).bind(ticker, split.exDate, split.exDate).all();
  for (const row of results || []) {
    if (refreshedDates.has(row.date)) continue;
    const factor = splitMultiplierSince(symbol, row.fetched_at.slice(0, 10));
    const price = (value) => value == null ? null : Math.round(value / factor * 100) / 100;
    rows.push({
      date: row.date,
      open: price(row.open),
      high: price(row.high),
      low: price(row.low),
      close: price(row.close),
      volume: row.volume == null ? null : row.volume * factor,
    });
  }
}

/**
 * Refreshes a short overlap after each ticker's latest stored date. The overlap
 * self-heals recent missing/corrected candles without rewriting years of
 * unchanged history. Pass full:true only for an intentional repair/backfill.
 */
export async function fetchAndStorePrices(env, { years = 3, full = false, overlapDays = 10, riskOnly = false } = {}) {
  const fetchedAt = new Date().toISOString();
  let rowsWritten = 0;
  const failed = [];
  const targets = new Map();
  if (!riskOnly) {
    for (const ticker of Object.values(TRACKED_STOCKS)) targets.set(ticker, 'stock');
    for (const ticker of PEER_TICKERS) targets.set(ticker, 'peer');
    const analysisIndices = [NIFTY_500_TICKER, ...Object.values(SECTOR_INDEX_TICKERS)];
    for (const ticker of [...Object.values(BENCHMARK_TICKERS), ...analysisIndices]) targets.set(ticker, 'benchmark');
  }
  for (const ticker of Object.keys(RISK_OFFICIAL_INDICES)) targets.set(ticker, 'benchmark');
  const coverageByTicker = new Map();
  const firstTrade = await env.DB.prepare('SELECT MIN(trade_date) AS date FROM trades').first();
  const historyStart = new Date(Date.now() - years * YEAR_SECONDS * 1000).toISOString().slice(0, 10);
  // A rolling history window may begin on a holiday; allow its first week.
  const firstWeek = new Date(Date.parse(historyStart) + 7 * 86400000).toISOString().slice(0, 10);
  const requiredStart = firstTrade?.date && firstTrade.date > firstWeek ? firstTrade.date : firstWeek;
  if (targets.size) {
    const placeholders = [...targets].map(() => '?').join(',');
    const { results } = await env.DB.prepare(
      `SELECT symbol, MIN(price_date) AS earliest, MAX(price_date) AS latest,
              MIN(fetched_at) AS oldestFetch
       FROM price_history WHERE symbol IN (${placeholders}) GROUP BY symbol`
    ).bind(...targets.keys()).all();
    for (const row of results || []) coverageByTicker.set(row.symbol, row);
  }

  const refresh = async (ticker, kind) => {
    const coverage = coverageByTicker.get(ticker);
    const earliest = coverage?.earliest;
    const [symbol] = ticker.split('.');
    const latestSplit = shareSplitsFor(symbol).at(-1);
    const split = latestSplit && coverage?.oldestFetch < latestSplit.exDate ? latestSplit : null;
    const riskIndex = RISK_OFFICIAL_INDICES[ticker];
    const officialName = OFFICIAL_INDEX_NAMES[ticker] || riskIndex;
    // Risk page ranges are bounded by portfolio inception, even on a light refresh.
    const riskStart = firstTrade?.date ? new Date(Date.parse(firstTrade.date)-7*86400000).toISOString().slice(0,10) : historyStart;
    const needsBackfill = officialName && (!earliest || earliest > (riskIndex && firstTrade?.date ? firstTrade.date : requiredStart));
    const latest = full || needsBackfill || split ? null : coverage?.latest;
    const overlap = latest ? new Date(`${latest}T00:00:00Z`) : null;
    if (overlap) overlap.setUTCDate(overlap.getUTCDate() - overlapDays);
    const splitStart = earliest < historyStart ? earliest : historyStart;
    const startDate = split ? splitStart : overlap?.toISOString().slice(0, 10) || null;
    let rows = officialName
      ? await fetchOfficialIndexHistory(officialName, startDate || (riskIndex ? riskStart : historyStart), fetchedAt.slice(0, 10))
      : [];
    if (!rows.length && !ticker.startsWith('INDEX:')) rows = await fetchYahooHistory(ticker, years, startDate || (riskIndex ? riskStart : null), split);
    if (!rows.length) {
      failed.push(ticker);
      return;
    }
    if (split) await rebaseMissingCandles(env, ticker, symbol, split, rows);
    rowsWritten += await upsertPrices(env, ticker, kind, rows, fetchedAt, split?.exDate ?? null);
  };

  for (const [ticker, kind] of targets) await refresh(ticker, kind);

  return { rowsWritten, failed };
}
