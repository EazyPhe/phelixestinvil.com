// SPDX-License-Identifier: AGPL-3.0-or-later
export const DASHBOARD_PREFERENCES_VERSION = 1;
export const DASHBOARD_SECTIONS = Object.freeze([
  Object.freeze({key: 'temperatures', label: 'Heating & cooling'}),
  Object.freeze({key: 'overrides', label: 'Fan, speed & flow'}),
  Object.freeze({key: 'motion', label: 'Motion & extrusion'}),
  Object.freeze({key: 'preview', label: 'Print preview'}),
  Object.freeze({key: 'selectedFile', label: 'Selected file'}),
  Object.freeze({key: 'activity', label: 'Recent activity'}),
  Object.freeze({key: 'attention', label: 'Attention'}),
]);
export const DASHBOARD_SECTION_GROUPS = Object.freeze([
  Object.freeze({key: 'primary', label: 'Main controls', keys: Object.freeze(['temperatures', 'overrides', 'motion'])}),
  Object.freeze({key: 'secondary', label: 'Side panel', keys: Object.freeze(['preview', 'selectedFile', 'activity', 'attention'])}),
]);
const sectionKeys = DASHBOARD_SECTIONS.map(section => section.key);
const allowedKeys = new Set(sectionKeys);
const fields = new Set(['version', 'order', 'collapsed', 'hidden', 'compact', 'preview']);
const plain = value => value !== null && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const validSectionList = value => Array.isArray(value) && new Set(value).size === value.length &&
  [...value].every(key => typeof key === 'string' && allowedKeys.has(key));

export function defaultDashboardPreferences() {
  return {version: DASHBOARD_PREFERENCES_VERSION, order: [...sectionKeys], collapsed: [], hidden: [], compact: false, preview: 'threeD'};
}

/** Copy only the documented display schema. Unknown/corrupt versions fail closed. */
export function validateDashboardPreferences(value) {
  try {
    if (!plain(value) || Reflect.ownKeys(value).length !== fields.size ||
      Reflect.ownKeys(value).some(key => !fields.has(key)) ||
      value.version !== DASHBOARD_PREFERENCES_VERSION ||
      !validSectionList(value.order) || value.order.length !== sectionKeys.length ||
      !validSectionList(value.collapsed) || !validSectionList(value.hidden) ||
      typeof value.compact !== 'boolean' || !['threeD', 'model', 'camera'].includes(value.preview)) return null;
    return {version: DASHBOARD_PREFERENCES_VERSION, order: [...value.order], collapsed: [...value.collapsed],
      // Keep the v1 display-only storage identity/layout. Its retired camera
      // preference migrates to 3D; an existing model preference remains 2D.
      hidden: [...value.hidden], compact: value.compact, preview: value.preview === 'camera' ? 'threeD' : value.preview};
  } catch { return null; }
}

export function moveDashboardSection(preferences, key, direction) {
  const current = validateDashboardPreferences(preferences) || defaultDashboardPreferences();
  const offset = direction === 'up' || direction === -1 ? -1 : direction === 'down' || direction === 1 ? 1 : 0;
  const group = DASHBOARD_SECTION_GROUPS.find(entry => entry.keys.includes(key));
  const order = current.order.filter(entry => group?.keys.includes(entry));
  const groupIndex = order.indexOf(key), targetKey = order[groupIndex + offset];
  const index = current.order.indexOf(key), target = current.order.indexOf(targetKey);
  if (!offset || !group || groupIndex < 0 || target < 0) return current;
  [current.order[index], current.order[target]] = [current.order[target], current.order[index]];
  return current;
}

export function setDashboardSectionPreference(preferences, key, field, enabled) {
  const current = validateDashboardPreferences(preferences) || defaultDashboardPreferences();
  if (!allowedKeys.has(key) || !['collapsed', 'hidden'].includes(field) || typeof enabled !== 'boolean') return current;
  current[field] = current[field].filter(value => value !== key);
  if (enabled) current[field].push(key);
  return current;
}

function storageKey(origin, accountId) {
  if (typeof origin !== 'string' || typeof accountId !== 'string' || !accountId.trim() ||
    accountId.length > 256 || /[\u0000-\u001f\u007f]/.test(accountId)) return null;
  try {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return `mane-slice.dashboard.v1:${encodeURIComponent(url.origin)}:${encodeURIComponent(accountId)}`;
  } catch { return null; }
}

/** Browser-local display preferences; no printer commands or server writes. */
export function createDashboardPreferencesStore({storage, origin, accountId} = {}) {
  const key = storageKey(origin, accountId);
  let available = false, memory = defaultDashboardPreferences();
  try {
    if (storage === undefined) storage = globalThis.localStorage;
    available = Boolean(key && storage && typeof storage.getItem === 'function' &&
      typeof storage.setItem === 'function' && typeof storage.removeItem === 'function');
  } catch { available = false; }
  return {
    get persistent() { return available; },
    load() {
      if (available) {
        try {
          const source = storage.getItem(key);
          let parsed = null;
          if (source !== null) {
            try { parsed = JSON.parse(source); } catch { /* Corrupt saved JSON can be replaced or reset. */ }
          }
          memory = validateDashboardPreferences(parsed) || defaultDashboardPreferences();
        } catch { available = false; }
      }
      return validateDashboardPreferences(memory);
    },
    save(value) {
      const valid = validateDashboardPreferences(value);
      if (!valid) return false;
      memory = valid;
      if (!available) return false;
      try { storage.setItem(key, JSON.stringify(valid)); return true; }
      catch { available = false; return false; }
    },
    reset() {
      memory = defaultDashboardPreferences();
      if (!available) return false;
      try { storage.removeItem(key); return true; }
      catch { available = false; return false; }
    },
  };
}
