// SPDX-License-Identifier: AGPL-3.0-or-later
// Browser-local perspective rendering of source-backed extrusion segments.
// This module has no OctoPrint client, network, G-code parser or physical controls.
import {buildBedScene, toolpathDisplayRanges, toolpathLayerBounds, toolpathProgressMarker} from './toolpath-scene.js';
export const MAX_RENDER_SEGMENTS = 300000;
export const PROGRESS_EASING_MS = 350;
export const TOOLPATH_COLORS = Object.freeze({future: [128, 157, 172, 65], reached: [250, 186, 74, 235], active: [46, 216, 241, 255]});
export const TOOLPATH_TOOL_COLORS = Object.freeze([[92,208,239,255],[244,183,80,255],[194,137,247,255],[102,216,158,255],[239,131,149,255],[219,219,114,255]]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const cursorValid = cursor => Number.isInteger(cursor?.layer) && cursor.layer >= 0 && Number.isInteger(cursor.command) && cursor.command >= 0;
export function canRetainToolpath(state) {
  return state?.authenticated === true && state.permissions?.status === true && state.permissions.gcodeViewer === true &&
    state.permissions.filesDownload === true && state.jobFile?.origin === 'local' && typeof state.jobFile.path === 'string' && state.jobFile.path.length > 0;
}
export const toolpathFileKey = state => JSON.stringify([state?.accountId, state?.jobFile?.origin, state?.jobFile?.path, state?.jobFile?.date, state?.jobFile?.size]);
export function toolpathProgressSnapshot(state, source, previous, identity) {
  const reason = state?.mode === 'paused' ? 'Paused' : state?.serverOnline !== true ? 'Server offline' : state?.stale !== false ? 'Updates stale' :
    !['printing', 'idle'].includes(state?.mode) ? 'Printer state unavailable' : null;
  const fileKey = toolpathFileKey(state);
  const prior = previous?.fileKey === fileKey && canRetainToolpath(state) ? previous : null;
  if (!canRetainToolpath(state)) return {identity, fileKey, cursor: null, percent: null, receivedAt: null, frozenReason: 'Permission or file unavailable'};
  if (reason && prior) {
    let cursor = prior.cursor;
    // A reparse can change native command indexes. Preserve the paused reported
    // fraction/time and remap that same fraction only when the new source is fresh.
    if (previous.identity !== identity && source && state.serverOnline === true && state.stale === false) {
      try {cursor = source.locateProgress(prior.percent);} catch {cursor = null;}
    }
    return {...prior, identity, cursor: cursorValid(cursor) ? cursor : null, frozenReason: reason};
  }
  // Opening an already-paused print may capture its current reported position
  // once. Subsequent paused packets retain that cursor; no interpolated motion.
  const readable = state.serverOnline === true && state.stale === false && ['printing', 'idle', 'paused'].includes(state.mode);
  if (!readable || !source) return prior ? {...prior, frozenReason: reason || 'Mapping unavailable'} :
    {identity, fileKey, cursor: null, percent: null, receivedAt: null, frozenReason: reason || 'Mapping unavailable'};
  const percent = finite(state.progress) && state.progress >= 0 && state.progress <= 100 ? state.progress : null;
  let cursor = null;
  try { if (percent !== null) cursor = source.locateProgress(percent); } catch { /* Unknown mapping remains unknown. */ }
  const receivedAt = Object.hasOwn(state, 'progressReceivedAt') ? state.progressReceivedAt : state.lastReceived;
  return {identity, fileKey, cursor: cursorValid(cursor) ? {layer: cursor.layer, command: cursor.command} : null, percent,
    receivedAt: finite(receivedAt) ? receivedAt : null, frozenReason: reason};
}
export function toolpathColors(geometry, cursor, inspecting = null, mode = 'whole', colorMode = 'progress') {
  const colors = new Uint8Array(geometry.segmentCount * 8), known = cursorValid(cursor), inspection = Number.isInteger(inspecting) && inspecting >= 0;
  const feedrates = geometry.segmentFeedrates, tools = geometry.segmentTools;
  let maximum = 0;
  if (colorMode === 'feedrate' && feedrates) for (const value of feedrates) if (finite(value)) maximum = Math.max(maximum, value);
  for (let i = 0; i < geometry.segmentCount; i++) {
    const layer = geometry.segmentLayers[i], command = geometry.segmentCommands[i];
    let color = TOOLPATH_COLORS.future;
    if (inspection) color = layer === inspecting ? TOOLPATH_COLORS.active : ['through','last5','last10'].includes(mode) && layer < inspecting ? TOOLPATH_COLORS.reached : TOOLPATH_COLORS.future;
    else if (known) {
      if (layer < cursor.layer) color = TOOLPATH_COLORS.reached;
      else if (layer === cursor.layer && command <= cursor.command) color = TOOLPATH_COLORS.active;
    }
    if (color !== TOOLPATH_COLORS.future && colorMode === 'tool' && tools) color = TOOLPATH_TOOL_COLORS[tools[i] % TOOLPATH_TOOL_COLORS.length];
    if (color !== TOOLPATH_COLORS.future && colorMode === 'feedrate' && finite(feedrates?.[i])) {
      const ratio = maximum > 0 ? feedrates[i] / maximum : 0;
      color = [Math.round(75 + ratio * 176), Math.round(212 - ratio * 53), Math.round(238 - ratio * 161), 255];
    }
    colors.set(color, i * 8); colors.set(color, i * 8 + 4);
  }
  return colors;
}
export function toolpathStrandAttributes(geometry) {
  // One bounded static attribute per existing endpoint. This lighting cue does
  // not add surfaces, bead widths, material properties or physical geometry.
  const attributes = new Int16Array(geometry.segmentCount * 8);
  for (let index = 0; index < geometry.segmentCount; index++) {
    const offset = index * 6;
    const x = geometry.positions[offset + 3] - geometry.positions[offset], y = geometry.positions[offset + 4] - geometry.positions[offset + 1],
      z = geometry.positions[offset + 5] - geometry.positions[offset + 2], length = Math.hypot(x, y, z);
    const tx = length > 0 ? Math.round(x / length * 32767) : 0, ty = length > 0 ? Math.round(y / length * 32767) : 0,
      tz = length > 0 ? Math.round(z / length * 32767) : 0;
    const band = geometry.segmentLayers[index] % 2 === 0 ? 1 : .86;
    for (let endpoint = 0; endpoint < 2; endpoint++) {
      const start = index * 8 + endpoint * 4;
      attributes[start] = tx; attributes[start + 1] = ty; attributes[start + 2] = tz;
      attributes[start + 3] = Math.round(band * 32767);
    }
  }
  return attributes;
}
export function toolpathLightDirection(yaw, pitch) {
  const cosine = Math.cos(pitch), sine = Math.sin(pitch), x = Math.cos(yaw), y = Math.sin(yaw);
  // A soft light above and left of each camera gives reproducible directional
  // strand contrast as that camera rotates, without guessed surface normals.
  return normalize([cosine * x - .45 * sine * x + .35 * y, cosine * y - .45 * sine * y - .35 * x, sine + .45 * cosine]);
}
export const TOOLPATH_VIEW_PRESETS = Object.freeze({iso: [-Math.PI / 4, Math.PI / 5], top: [-Math.PI / 2, Math.PI / 2 - .015], front: [-Math.PI / 2, 0], side: [0, 0]});
export function toolpathViewports(width, height, multiview) {
  if (!multiview) return [{pane: 0, x: 0, y: 0, width, height}];
  const left = Math.floor(width / 2), bottom = Math.floor(height / 2);
  return [{pane: 0, x: 0, y: bottom, width: left, height: height - bottom}, {pane: 1, x: left, y: bottom, width: width - left, height: height - bottom},
    {pane: 2, x: 0, y: 0, width: left, height: bottom}, {pane: 3, x: left, y: 0, width: width - left, height: bottom}];
}
export function toolpathOverlayRange(geometry, cursor, inspecting = null) {
  if (Number.isInteger(inspecting) && inspecting >= 0 && inspecting < geometry.layerRanges.length) {
    const range=geometry.layerRanges[inspecting];
    return {start:range.start,count:range.count};
  }
  if(!cursorValid(cursor))return {start:0,count:0};
  // Native layer/command tuples are monotonic in the validated geometry.
  // Draw only the reached prefix over the ghost, never the rest of its layer.
  let low=0,high=geometry.segmentCount;
  while(low<high){
    const mid=low+Math.floor((high-low)/2),layer=geometry.segmentLayers[mid],command=geometry.segmentCommands[mid];
    if(layer<cursor.layer||layer===cursor.layer&&command<=cursor.command)low=mid+1;else high=mid;
  }
  return {start:0,count:low};
}
export function validateRenderGeometry(geometry) {
  if (!Number.isInteger(geometry?.segmentCount) || geometry.segmentCount <= 0 || geometry.segmentCount > MAX_RENDER_SEGMENTS ||
    !(geometry.positions instanceof Float32Array) || geometry.positions.length !== geometry.segmentCount * 6 ||
    !(geometry.segmentLayers instanceof Uint32Array) || geometry.segmentLayers.length !== geometry.segmentCount ||
    !(geometry.segmentCommands instanceof Uint32Array) || geometry.segmentCommands.length !== geometry.segmentCount ||
    !Array.isArray(geometry.layerRanges) || !geometry.layerRanges.length ||
    !Array.isArray(geometry.bounds?.min) || !Array.isArray(geometry.bounds?.max) ||
    geometry.bounds.min.length !== 3 || geometry.bounds.max.length !== 3 ||
    !geometry.bounds.min.every(finite) || !geometry.bounds.max.every(finite) ||
    geometry.bounds.min.some((value, axis) => value > geometry.bounds.max[axis])) throw new Error('Toolpath geometry is unavailable or exceeds the 3D preview limit. Use the 2D viewer.');
  for (const value of geometry.positions) if (!finite(value)) throw new Error('The toolpath contains an invalid coordinate. Use the 2D viewer.');
  return geometry;
}
const normalize = vector => {const length = Math.hypot(...vector) || 1; return vector.map(value => value / length);};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function multiplyMatrix(a, b) {
  const result = new Float32Array(16);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
    let value = 0;
    for (let k = 0; k < 4; k++) value += a[k * 4 + row] * b[column * 4 + k];
    result[column * 4 + row] = value;
  }
  return result;
}
export function toolpathCameraMatrix({yaw, pitch, distance, aspect, radius = 0}) {
  const eye = [Math.cos(pitch) * Math.cos(yaw) * distance, Math.cos(pitch) * Math.sin(yaw) * distance, Math.sin(pitch) * distance];
  const z = normalize(eye), x = normalize(cross([0, 0, 1], z)), y = cross(z, x);
  const view = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  const f = 1 / Math.tan(Math.PI / 8), near = Math.max(.00001, Math.min(.001, distance / 1000)), far = Math.max(10, distance * 100, radius * 4 + distance);
  const projection = new Float32Array([f / Math.max(.01, aspect), 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
  return multiplyMatrix(projection, view);
}
export function toolpathProjectPoint(point, matrix, center, width, height) {
  const p = point.map((value, axis) => value - center[axis]), clip = [0,0,0,0];
  for (let row = 0; row < 4; row++) clip[row] = matrix[row] * p[0] + matrix[4 + row] * p[1] + matrix[8 + row] * p[2] + matrix[12 + row];
  if (!(clip[3] > 0) || !clip.every(finite) || Math.abs(clip[2] / clip[3]) > 1) return null;
  return {x: (clip[0] / clip[3] + 1) * width / 2, y: (1 - clip[1] / clip[3]) * height / 2, depth: clip[2] / clip[3]};
}
export function toolpathSegmentInfo(geometry, index) {
  if (!Number.isInteger(index) || index < 0 || index >= (geometry?.segmentCount ?? 0)) return null;
  const start = [...geometry.positions.subarray(index * 6, index * 6 + 3)], end = [...geometry.positions.subarray(index * 6 + 3, index * 6 + 6)];
  return {index, layer: geometry.segmentLayers[index], command: geometry.segmentCommands[index], start, end,
    length: Math.hypot(...end.map((value, axis) => value - start[axis])), tool: geometry.segmentTools?.[index] ?? null,
    feedrate: finite(geometry.segmentFeedrates?.[index]) ? geometry.segmentFeedrates[index] : null,
    line: finite(geometry.segmentLines?.[index]) ? geometry.segmentLines[index] : null};
}
const cameraBasis = (yaw, pitch) => {const z = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)]; const right = normalize(cross([0,0,1],z)); return {right, up: cross(z,right)};};
export function toolpathSegmentIntersectsRect(a,b,rect) {
  let lower=0,upper=1;
  for(const [start,end,min,max] of [[a.x,b.x,rect.minX,rect.maxX],[a.y,b.y,rect.minY,rect.maxY]]) {
    const delta=end-start;
    if(delta===0){if(start<min||start>max)return false;continue;}
    const first=(min-start)/delta,second=(max-start)/delta;
    lower=Math.max(lower,Math.min(first,second));upper=Math.min(upper,Math.max(first,second));if(lower>upper)return false;
  }
  return true;
}
const VERTEX = 'attribute vec3 position; attribute vec4 color; attribute vec4 strand; uniform mat4 matrix; uniform vec3 center; uniform vec3 partialStart; uniform float partialFraction; uniform float markerSize; uniform vec3 lightDirection; uniform float strandPass; varying vec4 vColor; varying float vBrightness; void main(){vec3 shown=mix(partialStart,position,partialFraction);gl_Position=matrix*vec4(shown-center,1.0);gl_PointSize=markerSize;vColor=color;float alignment=clamp(dot(strand.xyz,lightDirection),-1.0,1.0);float diffuse=sqrt(max(0.0,1.0-alignment*alignment));vBrightness=strandPass>0.5?clamp((0.72+0.28*diffuse)*strand.w,0.62,1.0):1.0;}';
const FRAGMENT = 'precision mediump float; varying vec4 vColor; varying float vBrightness; uniform float ghostPass; uniform float futureOpacity; uniform float markerPass; uniform float selectionPass; void main(){if(selectionPass>0.5){gl_FragColor=vec4(1.0,0.96,0.78,1.0);}else if(markerPass>0.5){float radius=length(gl_PointCoord-vec2(0.5));if(radius>0.48||radius<0.28)discard;gl_FragColor=vec4(0.72,0.97,1.0,1.0);}else{gl_FragColor=ghostPass>0.5?vec4(0.50,0.62,0.68,futureOpacity):vec4(vColor.rgb*vBrightness,vColor.a);}}';

export function createToolpathRenderer(canvas, {onUnavailable = () => {}, requestFrame = callback => requestAnimationFrame(callback), cancelFrame = id => cancelAnimationFrame(id),
  createResizeObserver = callback => typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(callback), pixelRatio = () => globalThis.devicePixelRatio || 1,
  now = () => globalThis.performance?.now?.() ?? Date.now(), matchMedia = query => globalThis.matchMedia?.(query), onCameraChange = () => {}, onPaneChange = () => {}, onSelection = () => {}} = {}) {
  let gl, program, vertexShader, fragmentShader, positionBuffer, colorBuffer, strandBuffer, bedBuffer, resizeObserver;
  let disposed = false, lost = false, visible = true, dirty = false, frame = null, lastDraw = -Infinity;
  let geometry = null, cursor = null, inspecting = null, colorsDirty = true;
  let bedScene = null, fitTarget = 'bed', display = {mode: 'whole', futureOpacity: .18, marker: true, followActive: false, colorMode: 'progress'};
  let lastMarkerPosition = null;
  let shownReach = 0, targetReach = 0, progressKnown = false, frozen = false, pendingSnap = false, animation = null, motionQuery = null, reducedMotion = false;
  let yaw = -Math.PI / 4, pitch = Math.PI / 5, zoomScale = 1, fitDistance = 1, center = [0, 0, 0];
  let multiview = false, activePane = 0, enlargedPane = null, panOffset = [0,0,0], selection = null, selectionBounds = null;
  const paneViews = Object.entries(TOOLPATH_VIEW_PRESETS).map(([name, [yaw, pitch]]) => ({name, yaw, pitch, zoomScale: 1, panOffset: [0,0,0]}));
  const cameraState = () => ({yaw, pitch, zoomScale, panOffset: [...panOffset], fitTarget:fitTarget==='selection'?'toolpath':fitTarget, panes: paneViews.map(({yaw,pitch,zoomScale,panOffset}) => ({yaw,pitch,zoomScale,panOffset:[...panOffset]}))});
  const changedCamera = () => {onCameraChange(cameraState()); requestDraw();};
  const currentCamera = () => multiview ? paneViews[activePane] : {yaw,pitch,zoomScale,panOffset};
  const sourceRadius = () => geometry ? Math.hypot(...geometry.bounds.min.map((value,axis) => geometry.bounds.max[axis] - value)) : 1;
  const viewCenter = camera => center.map((value, axis) => value + camera.panOffset[axis]);
  const canvasViewports = (width,height) => multiview && enlargedPane !== null ? [{pane:enlargedPane,x:0,y:0,width,height}] : toolpathViewports(width,height,multiview);
  const resources = () => {
    if (!gl) return;
    if (positionBuffer) gl.deleteBuffer(positionBuffer);
    if (colorBuffer) gl.deleteBuffer(colorBuffer);
    if (strandBuffer) gl.deleteBuffer(strandBuffer);
    if (bedBuffer) gl.deleteBuffer(bedBuffer);
    if (program) gl.deleteProgram(program);
    if (vertexShader) gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    positionBuffer = colorBuffer = strandBuffer = bedBuffer = program = vertexShader = fragmentShader = null;
  };
  const unavailable = message => {
    if (lost || disposed) return;
    lost = true; visible = false;
    animation = null;
    if (frame !== null) cancelFrame(frame);
    frame = null; onUnavailable(message);
  };
  const contextLost = event => {event.preventDefault(); unavailable('The browser lost its 3D graphics context. The 2D viewer remains available.');};
  const shader = (type, code) => {
    const result = gl.createShader(type);
    if (!result) throw new Error('Shader allocation failed.');
    gl.shaderSource(result, code); gl.compileShader(result);
    if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {gl.deleteShader(result); throw new Error('Shader compilation failed.');}
    return result;
  };
  try {
    gl = canvas.getContext('webgl', {alpha: false, antialias: true, preserveDrawingBuffer: false, powerPreference: 'low-power'});
    if (!gl) throw new Error('WebGL is unavailable.');
    vertexShader = shader(gl.VERTEX_SHADER, VERTEX); fragmentShader = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    program = gl.createProgram(); if (!program) throw new Error('Program allocation failed.');
    gl.attachShader(program, vertexShader); gl.attachShader(program, fragmentShader); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Shader linking failed.');
    positionBuffer = gl.createBuffer(); colorBuffer = gl.createBuffer(); strandBuffer = gl.createBuffer(); bedBuffer = gl.createBuffer();
    if (!positionBuffer || !colorBuffer || !strandBuffer || !bedBuffer) throw new Error('Buffer allocation failed.');
    gl.useProgram(program); gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(.032, .060, .085, 1);
  } catch {
    resources(); onUnavailable('3D graphics are unavailable in this browser. Use the native 2D viewer.'); return null;
  }
  const positionLocation = gl.getAttribLocation(program, 'position'), colorLocation = gl.getAttribLocation(program, 'color');
  const strandLocation = gl.getAttribLocation(program, 'strand'), strandPassLocation = gl.getUniformLocation(program, 'strandPass'), lightLocation = gl.getUniformLocation(program, 'lightDirection');
  const matrixLocation = gl.getUniformLocation(program, 'matrix'), centerLocation = gl.getUniformLocation(program, 'center');
  const ghostLocation = gl.getUniformLocation(program, 'ghostPass');
  const futureOpacityLocation = gl.getUniformLocation(program, 'futureOpacity'), markerLocation = gl.getUniformLocation(program, 'markerPass');
  const markerSizeLocation = gl.getUniformLocation(program, 'markerSize'), selectionLocation = gl.getUniformLocation(program, 'selectionPass');
  const partialStartLocation = gl.getUniformLocation(program, 'partialStart'), partialFractionLocation = gl.getUniformLocation(program, 'partialFraction');
  const updateFit = target => {
    if (!geometry) return;
    const bounds = target === 'selection' && selectionBounds ? selectionBounds : target === 'bed' && bedScene ? bedScene.bounds : target === 'layer' ? toolpathLayerBounds(geometry, inspecting ?? cursor?.layer) ?? geometry.bounds : geometry.bounds;
    center = target === 'bed' && bedScene ? [...bedScene.center] : bounds.min.map((value, axis) => (value + bounds.max[axis]) / 2);
    const extents = bounds.min.map((value, axis) => (bounds.max[axis] - value) / 2);
    if (target === 'bed' && bedScene) extents[2] = Math.max(Math.abs(geometry.bounds.min[2]), Math.abs(geometry.bounds.max[2]));
    const radius = Math.max(.5, Math.hypot(...extents));
    fitDistance = radius / Math.sin(Math.PI / 8) * 1.15; zoomScale = 1; panOffset = [0,0,0];
    for (const view of paneViews) {view.zoomScale = 1; view.panOffset = [0,0,0];}
  };
  const draw = time => {
    frame = null;
    if (disposed || lost || !visible || !dirty || !geometry) return;
    const now = finite(time) ? time : lastDraw + 1000 / 30;
    if (now - lastDraw < 1000 / 30 - 1e-5) {frame = requestFrame(draw); return;}
    const rectangle = canvas.getBoundingClientRect(), ratio = clamp(pixelRatio(), 1, 2);
    const width = Math.min(4096, Math.max(1, Math.round(rectangle.width * ratio))), height = Math.min(4096, Math.max(1, Math.round(rectangle.height * ratio)));
    if (rectangle.width <= 0 || rectangle.height <= 0) return;
    if (animation && !frozen) {
      const fraction = clamp((now - animation.start) / PROGRESS_EASING_MS,0,1);
      const eased = fraction * fraction * (3 - 2 * fraction);
      shownReach = clamp(animation.from + (targetReach - animation.from) * eased,0,targetReach);
      if (fraction === 1) {shownReach = targetReach; animation = null;}
    }
    if (canvas.width !== width || canvas.height !== height) {canvas.width = width; canvas.height = height;}
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    if (colorsDirty) {gl.bufferData(gl.ARRAY_BUFFER, toolpathColors(geometry, cursor, inspecting, display.mode, display.colorMode), gl.DYNAMIC_DRAW); colorsDirty = false;}
    gl.uniform1f(selectionLocation,0); gl.uniform1f(markerLocation, 0); gl.uniform1f(markerSizeLocation, 12 * ratio);
    gl.uniform1f(futureOpacityLocation, display.futureOpacity);
    const ranges = toolpathDisplayRanges(geometry, shownReach, cursor, inspecting, display.mode);
    const marker = display.marker ? toolpathProgressMarker(geometry, shownReach, progressKnown, inspecting) : null;
    const followMarker = display.followActive && !frozen ? toolpathProgressMarker(geometry, shownReach, progressKnown, inspecting) : null;
    if (followMarker) {center = [...followMarker.position]; panOffset = [0,0,0]; for (const view of paneViews) view.panOffset = [0,0,0];}
    lastMarkerPosition = null;
    if (multiview) gl.enable(gl.SCISSOR_TEST); else gl.disable(gl.SCISSOR_TEST);
    for (const viewport of canvasViewports(width, height)) {
      if (viewport.width <= 0 || viewport.height <= 0) continue;
      const camera = multiview ? paneViews[viewport.pane] : {yaw, pitch, zoomScale, panOffset}, aspect = viewport.width / viewport.height;
      gl.uniform3fv(centerLocation, viewCenter(camera));
      gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
      if (multiview) gl.scissor(viewport.x, viewport.y, viewport.width, viewport.height);
      gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(matrixLocation, false, toolpathCameraMatrix({yaw: camera.yaw, pitch: camera.pitch, distance: fitDistance * camera.zoomScale / Math.min(1, aspect), aspect, radius: sourceRadius() + Math.hypot(...camera.panOffset)}));
      gl.uniform3fv(lightLocation, toolpathLightDirection(camera.yaw, camera.pitch));
      gl.uniform1f(partialFractionLocation, 1); gl.uniform1f(ghostLocation, 0);
      gl.uniform1f(strandPassLocation, 0); gl.disableVertexAttribArray(strandLocation);
      gl.depthMask(false);
      if (bedScene) {
        gl.bindBuffer(gl.ARRAY_BUFFER, bedBuffer);
        gl.enableVertexAttribArray(positionLocation); gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 28, 0);
        gl.enableVertexAttribArray(colorLocation); gl.vertexAttribPointer(colorLocation, 4, gl.FLOAT, false, 28, 12);
        gl.drawArrays(gl.LINES, 0, bedScene.vertexCount);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer); gl.enableVertexAttribArray(positionLocation); gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
      gl.enableVertexAttribArray(colorLocation); gl.vertexAttribPointer(colorLocation, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, strandBuffer); gl.enableVertexAttribArray(strandLocation); gl.vertexAttribPointer(strandLocation, 4, gl.SHORT, true, 0, 0);
      gl.uniform1f(strandPassLocation, 1);
      // Ghosts go first so later layers cannot wash out the active cyan path.
      gl.uniform1f(ghostLocation,1);
      if (display.futureOpacity > 0 && ranges.ghost.count) gl.drawArrays(gl.LINES, ranges.ghost.start * 2, ranges.ghost.count * 2);
      const overlay = ranges.overlay, partial = ranges.partial;
      gl.depthMask(true);
      if(overlay.count){
        gl.uniform1f(ghostLocation,0);
        gl.drawArrays(gl.LINES,overlay.start*2,overlay.count*2);
      }
      if (partial) {
        // Shorten only the last displayed extrusion line in the shader; source
        // positions and buffers remain unchanged, and the future stays ghosted.
        gl.uniform1f(ghostLocation,0);
        gl.uniform3fv(partialStartLocation,geometry.positions.subarray(partial.index * 6,partial.index * 6 + 3));
        gl.uniform1f(partialFractionLocation,partial.fraction);
        gl.drawArrays(gl.LINES,partial.index * 2,2);
        gl.uniform1f(partialFractionLocation,1);
      }
      if (marker && marker.index >= ranges.ghost.start && marker.index < ranges.ghost.start + ranges.ghost.count) {
        // Draw the estimated extrusion endpoint using its existing source vertex;
        // only uniforms change while a partial segment advances.
        gl.depthMask(false); gl.disable(gl.DEPTH_TEST); gl.uniform1f(markerLocation, 1);
        gl.uniform3fv(partialStartLocation, marker.start); gl.uniform1f(partialFractionLocation, marker.fraction);
        gl.drawArrays(gl.POINTS, marker.index * 2 + 1, 1);
        lastMarkerPosition = marker.position;
        gl.uniform1f(markerLocation, 0); gl.uniform1f(partialFractionLocation, 1); gl.enable(gl.DEPTH_TEST);
      }
      if (Number.isInteger(selection?.index) && selection.index >= ranges.ghost.start && selection.index < ranges.ghost.start + ranges.ghost.count) {
        gl.disable(gl.DEPTH_TEST); gl.uniform1f(selectionLocation,1);
        gl.drawArrays(gl.LINES,selection.index*2,2);
        gl.uniform1f(selectionLocation,0); gl.enable(gl.DEPTH_TEST);
      }
      gl.depthMask(false);
    }
    if (multiview) {gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, width, height);}
    dirty = Boolean(animation); lastDraw = now;
    if (animation && visible) frame = requestFrame(draw);
  };
  const requestDraw = () => {if (disposed || lost) return; dirty = true; if (visible && geometry && frame === null) frame = requestFrame(draw);};
  const screenCamera = (clientX,clientY) => {
    const rectangle = canvas.getBoundingClientRect(), left = rectangle.left ?? 0, top = rectangle.top ?? 0;
    if (!(rectangle.width > 0 && rectangle.height > 0) || clientX < left || clientY < top || clientX > left + rectangle.width || clientY > top + rectangle.height) return null;
    const viewport = canvasViewports(rectangle.width, rectangle.height).find(view => view.pane === activePane) ?? canvasViewports(rectangle.width, rectangle.height)[0];
    const camera = currentCamera(), aspect = viewport.width / viewport.height;
    const offsetY = rectangle.height - viewport.y - viewport.height;
    return {camera,viewport,rectangle,x:clientX-left-viewport.x,y:clientY-top-offsetY,
      matrix:toolpathCameraMatrix({yaw:camera.yaw,pitch:camera.pitch,distance:fitDistance*camera.zoomScale/Math.min(1,aspect),aspect,radius:sourceRadius()+Math.hypot(...camera.panOffset)}), center:viewCenter(camera)};
  };
  const visibleSegments = () => {
    const ranges = toolpathDisplayRanges(geometry, shownReach, cursor, inspecting, display.mode);
    return display.futureOpacity > 0 ? ranges.ghost : ranges.overlay;
  };
  const projectSegment = (index,screen) => {
    const offset = index * 6;
    return [toolpathProjectPoint([...geometry.positions.subarray(offset,offset+3)],screen.matrix,screen.center,screen.viewport.width,screen.viewport.height),
      toolpathProjectPoint([...geometry.positions.subarray(offset+3,offset+6)],screen.matrix,screen.center,screen.viewport.width,screen.viewport.height)];
  };
  const pickSegment = (clientX,clientY) => {
    if (!geometry) return null;
    const screen = screenCamera(clientX,clientY); if (!screen) return null;
    const range = visibleSegments(); let closest = null, best = 12 * 12;
    for (let index = range.start; index < range.start + range.count; index++) {
      const [a,b] = projectSegment(index,screen); if (!a || !b) continue;
      const dx=b.x-a.x,dy=b.y-a.y, length=dx*dx+dy*dy;
      const fraction=length ? clamp(((screen.x-a.x)*dx+(screen.y-a.y)*dy)/length,0,1) : 0;
      const squared=(a.x+dx*fraction-screen.x)**2+(a.y+dy*fraction-screen.y)**2;
      if (squared < best || squared === best && (a.depth+b.depth)/2 < closest?.depth) {best=squared;closest={index,depth:(a.depth+b.depth)/2};}
    }
    return closest?.index ?? null;
  };
  const selectIndices = indices => {
    if (!indices.length) {selection=null;selectionBounds=null;onSelection(null);return null;}
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for (const index of indices) for (let endpoint=0;endpoint<2;endpoint++) for(let axis=0;axis<3;axis++) {
      const value=geometry.positions[index*6+endpoint*3+axis];min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);
    }
    selectionBounds={min,max};selection=indices.length===1?toolpathSegmentInfo(geometry,indices[0]):{count:indices.length,bounds:{min:[...min],max:[...max]}};
    onSelection(selection);requestDraw();return selection;
  };
  const motionChanged = event => {
    reducedMotion = event?.matches === true;
    if (reducedMotion) {
      animation = null;
      if (!frozen) shownReach = targetReach;
      requestDraw();
    }
  };
  try {
    motionQuery = matchMedia('(prefers-reduced-motion: reduce)') ?? null;
    reducedMotion = motionQuery?.matches === true;
    motionQuery?.addEventListener?.('change',motionChanged);
  } catch {motionQuery = null;}
  canvas.addEventListener('webglcontextlost', contextLost);
  resizeObserver = createResizeObserver(requestDraw); resizeObserver?.observe(canvas);
  return {
    setGeometry(next) {
      if (disposed || lost) return;
      geometry = validateRenderGeometry(next);
      selection = null; selectionBounds = null;
      cursor = null; inspecting = null; shownReach = targetReach = 0; progressKnown = false; frozen = false; pendingSnap = false; animation = null;
      fitTarget = 'bed'; updateFit(fitTarget); colorsDirty = true;
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer); gl.bufferData(gl.ARRAY_BUFFER, geometry.positions, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, strandBuffer); gl.bufferData(gl.ARRAY_BUFFER, toolpathStrandAttributes(geometry), gl.STATIC_DRAW);
      requestDraw();
    },
    setBed(volume) {
      if (disposed || lost) return;
      const next = buildBedScene(volume);
      if (JSON.stringify(next?.volume ?? null) === JSON.stringify(bedScene?.volume ?? null)) return;
      bedScene = next;
      if (bedScene) {gl.bindBuffer(gl.ARRAY_BUFFER, bedBuffer); gl.bufferData(gl.ARRAY_BUFFER, bedScene.vertices, gl.STATIC_DRAW);}
      if (fitTarget === 'bed') updateFit('bed');
      requestDraw();
    },
    setDisplay(next = {}) {
      if (disposed || lost) return;
      const mode = ['whole', 'through', 'layer', 'last5', 'last10'].includes(next.mode) ? next.mode : display.mode;
      const futureOpacity = finite(next.futureOpacity) ? clamp(next.futureOpacity, 0, 1) : display.futureOpacity;
      const marker = typeof next.marker === 'boolean' ? next.marker : display.marker;
      const followActive = typeof next.followActive === 'boolean' ? next.followActive : display.followActive;
      const colorMode = ['progress','tool','feedrate'].includes(next.colorMode) ? next.colorMode : display.colorMode;
      if (mode === display.mode && futureOpacity === display.futureOpacity && marker === display.marker && followActive === display.followActive && colorMode === display.colorMode) return;
      colorsDirty ||= mode !== display.mode && inspecting !== null || colorMode !== display.colorMode;
      display = {mode, futureOpacity, marker, followActive, colorMode}; requestDraw();
    },
    setMultiview(next) {
      if (disposed || lost || multiview === (next === true)) return;
      multiview = next === true; activePane = 0; enlargedPane = null; onPaneChange(activePane); requestDraw();
    },
    pickView(clientX, clientY) {
      if (disposed || lost || !multiview || !finite(clientX) || !finite(clientY)) return 0;
      const rectangle = canvas.getBoundingClientRect();
      if (!finite(rectangle.left) || !finite(rectangle.top) || !(rectangle.width > 0) || !(rectangle.height > 0) || clientX < rectangle.left || clientY < rectangle.top || clientX > rectangle.left + rectangle.width || clientY > rectangle.top + rectangle.height) return activePane;
      activePane = enlargedPane ?? ((clientY - rectangle.top >= rectangle.height / 2 ? 2 : 0) + (clientX - rectangle.left >= rectangle.width / 2 ? 1 : 0));
      onPaneChange(activePane);
      return activePane;
    },
    enlargePane(pane = null) {if (pane !== null && (!Number.isInteger(pane) || pane < 0 || pane > 3)) return; enlargedPane=pane;if(pane!==null)activePane=pane;onPaneChange(activePane);requestDraw();},
    select(clientX,clientY) {const index=pickSegment(clientX,clientY);return selectIndices(index===null?[]:[index]);},
    selectArea(x1,y1,x2,y2) {
      if(!geometry||![x1,y1,x2,y2].every(finite))return null;
      const screen=screenCamera(x1,y1);if(!screen)return null;
      const lowX=screen.x+Math.min(0,x2-x1),highX=screen.x+Math.max(0,x2-x1),lowY=screen.y+Math.min(0,y2-y1),highY=screen.y+Math.max(0,y2-y1),indices=[],range=visibleSegments();
      for(let index=range.start;index<range.start+range.count;index++) {const [a,b]=projectSegment(index,screen);if(a&&b&&toolpathSegmentIntersectsRect(a,b,{minX:lowX,maxX:highX,minY:lowY,maxY:highY}))indices.push(index);}
      return selectIndices(indices);
    },
    focus(clientX,clientY) {const index=pickSegment(clientX,clientY);if(index===null)return null;const selected=selectIndices([index]);fitTarget='selection';updateFit('selection');changedCamera();return selected;},
    pan(dx,dy) {
      if(!finite(dx)||!finite(dy)||!geometry)return;
      const camera=currentCamera(),rect=canvas.getBoundingClientRect(),viewport=canvasViewports(rect.width,rect.height).find(view=>view.pane===activePane)??{width:rect.width,height:rect.height};
      const {right,up}=cameraBasis(camera.yaw,camera.pitch),aspect=viewport.width/viewport.height,scale=2*fitDistance*camera.zoomScale/Math.min(1,aspect)*Math.tan(Math.PI/8)/Math.max(1,viewport.height);
      const offset=camera.panOffset.map((value,axis)=>value+(-dx*right[axis]+dy*up[axis])*scale);
      if(!offset.every(value=>finite(value)&&Math.abs(value)<1e7))return;
      if(multiview)camera.panOffset=offset;else panOffset=offset;changedCamera();
    },
    setProgress(next, inspection = null, {frozen: shouldFreeze = false} = {}) {
      if (disposed || lost) return;
      const normalized = cursorValid(next) ? {layer: next.layer, command: next.command} : null;
      const layer = Number.isInteger(inspection) && inspection >= 0 && inspection < (geometry?.layerRanges.length ?? 0) ? inspection : null;
      const sameCursor = cursor?.layer === normalized?.layer && cursor?.command === normalized?.command;
      const wasFrozen = frozen, inspectionChanged = inspecting !== layer;
      frozen = shouldFreeze === true;
      if (sameCursor && !inspectionChanged && wasFrozen === frozen) return;
      const nextReach = geometry ? toolpathOverlayRange(geometry,normalized).count : 0;
      const rewind = nextReach < targetReach || cursorValid(cursor) && normalized &&
        (normalized.layer < cursor.layer || normalized.layer === cursor.layer && normalized.command < cursor.command);
      cursor = normalized; inspecting = layer; targetReach = nextReach;
      colorsDirty ||= !sameCursor || inspectionChanged;
      animation = null;
      if (!normalized || !progressKnown || rewind) shownReach = targetReach;
      else if (inspectionChanged || inspecting !== null) {if (!frozen) shownReach = targetReach;}
      else if (frozen) { /* Freeze at the last drawn display prefix immediately. */ }
      else if (!visible) pendingSnap = true;
      else if (reducedMotion) shownReach = targetReach;
      else if (targetReach > shownReach) animation = {from: shownReach,start: now()};
      progressKnown = normalized !== null;
      if (frozen && frame !== null) {cancelFrame(frame); frame = null;}
      requestDraw();
    },
    orbit(dx, dy) {if (!finite(dx) || !finite(dy)) return; if (multiview) {const camera = paneViews[activePane]; camera.yaw -= dx * .009; camera.pitch = clamp(camera.pitch + dy * .009, -Math.PI / 2 + .015, Math.PI / 2 - .015);} else {yaw -= dx * .009; pitch = clamp(pitch + dy * .009, -Math.PI / 2 + .015, Math.PI / 2 - .015);} changedCamera();},
    zoom(factor,clientX,clientY) {
      if (!finite(factor) || factor <= 0) return;
      const camera=currentCamera(),old=camera.zoomScale,next=clamp(old*factor,.04,20);
      const screen=finite(clientX)&&finite(clientY)?screenCamera(clientX,clientY):null;
      if(screen){
        const {right,up}=cameraBasis(camera.yaw,camera.pitch),aspect=screen.viewport.width/screen.viewport.height;
        const unit=2*fitDistance*old/Math.min(1,aspect)*Math.tan(Math.PI/8)/screen.viewport.height;
        const x=screen.x-screen.viewport.width/2,y=screen.viewport.height/2-screen.y;
        const offset=camera.panOffset.map((value,axis)=>value+(right[axis]*x+up[axis]*y)*unit*(1-next/old));
        if(!offset.every(value=>finite(value)&&Math.abs(value)<1e7))return;
        if(multiview)camera.panOffset=offset;else panOffset=offset;
      }
      if(multiview)camera.zoomScale=next;else zoomScale=next;changedCamera();
    },
    fit(target = 'bed') {if (!['bed', 'toolpath', 'layer', 'selection'].includes(target) || target==='selection'&&!selectionBounds) return; fitTarget = target; updateFit(target); changedCamera();},
    view(name) {
      if (!TOOLPATH_VIEW_PRESETS[name]) return;
      if (multiview) [paneViews[activePane].yaw, paneViews[activePane].pitch] = TOOLPATH_VIEW_PRESETS[name];
      else [yaw, pitch] = TOOLPATH_VIEW_PRESETS[name]; changedCamera();
    },
    restoreCamera(next) {
      if(next===null){fitTarget='bed';[yaw,pitch]=TOOLPATH_VIEW_PRESETS.iso;paneViews.forEach(view=>{[view.yaw,view.pitch]=TOOLPATH_VIEW_PRESETS[view.name];});updateFit('bed');requestDraw();return;}
      if(!next||typeof next!=='object')return;
      const validOffset=value=>Array.isArray(value)&&value.length===3&&value.every(item=>finite(item)&&Math.abs(item)<1e7)?[...value]:[0,0,0];
      const restore=(target,value)=>{if(!value||typeof value!=='object')return; if(finite(value.yaw))target.yaw=value.yaw%(Math.PI*2);if(finite(value.pitch))target.pitch=clamp(value.pitch,-Math.PI/2+.015,Math.PI/2-.015);if(finite(value.zoomScale))target.zoomScale=clamp(value.zoomScale,.04,20);target.panOffset=validOffset(value.panOffset);};
      if(['bed','toolpath','layer'].includes(next.fitTarget)){fitTarget=next.fitTarget;updateFit(fitTarget);}
      const single={yaw,pitch,zoomScale,panOffset};restore(single,next);({yaw,pitch,zoomScale,panOffset}=single);
      if(Array.isArray(next.panes))paneViews.forEach((view,index)=>restore(view,next.panes[index]));requestDraw();
    },
    getCameraPreferences: cameraState,
    capture() {
      if(disposed||lost||!visible||!geometry||typeof canvas.toBlob!=='function')return Promise.reject(new Error('A visible 3D preview is required to save an image.'));
      const capturedGeometry=geometry;
      // Read the fresh WebGL framebuffer in this same task. preserveDrawingBuffer
      // stays off during normal rendering, avoiding a persistent capture cost.
      if(frame!==null){cancelFrame(frame);frame=null;}dirty=true;lastDraw=-Infinity;draw(now());
      return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
        if(disposed||lost||!visible||geometry!==capturedGeometry){reject(new Error('The preview source changed before the image was ready.'));return;}
        blob?resolve(blob):reject(new Error('The browser could not save this preview.'));
      },'image/png'));
    },
    setVisible(next) {
      const wasVisible = visible;
      visible = next === true && !disposed && !lost;
      if (!visible) {animation = null; pendingSnap = true; if (frame !== null) {cancelFrame(frame); frame = null;}}
      else if (!wasVisible) {
        if (pendingSnap && !frozen) shownReach = targetReach;
        pendingSnap = false; requestDraw();
      }
    },
    getViewSnapshot: () => ({yaw, pitch, zoomScale, fitDistance, center: [...center], visible, disposed, lost,
      shownReach, targetReach, animating: Boolean(animation), frozen, reducedMotion, fitTarget,
      bed: bedScene?.volume ?? null, display: {...display}, markerPosition: lastMarkerPosition ? [...lastMarkerPosition] : null,
      multiview, activePane, enlargedPane, panOffset:[...panOffset], selection, panes: paneViews.map(view => ({...view,panOffset:[...view.panOffset]}))}),
    dispose() {
      if (disposed) return; disposed = true;
      if (frame !== null) cancelFrame(frame); frame = null;
      animation = null;
      motionQuery?.removeEventListener?.('change',motionChanged); motionQuery = null;
      canvas.removeEventListener('webglcontextlost', contextLost); resizeObserver?.disconnect(); resources(); geometry = null; bedScene = null; lastMarkerPosition = null;
    },
  };
}
