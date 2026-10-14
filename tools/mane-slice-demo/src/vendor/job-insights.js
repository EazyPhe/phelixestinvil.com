// SPDX-License-Identifier: AGPL-3.0-or-later
// OctoPrint 1.11.8 reported progress and filemanager.analysis metadata only.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const nonnegative = value => finite(value) && value >= 0;
const SOURCE_LABELS = Object.freeze({
  linear: 'Linear progress estimate', analysis: 'File analysis', average: 'Previous-print average',
  estimate: 'Current print calculation', 'mixed-analysis': 'File analysis + current print',
  'mixed-average': 'Previous-print average + current print',
});
const sourceLabel = value => Object.hasOwn(SOURCE_LABELS, value) ? SOURCE_LABELS[value] : 'Source not reported';

/** A clock estimate anchored to an actual progress receipt, never a countdown. */
export function finishEstimate(state = {}) {
  const unavailable = detail => ({available: false, finishAt: null, label: '—', sourceLabel: null, detail});
  if (state.authenticated !== true) return unavailable('Sign in to view the estimate.');
  if (state.permissions?.status !== true) return unavailable('Status permission required.');
  if (state.serverOnline !== true) return unavailable('Server connection unavailable.');
  if (state.stale !== false) return unavailable('Waiting for fresh progress updates.');
  if (state.mode === 'paused') return unavailable('Paused · updates when printing resumes.');
  if (state.mode !== 'printing') return unavailable('Available during an active print.');
  const anchor = Object.hasOwn(state, 'remainingReceivedAt') ? state.remainingReceivedAt : state.lastReceived;
  if (!nonnegative(state.remaining) || !nonnegative(anchor)) return unavailable('OctoPrint has not reported a remaining-time estimate.');
  const finishAt = anchor + state.remaining * 1000;
  if (!nonnegative(finishAt) || finishAt > 8.64e15) return unavailable('Finish estimate unavailable.');
  const received = new Date(anchor), finish = new Date(finishAt);
  const sameDay = received.getFullYear() === finish.getFullYear() && received.getMonth() === finish.getMonth() && received.getDate() === finish.getDate();
  const clock = sameDay ? finish.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
    : finish.toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'});
  return {available: true, finishAt, label: `~${clock}`, sourceLabel: sourceLabel(state.remainingOrigin),
    detail: 'Based on OctoPrint’s reported remaining time; updates with progress.'};
}

const number = value => Number(value.toFixed(2)).toLocaleString();
const dimensionsText = value => value && ['width', 'depth', 'height'].every(key => nonnegative(value[key]))
  ? `${number(value.width)} × ${number(value.depth)} × ${number(value.height)} mm (X × Y × Z)` : 'Unavailable';
const areaText = value => value && ['X', 'Y', 'Z'].every(axis => finite(value[`min${axis}`]) && finite(value[`max${axis}`]) && value[`min${axis}`] <= value[`max${axis}`])
  ? ['X', 'Y', 'Z'].map(axis => `${axis} ${number(value[`min${axis}`])}–${number(value[`max${axis}`])}`).join(' · ') + ' mm' : 'Unavailable';
const durationText = seconds => {
  if (!nonnegative(seconds)) return 'Unavailable';
  if (seconds === 0) return '0 seconds';
  if (seconds < 60) return `${Math.floor(seconds)} seconds`;
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};
const providedText = value => typeof value === 'string' && value.trim() ? value : 'Unavailable';

/** Display source-backed file estimates and nominal profile configuration. */
export function beforePrintSummary(state = {}) {
  if (state.authenticated !== true || state.permissions?.status !== true || !state.jobFile) return {
    available: false, rows: [], detail: 'A selected file and printer status access are required.', readiness: 'Start unavailable', stale: true,
  };
  const file = state.jobFile;
  const rows = [
    {key: 'file', label: 'Selected file', value: providedText(file.display || file.name)},
    {key: 'path', label: 'File path', value: providedText(file.path)},
    {key: 'profile', label: 'Printer profile', value: providedText(state.profileName)},
    {key: 'volume', label: 'Nominal profile dimensions', value: dimensionsText(state.profile?.volume)},
    {key: 'dimensions', label: 'Printed toolpath dimensions', value: dimensionsText(file.dimensions)},
    {key: 'printingArea', label: 'Printed toolpath bounds', value: areaText(file.printingArea)},
    {key: 'travelArea', label: 'Travel bounds', value: areaText(file.travelArea)},
    {key: 'estimatedSeconds', label: 'File time estimate', value: durationText(file.estimatedSeconds)},
  ];
  const filament = (Array.isArray(file.filament) ? file.filament : []).filter(entry =>
    entry && /^tool(?:0|[1-9]\d*)$/.test(entry.tool) && (nonnegative(entry.lengthMm) || nonnegative(entry.volumeCm3)));
  if (!filament.length) rows.push({key: 'filament', label: 'Filament estimate', value: 'Unavailable'});
  else for (const entry of filament) rows.push({key: entry.tool, label: `Tool ${entry.tool.slice(4)} filament estimate`,
    value: `${nonnegative(entry.lengthMm) ? `${number(entry.lengthMm / 1000)} m` : 'Length unavailable'} · ${nonnegative(entry.volumeCm3) ? `${number(entry.volumeCm3)} cm³` : 'Volume unavailable'}`});
  const stale = state.serverOnline !== true || state.stale !== false;
  return {available: true, rows, stale,
    detail: stale ? 'Last reported file details · fresh updates are required.' : 'Selected-file analysis and current profile configuration.',
    readiness: !stale && state.canStart === true ? 'OctoPrint enables Start for this file.' : 'OctoPrint has not enabled Start for this file.',
  };
}
