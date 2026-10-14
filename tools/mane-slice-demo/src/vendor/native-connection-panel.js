// SPDX-License-Identifier: AGPL-3.0-or-later
// Reuse OctoPrint 1.11.8's already-bound ConnectionViewModel DOM. Moving the
// node preserves native permissions, settings, callbacks and confirmations.
// Mounting never refreshes ports, connects, disconnects or rebinds Knockout.
export function createConnectionPanelMount({document, getSnapshot, isBound = () => true}) {
  let release = null;
  const mount = host => {
    release?.();
    const wrapper = document.getElementById('connection_wrapper');
    const panel = document.getElementById('connection');
    if (!host || !wrapper?.parentNode || !panel || !wrapper.contains(panel) ||
        wrapper.contains(host)) return null;
    try { if (isBound(wrapper) !== true) return null; } catch { return null; }
    const parent = wrapper.parentNode;
    const marker = document.createComment('Mane Slice native connection location');
    parent.insertBefore(marker, wrapper);
    const guard = event => {
      if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
      let state;
      try { state = getSnapshot(); } catch { /* Deny unavailable state. */ }
      if (state?.serverOnline === true && state.authenticated === true &&
          state.stale === false && state.permissions?.status === true &&
          state.permissions.connection === true) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    let active = true;
    release = () => {
      if (!active) return;
      active = false;
      for (const type of ['click', 'submit', 'keydown']) host.removeEventListener(type, guard, true);
      // Keep the same native node, bindings and latest state. Do not restore an
      // old collapsed/permission state over an update received while mounted.
      if (marker.parentNode) {
        marker.parentNode.insertBefore(wrapper, marker);
        marker.parentNode.removeChild(marker);
      } else {
        parent.appendChild(wrapper);
      }
      release = null;
    };
    try {
      for (const type of ['click', 'submit', 'keydown']) host.addEventListener(type, guard, true);
      host.appendChild(wrapper);
    } catch {
      release();
      return null;
    }
    return release;
  };
  mount.restore = () => release?.();
  return mount;
}
