// SPDX-License-Identifier: AGPL-3.0-or-later
import {House, Cube, SlidersHorizontal, FolderOpen, DotsThree, Clock, GearSix, PlugsConnected, ArrowRight} from '@phosphor-icons/react';
import {MOBILE_DESTINATIONS,canBrowseMobileFiles} from './mobile-navigation.js';
const ITEMS = Object.freeze([
  {key:'overview',label:'Overview',Icon:House},{key:'preview',label:'Preview',Icon:Cube},
  {key:'controls',label:'Controls',Icon:SlidersHorizontal},{key:'files',label:'Files',Icon:FolderOpen},
  {key:'more',label:'More',Icon:DotsThree}
]);

export function MobileNavigation({state,active='overview',onNavigate}) {
  const selected=MOBILE_DESTINATIONS.includes(active)?active:'overview';
  return <nav className="mobile-bottom-nav" aria-label="Mobile dashboard navigation">{ITEMS.map(({key,label,Icon})=>{
    const enabled=key!=='files'||canBrowseMobileFiles(state);
    return <button type="button" key={key} aria-label={label} aria-pressed={selected===key} disabled={!enabled} className={selected===key?'active':''} onClick={()=>{if(enabled)onNavigate?.(key);}}><Icon size={23} weight={selected===key?'fill':'regular'} aria-hidden="true"/><span>{label}</span></button>;
  })}</nav>;
}

export function MobileMoreMenu({canManageConnection=false,onSelect}) {
  return <div className="mobile-more-menu">{[
    {key:'history',label:'History',Icon:Clock},{key:'settings',label:'Settings',Icon:GearSix},
    {key:'connection',label:'Printer connection',Icon:PlugsConnected},{key:'classic',label:'Classic interface',Icon:ArrowRight}
  ].map(({key,label,Icon})=><button type="button" key={key} disabled={key==='connection'&&!canManageConnection} onClick={()=>{if(key!=='connection'||canManageConnection)onSelect?.(key);}}><Icon size={23} aria-hidden="true"/><span>{label}</span><ArrowRight size={16} aria-hidden="true"/></button>)}</div>;
}
