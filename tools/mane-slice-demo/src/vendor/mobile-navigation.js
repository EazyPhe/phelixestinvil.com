// SPDX-License-Identifier: AGPL-3.0-or-later
// Phone navigation changes display only and reuses the existing preferences.
import {setDashboardSectionPreference} from './dashboard-preferences.js';
export const MOBILE_DESTINATIONS = Object.freeze(['overview','preview','controls','files','more']);
export function canBrowseMobileFiles(state = {}) {
  return state.serverOnline === true && state.authenticated === true && state.permissions?.filesList === true;
}
export function revealMobileSections(preferences, destination) {
  const sections = destination === 'preview' ? ['preview'] : destination === 'controls' ? ['temperatures','motion'] : [];
  let next=preferences;
  for(const key of sections) {
    next=setDashboardSectionPreference(next,key,'hidden',false);
    next=setDashboardSectionPreference(next,key,'collapsed',false);
  }
  return next;
}
