// SPDX-License-Identifier: AGPL-3.0-or-later
const sortKeys = new Set(['name', 'date', 'size', 'estimatedSeconds']);
const fold = value => typeof value === 'string' ? value.normalize('NFKC').toLocaleLowerCase('en') : '';
const collator = new Intl.Collator('en', {sensitivity: 'base', numeric: true});
const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const fileName = file => typeof file.display === 'string' && file.display.trim() ? file.display
  : typeof file.name === 'string' && file.name.trim() ? file.name : null;

/** Search source-provided file strings; metadata unknowns sort last in either direction. */
export function fileLibrary(files, {query = '', sort = 'name', direction = 'asc'} = {}) {
  const needle = fold(query).trim();
  const key = sortKeys.has(sort) ? sort : 'name';
  const sign = direction === 'desc' ? -1 : 1;
  return (Array.isArray(files) ? files : []).filter(file => file && typeof file === 'object')
    .map((file, index) => ({file, index}))
    .filter(({file}) => !needle || [file.name, file.display, file.path].some(value => fold(value).includes(needle)))
    .sort((a, b) => {
      const left = key === 'name' ? fileName(a.file) : numeric(a.file[key]);
      const right = key === 'name' ? fileName(b.file) : numeric(b.file[key]);
      if (left === null || right === null) return left === right ? a.index - b.index : left === null ? 1 : -1;
      const comparison = key === 'name' ? collator.compare(left, right) : left - right;
      return comparison === 0 ? a.index - b.index : comparison * sign;
    }).map(({file}) => file);
}

/** Optional images must come from an explicitly trusted HTTP(S) origin. */
export function sanitizeThumbnailUrl(value, {baseUrl, allowedOrigins = [], sourceProvided = false} = {}) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const base = new URL(baseUrl);
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) return null;
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) return null;
    let path = url.pathname;
    for (let depth = 0; depth < 3; depth++) {
      const decoded = decodeURIComponent(path);
      if (path === decoded) break;
      path = decoded;
    }
    if (path.includes('%')) return null; // Ambiguous repeated escaping is not an image permission.
    path = path.replaceAll('\\', '/');
    if (/\/api(?:\/|$)/i.test(path) || /[\u0000-\u001f\u007f]/.test(path)) return null;
    if (!/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(path) && sourceProvided !== true) return null;
    const trusted = new Set([base.origin]);
    for (const candidate of Array.isArray(allowedOrigins) ? allowedOrigins : []) {
      try {
        const origin = new URL(candidate);
        if (['http:', 'https:'].includes(origin.protocol) && !origin.username && !origin.password &&
          origin.pathname === '/' && !origin.search && !origin.hash) trusted.add(origin.origin);
      } catch { /* Malformed origin permissions fail closed. */ }
    }
    if (!trusted.has(url.origin) || base.protocol === 'https:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch { return null; }
}
