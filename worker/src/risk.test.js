import test from 'node:test';
import assert from 'node:assert/strict';
import { exactReturn, drawdowns, buildRiskComparisons } from './risk.js';
const start='2026-11-20', end='2026-12-21';
const rows=(startClose,endClose)=>[{price_date:start,close:startClose},{price_date:end,close:endClose}];
test('exact endpoints and drawdowns: missing close cannot substitute stale price',()=>{
  assert.equal(exactReturn(rows(100,110),start,end),10);
  assert.equal(exactReturn(rows(100,110).slice(0,1),start,end),null);
  assert.deepEqual(drawdowns([100,120,90,108]),{maxDrawdownPct:-25,currentDrawdownPct:-10});
  assert.deepEqual(drawdowns([100,0]),{maxDrawdownPct:-100,currentDrawdownPct:-100});
});
test('risk compares current holdings on common dates and requires full peer coverage',async()=>{
  const history=[
    ...rows(100,110).map(r=>({...r,symbol:'RBZJEWEL.NS',kind:'peer'})),
    ...rows(100,120).map(r=>({...r,symbol:'GOLDIAM.NS',kind:'peer'})),
    ...rows(100,105).map(r=>({...r,symbol:'DEFENCE.NS',kind:'benchmark'})),
    ...rows(100,115).slice(0,1).map(r=>({...r,symbol:'INDEX:NIFTY_CHEMICALS',kind:'benchmark'})),
  ];
  const db={prepare(){return {bind(){return this;},async all(){return {results:history};}}}};
  const holdings=new Map([['SKYGOLD',{netQty:1}],['SHREEREF',{netQty:1}],['HSCL',{netQty:1}],['CLOSED',{netQty:0}]]);
  const stockPrices={SKYGOLD:rows(100,130),SHREEREF:rows(100,90),HSCL:rows(100,100)};
  const series=[{date:start,portfolioIndex:100},{date:end,portfolioIndex:105}];
  const risk=await buildRiskComparisons(db,holdings,stockPrices,rows(100,110),start,end,series,[]);
  assert.equal(risk.rows.length,3);
  const [gold,shree,hscl]=risk.rows;
  assert.equal(gold.sector.returnPct,15);
  assert.equal(gold.alphaVsSectorPct,15);
  assert.equal(gold.alphaVsNifty500Pct,20);
  assert.equal(shree.alphaVsSectorPct,-15);
  assert.equal(shree.maxDrawdownPct,-10);
  assert.equal(hscl.alphaVsSectorPct,null);
  assert.equal(hscl.sector.returnPct,null);
  assert.equal(risk.marketBenchmarks[0].returnPct,10);
  history.splice(history.findIndex(r=>r.symbol==='GOLDIAM.NS'&&r.price_date===end),1);
  const incomplete=await buildRiskComparisons(db,holdings,stockPrices,rows(100,110),start,end,series,[]);
  assert.equal(incomplete.rows[0].sector.returnPct,null);
});
