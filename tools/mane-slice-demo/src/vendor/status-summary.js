// SPDX-License-Identifier: AGPL-3.0-or-later
// This summary describes reported values and native readiness. It makes no
// claim about physical homing, part clearance, or independently measured motion.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const reported = state => typeof state.stateText === 'string' && state.stateText.trim()
  ? `Generated example state: ${state.stateText.trim()}.` : 'Waiting for an example state.';
const action = (type, label) => ({type, label});

export function temperatureStatus(reading, key, label) {
  const actual = finite(reading?.actual) ? reading.actual : null;
  const target = finite(reading?.target) && reading.target >= 0 ? reading.target : null;
  const gap = actual !== null && target !== null ? target - actual : null;
  const status = target === null ? 'unknown' : target === 0 ? 'off' : actual === null ? 'unknown'
    : Math.abs(gap) < 2 ? 'near' : gap > 0 ? 'below' : 'above';
  const degrees = value => `${Number(value.toFixed(1))} °C`;
  const text = target === null ? 'Target unavailable' : target === 0 ? 'Target off'
    : actual === null ? `Target ${degrees(target)} · actual unavailable`
    : status === 'near' ? `Near target · ${degrees(actual)} / ${degrees(target)}`
    : `${degrees(Math.abs(gap))} ${status === 'below' ? 'below' : 'above'} target · ${degrees(actual)} / ${degrees(target)}`;
  return {key, label, text, status, actual, target, gap};
}

export function statusSummary(state = {}) {
  const result = (tone, headline, detail, nextAction = null, thermals = []) =>
    ({tone, headline, detail, action: nextAction, thermals});
  if (state.serverOnline !== true) return result('warning', 'OctoPrint server unavailable',
    'The dashboard needs its server connection before controls can become available.', action('classic', 'Open classic interface'));
  if (state.authenticated !== true) return result('info', 'Sign in to OctoPrint',
    'Use your OctoPrint account to view printer status and available controls.', action('signin', 'Sign in'));
  if (state.permissions?.status !== true) return result('warning', 'Printer status permission required',
    'Your OctoPrint account needs Status permission to view current printer data.', action('classic', 'Open classic interface'));
  if (state.stale !== false) return result('warning', 'Waiting for fresh updates',
    'Controls are paused until OctoPrint sends fresh status data. ' + reported(state), action('classic', 'Review OctoPrint'));
  const connectionAction = state.permissions?.connection === true
    ? action('connection', 'Manage connection') : action('classic', 'Review OctoPrint');
  if (state.mode === 'error') return result('danger', 'Printer reports an error',
    (typeof state.errorText === 'string' && state.errorText.trim() ? `${state.errorText.trim()} ` : '') + reported(state), connectionAction);
  if (state.mode === 'disconnected') return result('warning', 'Printer disconnected', reported(state), connectionAction);
  const thermals = [temperatureStatus(state.nozzle, 'nozzle', 'Nozzle')];
  if (state.profile?.hasBed === true) thermals.push(temperatureStatus(state.bed, 'bed', 'Bed'));
  if (state.mode === 'printing') return result('positive', 'Printing', reported(state), null, thermals);
  if (state.mode === 'paused') return result('warning', 'Print paused', reported(state), null, thermals);
  if (state.mode !== 'idle') return result('info', 'Printer state updating', reported(state), null, thermals);
  if (state.busy?.job) return result('info', 'Print request pending',
    'Waiting for OctoPrint to report the outcome of the request. ' + reported(state), null, thermals);
  if (state.busy?.preheat || state.busy?.['control:nozzle'] || state.busy?.['control:bed']) return result('info', 'Temperature request pending',
    'Waiting for reported temperature targets. Request acceptance does not confirm physical execution.', null, thermals);
  const below = thermals.filter(item => item.status === 'below');
  const above = thermals.filter(item => item.status === 'above');
  if (below.length) return result('info', 'Temperature targets pending',
    `${below.map(item => item.label).join(' and ')} ${below.length === 1 ? 'is' : 'are'} below the reported target. ` + reported(state), null, thermals);
  if (above.length) return result('info', 'Temperatures above target',
    `${above.map(item => item.label).join(' and ')} ${above.length === 1 ? 'is' : 'are'} above the reported target. ` + reported(state), null, thermals);
  if (state.canStart === true) return result('positive', 'Ready to print',
    'OctoPrint enables Start for the selected file. Confirm printer preparation before starting.', null, thermals);
  if (!state.jobFile) return result('info', 'Choose a file to print', reported(state),
    state.permissions?.filesList === true ? action('files', 'Browse files') : action('classic', 'Open classic interface'), thermals);
  if (state.permissions?.print !== true) return result('warning', 'Print permission required',
    'The selected file is available, but your OctoPrint account cannot start a print.', action('classic', 'Review OctoPrint'), thermals);
  return result('info', 'Printer idle',
    'OctoPrint has not enabled Start for the selected file. ' + reported(state), action('classic', 'Review OctoPrint'), thermals);
}
