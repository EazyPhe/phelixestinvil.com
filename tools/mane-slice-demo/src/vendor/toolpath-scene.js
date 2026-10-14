// SPDX-License-Identifier: AGPL-3.0-or-later
// Display-only nominal bed geometry. No printer settings are changed here.
const finite = value => typeof value === 'number' && Number.isFinite(value);
export function validateBedVolume(volume) {
  if (!volume || volume.customBox !== false || !['lowerleft', 'center'].includes(volume.origin) ||
    !['rectangular', 'circular'].includes(volume.formFactor) ||
    ![volume.width, volume.depth, volume.height].every(value => finite(value) && value > 0 && Math.fround(value) > 0 && Number.isFinite(Math.fround(value * 4))) ||
    volume.formFactor === 'circular' && volume.width !== volume.depth) return null;
  return {width: volume.width, depth: volume.depth, height: volume.height,
    origin: volume.origin, formFactor: volume.formFactor, customBox: false};
}
export function bedBounds(volume) {
  const bed = validateBedVolume(volume);
  if (!bed) return null;
  const x = bed.origin === 'center' ? -bed.width / 2 : 0, y = bed.origin === 'center' ? -bed.depth / 2 : 0;
  return {min: [x, y, 0], max: [x + bed.width, y + bed.depth, 0], center: [x + bed.width / 2, y + bed.depth / 2, 0]};
}
const stepFor = extent => {
  const raw = extent / 12, power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].find(value => value * power >= raw) * power;
};
export function buildBedScene(volume) {
  const bed = validateBedVolume(volume), bounds = bedBounds(bed);
  if (!bed || !bounds) return null;
  const data = [], parts = [], add = (from, to, color) => data.push(...from, ...color, ...to, ...color);
  const group = (name, work) => {const start = data.length / 7; work(); parts.push({name, start, count: data.length / 7 - start});};
  const [xmin, ymin] = bounds.min, [xmax, ymax] = bounds.max, [cx, cy] = bounds.center;
  const grid = [.30, .42, .49, .30], outline = [.48, .68, .76, .78], accent = [.18, .85, .95, .62];
  const spacing = stepFor(Math.max(bed.width, bed.depth)), radius = bed.width / 2;
  group('grid', () => {
    for (let index = Math.ceil(xmin / spacing); index * spacing < xmax; index++) {
      const x = index * spacing;
      if (x <= xmin) continue;
      const half = bed.formFactor === 'circular' ? Math.sqrt(Math.max(0, radius * radius - (x - cx) ** 2)) : bed.depth / 2;
      add([x, cy - half, 0], [x, cy + half, 0], grid);
    }
    for (let index = Math.ceil(ymin / spacing); index * spacing < ymax; index++) {
      const y = index * spacing;
      if (y <= ymin) continue;
      const half = bed.formFactor === 'circular' ? Math.sqrt(Math.max(0, radius * radius - (y - cy) ** 2)) : bed.width / 2;
      add([cx - half, y, 0], [cx + half, y, 0], grid);
    }
  });
  group('outline', () => {
    if (bed.formFactor === 'circular') {
      for (let index = 0; index < 64; index++) {
        const angle = index * Math.PI / 32, next = (index + 1) * Math.PI / 32;
        add([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 0],
          [cx + Math.cos(next) * radius, cy + Math.sin(next) * radius, 0], outline);
      }
    } else {
      const corners = [[xmin, ymin, 0], [xmax, ymin, 0], [xmax, ymax, 0], [xmin, ymax, 0]];
      for (let index = 0; index < 4; index++) add(corners[index], corners[(index + 1) % 4], outline);
    }
  });
  group('center', () => {
    const size = Math.min(bed.width, bed.depth) / 70;
    add([cx - size, cy, 0], [cx + size, cy, 0], accent);
    add([cx, cy - size, 0], [cx, cy + size, 0], accent);
  });
  group('axes', () => {
    const length = Math.min(bed.width, bed.depth) * .14, arrow = length * .1;
    const origin = [0, 0, 0];
    for (const [axis, color] of [[0, [.96, .34, .36, .95]], [1, [.39, .84, .55, .95]], [2, [.34, .62, 1, .95]]]) {
      const end = [0, 0, 0]; end[axis] = length;
      add(origin, end, color);
      for (const sign of [-1, 1]) {
        const wing = [...end]; wing[axis] -= arrow; wing[(axis + 1) % 3] += arrow * .45 * sign;
        add(end, wing, color);
      }
    }
  });
  return {volume: bed, bounds, center: bounds.center, spacing, vertices: new Float32Array(data), vertexCount: data.length / 7, parts};
}
export function toolpathLayerBounds(geometry, layer) {
  const range = Number.isInteger(layer) ? geometry?.layerRanges?.[layer] : null;
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.count) || range.count <= 0 ||
    range.start < 0 || range.start + range.count > geometry.segmentCount) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let index = range.start * 6; index < (range.start + range.count) * 6; index += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = geometry.positions[index + axis];
      if (!finite(value)) return null;
      min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
    }
  }
  return {min, max};
}
export function toolpathDisplayRanges(geometry, shownReach, cursor, inspecting, mode = 'whole') {
  const layer = Number.isInteger(inspecting) && inspecting >= 0 && inspecting < geometry.layerRanges.length ? inspecting :
    Number.isInteger(cursor?.layer) && cursor.layer >= 0 && cursor.layer < geometry.layerRanges.length ? cursor.layer : null;
  const range = layer === null ? null : geometry.layerRanges[layer];
  const full = {start: 0, count: geometry.segmentCount};
  const recent = mode === 'last5' ? 5 : mode === 'last10' ? 10 : 0;
  const recentStart = recent && range ? geometry.layerRanges[Math.max(0, layer - recent + 1)].start : 0;
  const ghost = mode === 'layer' ? range ? {start: range.start, count: range.count} : {start: 0, count: 0} :
    recent ? range ? {start: recentStart, count: range.start + range.count - recentStart} : {start: 0, count: 0} :
    mode === 'through' ? range ? {start: 0, count: range.start + range.count} : {start: 0, count: 0} : full;
  const reach = Math.max(0, Math.min(geometry.segmentCount, shownReach));
  const low = mode === 'layer' ? range?.start ?? 0 : recent ? recentStart : 0;
  const high = mode === 'layer' ? range ? range.start + range.count : 0 : mode === 'through' || recent ? ghost.start + ghost.count : geometry.segmentCount;
  if (Number.isInteger(inspecting) && range) {
    const start = mode === 'through' ? 0 : recent ? recentStart : range.start;
    return {layer, ghost, overlay: {start, count: range.start + range.count - start}, partial: null};
  }
  const end = Math.max(low, Math.min(Math.floor(reach), high));
  const partialIndex = Math.floor(reach), fraction = reach - partialIndex;
  return {layer, ghost, overlay: {start: low, count: end - low},
    partial: fraction > 1e-6 && partialIndex >= low && partialIndex < high ? {index: partialIndex, fraction} : null};
}
export function toolpathProgressMarker(geometry, shownReach, known, inspecting) {
  if (!known || inspecting !== null || !(shownReach > 0) || shownReach > geometry.segmentCount) return null;
  const complete = Math.floor(shownReach), partial = shownReach - complete;
  const index = partial > 1e-6 ? complete : complete - 1, fraction = partial > 1e-6 ? partial : 1;
  if (index < 0 || index >= geometry.segmentCount) return null;
  const offset = index * 6, start = geometry.positions.subarray(offset, offset + 3);
  const position = [0, 1, 2].map(axis => start[axis] + (geometry.positions[offset + 3 + axis] - start[axis]) * fraction);
  return {index, fraction, start, position};
}
