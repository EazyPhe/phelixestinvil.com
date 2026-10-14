// SPDX-License-Identifier: AGPL-3.0-or-later
import {useState} from 'react';
import {Fan,Gauge,GearSix,Pause,Play,SlidersHorizontal,Stop} from '@phosphor-icons/react';
import {TargetControl,OverrideControl} from './DashboardControls.jsx';
import {jobStatusStrip} from './job-status-strip.js';
import './preview-workspace.css';
const number=value=>typeof value==='number'&&Number.isFinite(value)?String(Number(value.toFixed(1))):'—';
export function PreviewWorkspaceControls({state,dispatch,onManageConnection,layer=null,z=null}) {
  const [drawer,setDrawer]=useState(false),status=jobStatusStrip(state);
  const safeDispatch=action=>{if(typeof dispatch==='function')dispatch(action);};
  const action=state.mode==='printing'?'PAUSE':state.mode==='paused'?'RESUME':'START';
  const allowed=typeof dispatch==='function'&&status.fresh&&!state.busy?.job&&(action==='PAUSE'?state.canPause:action==='RESUME'?state.canResume:state.canStart)===true;
  const cancel=typeof dispatch==='function'&&status.fresh&&!state.busy?.job&&state.canCancel===true;
  const controlState={...state,canAdjust:typeof dispatch==='function'&&status.fresh&&state.canAdjust===true};
  return <div className={`preview-workspace${drawer?' workspace-drawer-open':''}`} aria-label="Expanded print workspace">
    <div className={`preview-workspace-status ${status.tone}`}>
      <div className="workspace-job"><strong>{status.label}</strong><span title={status.fileDetail}>{status.file}</span><b>{status.progress}</b><span>{status.remaining}</span></div>
      <div className="workspace-readings"><span>Reported layer <strong>{status.authorized&&Number.isInteger(layer)?layer+1:'—'}</strong></span><span>Z <strong>{status.authorized?number(z):'—'} mm</strong></span>{status.thermals.filter(item=>item.key!=='bed'||state.profile?.hasBed).map(item=><span key={item.key} title={item.detail}>{item.label} <strong>{item.text}</strong></span>)}<span title={status.fanDetail}>Commanded fan <strong>{status.fan}</strong></span><span>Speed / flow <strong>{status.authorized?number(state.speed):'—'} / {status.authorized?number(state.flow):'—'}%</strong></span></div>
      <div className={`workspace-freshness ${status.fresh?'':'stale'}`} role="status">{status.fresh?'Realtime updates':status.authorized?'Updates unavailable · last received readings':'Sign in with Status permission to view printer data'}{status.authorized&&Number.isFinite(state.lastReceived)&&<time dateTime={new Date(state.lastReceived).toISOString()}> · {new Date(state.lastReceived).toLocaleTimeString()}</time>}</div>
    </div>
    <div className="workspace-actions" role="group" aria-label="Physical print controls">
      <button type="button" className="accent" disabled={!allowed} onClick={()=>{if(allowed)safeDispatch({type:action});}}>{action==='PAUSE'?<Pause size={18}/>:<Play size={18}/>} {action==='PAUSE'?'Pause print':action==='RESUME'?'Resume print':'Start print'}</button>
      <button type="button" className="cancel" disabled={!cancel} onClick={()=>{if(cancel)safeDispatch({type:'CANCEL'});}}><Stop size={18}/>Cancel print</button>
      <button type="button" disabled={!status.authorized} aria-label={drawer?'Hide controls':'Print controls & charts'} aria-expanded={drawer&&status.authorized} onClick={()=>setDrawer(value=>!value)}><SlidersHorizontal size={18}/><span className="workspace-controls-full-label">{drawer?'Hide controls':'Print controls & charts'}</span><span className="workspace-controls-phone-label" aria-hidden="true">{drawer?'Hide':'Controls'}</span></button>
      {onManageConnection&&<button type="button" className="workspace-connection" disabled={!state.authenticated||!state.permissions?.connection||state.serverOnline!==true} onClick={onManageConnection}>Connection</button>}
    </div>
    {drawer&&status.authorized&&<div className="workspace-controls-drawer" aria-label="Expanded temperature and override controls"><p>These controls change the printer. Preview layer playback changes only the display.</p><div className={`workspace-heaters ${state.profile?.hasBed?'':'single-heater'}`}><TargetControl idPrefix="preview" name="Nozzle" control="nozzle" reading={state.nozzle} limit={state.profile?.toolLimit} state={controlState} dispatch={dispatch}/>{state.profile?.hasBed&&<TargetControl idPrefix="preview" name="Bed" control="bed" reading={state.bed} limit={state.profile?.bedLimit} state={controlState} dispatch={dispatch}/>}</div><div className="workspace-overrides"><OverrideControl name="Part cooling fan" control="fan" Icon={Fan} value={state.fan} state={controlState} dispatch={dispatch}/><OverrideControl name="Print speed override" control="speed" Icon={Gauge} value={state.speed} state={controlState} dispatch={dispatch}/><OverrideControl name="Extrusion flow override" control="flow" Icon={GearSix} value={state.flow} state={controlState} dispatch={dispatch}/></div></div>}
  </div>;
}
