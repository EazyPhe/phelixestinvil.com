/* Mane Slice — GNU AGPL v3. Uses OctoPrint's existing client and realtime data.
 * API contract: OctoPrint 1.11.8, static/js/app/client/{printer,files,job}.js.
 * PrinterStateViewModel.print/cancel preserve native plugin callbacks and dialogs.
 */

export const STALE_AFTER_MS = 15000;
const HISTORY_LIMIT = 7200;
const HISTORY_WINDOW_MS = 60 * 60 * 1000;
const FAN_HISTORY_SOURCE = 'Last sent duty observed by dashboard';
const PERMISSIONS = {
  status: 'STATUS', control: 'CONTROL', print: 'PRINT', connection: 'CONNECTION',
  filesList: 'FILES_LIST', filesUpload: 'FILES_UPLOAD', filesSelect: 'FILES_SELECT', webcam: 'WEBCAM',
  gcodeViewer: 'GCODE_VIEWER', filesDownload: 'FILES_DOWNLOAD',
};
const isNumber = value => typeof value === 'number' && Number.isFinite(value);
const numberOrNull = value => isNumber(value) ? value : null;
const nonnegative = value => isNumber(value) && value >= 0 ? value : null;
const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const progressPercent = value => isNumber(value) && value >= 0 && value <= 100 ? value : null;
const ESTIMATE_ORIGINS = new Set(['linear', 'analysis', 'average', 'estimate', 'mixed-analysis', 'mixed-average']);
const dimensionsFrom = value => {
  if (!value || typeof value !== 'object' || !['width', 'depth', 'height'].every(key => nonnegative(value[key]) !== null)) return null;
  return {width: value.width, depth: value.depth, height: value.height};
};
const areaFrom = value => {
  const keys = ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'];
  if (!value || typeof value !== 'object' || !keys.every(key => isNumber(value[key])) ||
    ['X', 'Y', 'Z'].some(axis => value[`min${axis}`] > value[`max${axis}`])) return null;
  return Object.fromEntries(keys.map(key => [key, value[key]]));
};
function filamentFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.keys(value).filter(key => /^tool(?:0|[1-9]\d*)$/.test(key))
    .sort((left, right) => Number(left.slice(4)) - Number(right.slice(4)))
    .map(tool => ({tool, lengthMm: nonnegative(value[tool]?.length), volumeCm3: nonnegative(value[tool]?.volume)}))
    .filter(entry => entry.lengthMm !== null || entry.volumeCm3 !== null);
}
const read = value => typeof value === 'function' ? value() : value;
const nativeFlag = value => {
  try { return read(value) === true; } catch { return false; }
};
const nativePrintReady = value => {
  try {
    // 1.11.8 PrinterStateViewModel.enablePrint ends with && self.filename(),
    // so its allowed result can be the nonempty filename, rather than true.
    const result = read(value);
    return result === true || (typeof result === 'string' && result.length > 0);
  } catch { return false; }
};
const text = value => typeof value === 'string' ? value : null;
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const emptyHeater = () => ({actual: null, target: null, history: []});
const fileId = (origin, path) => JSON.stringify([origin, path]);
const CENTER_CONTROL_NAME = 'Home + Center XYZ (Kobra Plus)';
// Inspected existing OctoPrint custom control, October 11, 2026. These are
// configured command values, not new or calibrated physical limits/speeds.
const CENTER_RECIPE = ['G21', 'G90', 'G28', 'G1 Z175 F600', 'G1 X150 Y150 F1500', 'M400', 'M114'];
const unavailableCentering = () => ({
  available: false, targetLabel: null, homeConfirmation: null, centerConfirmation: null,
});
const UNKNOWN_TEMPERATURE_TRANSPORT = Symbol('unknown-temperature-transport');

function preheatProfilesFrom(viewModels, toolLimit, bedLimit) {
  try {
    const settings = viewModels.settings || viewModels.settingsViewModel;
    const temperature = viewModels.temperature || viewModels.temperatureViewModel;
    // 1.11.8 TemperatureViewModel shares SettingsViewModel.temperature_profiles.
    // Its saved entries contain name/extruder/bed/chamber. Chamber is excluded.
    const primary = read(settings?.temperature_profiles);
    const profiles = primary == null ? read(temperature?.temperature_profiles) : primary;
    if (!Array.isArray(profiles)) return [];
    const entries = profiles.map(profile => ({
      name: text(read(profile?.name)), extruder: read(profile?.extruder), bed: read(profile?.bed),
    }));
    const names = new Map();
    for (const entry of entries) names.set(entry.name, (names.get(entry.name) || 0) + 1);
    const validTarget = (value, limit) => Number.isInteger(value) && value >= 0 &&
      (value === 0 || (limit !== null && value <= limit));
    // Native settings serialization floors parsed temperatures; accept its saved
    // integer shape without truncating malformed or in-progress settings edits.
    return entries.filter(entry => entry.name && entry.name.trim().length > 0 &&
      !/[\u0000-\u001f\u007f]/.test(entry.name) && names.get(entry.name) === 1 &&
      validTarget(entry.extruder, toolLimit) && validTarget(entry.bed, bedLimit));
  } catch { return []; }
}

function temperatureRequest(invoke) {
  try {
    const response = invoke();
    return response && typeof response.then === 'function' ? Promise.resolve(response) : Promise.reject(UNKNOWN_TEMPERATURE_TRANSPORT);
  } catch { return Promise.reject(); }
}

function preheatResult(settled) {
  const outcome = result => result.status === 'fulfilled' ? 'accepted' :
    result.reason === UNKNOWN_TEMPERATURE_TRANSPORT ? 'unconfirmed' : 'failed';
  const results = {nozzle: outcome(settled[0]), bed: outcome(settled[1])};
  if (results.nozzle === 'accepted' && results.bed === 'accepted') return {
    ok: true, results, status: 'accepted',
    message: 'Nozzle and bed requests accepted; awaiting server temperature state.',
  };
  const partial = Object.values(results).includes('accepted');
  const unconfirmed = Object.values(results).includes('unconfirmed');
  const describe = status => status === 'accepted' ? 'accepted' :
    status === 'unconfirmed' ? 'outcome unknown' : 'failed or outcome unknown';
  return {
    ok: false, results, reason: partial ? 'partial-preheat' : unconfirmed ? 'transport-unknown' : 'request-failed',
    status: partial ? 'partial' : unconfirmed ? 'unconfirmed' : 'failed',
    message: `Nozzle request ${describe(results.nozzle)}; bed request ${describe(results.bed)}. Check OctoPrint before trying again.`,
  };
}

function currentProfileFrom(viewModels) {
  const settings = viewModels.settings || viewModels.settingsViewModel;
  const profiles = viewModels.printerProfiles || viewModels.printerProfilesViewModel || settings?.printerProfiles;
  try { return read(profiles?.currentProfileData); } catch { return null; }
}

function configuredCenteringFrom(viewModels, profile = currentProfileFrom(viewModels)) {
  try {
    const volume = read(profile?.volume);
    if (read(profile?.id) !== 'anycubic_kobra_plus' ||
      read(volume?.width) !== 300 || read(volume?.depth) !== 300 || read(volume?.height) !== 350 ||
      read(volume?.formFactor) !== 'rectangular' || read(volume?.origin) !== 'lowerleft' ||
      read(volume?.custom_box) !== false) return null;
    const settings = viewModels.settings || viewModels.settingsViewModel;
    const control = viewModels.control || viewModels.controlViewModel;
    const primary = read(settings?.settings?.controls);
    // Only an unavailable settings wrapper may use the native control VM copy.
    // An explicit empty or malformed source must not revive a stale fallback.
    const controls = primary == null ? read(control?.controlsFromServer) : primary;
    if (!Array.isArray(controls)) return null;
    const matches = [];
    const visited = new Set();
    function visit(entries) {
      if (!Array.isArray(entries)) return;
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || visited.has(entry)) continue;
        visited.add(entry);
        // The inspected native settings include input: [] for this static
        // recipe; KO may wrap that list. Actual input parameters remain denied.
        if (Object.hasOwn(entry, 'input')) {
          const inputs = read(entry.input);
          if (!Array.isArray(inputs) || inputs.length !== 0) continue;
        }
        // Do not bypass a conditional/dynamic control or its containing group.
        if (['script', 'javascript', 'enabled'].some(field => Object.hasOwn(entry, field))) continue;
        if (read(entry.name) === CENTER_CONTROL_NAME) {
          const rawCommands = read(entry.commands);
          const commands = Array.isArray(rawCommands) ? rawCommands.map(read) : null;
          const confirmation = read(entry.confirm);
          if (commands?.length === CENTER_RECIPE.length &&
            commands.every((command, index) => command === CENTER_RECIPE[index]) &&
            typeof confirmation === 'string' && confirmation.trim().length > 0) {
            matches.push({commands, confirmation});
          }
        }
        visit(read(entry.children));
      }
    }
    visit(controls);
    return matches.length === 1 ? matches[0] : null;
  } catch { return null; }
}

function centeringFrom(viewModels, profile = currentProfileFrom(viewModels)) {
  const recipe = configuredCenteringFrom(viewModels, profile);
  if (!recipe) return unavailableCentering();
  return {
    available: true, targetLabel: 'X150 Y150 Z175 mm', homeConfirmation: recipe.confirmation,
    centerConfirmation: 'Move to the nominal profile center at X150 Y150 Z175 mm, moving Z first. The printer must already be homed and the travel path clear. Home again after a restart or Motors off.',
  };
}

function normalizeFile(file, defaultOrigin = 'local', parent = '') {
  if (!file || typeof file !== 'object' || file.type === 'folder') return null;
  const origin = text(file.origin) || defaultOrigin;
  const name = text(file.name);
  const path = text(file.path) || (name ? `${parent}${name}` : null);
  if (!path || !name) return null;
  return {
    id: fileId(origin, path), origin, path, name, display: text(file.display) || name,
    size: nonnegative(file.size), date: nonnegative(file.date),
    estimatedSeconds: nonnegative(file.gcodeAnalysis?.estimatedPrintTime),
    // Native OctoPrint 1.11.8 filemanager.analysis fields. These are file-analysis
    // estimates/bounds, not observed filament consumption or physical limits.
    filament: filamentFrom(file.gcodeAnalysis?.filament),
    dimensions: dimensionsFrom(file.gcodeAnalysis?.dimensions),
    printingArea: areaFrom(file.gcodeAnalysis?.printingArea),
    travelArea: areaFrom(file.gcodeAnalysis?.travelArea),
    // Optional explicit metadata only. The stock API supplies no thumbnail;
    // do not derive image paths or read/modify the user's G-code to create one.
    thumbnailRef: text(file.thumbnail) || text(file.refs?.thumbnail),
    // Layers and material are absent in the stock file API; leave them unknown.
    layers: null, material: null,
  };
}

function sameVersionedFile(left, right) {
  return left?.origin === right?.origin && left?.path === right?.path &&
    left?.date !== null && left?.size !== null && left?.date === right?.date && left?.size === right?.size;
}

function selectedFileMetadata(viewModels, selected, listedFiles, allowed) {
  if (!selected || !allowed) return null;
  try {
    // PrinterStateViewModel already loads filedata via its native _syncMetadata
    // lifecycle. Borrow matching cached metadata; never introduce a request.
    const core = viewModels.printerState || viewModels.printerStateViewModel;
    const metadata = normalizeFile(read(core?.filedata));
    if (metadata && sameVersionedFile(selected, metadata)) return metadata;
  } catch { /* Uninitialized native metadata remains unavailable. */ }
  return listedFiles.find(file => sameVersionedFile(selected, file)) || null;
}

export function normalizeFiles(files, origin = 'local', parent = '') {
  if (!Array.isArray(files)) return [];
  return files.flatMap(file => {
    if (!file || typeof file !== 'object') return [];
    if (file.type === 'folder') {
      const folder = text(file.path) || (text(file.name) ? `${parent}${file.name}` : null);
      return folder ? normalizeFiles(file.children, origin, `${folder.replace(/\/$/, '')}/`) : [];
    }
    // OctoPrint also lists unsliced model files. Its select command accepts
    // machinecode; present only printable entries in this dashboard's library.
    if (file.type && file.type !== 'machinecode') return [];
    const normalized = normalizeFile(file, origin, parent);
    return normalized ? [normalized] : [];
  });
}

function permissionsFrom(viewModels) {
  const login = viewModels.loginState || viewModels.loginStateViewModel;
  const access = viewModels.access || viewModels.accessViewModel;
  const permissions = Object.fromEntries(Object.keys(PERMISSIONS).map(key => [key, false]));
  for (const [key, nativeName] of Object.entries(PERMISSIONS)) {
    try {
      const token = access?.permissions?.[nativeName];
      permissions[key] = token !== undefined && login?.hasPermission?.(token) === true;
    } catch { /* Missing/uninitialized native permissions remain denied. */ }
  }
  let authenticated = false;
  let accountId = null;
  try {
    authenticated = read(login?.loggedIn) === true;
    if (authenticated) {
      const name = read(login?.username) ?? read(login?.currentUser)?.name;
      if (typeof name === 'string' && name.length > 0 && name.length <= 256 && !/[\u0000-\u001f\u007f]/.test(name)) accountId = name;
    }
  } catch { /* Fail closed while native login state is unavailable. */ }
  return {authenticated, accountId, permissions};
}

function profileFrom(viewModels, softwareInputLimit) {
  const temperature = viewModels.temperature || viewModels.temperatureViewModel;
  const profile = currentProfileFrom(viewModels);
  let hasBed = null;
  let toolCount = null;
  let profileName = null;
  let configuredVolume = null;
  const axesInverted = {x: false, y: false, z: false};
  try {
    const bed = read(profile?.heatedBed);
    hasBed = typeof bed === 'boolean' ? bed : null;
    toolCount = nonnegative(read(profile?.extruder?.count));
    profileName = text(read(profile?.name));
    const volume = read(profile?.volume);
    const dimensions = dimensionsFrom(volume && Object.fromEntries(['width', 'depth', 'height'].map(key => [key, read(volume[key])])));
    const customBox = read(volume?.custom_box);
    if (dimensions && Object.values(dimensions).every(value => value > 0)) configuredVolume = {
      ...dimensions, formFactor: ['rectangular', 'circular'].includes(read(volume.formFactor)) ? read(volume.formFactor) : null,
      origin: ['center', 'lowerleft'].includes(read(volume.origin)) ? read(volume.origin) : null,
      customBox: customBox === false ? false : customBox === true || typeof customBox === 'object' && customBox !== null ? true : null,
    };
    for (const axis of ['x', 'y', 'z']) axesInverted[axis] = read(profile?.axes?.[axis]?.inverted) === true;
    if (hasBed === null) {
      const nativeBed = read(temperature?.hasBed);
      hasBed = typeof nativeBed === 'boolean' ? nativeBed : null;
    }
  } catch { /* Uninitialized profile properties remain unknown. */ }
  // The stock profile has no machine temperature limits. getMaxTemp in the
  // native temperature VM scales its graph; it is not a machine limit.
  // Bootstrap explicitly supplies the exact native 1.11.8 UI validation bound
  // (inclusive 0..999); it is never described as a hardware rating.
  const toolLimit = Number.isInteger(softwareInputLimit) && softwareInputLimit >= 0 && softwareInputLimit <= 999 ? softwareInputLimit : null;
  const bedLimit = toolLimit;
  return {profileName, centering: centeringFrom(viewModels, profile),
    preheatProfiles: preheatProfilesFrom(viewModels, toolLimit, bedLimit), profile: {
    hasBed, toolCount, toolLimit, bedLimit, axesInverted, volume: configuredVolume,
    limitSource: toolLimit === null ? null : 'OctoPrint input validation',
  }};
}

function modeFrom(data) {
  const flags = data?.state?.flags;
  if (!flags || typeof flags !== 'object') return 'loading';
  if (flags.error === true) return 'error';
  if (flags.cancelling === true || flags.pausing === true || flags.loading === true) return 'loading';
  if (flags.paused === true && flags.operational === true) return 'paused';
  if (flags.printing === true && flags.operational === true) return 'printing';
  if (flags.operational === true && flags.ready === true) return 'idle';
  if (flags.operational === false || flags.closedOrError === true) return 'disconnected';
  return 'loading';
}

function heaterFrom(existing, rows, key, replaceHistory) {
  if (!Array.isArray(rows) || rows.length === 0) return replaceHistory ? {...existing, history: []} : existing;
  const history = replaceHistory ? [] : [...existing.history];
  for (const row of rows) {
    if (!row || !isNumber(row.time) || !row[key]) continue;
    const point = {time: row.time * 1000, actual: numberOrNull(row[key].actual), target: numberOrNull(row[key].target)};
    const previous = history.findIndex(item => item.time === point.time);
    if (previous >= 0) history[previous] = point;
    else history.push(point);
  }
  history.sort((a, b) => a.time - b.time);
  const current = rows[rows.length - 1]?.[key];
  return {
    actual: current ? numberOrNull(current.actual) : null,
    target: current ? numberOrNull(current.target) : null,
    history: history.filter(point => point.time >= (history.at(-1)?.time ?? 0) - HISTORY_WINDOW_MS).slice(-HISTORY_LIMIT),
  };
}

function fanHistoryFrom(existing, time, duty, interrupted) {
  // The passive backend exposes a current last-sent duty snapshot, without a
  // command timestamp. Each point is an observation at dashboard receipt time,
  // including repeated values; it is neither an RPM sample nor a new command.
  if (!isNumber(time) || time < 0) return [];
  const last = existing.at(-1);
  // A wall-clock regression or missing source interval must not connect a
  // future/old point to the new observation as an uninterrupted timeline.
  const history = interrupted || (last && last.time > time) ? [] :
    existing.filter(point => point.time >= time - HISTORY_WINDOW_MS);
  const point = {time, duty};
  if (history.at(-1)?.time === time) history[history.length - 1] = point;
  else history.push(point);
  return history.slice(-HISTORY_LIMIT);
}

/** External store fed by OctoPrint's shared DataUpdater. Never opens a socket. */
export function createOctoPrintAdapter({
  client, viewModels = {}, baseUrl = '/', clock = Date.now, softwareInputLimit = null,
  setTimeout: schedule = globalThis.setTimeout, clearTimeout: unschedule = globalThis.clearTimeout,
} = {}) {
  const listeners = new Set();
  const pending = new Map();
  let timer = null;
  let disposed = false;
  let epoch = 0;
  let sequence = 0;
  let currentJobObservation = null;
  let fanSourceInterrupted = false;
  let snapshot = freeze({
    mode: 'loading', serverOnline: false, authenticated: false, accountId: null,
    permissions: Object.fromEntries(Object.keys(PERMISSIONS).map(key => [key, false])),
    stale: true, lastReceived: null, progress: null, elapsed: null, remaining: null,
    filePosition: null, progressReceivedAt: null, remainingOrigin: null, remainingReceivedAt: null,
    selectedId: null, jobFile: null, files: [], filesLoading: false, filesError: null,
    nozzle: emptyHeater(), bed: emptyHeater(), fan: null, speed: null, flow: null,
    fanHistory: [], fanHistorySource: FAN_HISTORY_SOURCE,
    targetRequests: {nozzle: [], bed: []},
    fanSupported: false, firmware: null, overrideSource: 'Last sent command; acknowledgment unavailable',
    projectedZ: null, pose: {x: null, y: null, z: null},
    centering: unavailableCentering(), preheatProfiles: [],
    profile: {hasBed: null, toolCount: null, toolLimit: null, bedLimit: null, volume: null, limitSource: null}, profileName: null,
    stateText: null, errorText: null, busy: {}, lastCommand: null, activity: [],
    canAdjust: false, canMove: false, canStart: false, canPause: false, canResume: false, canCancel: false, baseUrl,
  });

  const publish = patch => {
    if (disposed) return;
    const next = {...snapshot, ...patch};
    const live = next.serverOnline && next.authenticated && next.permissions.status && !next.stale;
    next.canAdjust = Boolean(live && next.permissions.control && ['idle', 'printing', 'paused'].includes(next.mode));
    next.canMove = Boolean(live && next.permissions.control && next.mode === 'idle');
    const core = viewModels.printerState || viewModels.printerStateViewModel;
    const jobReady = live && next.permissions.print && !next.busy.job;
    next.canStart = Boolean(jobReady && next.mode === 'idle' && next.jobFile && nativePrintReady(core?.enablePrint));
    next.canPause = Boolean(jobReady && next.mode === 'printing' && nativeFlag(core?.enablePause));
    next.canResume = Boolean(jobReady && next.mode === 'paused' && nativeFlag(core?.enablePause));
    next.canCancel = Boolean(jobReady && ['printing', 'paused'].includes(next.mode) && nativeFlag(core?.enableCancel));
    snapshot = freeze(next);
    for (const listener of listeners) listener();
  };
  const receipt = (status, message, action) => {
    const entry = {id: ++sequence, time: clock(), status, message, action};
    publish({lastCommand: entry, activity: [entry, ...snapshot.activity].slice(0, 100)});
    return entry;
  };
  const invalidate = () => {
    epoch += 1;
    for (const item of pending.values()) if (item.timeout) unschedule(item.timeout);
    pending.clear();
  };
  const refreshFreshness = () => {
    if (timer !== null) unschedule(timer);
    timer = schedule(() => {
      timer = null;
      invalidate();
      fanSourceInterrupted = true;
      publish({stale: true, busy: {}, filesLoading: false});
    }, STALE_AFTER_MS);
    timer?.unref?.();
  };
  const denied = (action, reason) => {
    receipt('blocked', reason, action.type);
    return Promise.resolve({ok: false, reason});
  };
  const liveFor = permission => snapshot.serverOnline && snapshot.authenticated &&
    snapshot.permissions[permission] && snapshot.permissions.status && !snapshot.stale;

  function ingest(data, replaceHistory) {
    if (disposed || !data || typeof data !== 'object') return;
    const identity = permissionsFrom(viewModels);
    if (identity.accountId !== snapshot.accountId || identity.authenticated !== snapshot.authenticated) permissionChanged();
    const configuration = profileFrom(viewModels, softwareInputLimit);
    if (!identity.permissions.status) {
      permissionChanged();
      return;
    }
    const mode = modeFrom(data);
    const job = data.job;
    const normalized = normalizeFile(job?.file, job?.file?.origin || 'local');
    const metadata = selectedFileMetadata(viewModels, normalized, snapshot.files, identity.permissions.filesList);
    const jobFilament = filamentFrom(job?.filament);
    const observedJobFile = normalized ? {...normalized,
      estimatedSeconds: nonnegative(job?.estimatedPrintTime) ?? normalized.estimatedSeconds,
      filament: jobFilament.length ? jobFilament : normalized.filament,
    } : null;
    const jobFile = observedJobFile ? {...observedJobFile,
      estimatedSeconds: observedJobFile.estimatedSeconds ?? metadata?.estimatedSeconds ?? null,
      filament: observedJobFile.filament.length ? observedJobFile.filament : metadata?.filament || [],
      dimensions: normalized.dimensions || metadata?.dimensions || null,
      printingArea: normalized.printingArea || metadata?.printingArea || null,
      travelArea: normalized.travelArea || metadata?.travelArea || null,
    } : null;
    const busy = {...snapshot.busy};
    for (const [key, item] of pending) {
      if (item.delegated && item.mode !== mode) {
        unschedule(item.timeout);
        pending.delete(key);
        delete busy[key];
      }
    }
    const patch = {
      ...identity, ...configuration, serverOnline: true, stale: false, lastReceived: clock(), mode, busy,
      stateText: text(data.state?.text), errorText: text(data.state?.error),
      projectedZ: numberOrNull(data.currentZ),
      nozzle: heaterFrom(snapshot.nozzle, data.temps, 'tool0', replaceHistory),
      bed: heaterFrom(snapshot.bed, data.temps, 'bed', replaceHistory),
    };
    if (job !== undefined) {
      currentJobObservation = observedJobFile;
      Object.assign(patch, {jobFile, selectedId: jobFile?.id || null});
    }
    const changedFile = job !== undefined && ['id', 'date', 'size'].some(key => jobFile?.[key] !== snapshot.jobFile?.[key]);
    if (changedFile && data.progress === undefined) Object.assign(patch, {
      progress: null, elapsed: null, remaining: null, filePosition: null, progressReceivedAt: null, remainingOrigin: null, remainingReceivedAt: null,
    });
    if (data.progress !== undefined) Object.assign(patch, {
      progress: progressPercent(data.progress?.completion),
      progressReceivedAt: progressPercent(data.progress?.completion) !== null ? clock() : null,
      elapsed: nonnegative(data.progress?.printTime), remaining: nonnegative(data.progress?.printTimeLeft),
      filePosition: nonnegativeInteger(data.progress?.filepos),
      remainingOrigin: ESTIMATE_ORIGINS.has(data.progress?.printTimeLeftOrigin) ? data.progress.printTimeLeftOrigin : null,
      remainingReceivedAt: nonnegative(data.progress?.printTimeLeft) !== null ? clock() : null,
    });
    publish(patch);
    // OctoPrint 1.11.8 additional_state_data hooks are nested under plugins.
    // Reading this shared payload is passive and does not poll firmware.
    if (data.plugins && Object.hasOwn(data.plugins, 'mane_slice')) {
      ingestPluginMessage(data.plugins.mane_slice);
    }
    refreshFreshness();
  }

  function permissionChanged() {
    if (disposed) return;
    const identity = permissionsFrom(viewModels);
    const changed = snapshot.authenticated !== identity.authenticated ||
      snapshot.accountId !== identity.accountId ||
      Object.keys(PERMISSIONS).some(key => snapshot.permissions[key] !== identity.permissions[key]);
    if (changed) invalidate();
    const patch = {...identity, ...profileFrom(viewModels, softwareInputLimit), ...(changed ? {busy: {}, filesLoading: false} : {})};
    const loggedOut = snapshot.authenticated && !identity.authenticated;
    const switchedAccount = snapshot.accountId !== null && snapshot.accountId !== identity.accountId;
    if (loggedOut || switchedAccount) Object.assign(patch, {
      stale: true, fan: null, speed: null, flow: null, fanSupported: false, lastCommand: null, activity: [],
      fanHistory: [],
      targetRequests: {nozzle: [], bed: []}, files: [],
    });
    if (!identity.permissions.status || loggedOut || switchedAccount) Object.assign(patch, {
      stale: true, mode: snapshot.mode === 'offline' ? 'offline' : 'loading', lastReceived: null,
      progress: null, elapsed: null, remaining: null, jobFile: null, selectedId: null,
      filePosition: null, progressReceivedAt: null, remainingOrigin: null, remainingReceivedAt: null,
      nozzle: emptyHeater(), bed: emptyHeater(), projectedZ: null,
      fan: null, speed: null, flow: null, fanSupported: false, firmware: null,
      fanHistory: [],
      stateText: null, errorText: null, lastCommand: null, activity: [],
      targetRequests: {nozzle: [], bed: []},
    });
    if (!identity.permissions.status || loggedOut || switchedAccount) {
      currentJobObservation = null;
      fanSourceInterrupted = false;
    }
    else if (!identity.permissions.filesList && snapshot.permissions.filesList) {
      // Remove borrowed file-list/native-filedata analysis immediately when its
      // permission is revoked. STATUS-authorized job observations remain.
      patch.jobFile = currentJobObservation;
      patch.selectedId = currentJobObservation?.id || null;
    }
    if (!identity.permissions.filesList || !identity.authenticated) {
      Object.assign(patch, {files: [], filesLoading: false, filesError: null});
    }
    publish(patch);
  }

  function ingestPluginMessage(data) {
    if (disposed || !data || typeof data !== 'object') return;
    const identity = permissionsFrom(viewModels);
    if (identity.authenticated !== snapshot.authenticated || identity.accountId !== snapshot.accountId) {
      // A late direct plugin callback must not transplant the previous
      // account's observations into the next account's empty store.
      permissionChanged();
      return;
    }
    if (Object.keys(PERMISSIONS).some(key => snapshot.permissions[key] !== identity.permissions[key])) permissionChanged();
    if (!snapshot.authenticated || !snapshot.permissions.status || !snapshot.serverOnline || snapshot.stale) return;
    const values = {};
    for (const key of ['fan', 'speed', 'flow']) {
      values[key] = nonnegative(data[key]);
    }
    if (isNumber(values.fan) && values.fan > 100) values.fan = null;
    const firmware = text(data.firmware);
    const fanSupported = data.fanSupported === true && typeof firmware === 'string' && /^Marlin\b/i.test(firmware);
    const changedFirmware = firmware !== snapshot.firmware;
    const time = clock();
    // Unsupported/reset firmware clears the interpreted primary-fan source.
    // With supported firmware, an unknown duty creates a real receipt gap
    // rather than inventing zero or extending the previous known duty.
    const fanHistory = fanSupported ? fanHistoryFrom(
      snapshot.fanHistory, time, values.fan, changedFirmware || fanSourceInterrupted,
    ) : [];
    if (!fanSupported) values.fan = null;
    fanSourceInterrupted = false;
    publish({
      ...values, firmware, fanSupported, fanHistory,
    });
  }

  function recordTargetRequests(targets) {
    const time = clock();
    if (!Number.isFinite(time) || time < 0) return;
    const markers = {...snapshot.targetRequests};
    for (const [heater, target] of Object.entries(targets)) {
      if (!['nozzle', 'bed'].includes(heater) || !Number.isFinite(target)) continue;
      markers[heater] = [...markers[heater].filter(marker => marker.time >= time - HISTORY_WINDOW_MS), {time, target}].slice(-200);
    }
    publish({targetRequests: markers});
  }

  function request(key, action, invoke, delegated = false, describeResult = null, onAccepted = null) {
    if (pending.has(key)) return denied(action, 'A request for this control is already pending.');
    const generation = epoch;
    const item = {mode: snapshot.mode, delegated, timeout: null};
    pending.set(key, item);
    publish({busy: {...snapshot.busy, [key]: true}});
    let response;
    try { response = invoke(); }
    catch {
      pending.delete(key);
      const busy = {...snapshot.busy}; delete busy[key]; publish({busy});
      receipt('failed', 'Request could not be sent. Check OctoPrint before trying again.', action.type);
      return Promise.resolve({ok: false, reason: 'request-failed'});
    }
    if (delegated) {
      item.timeout = schedule(() => {
        if (disposed || generation !== epoch || pending.get(key) !== item) return;
        pending.delete(key);
        const busy = {...snapshot.busy}; delete busy[key]; publish({busy});
        receipt('unconfirmed', 'No state change confirmed this request. Check OctoPrint before trying again.', action.type);
      }, 30000);
      item.timeout?.unref?.();
      receipt('delegated', 'Handed to OctoPrint; awaiting confirmation and server state.', action.type);
      return Promise.resolve({ok: true, delegated: true});
    }
    if (!response || typeof response.then !== 'function') {
      pending.delete(key);
      const busy = {...snapshot.busy}; delete busy[key]; publish({busy});
      receipt('unconfirmed', 'No transport result is available. Check OctoPrint before trying again.', action.type);
      return Promise.resolve({ok: false, reason: 'transport-unknown'});
    }
    return Promise.resolve(response).then(
      data => {
        if (disposed || generation !== epoch || pending.get(key) !== item) return {ok: false, reason: 'session-changed'};
        pending.delete(key);
        const busy = {...snapshot.busy}; delete busy[key]; publish({busy});
        if (describeResult) {
          const {status, message, ...result} = describeResult(data);
          onAccepted?.(result);
          receipt(status, message, action.type);
          return result;
        }
        onAccepted?.(data);
        receipt('accepted', 'Demo action accepted; waiting for a generated update.', action.type);
        return {ok: true, data};
      },
      () => {
        if (disposed || generation !== epoch || pending.get(key) !== item) return {ok: false, reason: 'session-changed'};
        pending.delete(key);
        const busy = {...snapshot.busy}; delete busy[key]; publish({busy});
        receipt('failed', 'Request failed or its outcome is unknown. Check OctoPrint before trying again.', action.type);
        return {ok: false, reason: 'request-failed'};
      },
    );
  }

  function dispatch(action = {}) {
    if (disposed) return Promise.resolve({ok: false, reason: 'disposed'});
    const core = viewModels.printerState || viewModels.printerStateViewModel;
    if (action.type === 'SET_CONTROL') {
      if (!snapshot.canAdjust) return denied(action, 'Live printer control is unavailable or not permitted.');
      const {control, value} = action;
      if (!isNumber(value)) return denied(action, 'Enter a finite numeric value.');
      let invoke;
      if (control === 'nozzle' || control === 'bed') {
        if (pending.has('preheat')) return denied(action, 'A preheat request is already pending.');
        const limit = control === 'nozzle' ? snapshot.profile.toolLimit : snapshot.profile.bedLimit;
        if (!Number.isInteger(value) || value < 0 || (value > 0 && (limit === null || value > limit))) {
          return denied(action, limit === null ? 'A temperature ceiling is not configured. Use Classic OctoPrint to review it.' : 'Target exceeds the configured software ceiling.');
        }
        if (control === 'bed' && snapshot.profile.hasBed !== true) return denied(action, 'A heated bed has not been confirmed by the current profile.');
        if (control === 'nozzle' && !(snapshot.profile.toolCount >= 1)) return denied(action, 'Tool 0 has not been confirmed by the current profile.');
        invoke = control === 'nozzle' ? () => client.printer.setToolTargetTemperatures({tool0: value}) : () => client.printer.setBedTargetTemperature(value);
      } else if (control === 'fan') {
        if (!snapshot.fanSupported) return denied(action, 'Fan commands require an observed Marlin firmware report.');
        if (!Number.isInteger(value) || value < 0 || value > 100) return denied(action, 'Fan percentage must be an integer from 0 to 100.');
        invoke = () => client.control.sendGcode([value === 0 ? 'M107' : `M106 S${Math.round(value * 255 / 100)}`]);
      } else if (control === 'speed' || control === 'flow') {
        // These are the dashboard's software input ranges, not calibrated limits.
        const [minimum, maximum] = control === 'speed' ? [50, 200] : [75, 125];
        if (!Number.isInteger(value) || value < minimum || value > maximum) return denied(action, `Enter a whole percentage from ${minimum} to ${maximum}.`);
        invoke = control === 'speed' ? () => client.printer.setFeedrate(value) : () => client.printer.setFlowrate(value);
      } else return denied(action, 'Unknown control.');
      return request(`control:${control}`, action, invoke, false, null,
        ['nozzle', 'bed'].includes(control) ? () => recordTargetRequests({[control]: value}) : null);
    }
    if (action.type === 'PREHEAT') {
      // Both native printer target endpoints require CONTROL, not PRINT or a
      // separate temperature permission. This dashboard limits presets to idle.
      if (!snapshot.canMove) return denied(action, 'Preheat requires an idle printer and live control permission.');
      if (pending.has('control:nozzle') || pending.has('control:bed')) return denied(action, 'A temperature request is already pending.');
      const configuration = profileFrom(viewModels, softwareInputLimit);
      if (!(configuration.profile.toolCount >= 1) || configuration.profile.hasBed !== true) return denied(action, 'Preheat requires a confirmed Tool 0 and heated bed in the current profile.');
      // Resolve targets from the current native settings at the final click,
      // ignoring any targets supplied by a caller or a prior rendered snapshot.
      const profile = configuration.preheatProfiles.find(entry => entry.name === action.name);
      if (!profile) return denied(action, 'Choose a valid saved preheat profile within the configured software ceiling.');
      if (typeof client?.printer?.setToolTargetTemperatures !== 'function' || typeof client?.printer?.setBedTargetTemperature !== 'function') return denied(action, 'Native OctoPrint temperature requests are unavailable.');
      return request('preheat', action, () => Promise.allSettled([
        temperatureRequest(() => client.printer.setToolTargetTemperatures({tool0: profile.extruder})),
        temperatureRequest(() => client.printer.setBedTargetTemperature(profile.bed)),
      ]), false, preheatResult, result => {
        const accepted = {};
        if (result.results?.nozzle === 'accepted') accepted.nozzle = profile.extruder;
        if (result.results?.bed === 'accepted') accepted.bed = profile.bed;
        if (Object.keys(accepted).length) recordTargetRequests(accepted);
      });
    }
    if (['START', 'PAUSE', 'RESUME', 'CANCEL'].includes(action.type)) {
      if (!liveFor('print')) return denied(action, 'Live job control is unavailable or not permitted.');
      if (action.type === 'START') {
        if (snapshot.mode !== 'idle' || !snapshot.jobFile || typeof core?.print !== 'function' || !nativePrintReady(core.enablePrint)) return denied(action, 'OctoPrint is not ready to start the selected file.');
        return request('job', action, () => core.print(), true);
      }
      if (action.type === 'CANCEL') {
        if (!['printing', 'paused'].includes(snapshot.mode) || typeof core?.cancel !== 'function' || !nativeFlag(core.enableCancel)) return denied(action, 'OctoPrint cannot cancel this job in its current state.');
        return request('job', action, () => core.cancel(), true);
      }
      if (action.type === 'PAUSE' && snapshot.mode === 'printing' && nativeFlag(core?.enablePause)) return request('job', action, () => client.job.pause());
      if (action.type === 'RESUME' && snapshot.mode === 'paused' && nativeFlag(core?.enablePause)) return request('job', action, () => client.job.resume());
      return denied(action, 'This job action is unavailable in the current state.');
    }
    if (['JOG', 'HOME', 'EXTRUDE', 'HOME_CENTER', 'CENTER'].includes(action.type)) {
      if (!snapshot.canMove) return denied(action, 'Manual movement is available only while the printer is idle.');
      if (action.type === 'JOG') {
        // The native 1.11.8 UI includes a 100 mm preset. This is an input range,
        // not a claim about available travel from an unknown current position.
        if (!['x', 'y', 'z'].includes(action.axis) || !isNumber(action.distance) || action.distance === 0 || Math.abs(action.distance) > 100) return denied(action, 'Choose a valid axis and a step no larger than 100 mm.');
        const distance = snapshot.profile.axesInverted?.[action.axis] ? -action.distance : action.distance;
        return request('motion', action, () => client.printer.jog({[action.axis]: distance, absolute: false}));
      }
      if (action.type === 'HOME') {
        const axes = action.axes || ['x', 'y', 'z'];
        if (!Array.isArray(axes) || !axes.length || axes.some(axis => !['x', 'y', 'z'].includes(axis))) return denied(action, 'Choose valid axes to home.');
        return request('motion', action, () => client.printer.home([...new Set(axes)]));
      }
      if (action.type === 'HOME_CENTER' || action.type === 'CENTER') {
        if (action.confirmed !== true) return denied(action, 'Confirm the centering move and required printer readiness before sending it.');
        // Re-read the current profile and command source at the final click.
        // A previously displayed capability cannot authorize a changed recipe.
        const recipe = configuredCenteringFrom(viewModels);
        if (!recipe) return denied(action, 'The current profile and configured centering command do not match the inspected source.');
        const commands = action.type === 'HOME_CENTER' ? [...recipe.commands] : recipe.commands.filter(command => command !== 'G28');
        return request('motion', action, () => client.control.sendGcode(commands));
      }
      if (!isNumber(action.amount) || action.amount === 0 || Math.abs(action.amount) > 10) return denied(action, 'Enter an extrusion distance no larger than 10 mm.');
      return request('motion', action, () => client.printer.extrude(action.amount));
    }
    if (action.type === 'SELECT_FILE') {
      if (!liveFor('filesSelect') || snapshot.mode !== 'idle') return denied(action, 'File selection requires an idle printer and file selection permission.');
      const file = snapshot.files.find(entry => entry.id === action.id);
      if (!file || file.origin !== 'local') return denied(action, 'Choose a local file from the current OctoPrint list.');
      return request('file:select', action, () => client.files.select('local', file.path, false));
    }
    if (action.type === 'UPLOAD') {
      if (!snapshot.serverOnline || !snapshot.authenticated || !snapshot.permissions.filesUpload || snapshot.stale) return denied(action, 'Upload is unavailable or not permitted.');
      if (!action.file || typeof action.file.name !== 'string' || !nonnegative(action.file.size) || !/\.(?:gcode|gco|gc)$/i.test(action.file.name)) return denied(action, 'Choose a non-empty G-code file.');
      return request('file:upload', action, () => client.files.upload('local', action.file, {select: false, print: false, noOverwrite: true}));
    }
    return denied(action, 'Unknown action.');
  }

  async function refreshFiles() {
    if (disposed || !snapshot.serverOnline || !snapshot.authenticated || !snapshot.permissions.filesList) return {ok: false, reason: 'permission'};
    if (snapshot.filesLoading) return {ok: false, reason: 'pending'};
    const generation = epoch;
    publish({filesLoading: true, filesError: null});
    try {
      const data = await client.files.listForLocation('local', true);
      if (disposed || generation !== epoch || !snapshot.permissions.filesList) return {ok: false, reason: 'session-changed'};
      publish({files: normalizeFiles(data?.files), filesLoading: false});
      return {ok: true};
    } catch {
      if (disposed || generation !== epoch) return {ok: false, reason: 'session-changed'};
      publish({filesLoading: false, filesError: 'The file list could not be loaded. Use Classic OctoPrint to check access.'});
      return {ok: false, reason: 'request-failed'};
    }
  }

  const adapter = {
    getSnapshot: () => snapshot,
    subscribe(listener) { if (disposed) return () => {}; listeners.add(listener); return () => listeners.delete(listener); },
    ingestCurrent: data => ingest(data, false), ingestHistory: data => ingest(data, true),
    ingestPluginMessage, permissionChanged, refreshFiles, dispatch,
    serverConnected() {
      if (disposed) return;
      // Inspect the prior account before a new SockJS session replaces identity.
      permissionChanged();
      invalidate();
      fanSourceInterrupted = false;
      publish({serverOnline: true, mode: 'loading', stale: true, busy: {}, filesLoading: false, fan: null, fanSupported: false, firmware: null, fanHistory: [], filePosition: null, progressReceivedAt: null, remainingOrigin: null, remainingReceivedAt: null, targetRequests: {nozzle: [], bed: []}, ...permissionsFrom(viewModels), ...profileFrom(viewModels, softwareInputLimit)});
    },
    serverDisconnected() {
      if (disposed) return;
      if (timer !== null) unschedule(timer);
      timer = null;
      invalidate();
      fanSourceInterrupted = true;
      publish({serverOnline: false, mode: 'offline', stale: true, busy: {}, filesLoading: false, fanSupported: false});
    },
    dispose() {
      if (timer !== null) unschedule(timer);
      timer = null;
      invalidate();
      disposed = true;
      listeners.clear();
    },
  };
  permissionChanged();
  return adapter;
}
