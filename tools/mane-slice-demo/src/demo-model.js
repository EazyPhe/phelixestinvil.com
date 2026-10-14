// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure generated demonstration state. No printer, file or network capabilities.
export const DEMO_SCENARIOS = Object.freeze(['printing','paused','idle','disconnected','error']);
export function initialDemoState() {
  return {mode:'printing',completion:64,elapsed:4608,remaining:2592,nozzleTarget:205,bedTarget:60,nozzleActual:204.3,bedActual:59.8,fan:75,speed:100,flow:100};
}
const clamp = value => Math.max(0,Math.min(100,value));
export function scrubDemoProgress(state, value) {
  const progress = Number(value);
  if(!Number.isFinite(progress))return state;
  const completion=clamp(progress);
  return {...state,completion,elapsed:Math.round(7200*completion/100),remaining:Math.round(7200*(1-completion/100))};
}
export function scenarioDemoState(state,mode) {
  if(!DEMO_SCENARIOS.includes(mode))return state;
  return {...state,mode};
}
export function advanceDemo(state,seconds,{frozen=false}={}) {
  if(frozen||state.mode!=='printing'||!Number.isFinite(seconds)||seconds<=0)return state;
  // A minute of illustrative job time passes in two seconds; this is a tour,
  // not a wall-clock prediction or a physics/temperature model.
  const next=scrubDemoProgress(state,(state.completion??0)+seconds*30/7200*100);
  return next.completion===100?{...next,mode:'idle'}:next;
}
