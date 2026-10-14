// SPDX-License-Identifier: AGPL-3.0-or-later
// Convert already parsed native commands to bounded display geometry. This is
// neither a G-code parser nor a source-file rewrite or printer command producer.
export const TOOLPATH_LIMITS = Object.freeze({segments: 300000, commands: 1000000, layers: 5000});
const BLOCK_SIZE = 8192, TAU = 2 * Math.PI;
export class ToolpathGeometryError extends Error {
  constructor(code, message) { super(message); this.name = 'ToolpathGeometryError'; this.code = code; }
}
const fail = (code, message) => { throw new ToolpathGeometryError(code, message); };
const finite = value => typeof value === 'number' && Number.isFinite(value) && Number.isFinite(Math.fround(value));
const limit = (value, fallback) => Number.isInteger(value) && value > 0 && value <= fallback ? value : fallback;

function arcPoints(command, start, end, tolerance) {
  // Native worker: G2 direction=-1, G3 direction=+1; I/J are XY start offsets.
  // Only those explicitly parsed XY arcs are supported. R/other-plane arcs are
  // not reconstructed from guessed centers, and nonplanar extrusion is refused.
  if (![1, -1].includes(command.direction) || !finite(command.i) && !finite(command.j))
    fail('unsupported-arc', 'This native arc has no supported XY I/J center. Use the 2D viewer.');
  if (command.i !== undefined && !finite(command.i) || command.j !== undefined && !finite(command.j))
    fail('malformed', 'The native arc contains an invalid center coordinate.');
  const cx = start[0] + (command.i ?? 0), cy = start[1] + (command.j ?? 0);
  const radius = Math.hypot(start[0] - cx, start[1] - cy), endRadius = Math.hypot(end[0] - cx, end[1] - cy);
  if (!finite(radius) || radius <= 0 || Math.abs(radius - endRadius) > Math.max(0.01, radius * 0.0001))
    fail('unsupported-arc', 'This native arc has inconsistent start/end radii. Use the 2D viewer.');
  const from = Math.atan2(start[1] - cy, start[0] - cx), to = Math.atan2(end[1] - cy, end[0] - cx);
  let sweep = command.direction > 0 ? (to - from + TAU) % TAU : -((from - to + TAU) % TAU);
  if (Math.abs(sweep) < 1e-12) sweep = command.direction * TAU;
  // Chord tolerance is a display tessellation budget, not a printer limit.
  const angle = Math.min(Math.PI / 12, 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / radius))));
  const count = Math.ceil(Math.abs(sweep) / angle);
  if (!Number.isFinite(count) || count > 4096) fail('limit', 'This arc exceeds the bounded 3D display detail budget. Use the 2D viewer.');
  const points = [start];
  for (let index = 1; index <= count; index++) {
    const a = from + sweep * index / count;
    points.push(index === count ? end : [cx + radius * Math.cos(a), cy + radius * Math.sin(a), start[2]]);
  }
  return points;
}

export async function buildToolpathGeometry(source, {signal, maxSegments = TOOLPATH_LIMITS.segments,
  maxCommands = TOOLPATH_LIMITS.commands, maxLayers = TOOLPATH_LIMITS.layers,
  arcTolerance = 0.05, yieldControl = () => new Promise(resolve => setTimeout(resolve, 0))} = {}) {
  const segmentsLimit = limit(maxSegments, TOOLPATH_LIMITS.segments), commandsLimit = limit(maxCommands, TOOLPATH_LIMITS.commands);
  const layersLimit = limit(maxLayers, TOOLPATH_LIMITS.layers), tolerance = finite(arcTolerance) && arcTolerance > 0 ? arcTolerance : 0.05;
  if (!source || typeof source.getLayer !== 'function' || typeof source.isCurrent !== 'function' ||
      typeof source.identity !== 'string' || !Number.isInteger(source.layerCount) || source.layerCount < 1)
    fail('unavailable', 'A loaded native toolpath is required.');
  if (source.layerCount > layersLimit) fail('limit', 'This file exceeds the bounded 3D layer budget. Use the 2D viewer.');
  const check = () => {
    if (signal?.aborted) { const error = new Error('3D preview loading was cancelled.'); error.name = 'AbortError'; throw error; }
    if (!source.isCurrent()) fail('source-changed', 'The selected native toolpath changed. Reload the preview.');
  };
  const blocks = [], layerRanges = [], min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const initial = source.initialPosition;
  if (initial !== undefined && initial !== null && (!finite(initial.z) || !finite(initial.percentage) || initial.percentage < 0 || initial.percentage > 100))
    fail('malformed', 'The native initial position evidence is invalid.');
  let count = 0, commands = 0, previousPercentage = initial?.percentage ?? -Infinity, previousEndZ = initial?.z ?? null, block = null;
  // OctoPrint 1.11.8 worker.js initializes lastF=4000 before parsing any F.
  // Initial 4000 is ambiguous, even if a file really commands that value. A
  // different native speed proves an F token occurred; subsequent 4000 then
  // proves a later update. Inspect travel commands too, without parsing G-code.
  let feedrateEstablished=false;
  let minimumFeedrate=Infinity,maximumFeedrate=-Infinity,knownFeedrates=0;
  const knownTools=new Set();
  const append = (from, to, layer, commandIndex, percentage, tool, command) => {
    if (count >= segmentsLimit) fail('limit', 'This file exceeds the bounded 3D segment budget. Use the 2D viewer.');
    if (!block || block.count === BLOCK_SIZE) {
      const capacity = Math.min(BLOCK_SIZE, segmentsLimit - count);
      block = {count: 0, positions: new Float32Array(capacity * 6), layers: new Uint32Array(capacity),
        commands: new Uint32Array(capacity), percentages: new Float32Array(capacity), tools: new Uint32Array(capacity),
        feedrates: new Float64Array(capacity).fill(NaN), lines: new Float64Array(capacity).fill(NaN)};
      blocks.push(block);
    }
    const index = block.count++;
    block.positions.set(from, index * 6); block.positions.set(to, index * 6 + 3);
    block.layers[index] = layer; block.commands[index] = commandIndex; block.percentages[index] = percentage; block.tools[index] = tool;
    // Preserve the worker's commanded F value. Its parser does not expose unit
    // state, so this must never be presented as measured speed or inferred mm/s.
    if (feedrateEstablished && finite(command.speed) && command.speed >= 0) {block.feedrates[index]=command.speed;minimumFeedrate=Math.min(minimumFeedrate,command.speed);maximumFeedrate=Math.max(maximumFeedrate,command.speed);knownFeedrates++;}
    if(knownTools.size<16)knownTools.add(tool);
    if (Number.isInteger(command.gcodeLine) && command.gcodeLine >= 0) block.lines[index] = command.gcodeLine;
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], from[axis], to[axis]); max[axis] = Math.max(max[axis], from[axis], to[axis]);
    }
    count++;
  };
  check();
  for (let layerIndex = 0; layerIndex < source.layerCount; layerIndex++) {
    check();
    const layer = source.getLayer(layerIndex), start = count;
    if (!Array.isArray(layer)) fail('malformed', 'The native layer commands are unavailable.');
    if (commands + layer.length > commandsLimit) fail('limit', 'This file exceeds the bounded 3D command budget. Use the 2D viewer.');
    let height = null;
    for (let commandIndex = 0; commandIndex < layer.length; commandIndex++) {
      const command = layer[commandIndex]; commands++;
      if (!command || !finite(command.percentage) || command.percentage < 0 || command.percentage > 100)
        fail('malformed', 'The native toolpath has an invalid file-progress mapping.');
      if (command.percentage < previousPercentage || commands === 1 && initial && command.percentage === initial.percentage)
        fail('unsupported-order', 'This native toolpath has nonsequential progress mapping. Use the 2D viewer.');
      previousPercentage = command.percentage;
      if(finite(command.speed)&&command.speed>=0&&command.speed!==4000)feedrateEstablished=true;
      if (command.extrude === true && command.retract === 0 && command.noMove !== true) {
        if (![command.prevX, command.prevY, command.prevZ].every(finite) || !finite(command.extrusion) || command.extrusion <= 0 ||
            ['x', 'y', 'z'].some(key => command[key] !== undefined && !finite(command[key])) ||
            !Number.isInteger(command.tool) || command.tool < 0 || command.tool > 4294967295)
          fail('malformed', 'The native extrusion path has missing or invalid coordinates/tool information.');
        // The 1.11.8 worker overwrites prevZ on a Z-changing command. A repeated
        // explicit Z (common on purge lines) is planar only when the preceding
        // chronological native command proves that same ending height. Carry
        // that endpoint across layers; do not treat the overwritten prevZ as
        // proof of a nonplanar command's start, or infer an unknown first Z.
        if (command.z !== undefined && (previousEndZ === null || previousEndZ !== command.z || command.prevZ !== command.z))
          fail('unsupported-nonplanar', 'Native extrusion changes Z or has an unknown starting height. Use the 2D viewer.');
        const from = [command.prevX, command.prevY, command.prevZ], to = [command.x ?? from[0], command.y ?? from[1], from[2]];
        height ??= from[2];
        if (height !== from[2]) fail('unsupported-nonplanar', 'The native layer contains different extrusion heights. Use the 2D viewer.');
        const arc = command.direction !== undefined && command.direction !== 0;
        if (arc) {
          const points = arcPoints(command, from, to, tolerance);
          for (let index = 1; index < points.length; index++) append(points[index - 1], points[index], layerIndex, commandIndex, command.percentage, command.tool, command);
        } else if (from[0] !== to[0] || from[1] !== to[1]) append(from, to, layerIndex, commandIndex, command.percentage, command.tool, command);
      }
      // Travel, home and coordinate-reset commands establish their native
      // ending height as well. An incomplete endpoint clears the evidence.
      previousEndZ = command.z !== undefined ? finite(command.z) ? command.z : null : finite(command.prevZ) ? command.prevZ : null;
      if (commands % 2048 === 0) { await yieldControl(); check(); }
    }
    layerRanges.push({start, count: count - start, z: height});
    // Even many small layers yield often and remain cancellable.
    if (layerIndex % 16 === 15) { await yieldControl(); check(); }
  }
  check();
  if (!count) fail('empty', 'The native file contains no supported extrusion paths.');
  if (max.some((value, axis) => !finite(value - min[axis]))) fail('malformed', 'The native coordinate span cannot be represented by the 3D display.');
  const positions = new Float32Array(count * 6), segmentLayers = new Uint32Array(count), segmentCommands = new Uint32Array(count),
    segmentPercentages = new Float32Array(count), segmentTools = new Uint32Array(count),
    segmentFeedrates = new Float64Array(count), segmentLines = new Float64Array(count);
  let offset = 0;
  for (const item of blocks) {
    positions.set(item.positions.subarray(0, item.count * 6), offset * 6);
    segmentLayers.set(item.layers.subarray(0, item.count), offset); segmentCommands.set(item.commands.subarray(0, item.count), offset);
    segmentPercentages.set(item.percentages.subarray(0, item.count), offset); segmentTools.set(item.tools.subarray(0, item.count), offset);
    segmentFeedrates.set(item.feedrates.subarray(0, item.count), offset); segmentLines.set(item.lines.subarray(0, item.count), offset);
    offset += item.count;
  }
  check();
  return {identity: source.identity, positions, segmentLayers, segmentCommands, segmentPercentages, segmentTools, segmentFeedrates, segmentLines,
    layerRanges, layerCount: source.layerCount, segmentCount: count, commandCount: commands,
    bounds: {min, max}, metadata:{tools:[...knownTools].sort((a,b)=>a-b),feedrate:knownFeedrates?{min:minimumFeedrate,max:maximumFeedrate,count:knownFeedrates}:null}, warnings: [], displayOnly: true};
}
