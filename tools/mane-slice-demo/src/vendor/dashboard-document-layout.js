// SPDX-License-Identifier: AGPL-3.0-or-later
// Confine Classic's desktop overflow only while the fixed dashboard is open.
export function createDashboardDocumentLayout(document) {
  let active = false, owned = [];
  return {
    activate() {
      if (active) return;
      active = true;
      for (const node of [document.documentElement, document.body]) {
        if (node && !node.classList.contains('mane-slice-open')) {
          node.classList.add('mane-slice-open'); owned.push(node);
        }
      }
    },
    restore() {
      for (const node of owned) node.classList.remove('mane-slice-open');
      owned = []; active = false;
    },
  };
}
