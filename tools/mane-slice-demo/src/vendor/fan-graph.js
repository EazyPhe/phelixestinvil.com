// SPDX-License-Identifier: AGPL-3.0-or-later
// Dashboard receipt observations of the primary fan's last sent duty. These
// are neither measured RPM nor acknowledgements of physical fan operation.
export function fanSeries(observations = []) {
  const readings = new Map();
  for (const observation of Array.isArray(observations) ? observations : []) {
    if (!Number.isFinite(observation?.time) || observation.time < 0) continue;
    const duty = observation.duty;
    readings.set(observation.time, Number.isFinite(duty) && duty >= 0 && duty <= 100 ? duty : null);
  }
  const points = [...readings.entries()].sort(([left], [right]) => left - right)
    .map(([x, y]) => ({x, y}));
  return {points, latestTime: points.at(-1)?.x ?? null};
}

export function fanCoverage(observations = [], range = null) {
  const points = fanSeries(observations).points.filter(point => !range || point.x >= range.min && point.x <= range.max);
  const known = points.filter(point => point.y !== null);
  return {
    observationCount: known.length,
    spanMs: known.length > 1 ? known.at(-1).x - known[0].x : 0,
    oldestTime: known[0]?.x ?? null,
    latestTime: known.at(-1)?.x ?? null
  };
}
