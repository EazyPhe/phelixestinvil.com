// SPDX-License-Identifier: AGPL-3.0-or-later
import {finishEstimate, beforePrintSummary} from './job-insights.js';

export function FinishEstimate({state}) {
  const estimate = finishEstimate(state);
  return <div className="finish-estimate"><span>Estimated finish</span><strong title={estimate.detail}>{estimate.label}</strong><small>{estimate.available ? estimate.sourceLabel : estimate.detail}</small></div>;
}

export function BeforePrintSummary({state}) {
  const summary = beforePrintSummary(state);
  return <section className="before-print-summary"><p className="job-summary-detail">{summary.detail}</p>
    {summary.available && <><dl className="job-summary-values">{summary.rows.map(row => <div key={row.key}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
      <p className="job-summary-readiness">{summary.readiness}</p>
      <p className="job-summary-note">Profile dimensions are configured values. Toolpath, time and filament values are analysis estimates.</p></>}
  </section>;
}
