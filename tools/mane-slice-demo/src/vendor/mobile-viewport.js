// SPDX-License-Identifier: AGPL-3.0-or-later
// Classic OctoPrint may have no viewport declaration. Own only the declaration
// we create, and release it when the dashboard gives the page back to Classic.
export function createMobileViewport(document) {
  let owned = null, existing = null, original = null, applied = null;
  const content = 'width=device-width, initial-scale=1, viewport-fit=cover';
  return {
    activate() {
      if (owned || existing) return;
      const native = document.querySelector('meta[name="viewport"]');
      if (native) {
        const value = native.getAttribute('content');
        // Fixed-width or zoom-disabled declarations from Classic/other plugins
        // prevent phone breakpoints. Borrow that declaration only while open.
        if (!/(?:^|,)\s*width\s*=\s*device-width\s*(?:,|$)/i.test(value || '') || /user-scalable\s*=\s*(?:no|false|0)|maximum-scale\s*=\s*(?:1(?:\.0+)?|0(?:\.\d+)?)(?:\s*,|\s*$)/i.test(value || '')) {
          existing = native; original = value; applied = content;
          native.setAttribute('content', content);
        }
        return;
      }
      owned = document.createElement('meta');
      owned.setAttribute('name', 'viewport');
      owned.setAttribute('content', content);
      document.head.appendChild(owned);
    },
    restore() {
      owned?.remove();
      owned = null;
      if (existing && existing.getAttribute('content') === applied) {
        if (original === null) existing.removeAttribute('content');
        else existing.setAttribute('content', original);
      }
      existing = null; original = null; applied = null;
    },
  };
}
