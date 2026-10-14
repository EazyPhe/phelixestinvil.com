// SPDX-License-Identifier: AGPL-3.0-or-later
// Compact presentation of already-authorized OctoPrint snapshot values only.
const MODES = Object.freeze({loading:'Connecting',printing:'Printing',paused:'Paused',idle:'Ready',disconnected:'Disconnected',error:'Printer error',offline:'Server offline'});
const finite = value => typeof value === 'number' && Number.isFinite(value);
const number = value => finite(value) ? String(Number(value.toFixed(1))) : '—';
const duration = seconds => {
  if (!finite(seconds) || seconds < 0) return null;
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};
const fileName = file => [file?.display,file?.name].find(value => typeof value === 'string' && value.trim()) || 'No file selected';

export function jobStatusStrip(state = {}) {
  const authorized = state.authenticated === true && state.permissions?.status === true;
  const mode = Object.hasOwn(MODES,state.mode) ? state.mode : 'loading';
  const fresh = authorized && state.serverOnline === true && state.stale === false && mode !== 'offline';
  const label = state.authenticated !== true ? 'Sign in' : !authorized ? 'Status unavailable'
    : state.serverOnline !== true || mode === 'offline' ? 'Server offline' : !fresh ? `Stale · ${MODES[mode]}` : MODES[mode];
  const progress = authorized && finite(state.progress) && state.progress >= 0 && state.progress <= 100 ? state.progress : null;
  const remaining = fresh && mode === 'printing' ? duration(state.remaining) : null;
  const reading = (key,label) => {
    const heater = authorized ? state[key] : null;
    const actual = finite(heater?.actual) ? heater.actual : null;
    const target = finite(heater?.target) && heater.target >= 0 ? heater.target : null;
    return {key,label,text:`${number(actual)}/${number(target)}°C`,
      detail:`${fresh?'Reported':'Last reported'} ${label.toLowerCase()} actual ${actual === null?'unavailable':`${number(actual)} degrees Celsius`}; target ${target === null?'unavailable':`${number(target)} degrees Celsius`}.`};
  };
  const fan = authorized && state.fanSupported === true && finite(state.fan) && state.fan >= 0 && state.fan <= 100 ? state.fan : null;
  return {
    authorized,fresh,mode,label,
    tone:!authorized || !fresh || mode === 'disconnected' ? 'muted' : mode === 'error' ? 'danger' : mode === 'paused' ? 'warning' : 'live',
    file:authorized?fileName(state.jobFile):'Printer details unavailable',
    fileDetail:authorized?`${fresh?'Selected':'Last reported'} file: ${fileName(state.jobFile)}`:'Sign in with printer status permission to view job details.',
    progress:progress === null?'—%':`${number(progress)}%`,
    progressDetail:progress === null?'Print progress unavailable.':`${fresh?'Reported':'Last reported'} file progress ${number(progress)} percent; not measured physical deposition.`,
    remaining:remaining === null?'— left':`~${remaining} left`,
    remainingDetail:remaining === null ? (mode === 'paused' && authorized?'Remaining estimate unavailable while paused.':'Remaining estimate unavailable.') : 'OctoPrint reported estimated remaining time; updates with telemetry.',
    thermals:[reading('nozzle','Nozzle'),reading('bed','Bed')],
    fan:fan === null?'—%':`${number(fan)}%`,
    fanDetail:fan === null?'Commanded primary fan percentage unavailable.':'Primary fan commanded percentage from the last command reported by OctoPrint.'
  };
}
