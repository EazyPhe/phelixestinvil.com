// SPDX-License-Identifier: AGPL-3.0-or-later
// This schema stores display choices only. Never store a file, layer, geometry,
// selected segment, printer target, telemetry value or authentication material.
export const PREVIEW_PREFERENCES_VERSION = 1;
const plain = value => value && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const vector = value => Array.isArray(value) && value.length === 3 && value.every(v => finite(v) && Math.abs(v) <= 1e9);
const cameraFields = new Set(['yaw', 'pitch', 'zoomScale', 'panOffset', 'fitTarget', 'panes']);
const viewFields = new Set(['yaw', 'pitch', 'zoomScale', 'panOffset']);
function cameraView(value) {
  if (!plain(value) || Object.keys(value).length !== viewFields.size || Object.keys(value).some(key => !viewFields.has(key)) ||
    !finite(value.yaw) || !finite(value.pitch) || Math.abs(value.yaw) > 1e6 || Math.abs(value.pitch) > 1e6 ||
    !finite(value.zoomScale) || value.zoomScale < .001 || value.zoomScale > 20 || !vector(value.panOffset)) return null;
  return {yaw:value.yaw, pitch:value.pitch, zoomScale:value.zoomScale, panOffset:[...value.panOffset]};
}
export function validatePreviewCamera(value) {
  if (value === null) return null;
  if (!plain(value) || Object.keys(value).length !== cameraFields.size || Object.keys(value).some(key => !cameraFields.has(key)) ||
    !['bed','toolpath','layer'].includes(value.fitTarget) || !Array.isArray(value.panes) || value.panes.length !== 4) return null;
  const view = cameraView({yaw:value.yaw,pitch:value.pitch,zoomScale:value.zoomScale,panOffset:value.panOffset});
  const panes = value.panes.map(cameraView);
  return view && panes.every(Boolean) ? {...view,fitTarget:value.fitTarget,panes} : null;
}
export function defaultPreviewPreferences() {
  return {version:PREVIEW_PREFERENCES_VERSION,source:'threeD',layout:'single',linkedLayers:false,
    native2DLocked:true,native2DPreset:'clean',threeD:{camera:null,displayMode:'whole',futureOpacity:.18,marker:true,followActive:false,colorMode:'progress'}};
}
const fields = new Set(Object.keys(defaultPreviewPreferences()));
const threeDFields = new Set(Object.keys(defaultPreviewPreferences().threeD));
export function validatePreviewPreferences(value) {
  try {
    if (!plain(value) || Object.keys(value).length !== fields.size || Object.keys(value).some(key => !fields.has(key)) ||
      value.version !== PREVIEW_PREFERENCES_VERSION || !['threeD','model'].includes(value.source) || !['single','multi'].includes(value.layout) ||
      typeof value.linkedLayers !== 'boolean' || typeof value.native2DLocked !== 'boolean' || !['clean','travel','neighbors'].includes(value.native2DPreset)) return null;
    const d=value.threeD;
    if (!plain(d) || Object.keys(d).length !== threeDFields.size || Object.keys(d).some(key => !threeDFields.has(key)) ||
      !['whole','through','layer','last5','last10'].includes(d.displayMode) || !finite(d.futureOpacity) || d.futureOpacity < 0 || d.futureOpacity > 1 ||
      typeof d.marker !== 'boolean' || typeof d.followActive !== 'boolean' || !['progress','tool','feedrate'].includes(d.colorMode)) return null;
    const camera=validatePreviewCamera(d.camera);
    if (d.camera !== null && !camera) return null;
    return {version:PREVIEW_PREFERENCES_VERSION,source:value.source,layout:value.layout,linkedLayers:value.linkedLayers,
      native2DLocked:value.native2DLocked,native2DPreset:value.native2DPreset,threeD:{camera,displayMode:d.displayMode,
        futureOpacity:d.futureOpacity,marker:d.marker,followActive:d.followActive,colorMode:d.colorMode}};
  } catch { return null; }
}
export function mergePreviewPreferences(value, patch={}) {
  const current=validatePreviewPreferences(value)||defaultPreviewPreferences();
  if (!plain(patch) || Object.keys(patch).some(key => !fields.has(key))) return current;
  return validatePreviewPreferences({...current,...patch,threeD:patch.threeD ? {...current.threeD,...patch.threeD} : current.threeD}) || current;
}
export function createPreviewPreferencesStore({storage,origin,accountId}={}) {
  let key=null,available=false,memory=defaultPreviewPreferences();
  try {
    const url=new URL(origin);
    if (['http:','https:'].includes(url.protocol) && !url.username && !url.password && typeof accountId==='string' && accountId.trim() && accountId.length<=256 && !/[\u0000-\u001f\u007f]/.test(accountId))
      key=`mane-slice.preview.v1:${encodeURIComponent(url.origin)}:${encodeURIComponent(accountId)}`;
    if(storage===undefined)storage=globalThis.localStorage;
    available=Boolean(key&&storage&&typeof storage.getItem==='function'&&typeof storage.setItem==='function'&&typeof storage.removeItem==='function');
  } catch { /* Private/storage-restricted sessions retain local display state. */ }
  return {get persistent(){return available;},load(){
    if(available)try {const raw=storage.getItem(key);memory=raw===null?defaultPreviewPreferences():validatePreviewPreferences(JSON.parse(raw))||defaultPreviewPreferences();}
      catch {available=false;memory=defaultPreviewPreferences();}
    return validatePreviewPreferences(memory);
  },save(value){const valid=validatePreviewPreferences(value);if(!valid)return false;memory=valid;if(!available)return false;
    try{storage.setItem(key,JSON.stringify(valid));return true;}catch{available=false;return false;}
  },reset(){memory=defaultPreviewPreferences();if(!available)return false;try{storage.removeItem(key);return true;}catch{available=false;return false;}}};
}
