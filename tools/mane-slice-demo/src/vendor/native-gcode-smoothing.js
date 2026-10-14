// SPDX-License-Identifier: AGPL-3.0-or-later
// OctoPrint 1.11.8 gcodeviewer.js:_renderPercentage is a display-only callback:
// native reader lookup -> renderer.render -> updateLayerInfo -> native sliders.
// Keep that callback and its ordering. Native render accepts integer command
// prefixes, so intermediate steps cannot clip a fraction of an extrusion line.
const read = value => typeof value === 'function' ? value() : value;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const compare = (left, right) => left.layer - right.layer || left.command - right.command;
const sameBinding = (left, right) => Boolean(left && right && left.key === right.key && left.renderer === right.renderer && left.reader === right.reader && left.model === right.model);
export const NATIVE_GCODE_EASING_MS = 350;
export const NATIVE_GCODE_FRAME_MS = 1000 / 30;

export function createNativeGcodeSmoothing({viewer, getSnapshot, getGcode, isAuthorized, isVisible,
  isPlaying = () => false, onRender = () => {},
  requestFrame = callback => globalThis.requestAnimationFrame(callback),
  cancelFrame = id => globalThis.cancelAnimationFrame(id), now = () => globalThis.performance.now(),
  reducedMotion = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(prefers-reduced-motion: reduce)') : null}) {
  if (typeof viewer?._renderPercentage !== 'function' || typeof getGcode !== 'function') return null;
  const original = viewer._renderPercentage;
  let disposed = false, drawing = false, frame = null, shown = null, target = null, animation = null, lastDraw = -Infinity;
  const stop = () => {if (frame !== null) cancelFrame(frame); frame = null; animation = null;};
  const clear = () => {stop(); shown = null; target = null;};
  function inspect() {
    try {
      if (disposed || !isAuthorized()) return null;
      const state = getSnapshot(), file = state?.jobFile, gcode = getGcode(), renderer = gcode?.renderer, reader = gcode?.gCodeReader;
      if (viewer.enabled !== true || viewer.status !== 'idle' || read(viewer.waitForApproval) === true || read(viewer.layerSelectionEnabled) !== true ||
          !file || viewer.loadedFilepath !== file.path || (viewer.loadedFileDate ?? null) !== (file.date ?? null) || (viewer.loadedFileSize ?? null) !== (file.size ?? null) ||
          typeof renderer?.debugGetModel !== 'function' || typeof renderer.getModelNumLayers !== 'function' || typeof renderer.getLayer !== 'function' ||
          typeof reader?.getCmdIndexForPercentage !== 'function') return null;
      const model = renderer.debugGetModel(), count = renderer.getModelNumLayers();
      if (!Array.isArray(model) || !Number.isInteger(count) || count < 1 || model.length !== count || viewer.maxLayer !== count - 1) return null;
      return {state, key: JSON.stringify([state.accountId ?? null, file.origin, file.path, file.date ?? null, file.size ?? null]), renderer, reader, model, count};
    } catch {return null;}
  }
  function locate(binding, percentage) {
    try {
      if (!finite(percentage) || percentage < 0 || percentage > 100) return null;
      const value = binding.reader.getCmdIndexForPercentage(percentage), command = value?.cmd ?? value?.command;
      if (!Number.isInteger(value?.layer) || value.layer < 0 || value.layer >= binding.count || !Number.isInteger(command) || command < 0) return null;
      const layer = binding.renderer.getLayer(value.layer);
      // Native binary search may round to its first command before that command
      // has been reported. Do not call the native renderer for such a cursor.
      if (!Array.isArray(layer) || command >= layer.length || !finite(layer[command]?.percentage) || layer[command].percentage > percentage || layer[command].percentage < 0) return null;
      return {layer: value.layer, command};
    } catch {return null;}
  }
  const canAnimate = binding => binding?.state.mode === 'printing' && isVisible() && !isPlaying() && read(viewer.renderer_syncProgress) === true && viewer._renderPercentage === wrapped;
  function draw(record, percentage, cursor) {
    const binding = inspect();
    if (!sameBinding(binding, record.binding) || !isVisible() || isPlaying() || read(viewer.renderer_syncProgress) !== true) {stop(); return false;}
    drawing = true;
    try {
      original.apply(record.context, [percentage, ...record.args.slice(1)]);
      shown = {...record, percentage, cursor};
      lastDraw = now();
      onRender();
    } finally {drawing = false;}
    return true;
  }
  function schedule() {if (frame === null && animation && !disposed) frame = requestFrame(tick);}
  function tick() {
    frame = null;
    if (!animation || !target || disposed) return;
    const binding = inspect();
    if (!sameBinding(binding, target.binding)) {clear(); return;}
    if (!canAnimate(binding)) {stop(); return;}
    const timestamp = now();
    if (timestamp - lastDraw + .001 < NATIVE_GCODE_FRAME_MS) {schedule(); return;}
    const elapsed = Math.max(0, timestamp - animation.started), fraction = reducedMotion?.matches ? 1 : Math.min(1, elapsed / NATIVE_GCODE_EASING_MS);
    const percentage = animation.from + (target.percentage - animation.from) * fraction;
    const cursor = locate(binding, percentage);
    if (cursor && compare(cursor, target.cursor) <= 0 && (!shown || compare(cursor, shown.cursor) >= 0)) {
      if (!shown || compare(cursor, shown.cursor) !== 0 || fraction === 1) {
        if (!draw(target, percentage, cursor)) return;
        lastDraw = timestamp;
      }
    }
    if (fraction === 1) {animation = null; return;}
    schedule();
  }
  function start(binding) {
    stop();
    if (!target || !sameBinding(binding, target.binding) || !canAnimate(binding)) return;
    if (!shown || !sameBinding(shown.binding, target.binding) || target.percentage <= shown.percentage || compare(target.cursor, shown.cursor) <= 0 || reducedMotion?.matches) {
      draw(target, target.percentage, target.cursor); return;
    }
    animation = {from: shown.percentage, started: now()};
    schedule();
  }
  function wrapped(...args) {
    if (disposed) return original.apply(this, args);
    const binding = inspect();
    if (!binding) {clear(); return;}
    if (viewer._renderPercentage !== wrapped) {clear(); return original.apply(this, args);}
    // Manual native inspection disables sync. Its sliders and playback call
    // renderer.render directly and retain their immediate native behavior.
    if (read(viewer.renderer_syncProgress) !== true || isPlaying()) {clear(); return;}
    const percentage = args[0], cursor = locate(binding, percentage);
    if (!cursor) {stop(); return;}
    const unchangedTarget = sameBinding(target?.binding, binding) && target.percentage === percentage && compare(target.cursor, cursor) === 0;
    const record = {binding, percentage, cursor, context: this, args};
    if (!sameBinding(shown?.binding, binding)) {stop(); shown = null;}
    target = record;
    if (!isVisible()) {stop(); return;}
    if (binding.state.mode === 'paused') {
      stop(); if (!shown) draw(record, percentage, cursor); return;
    }
    if (binding.state.mode !== 'printing') {
      // PrintDone invokes this exact native callback with 100 independently of
      // adapter callback order. Use its validated native cursor immediately.
      stop(); draw(record, percentage, cursor); return;
    }
    if (shown && sameBinding(shown.binding, binding) && compare(cursor, shown.cursor) === 0) {stop(); shown = record; return;}
    if (animation && unchangedTarget) return;
    start(binding);
  }
  try {viewer._renderPercentage = wrapped;} catch {return null;}
  if (viewer._renderPercentage !== wrapped) return null;
  const update = () => {
    if (drawing) return; // Native KO/UI callbacks can synchronously publish during the original draw.
    const binding = inspect();
    if (!binding || target && !sameBinding(binding, target.binding)) {clear(); return;}
    // Native PrintDone can precede Mane Slice's state packet. If its validated
    // 100% callback is still pending when the same fresh job becomes idle,
    // preserve that confirmed completion instead of freezing mid-transition.
    // Idle state by itself never manufactures a completion target.
    if (binding.state.mode === 'idle' && target?.percentage === 100 && isVisible() && !isPlaying() &&
        read(viewer.renderer_syncProgress) === true && viewer._renderPercentage === wrapped) {
      stop(); if (shown?.percentage !== 100) draw(target, 100, target.cursor); return;
    }
    if (!canAnimate(binding)) {stop(); return;}
    if (target && (!shown || target.percentage !== shown.percentage) && (!animation || reducedMotion?.matches)) start(binding);
  };
  const motionChanged = () => {if (reducedMotion?.matches) update();};
  reducedMotion?.addEventListener?.('change', motionChanged);
  return {
    update,
    interaction: clear,
    dispose() {
      if (disposed) return;
      disposed = true; clear(); reducedMotion?.removeEventListener?.('change', motionChanged);
      if (viewer._renderPercentage === wrapped) viewer._renderPercentage = original;
    },
  };
}
