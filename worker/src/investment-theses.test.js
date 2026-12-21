import test from 'node:test';
import assert from 'node:assert/strict';

import { INVESTMENT_PHILOSOPHY, thesisCoverage, thesisFor } from './investment-theses.js';
import { runInvestmentCommittee } from './investment-committee.js';

test('provides versioned thesis cards only for investor-authored holdings', () => {
  assert.equal(thesisFor('SKYGOLD', '2026-09-01').title, 'Cash-flow inflection');
  assert.equal(thesisFor('ANTHEM', '2026-09-01').version, 1);
  assert.equal(thesisFor('KMEW', '2026-09-01').title, 'FY27 bridge to a contracted marine-infrastructure platform');
  assert.equal(thesisFor('CREDITACC', '2026-08-31').title, 'Credit-cost normalisation plus Project Shakti diversification');
  assert.equal(thesisFor('KRISHNADEF', '2026-09-01').title, 'Bulb-bar moat funding three defence optionalities');
  assert.equal(thesisFor('KRISHNADEF', '2026-08-11'), null);
  assert.equal(thesisFor('SKYGOLD', '2026-05-31'), null);
  assert.ok(INVESTMENT_PHILOSOPHY.principles.some((principle) => principle.includes('Doing nothing')));
});

test('marks holdings without an investor-authored thesis as missing rather than inventing one', () => {
  assert.deepEqual(thesisCoverage(['KMEW', 'UNAPPROVED'], '2026-09-01').map((item) => item.status), ['ready', 'missing']);
});

test('returns safe deterministic verdicts when AI is unavailable', async () => {
  const holding = (symbol) => ({
    symbol,
    position: { endWeightPct: 20 },
    performance: { returnPct: 2, alphaVsNifty50Pct: 1, alphaVsSectorPct: null },
    technical: { aboveDma50: true, aboveDma200: true, monthlyMaxDrawdownPct: -3, annualizedVolatility60Pct: 20 },
    fundamentals: { current: null }, governance: { aiReviews: [] }, developments: [],
  });
  const result = await runInvestmentCommittee({}, { month: '2026-09', portfolio: {}, holdings: [holding('KMEW'), holding('UNAPPROVED')], warnings: [] });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.verdicts[0].thesisStatus, 'insufficient-evidence');
  assert.equal(result.verdicts[1].thesisStatus, 'thesis-missing');
  assert.equal(result.verdicts[1].action, 'research-required');
});

test('keeps price-only thesis changes unchanged and replaces internal triggers', async () => {
  const holding = {
    symbol: 'SKYGOLD',
    position: { endWeightPct: 20, deliberateCapitalWeightPct: 5 },
    performance: { returnPct: -8, alphaVsNifty50Pct: -7, alphaVsSectorPct: null },
    technical: { aboveDma50: false, aboveDma200: true, monthlyMaxDrawdownPct: -11, annualizedVolatility60Pct: 35 },
    fundamentals: { current: { peRatio: 28, sector: 'Jewellery' }, currentAsOf: '2026-08-20', outsidePeriod: false, changes: {} },
    peerContext: { peers: [] }, governance: {
      aiReviews: [], highCount: 0, status: 'development', coverageNote: 'One exchange filing reviewed.',
      items: [{ kind: 'news', title: 'Reported governance development', source: 'Test news', url: 'https://example.test/news', occurred_at: '2026-08-18', governance_severity: null }],
    }, developments: [],
  };
  const env = { AI: { run: async (_model, request) => fakeCommitteeResponse(request) } };
  const result = await runInvestmentCommittee(env, { month: '2026-08', portfolio: {}, holdings: [holding], warnings: [] });
  assert.equal(result.status, 'complete');
  assert.equal(result.verdicts[0].thesisStatus, 'unchanged');
  assert.equal(result.verdicts[0].trigger, 'Operating cash flow and free cash flow');
  assert.notEqual(result.debates[0].valuation.assessment, 'insufficient-evidence');
  assert.equal(result.debates[0].governance.status, 'unverified-allegation');
});

function fakeCommitteeResponse(request) {
  const role = request.messages[0].content;
  const input = JSON.parse(request.messages[1].content);
  if (role.includes('REBUTTAL')) return { response: {
    summary: 'Price does not decide the thesis.', acceptedOpponentPoints: [], rebuttals: [{ claim: 'Price is context only.', evidenceRefs: ['performance-1'] }], revisedThesisStatus: 'unchanged',
  } };
  if (role.startsWith('ROLE: BULL') || role.startsWith('ROLE: BEAR')) return { response: {
    thesisStatus: role.startsWith('ROLE: BULL') ? 'strengthened' : 'weakened',
    summary: 'Current context is not evidence of a dated business change.',
    claims: [role.startsWith('ROLE: BULL')
      ? { claim: 'The share price changed.', evidenceRefs: ['performance-1'] }
      : { claim: 'The current snapshot includes debt.', evidenceRefs: ['fundamentals-4'] }],
    uncertainties: ['Business evidence is unchanged.'], proposedAction: 'continue-observing',
  } };
  if (role.startsWith('ROLE: VALUATION')) return { response: {
    assessment: 'reasonable', summary: 'The thesis valuation frame provides a dated reference.',
    evidenceRefs: [input.evidence.find((entry) => entry.kind === 'thesis-valuation').id],
    expectationsToJustifyValuation: ['Cash conversion'], uncertainties: ['Forward execution'], sizingImplication: 'caution',
  } };
  if (role.startsWith('ROLE: INDUSTRY')) return { response: {
    industryTrend: 'insufficient-evidence', peerPosition: 'insufficient-evidence', summary: 'No peer evidence.',
    evidenceRefs: ['fundamentals-4'], differentiators: [], industryRisks: [],
  } };
  if (role.startsWith('ROLE: GOVERNANCE')) return { response: {
    status: 'unverified-allegation', summary: 'The news report is not confirmed by a primary exchange disclosure.',
    evidenceRefs: [input.evidence.find((entry) => entry.kind === 'governance-event').id], findings: [], capitalAllocationConcerns: [], requiresHumanReview: false,
  } };
  if (role.startsWith('ROLE: TECHNICAL STRUCTURE')) return { response: {
    trend: 'bearish', signalStrength: 'moderate', timingImplication: 'caution',
    summary: 'Month-end structure warrants patience but does not alter the operating thesis.',
    evidenceRefs: [input.evidence.find((entry) => entry.kind === 'technical').id], confirmations: [], risks: ['Price is below its 50-day moving average.'],
  } };
  if (role.startsWith('ROLE: INVESTMENT PHILOSOPHY') || role.startsWith('ROLE: PORTFOLIO RISK')) return { response: {
    summary: 'No process breach.', concerns: [], veto: false, vetoReason: '',
  } };
  if (role.startsWith('ROLE: INVESTMENT COMMITTEE CHAIR')) return { response: {
    summary: 'No business-thesis change was established.', riskLevel: 'moderate', verdicts: [{
      symbol: 'SKYGOLD', thesisStatus: 'strengthened', confidence: 0.7,
      winningArgument: 'The share price changed.', strongestDissent: 'No new business evidence.', action: 'continue-observing',
      trigger: 'monthlyAlphaBelowPct', thesisEvolution: 'refine', evolutionProposal: 'refine', evolutionRationale: 'Price moved.',
    }],
  } };
  throw new Error(`Unhandled role: ${role}`);
}


test('Sky Gold retains the original thesis through 20 December and selects v2 from the review date', () => {
  const prior = thesisFor('SKYGOLD', '2026-12-20');
  const current = thesisFor('SKYGOLD', '2026-12-21');
  assert.equal(prior.version, 1);
  assert.equal(prior.title, 'Cash-flow inflection');
  assert.equal(prior.status, 'superseded');
  assert.equal(current.version, 2);
  assert.equal(current.status, 'active');
  assert.equal(thesisFor('SKYGOLD').version, 2);
  assert.equal(current.milestones.length, 5);
  assert.equal(new Set(current.milestones.map(m => m.id)).size, 5);
  for (const m of current.milestones) {
    assert.ok(m.original && m.target && m.actual && m.deadline && m.history.length);
    for (const e of m.history) assert.ok(e.date <= current.effectiveFrom && e.value && e.url);
  }
});

test('quarterly Sky Gold review includes sourced, period-labelled metrics without altering archive', () => {
  const current=thesisFor('SKYGOLD','2026-12-21');
  const score=current.operatingScorecards[0];
  assert.equal(score.periodEnd,'2026-09-30');
  assert.equal(score.metrics.length,13);
  assert.equal(new Set(score.metrics.map(m=>m.id)).size,13);
  assert.ok(score.metrics.every(m=>m.previous && m.latest && m.sources.length>0));
  assert.ok(score.metrics.find(m=>m.id==='ocf').latest.includes('H1 FY27'));
  assert.equal(thesisFor('SKYGOLD','2026-12-20').operatingScorecards,undefined);
});

test('Anthem keeps July V1 and shows dated execution evidence only from the review date', () => {
  const prior=thesisFor('ANTHEM','2026-12-20');
  const current=thesisFor('ANTHEM','2026-12-21');
  assert.equal(prior.version,1);
  assert.equal(current.version,1);
  assert.equal(current.effectiveFrom,'2026-07-14');
  assert.equal(current.title,'Restocking recovery and CRDMO capacity ramp');
  assert.equal(current.coreThesis,prior.coreThesis);
  assert.deepEqual(current.monitoringMetrics,prior.monitoringMetrics);
  assert.equal(prior.milestones,undefined);
  assert.equal(prior.operatingScorecards,undefined);
  assert.equal(current.milestonesAsOf,'2026-12-21');
  assert.equal(prior.annualReview,undefined);
  assert.equal(current.annualReview.revenueProgress.target,2342.2);
  assert.equal(current.annualReview.revenueProgress.remaining,1329.9);
  assert.equal(current.annualReview.revenueProgress.percent,43.2);
  assert.equal(current.annualReview.rows.length,10);
  assert.ok(current.annualReview.rows.every(r=>r.values.length===current.annualReview.columns.length));
  assert.equal(current.milestones.length,5);
  assert.equal(new Set(current.milestones.map(m=>m.id)).size,5);
  assert.ok(current.milestones.every(m=>m.history.every(e=>e.date<=current.milestonesAsOf && e.value && e.url)));
  const score=current.operatingScorecards[0];
  assert.equal(score.periodEnd,'2026-09-30');
  assert.equal(score.metrics.length,15);
  assert.equal(new Set(score.metrics.map(m=>m.id)).size,15);
  assert.ok(score.metrics.every(m=>m.previous && m.latest && m.sources.length));
  assert.ok(score.metrics.find(m=>m.id==='unit-iii').latest.includes('Q1 FY27'));
  assert.equal(thesisFor('ANTHEM').operatingScorecards[0].reviewed,'2026-12-21');
});

test('Sky Gold annual review retains prior FY27 guidance and distinguishes revised FY30 targets', () => {
  const current=thesisFor('SKYGOLD','2026-12-21');
  const review=current.annualReview;
  assert.equal(current.version,2);
  assert.equal(review.revenueProgress.target,8100);
  assert.equal(review.revenueProgress.remaining,3696.5);
  assert.equal(review.revenueProgress.percent,54.4);
  assert.equal(review.longTermTargets[0].target,'₹33,300 Cr');
  assert.equal(review.longTermTargets[1].target,'₹1,800 Cr');
  assert.ok(review.rows.every(r=>r.values.length===review.columns.length));
  assert.equal(thesisFor('SKYGOLD','2026-12-20').annualReview,undefined);
});


test('KMEW preserves its original V1 and selects the dated V2 with sourced guidance and milestones', () => {
  const prior = thesisFor('KMEW', '2026-12-20');
  const current = thesisFor('KMEW', '2026-12-21');
  assert.equal(prior.version, 1);
  assert.equal(prior.effectiveFrom, '2026-08-15');
  assert.equal(prior.status, 'superseded');
  assert.equal(prior.annualReview, undefined);
  assert.equal(prior.operatingScorecards, undefined);
  assert.equal(current.version, 2);
  assert.equal(current.status, 'active');
  assert.equal(thesisFor('KMEW').version, 2);
  assert.equal(current.annualReview.revenueProgress.target, 461.3);
  assert.equal(current.annualReview.revenueProgress.remaining, 275.08);
  assert.ok(current.annualReview.rows.every(row => row.values.length === current.annualReview.columns.length));
  assert.equal(current.milestones.length, 6);
  assert.equal(new Set(current.milestones.map(m => m.id)).size, 6);
  assert.ok(current.milestones.every(m => m.history.every(e => e.date <= current.effectiveFrom && e.value && e.url)));
  assert.equal(current.operatingScorecards[0].metrics.length, 11);
  assert.ok(current.operatingScorecards[0].metrics.every(m => m.previous && m.latest && m.sources.length));
  assert.ok(current.operatingScorecards[0].metrics.find(m => m.id === 'fcf').latest.includes('−₹276.31 Cr'));
});
