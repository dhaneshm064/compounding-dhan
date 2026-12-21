import thesisData from './investment-theses.json' with { type: 'json' };

export const INVESTMENT_PHILOSOPHY = thesisData.philosophy;
const THESES = thesisData.theses;

export function thesisFor(symbol, asOf) {
  const versions = THESES[String(symbol || '').toUpperCase()] || [];
  const thesis = versions
    .filter((candidate) => !asOf || (candidate.effectiveFrom <= asOf && (!candidate.effectiveTo || candidate.effectiveTo >= asOf)))
    .sort((a, b) => b.version - a.version)[0];
  if (!thesis) return null;
  const result = structuredClone(thesis);
  // A current review attached to an unchanged thesis must not leak into earlier decisions.
  if (asOf) {
    if (result.annualReview && result.annualReview.reviewed > asOf) delete result.annualReview;
    if (result.milestonesAsOf && result.milestonesAsOf > asOf) {
      delete result.milestones;
      delete result.milestonesAsOf;
    }
    if (result.operatingScorecards) {
      result.operatingScorecards = result.operatingScorecards.filter((scorecard) => scorecard.reviewed <= asOf);
      if (!result.operatingScorecards.length) delete result.operatingScorecards;
    }
  }
  return result;
}

export function thesisCoverage(symbols, asOf) {
  return symbols.map((symbol) => ({ symbol, thesis: thesisFor(symbol, asOf), status: thesisFor(symbol, asOf) ? 'ready' : 'missing' }));
}
