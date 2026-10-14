// SPDX-License-Identifier: AGPL-3.0-or-later
import {useId} from 'react';
import {DASHBOARD_SECTIONS, DASHBOARD_SECTION_GROUPS, defaultDashboardPreferences, validateDashboardPreferences,
  moveDashboardSection, setDashboardSectionPreference} from './dashboard-preferences.js';

/** Pure settings content. App owns account-scoped loading and persistence. */
export function DashboardPreferences({value, onChange, onReset, persistent = true}) {
  const id = useId(), preferences = validateDashboardPreferences(value) || defaultDashboardPreferences();
  const labels = new Map(DASHBOARD_SECTIONS.map(section => [section.key, section.label]));
  const change = next => { if (typeof onChange === 'function') onChange(next); };
  return <div className="dashboard-preferences">
    <p className="dialog-hint">Arrange the dashboard for this browser and OctoPrint account. Job controls and the status summary stay visible.</p>
    <div className="settings-row"><div><label htmlFor={`${id}-compact`}>Compact spacing</label><p>Fit more dashboard controls on screen.</p></div><input id={`${id}-compact`} type="checkbox" checked={preferences.compact} onChange={event => change({...preferences, compact: event.target.checked})}/></div>
    <div className="settings-row"><label htmlFor={`${id}-preview`}>Default preview</label><select id={`${id}-preview`} value={preferences.preview} onChange={event => change({...preferences, preview: event.target.value})}><option value="threeD">3D toolpath</option><option value="model">2D toolpath</option></select></div>
    {DASHBOARD_SECTION_GROUPS.map(group => {
      const order = preferences.order.filter(key => group.keys.includes(key));
      return <div className="layout-settings-group" key={group.key}><h3>{group.label}</h3><ol className="dashboard-layout-settings" aria-label={`${group.label} section order`}>{order.map((key, index) => <li key={key}>
        <div className="layout-section-name"><strong>{labels.get(key)}</strong><span>Position {index + 1}</span></div>
        <div className="layout-order-controls"><button type="button" disabled={index === 0} aria-label={`Move ${labels.get(key)} up`} onClick={() => change(moveDashboardSection(preferences, key, 'up'))}>↑</button><button type="button" disabled={index === order.length - 1} aria-label={`Move ${labels.get(key)} down`} onClick={() => change(moveDashboardSection(preferences, key, 'down'))}>↓</button></div>
        <label className="layout-toggle"><input type="checkbox" checked={preferences.collapsed.includes(key)} onChange={event => change(setDashboardSectionPreference(preferences, key, 'collapsed', event.target.checked))}/>Collapsed</label>
        <label className="layout-toggle"><input type="checkbox" checked={preferences.hidden.includes(key)} onChange={event => change(setDashboardSectionPreference(preferences, key, 'hidden', event.target.checked))}/>Hidden</label>
      </li>)}</ol></div>;
    })}
    <div className="settings-row"><p>{persistent ? 'Only display preferences are saved locally. No printer settings are changed.' : 'Local saving is unavailable. Changes last for this page session.'}</p><button type="button" onClick={() => {if (typeof onReset === 'function') onReset();}}>Reset layout</button></div>
  </div>;
}
