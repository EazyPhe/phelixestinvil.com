// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-only adapter for OctoPrint 1.11.8's native viewer/renderer.js and reader.js.
// Parsing, download approval and the selected file remain owned by OctoPrint.
import {canViewGcode} from './native-gcode-panel.js';

const read = value => typeof value === 'function' ? value() : value;
const fileKey = state => JSON.stringify([state.accountId ?? null, state.jobFile.origin,
  state.jobFile.path, state.jobFile.date ?? null, state.jobFile.size ?? null]);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const PREFIX_LIMITS = Object.freeze({layers: 16, commands: 2048, compressedBytes: 65536});
export class ToolpathSourceError extends Error {
  constructor(message = 'The selected native toolpath changed. Reload the preview.') {
    super(message); this.name = 'ToolpathSourceError'; this.code = 'source-changed';
  }
}

export function createNativeToolpathSource({getSnapshot, getViewer, getGcode}) {
  let cached = null, epoch = 0, observer = null, disposed = false;
  let captured = new Map(), evidence = new WeakMap(), captureKey = null;
  const clearCapture = () => {captured.clear(); evidence = new WeakMap(); captureKey = null;};
  function authorizedKey() {
    try {const state = getSnapshot(); return canViewGcode(state) ? fileKey(state) : null;} catch {return null;}
  }
  function observeLayers(message) {
    const key = authorizedKey();
    if (key === null) {clearCapture(); return;}
    if (key !== captureKey) {clearCapture(); captureKey = key;}
    if (!Array.isArray(message?.layers) || !Array.isArray(message?.model)) return;
    for (const index of message.layers) {
      // Only retain references to the bounded leading prefix until native
      // analysis identifies which initial travel-only layers were removed.
      if (Number.isInteger(index) && index >= 0 && index < PREFIX_LIMITS.layers && message.model[index] && typeof message.model[index] === 'object')
        captured.set(index,message.model[index]);
    }
  }
  function observeAnalysis(message) {
    try {
      if (captureKey === null || captureKey !== authorizedKey() || !Array.isArray(message?.emptyLayers) ||
          !Number.isInteger(message.layerTotal) || message.layerTotal < 1) return;
      let endpoint = null, percentage = -Infinity, commands = 0;
      for (let index = 0; index < Math.min(message.layerTotal,PREFIX_LIMITS.layers); index++) {
        const data = captured.get(index);
        if (!data) return; // A missing/unobserved layer is not position evidence.
        if (message.emptyLayers[index] !== true) {
          if (endpoint !== null && finite(percentage))
            evidence.set(data,Object.freeze({key: captureKey,position: Object.freeze({z: endpoint,percentage})}));
          return;
        }
        let layer = data;
        if (data instanceof Uint8Array) {
          // Use OctoPrint's already-loaded native pako contract. No dependency,
          // second parser, download, setting change or source-array mutation.
          if (data.byteLength > PREFIX_LIMITS.compressedBytes || typeof globalThis.pako?.inflate !== 'function') return;
          layer = JSON.parse(globalThis.pako.inflate(data,{to: 'string'}));
        }
        if (!Array.isArray(layer) || commands + layer.length > PREFIX_LIMITS.commands) return;
        for (const command of layer) {
          commands++;
          if (!command || command.extrude === true || !finite(command.percentage) || command.percentage <= percentage ||
              command.percentage < 0 || command.percentage > 100) return;
          percentage = command.percentage;
          endpoint = command.z !== undefined ? finite(command.z) ? command.z : null : finite(command.prevZ) ? command.prevZ : null;
        }
      }
    } catch { /* Missing/incompatible native evidence leaves a truthful fallback. */ }
    finally {captured.clear();}
  }
  function observeReader() {
    if (disposed) return;
    let reader;
    try {reader = getGcode()?.gCodeReader;} catch {return;}
    if (observer?.reader === reader) return;
    observer?.restore(); observer = null; clearCapture();
    if (!reader || ['clear','processLayersFromWorker','processAnalyzeModelDone'].some(name => typeof reader[name] !== 'function')) return;
    const originals = {}, wrappers = {};
    try {
      for (const name of ['clear','processLayersFromWorker','processAnalyzeModelDone']) {
        originals[name] = reader[name];
        wrappers[name] = function(...args) {
          const result = originals[name].apply(this,args);
          if (!disposed && observer?.reader === reader) {
            if (name === 'clear') {cached = null; clearCapture();}
            else {
              try {if (name === 'processLayersFromWorker') observeLayers(args[0]); else observeAnalysis(args[0]);}
              catch {clearCapture();}
            }
          }
          return result;
        };
        reader[name] = wrappers[name];
      }
    } catch {for (const name of Object.keys(wrappers)) if (reader[name] === wrappers[name]) reader[name] = originals[name]; return;}
    observer = {reader,restore() {for (const name of Object.keys(wrappers)) if (reader[name] === wrappers[name]) reader[name] = originals[name];}};
  }
  // Viewmodel construction occurs before history loading. Observe native public
  // callbacks passively so empty-layer cleanup cannot discard the first Z proof.
  observeReader();
  function inspect() {
    try {
      observeReader();
      const state = getSnapshot(), viewer = getViewer(), gcode = getGcode();
      if (!canViewGcode(state)) {clearCapture(); return null;}
      if (viewer?.enabled !== true || viewer.status !== 'idle' ||
          read(viewer.layerSelectionEnabled) !== true || read(viewer.waitForApproval) === true) return null;
      const file = state.jobFile, renderer = gcode?.renderer, reader = gcode?.gCodeReader;
      if (viewer.loadedFilepath !== file.path || (viewer.loadedFileDate ?? null) !== (file.date ?? null) ||
          (viewer.loadedFileSize ?? null) !== (file.size ?? null) ||
          typeof renderer?.getLayer !== 'function' || typeof renderer.getModelNumLayers !== 'function' ||
          typeof renderer.debugGetModel !== 'function' || typeof reader?.getCmdIndexForPercentage !== 'function') return null;
      // Model identity is observed only; debugGetModel is never used to extract or mutate geometry.
      // This changes on reparsing/reloading even when path/date/size are identical.
      const model = renderer.debugGetModel(), layerCount = renderer.getModelNumLayers();
      if (!Array.isArray(model) || !Number.isInteger(layerCount) || layerCount < 1 ||
          model.length !== layerCount || viewer.maxLayer !== layerCount - 1) return null;
      const key = fileKey(state), prefix = evidence.get(model[0]);
      return {key, viewer, renderer, reader, model, layerCount,prefix: prefix?.key === key ? prefix : null};
    } catch { return null; }
  }
  const same = (a, b) => Boolean(a && b && a.key === b.key && a.viewer === b.viewer &&
    a.renderer === b.renderer && a.reader === b.reader && a.model === b.model && a.layerCount === b.layerCount && a.prefix === b.prefix);
  const getToolpathSource = function() {
    if (disposed) return null;
    const current = inspect();
    if (!current) { cached = null; return null; }
    if (same(cached?.binding, current)) return cached.source;
    const binding = current, identity = `native-toolpath:${++epoch}:${current.key}`;
    const isCurrent = () => {
      const valid = cached?.source === source && same(binding, inspect());
      if (!valid && cached?.source === source) cached = null;
      return valid;
    };
    const guard = () => { if (!isCurrent()) throw new ToolpathSourceError(); };
    const source = Object.freeze({
      identity, layerCount: binding.layerCount, initialPosition: binding.prefix?.position ?? null,
      isCurrent,
      getLayer(index) {
        guard();
        if (!Number.isInteger(index) || index < 0 || index >= binding.layerCount) throw new RangeError('Native layer index is unavailable.');
        const layer = binding.renderer.getLayer(index);
        guard();
        if (!Array.isArray(layer)) throw new ToolpathSourceError('The native viewer did not provide this layer.');
        return layer;
      },
      locateProgress(completion) {
        guard();
        if (!Number.isFinite(completion) || completion < 0 || completion > 100) return null;
        const cursor = binding.reader.getCmdIndexForPercentage(completion);
        guard();
        const command = cursor?.cmd ?? cursor?.command;
        if (!Number.isInteger(cursor?.layer) || cursor.layer < 0 || cursor.layer >= binding.layerCount ||
            !Number.isInteger(command) || command < 0) return null;
        const layer = binding.renderer.getLayer(cursor.layer);
        guard();
        if (!Array.isArray(layer) || command >= layer.length) return null;
        // The native binary search may return the next command when the file
        // percentage lies before its first command. Never reveal that command early.
        if (!Number.isFinite(layer[command]?.percentage) || layer[command].percentage > completion) return null;
        return {layer: cursor.layer, command};
      },
    });
    cached = {binding, source}; return source;
  };
  // The bridge owner clears this cache on dashboard teardown/account changes.
  // Dropping the cache also invalidates outstanding conversion sources.
  getToolpathSource.clear = ({preservePrefix = false} = {}) => {
    cached = null;
    // Classic navigation can retain only scalar evidence under weak native
    // layer keys. Every new read still checks file/account/permission identity;
    // native reload, logout, disconnect and ordinary clear discard it.
    if (preservePrefix === true && captureKey !== null && captureKey === authorizedKey()) captured.clear();
    else clearCapture();
  };
  getToolpathSource.invalidate = getToolpathSource.clear;
  getToolpathSource.dispose = () => {disposed = true; getToolpathSource.clear(); observer?.restore(); observer = null;};
  return getToolpathSource;
}
