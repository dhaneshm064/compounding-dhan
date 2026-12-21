// Sector benchmarks for the dedicated risk page. Broad index/ETF proxies and
// equal-weight peer baskets are explicit, never presented as exact sector indices.
export const RISK_OFFICIAL_INDICES = {
  '^CNXMETAL': 'NIFTY METAL',
  'INDEX:NIFTY_CHEMICALS': 'NIFTY CHEMICALS',
  'INDEX:NIFTY_POWER': 'NIFTY POWER',
  'INDEX:NIFTY_RAILWAYS_PSU': 'NIFTY INDIA RAILWAYS PSU',
};
const index = (ticker, label, source, note, type = 'index') => ({ tickers: [ticker], kind: 'benchmark', label, source, note, type });
const peers = (tickers, label, note) => ({ tickers, kind: 'peer', label, note, type: 'peer basket' });
const metals = index('^CNXMETAL','Nifty Metal','https://www.niftyindices.com/indices/equity/sectoral-indices/nifty-metal','Broad metals index; not limited to coated or stainless steel.');
const defence = index('DEFENCE.NS','BSE India Defence ETF','https://www.miraeassetmf.co.in/docs/default-source/sid/9-sid_mirae-asset_bse-india-defence_etf_30112026.pdf','ETF market-price proxy; includes larger defence businesses.','ETF proxy');
export const RISK_SECTOR_BENCHMARKS = {
  SKYGOLD: peers(['RBZJEWEL.NS','GOLDIAM.NS'],'Jewellery manufacturing peers','Equal-weight RBZ Jewellers and Goldiam; no dedicated jewellery manufacturing index.'),
  ANTHEM: peers(['SYNGENE.NS','SAILIFE.NS','COHANCE.NS','DIVISLAB.NS'],'CDMO manufacturing peers','Equal-weight Syngene, Sai Life, Cohance and Divi’s; businesses differ in product mix.'),
  KMEW: peers(['DREDGECORP.NS','COCHINSHIP.NS'],'Marine infrastructure peers','Equal-weight Dredging Corporation and Cochin Shipyard; different sizes and business mixes.'),
  KRISHNADEF: defence,
  SHREEREF: defence,
  RATNAVEER: metals,
  MANAKCOAT: metals,
  HSCL: index('INDEX:NIFTY_CHEMICALS','Nifty Chemicals','https://www.niftyindices.com/indices/equity/sectoral-indices/nifty-chemicals','Broad chemicals sector, not battery materials alone.'),
  ADVAIT: index('INDEX:NIFTY_POWER','Nifty Power','https://www.niftyindices.com/indices/equity/sectoral-indices/nifty-power','Broad power-sector proxy; includes utilities as well as power companies.'),
  CNCRD: index('INDEX:NIFTY_RAILWAYS_PSU','Nifty India Railways PSU','https://www.niftyindices.com/indices/equity/thematic-indices/nifty-india-railways-psu','Railway theme proxy: PSU-only composition, not a direct match for private rail equipment.'),
  CREDITACC: peers(['FUSION.NS','SPANDANA.NS'],'Microfinance peers','Equal-weight Fusion Finance and Spandana Sphoorty, rather than broad banking.'),
};
const round = n => Math.round(n * 100) / 100;
const usable = n => Number.isFinite(n) && n > 0;
export function exactReturn(rows, from, to) {
  const start = rows.find(r => r.price_date === from)?.close;
  const end = rows.find(r => r.price_date === to)?.close;
  return usable(start) && usable(end) ? round((end / start - 1) * 100) : null;
}
export function drawdowns(values) {
  let peak = 0, max = null, current = null;
  for (const value of values) {
    if (!Number.isFinite(value) || value < 0) continue;
    if (peak === 0 && value === 0) continue;
    peak = Math.max(peak, value);
    current = (value / peak - 1) * 100;
    max = max == null ? current : Math.min(max, current);
  }
  return { maxDrawdownPct: max == null ? null : round(max), currentDrawdownPct: current == null ? null : round(current) };
}
export async function buildRiskComparisons(db, holdings, pricesBySymbol, benchmarkPrices, from, to, series, benchmarkReturns) {
  const symbols = [...holdings].filter(([, h]) => h.netQty > 0).map(([symbol]) => symbol);
  const definitions = symbols.map(symbol => RISK_SECTOR_BENCHMARKS[symbol]).filter(Boolean);
  const tickers = [...new Set(definitions.flatMap(d => d.tickers))];
  const byTicker = new Map(tickers.map(t => [t, []]));
  if (tickers.length) {
    const placeholders = tickers.map(() => '?').join(',');
    const { results } = await db.prepare(
      `SELECT symbol,kind,price_date,close FROM price_history WHERE symbol IN (${placeholders}) AND price_date IN (?, ?) ORDER BY price_date`
    ).bind(...tickers, from, to).all();
    for (const row of results || []) byTicker.get(row.symbol)?.push(row);
  }
  const marketReturn = exactReturn(benchmarkPrices, from, to);
  const rows = symbols.map(symbol => {
    const history = pricesBySymbol[symbol] || [];
    const stockReturnPct = exactReturn(history, from, to);
    const sector = RISK_SECTOR_BENCHMARKS[symbol];
    const components = sector?.tickers.map(ticker => ({ ticker, returnPct: exactReturn((byTicker.get(ticker) || []).filter(r=>r.kind===sector.kind), from, to) })) || [];
    const covered = components.length > 0 && components.every(c => c.returnPct != null);
    const sectorReturnPct = covered ? round(components.reduce((s,c)=>s+c.returnPct,0)/components.length) : null;
    const stockDrawdown = stockReturnPct == null ? { maxDrawdownPct:null, currentDrawdownPct:null } :
      drawdowns(history.filter(r=>r.price_date>=from&&r.price_date<=to).map(r=>r.close));
    return { symbol, stockReturnPct, ...stockDrawdown, sector: sector ? { ...sector, components, returnPct: sectorReturnPct } : null,
      alphaVsNifty500Pct: stockReturnPct == null || marketReturn == null ? null : round(stockReturnPct-marketReturn),
      alphaVsSectorPct: stockReturnPct == null || sectorReturnPct == null ? null : round(stockReturnPct-sectorReturnPct) };
  });
  const portfolio = drawdowns((series || []).map(point => point.portfolioIndex));
  const marketCloses = new Map(benchmarkPrices.filter(r=>r.price_date>=from && r.price_date<=to).map(r=>[r.price_date,r.close]));
  const market = drawdowns([...marketCloses.values()]);
  let portfolioPeak=0, marketPeak=0;
  const drawdownSeries=(series || []).map(point=>{
    const index=point.portfolioIndex, close=marketCloses.get(point.date);
    if (Number.isFinite(index) && index>=0) portfolioPeak=Math.max(portfolioPeak,index);
    if (usable(close)) marketPeak=Math.max(marketPeak,close);
    return { date:point.date, portfolioPct:Number.isFinite(index)&&index>=0&&portfolioPeak>0?round((index/portfolioPeak-1)*100):null, marketPct:usable(close)?round((close/marketPeak-1)*100):null };
  });
  return { rows, portfolio, market, drawdownSeries, marketBenchmarks: [{symbol:'NIFTY500',label:'Nifty 500',returnPct:marketReturn},...benchmarkReturns] };
}
