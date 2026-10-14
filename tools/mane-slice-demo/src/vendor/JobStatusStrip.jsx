// SPDX-License-Identifier: AGPL-3.0-or-later
import {jobStatusStrip} from './job-status-strip.js';
import './job-status-strip.css';

export function JobStatusStrip({state}) {
  const strip=jobStatusStrip(state);
  return <section className={`job-status-strip ${strip.tone}`} aria-label="Persistent job status">
    <div className="job-status-strip-job"><span className="job-status-strip-state"><i aria-hidden="true"/>{strip.label}</span><span className="job-status-strip-file" title={strip.fileDetail}>{strip.file}</span><strong className="job-status-strip-progress" title={strip.progressDetail}>{strip.progress}</strong><span className="job-status-strip-remaining" title={strip.remainingDetail}>{strip.remaining}</span></div>
    <div className="job-status-strip-readings" aria-label={strip.fresh?'Reported temperatures and last sent fan duty':'Last reported readings'}>{strip.thermals.map(reading=><span key={reading.key} title={reading.detail} aria-label={reading.detail}><span>{reading.label}</span> <strong>{reading.text}</strong></span>)}<span className="job-status-strip-fan" title={strip.fanDetail} aria-label={strip.fanDetail}><span>Fan</span> <strong>{strip.fan}</strong> <small>last sent</small></span></div>
  </section>;
}
