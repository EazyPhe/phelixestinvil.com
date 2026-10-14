// SPDX-License-Identifier: AGPL-3.0-or-later
// Graph drawing never requests telemetry or manufactures temperature samples.
// Real OctoPrint samples keep their timestamps and nullable measured values.
export const TEMPERATURE_WINDOW_MS = 15 * 60 * 1000;
export const TEMPERATURE_RANGES_MINUTES = Object.freeze([1, 5, 15, 60]);
export const TEMPERATURE_FRAME_RATE = 30;
export const GRAPH_CLOCK_DRIFT_MS = 30 * 1000;

export function temperatureDuration(durationMs = TEMPERATURE_WINDOW_MS) {
  return TEMPERATURE_RANGES_MINUTES.some(minutes => minutes * 60 * 1000 === durationMs)
    ? durationMs : TEMPERATURE_WINDOW_MS;
}

// Coverage describes only real samples retained in the selected range. It
// cannot imply that the server supplied a full hour of historical readings.
export function temperatureCoverage(samples = [], durationMs = TEMPERATURE_WINDOW_MS) {
  const times = temperatureSeries(samples).actual.map(point => point.x);
  const latestTime = times.at(-1) ?? null;
  const visible = latestTime === null ? [] : times.filter(time => time >= latestTime - temperatureDuration(durationMs));
  return {
    sampleCount:visible.length,
    spanMs:visible.length > 1 ? visible.at(-1) - visible[0] : 0,
    oldestTime:visible[0] ?? null,
    latestTime
  };
}

// These are accepted target-request receipts, supplied separately from the
// measured series. Never add them to the actual/target sensor datasets.
export function temperatureRequestMarkers(markers = [], range = null) {
  if (!Array.isArray(markers)) return [];
  return markers.filter(marker => Number.isFinite(marker?.time) && marker.time >= 0
    && Number.isFinite(marker.target) && marker.target >= 0
    && (!range || marker.time >= range.min && marker.time <= range.max))
    .map(marker => ({time:marker.time, target:marker.target}));
}

export function temperatureSeries(samples = []) {
  const readings = new Map();
  for (const sample of samples) {
    if (!Number.isFinite(sample?.time) || sample.time < 0) continue;
    readings.set(sample.time, {
      actual: Number.isFinite(sample.actual) ? sample.actual : null,
      target: Number.isFinite(sample.target) ? sample.target : null
    });
  }
  const points = [...readings.entries()].sort(([left], [right]) => left - right);
  return {
    actual: points.map(([x, reading]) => ({x, y: reading.actual})),
    target: points.map(([x, reading]) => ({x, y: reading.target})),
    latestTime: points.length ? points.at(-1)[0] : null
  };
}

// Capture wallTime and capturedFrameTime when telemetry arrives. Between
// packets, monotonic RAF time advances only the timeline, not the sample data.
// A materially different client clock falls back to the real native timestamp.
export function temperatureWindow({latestTime = null, wallTime, capturedFrameTime = 0, frameTime = capturedFrameTime, stale = false, anchorTime = null, durationMs = TEMPERATURE_WINDOW_MS}) {
  const hasReading = Number.isFinite(latestTime) && latestTime >= 0;
  const hasWallClock = Number.isFinite(wallTime) && wallTime >= 0;
  let anchor = hasWallClock ? wallTime : 0;
  if (hasReading) {
    anchor = stale || !hasWallClock || Math.abs(wallTime - latestTime) > GRAPH_CLOCK_DRIFT_MS
      ? latestTime
      : Math.max(wallTime, latestTime);
  }
  if (!stale && Number.isFinite(anchorTime) && anchorTime >= 0) anchor = anchorTime;
  const elapsed = stale || !Number.isFinite(frameTime) || !Number.isFinite(capturedFrameTime)
    ? 0
    : Math.max(0, frameTime - capturedFrameTime);
  const max = anchor + elapsed;
  return {min: max - temperatureDuration(durationMs), max};
}

// Refreshing the same packet, or receiving a slightly delayed packet, must
// not rewind a moving timeline. A stale transition or cleared source resets
// the anchor so that the next session can establish its own native clock.
export function temperatureSnapshot({latestTime = null, wallTime, frameTime, stale = false}, previous = null) {
  const snapshot = {latestTime, wallTime, capturedFrameTime:frameTime, stale:Boolean(stale)};
  let anchorTime = temperatureWindow(snapshot).max;
  const continuous = !snapshot.stale && previous?.stale === false
    && Number.isFinite(latestTime) && Number.isFinite(previous.latestTime)
    && latestTime >= previous.latestTime;
  if (continuous) anchorTime = Math.max(anchorTime, temperatureWindow({...previous, frameTime}).max);
  return {...snapshot, anchorTime};
}

// A capped render ticker, independent of React. Missed frames are dropped;
// resuming starts a fresh cadence rather than replaying background work.
export function createGraphFrameTicker({requestFrame, cancelFrame, onFrame, frameRate = TEMPERATURE_FRAME_RATE}) {
  if (!Number.isFinite(frameRate) || frameRate <= 0 || frameRate > TEMPERATURE_FRAME_RATE) {
    throw new RangeError('Graph frame rate must be greater than 0 and no more than 30.');
  }
  const interval = 1000 / frameRate;
  let active = false, disposed = false, pending = null, lastFrameTime = null;
  const render = frameTime => {
    if (!Number.isFinite(frameTime)) return false;
    // Ignore a regressing clock rather than rendering a backward jump.
    if (lastFrameTime !== null && frameTime - lastFrameTime < interval - 1e-7) return false;
    lastFrameTime = frameTime;
    onFrame(frameTime);
    return true;
  };
  const queue = () => {
    if (active && !disposed && pending === null) pending = requestFrame(tick);
  };
  const tick = frameTime => {
    pending = null;
    if (!active || disposed) return;
    render(frameTime);
    queue();
  };
  const pause = () => {
    active = false;
    if (pending !== null) cancelFrame(pending);
    pending = null;
    lastFrameTime = null;
  };
  return {
    setActive(value) {
      if (disposed || active === Boolean(value)) return;
      if (value) { active = true; queue(); }
      else pause();
    },
    redraw(frameTime) {
      if (disposed || !Number.isFinite(frameTime)) return false;
      // New samples join the ongoing cadence when visible. A paused graph
      // still draws its newest snapshot once without starting a frame loop.
      if (active) return render(frameTime);
      lastFrameTime = frameTime;
      onFrame(frameTime);
      return true;
    },
    dispose() { if (!disposed) { pause(); disposed = true; } }
  };
}
