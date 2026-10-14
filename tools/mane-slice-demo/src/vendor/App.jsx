import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {TemperatureChart} from './TemperatureChart.jsx';
import {TargetControl,OverrideControl} from './DashboardControls.jsx';
import {JobStatusStrip} from './JobStatusStrip.jsx';
import {PreviewPanel} from './PreviewPanel.jsx';
import {statusSummary} from './status-summary.js';
import {fileLibrary, sanitizeThumbnailUrl} from './file-library.js';
import {createDashboardPreferencesStore, DASHBOARD_SECTIONS, setDashboardSectionPreference} from './dashboard-preferences.js';
import {DashboardPreferences} from './DashboardPreferences.jsx';
import {FinishEstimate, BeforePrintSummary} from './JobInsights.jsx';
import {MobileNavigation, MobileMoreMenu} from './MobileNavigation.jsx';
import {canBrowseMobileFiles,revealMobileSections} from './mobile-navigation.js';
import { Cube, House, FolderOpen, SlidersHorizontal, Clock, GearSix, ThermometerSimple, Waves, Fan, Gauge, Pause, Play, Stop, Plus, Minus, UploadSimple, CheckCircle, Info, X, ArrowRight, WarningCircle, ArrowsOut, Package } from '@phosphor-icons/react';
import './styles.css';
import './mobile-shell.css';
import './mobile-controls.css';
import './mobile-panels.css';
const modes = { loading:'Connecting', printing:'Printing', paused:'Paused', idle:'Ready', disconnected:'Disconnected', error:'Printer error', offline:'Server offline' };
const number = (v, digits=0) => Number.isFinite(v) ? v.toFixed(digits) : '—';
const time = v => new Date(v).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const duration = v => !Number.isFinite(v) ? '—' : Math.floor(v/60) >= 60 ? `${Math.floor(v/3600)}h ${Math.floor(v/60)%60}m` : `${Math.floor(v/60)}m`;

function PreheatControls({state,dispatch}) {
  const profiles=state.preheatProfiles||[],[selection,setSelection]=useState('PLA');
  useEffect(()=>{if(!profiles.some(p=>p.name===selection))setSelection(profiles[0]?.name||'');},[profiles,selection]);
  const selected=profiles.find(p=>p.name===selection),enabled=state.canMove&&state.profile.hasBed===true&&state.profile.toolCount>=1&&!state.busy.preheat&&!state.busy['control:nozzle']&&!state.busy['control:bed'];
  return <div className="preheat-controls" role="group" aria-label="Material preheat"><div className="preheat-choice"><label htmlFor="preheat-profile"><ThermometerSimple size={18} aria-hidden="true"/>Preheat profile</label><select id="preheat-profile" disabled={!profiles.length||!!state.busy.preheat} value={selection} onChange={e=>setSelection(e.target.value)}>{!profiles.length&&<option value="">No saved profiles</option>}{profiles.map(p=><option key={p.name} value={p.name}>{p.name}</option>)}</select></div><div className="preheat-targets" aria-live="polite"><span>Nozzle <strong>{number(selected?.extruder)}°C</strong></span><span>Bed <strong>{number(selected?.bed)}°C</strong></span></div><button className="accent" disabled={!enabled||!selected} onClick={()=>{if(enabled&&selected)dispatch({type:'PREHEAT',name:selected.name});}}>{state.busy.preheat?'Sending targets…':`Preheat${selected?` ${selected.name}`:''}`}</button><p>{profiles.length?'Sets nozzle and bed targets together · available when idle.':'Add material profiles in OctoPrint’s temperature settings.'}</p></div>;
}
const jogDirections = {
  xMinus:{axis:'X',sign:-1,word:'Left',rotation:180},
  xPlus:{axis:'X',sign:1,word:'Right',rotation:0},
  yMinus:{axis:'Y',sign:-1,word:'Front',rotation:90},
  yPlus:{axis:'Y',sign:1,word:'Back',rotation:-90},
  zMinus:{axis:'Z',sign:-1,word:'Down',rotation:90},
  zPlus:{axis:'Z',sign:1,word:'Up',rotation:-90}
};
function DirectionGuide({direction,distance}) {
  const selected=jogDirections[direction];
  return <figure className="direction-guide" aria-label="Tool direction guide">
    <figcaption>Tool direction guide</figcaption>
    <svg viewBox="0 0 235 148" role="img" aria-label="Top view of tool directions with a separate Z height guide">
      <rect className="guide-bed" x="29" y="23" width="126" height="102" rx="5"/>
      <path className="guide-grid" d="M54 23v102M79 23v102M104 23v102M129 23v102M29 49h126M29 75h126M29 101h126"/>
      <text className="guide-label" x="92" y="14" textAnchor="middle">BACK</text><text className="guide-label" x="92" y="141" textAnchor="middle">FRONT</text>
      {[['xMinus','M78 75H39m0 0 8-7m-8 7 8 7'],['xPlus','M106 75h39m0 0-8-7m8 7-8 7'],['yPlus','M92 61V32m0 0-7 8m7-8 7 8'],['yMinus','M92 89v27m0 0-7-8m7 8 7-8']].map(([key,d])=><path key={key} className={`guide-arrow ${direction===key?'highlight':''}`} d={d}/>)}
      <path className="guide-tool" d="M84 67h16v10l-8 9-8-9z"/>
      <text className="guide-axis" x="13" y="80">X</text><text className="guide-axis" x="159" y="80">X</text>
      <path className="guide-rail" d="M202 25v95M183 125h38"/>
      <path className={`guide-arrow ${direction==='zPlus'?'highlight':''}`} d="M202 62V31m0 0-7 8m7-8 7 8"/>
      <path className={`guide-arrow ${direction==='zMinus'?'highlight':''}`} d="M202 84v31m0 0-7-8m7 8 7-8"/>
      <path className="guide-tool" d="M194 67h16v10l-8 9-8-9z"/>
      <text className="guide-label" x="202" y="14" textAnchor="middle">Z HEIGHT</text><text className="guide-label" x="202" y="141" textAnchor="middle">BED</text>
    </svg>
    <p className="guide-selection">{selected?`${selected.word} · ${selected.axis}${selected.sign<0?'−':'+'}${Number.isFinite(distance)?` · ${distance} mm per press`:''}`:'Hover or focus a direction to see its axis'}</p>
    <p className="guide-explanation">Direction reference, not measured position. On a moving-bed printer, the bed can travel opposite to Y tool direction.</p>
  </figure>;
}
function Motion({state,dispatch,openClassic}) {
  const [step,setStep]=useState('1'),[customStep,setCustomStep]=useState('5'),[amount,setAmount]=useState('5'),[direction,setDirection]=useState(null),[centerAction,setCenterAction]=useState(null);
  const enabled=state.canMove&&!state.busy.motion,rawStep=step==='custom'?customStep:step,distance=Number(rawStep),stepValid=rawStep!==''&&Number.isFinite(distance)&&distance>0&&distance<=100;
  const centering=state.centering||{},canCenter=enabled&&centering.available,extrusionValid=amount!==''&&Number.isFinite(Number(amount))&&Number(amount)>0&&Number(amount)<=10;
  useEffect(()=>{if(!canCenter)setCenterAction(null);},[canCenter]);
  const jogButton=key=>{
    const item=jogDirections[key];
    return <button className={`direction-button ${key}`} disabled={!enabled||!stepValid} aria-label={`Jog ${item.axis} ${item.sign<0?'minus':'plus'}`} title={`${item.word}: ${item.axis}${item.sign<0?'−':'+'}`} onMouseEnter={()=>setDirection(key)} onMouseLeave={()=>setDirection(null)} onFocus={()=>setDirection(key)} onBlur={()=>setDirection(null)} onClick={()=>{if(enabled&&stepValid)dispatch({type:'JOG',axis:item.axis.toLowerCase(),distance:item.sign*distance});}}><ArrowRight size={23} aria-hidden="true" style={{transform:`rotate(${item.rotation}deg)`}}/><span>{item.word} <strong>{item.axis}{item.sign<0?'−':'+'}</strong></span></button>;
  };
  return <section className="motion section" id="motion-controls">
    <div className="section-heading"><h2>Motion &amp; Extrusion</h2><span><Info size={16}/>{enabled?'Manual controls ready':'Available when idle'}</span></div>
    <div className="motion-grid">
      <div className="motion-jog">
        <div className="jog-heading"><div><h3>Jog the tool</h3><p>{stepValid?`${distance} mm per press`:'Choose a valid step distance'}</p></div><div className="jog-step-group"><div><label htmlFor="jog-step">Step (mm)</label><select id="jog-step" disabled={!enabled} value={step} onChange={e=>setStep(e.target.value)}><option value=".1">0.1</option><option value="1">1</option><option value="10">10</option><option value="100">100</option><option value="custom">Custom</option></select></div>{step==='custom'&&<div className="custom-step"><label htmlFor="jog-custom-step">Custom (mm)</label><input id="jog-custom-step" aria-label="Custom jog step" aria-describedby="jog-step-hint" aria-invalid={!stepValid} type="number" inputMode="decimal" min="0" max="100" step="any" value={customStep} disabled={!enabled} onChange={e=>setCustomStep(e.target.value)}/></div>}</div></div>
        <p id="jog-step-hint" className={`jog-step-hint ${!stepValid?'invalid':''}`} role={!stepValid?'alert':undefined}>{!stepValid?'Enter a step greater than 0 and no more than 100 mm.':distance===100?'100 mm per press · check clearance before jogging.':'Arrows show tool direction from the front of the printer.'}</p>
        <div className="jog-layout"><div className="xy-jog" role="group" aria-label="X and Y tool direction">{jogButton('yPlus')}{jogButton('xMinus')}<div className="xy-reference" aria-hidden="true"><span>XY</span><small>TOP VIEW</small></div>{jogButton('xPlus')}{jogButton('yMinus')}</div><div className="z-jog" role="group" aria-label="Z tool height">{jogButton('zPlus')}<span className="z-axis-label">Z height</span>{jogButton('zMinus')}</div><DirectionGuide direction={direction} distance={stepValid?distance:null}/></div>
      </div>
      <div className="home-group"><label>Home &amp; Center</label><div><button disabled={!enabled} onClick={()=>dispatch({type:'HOME'})}>Home XYZ</button><button disabled={!canCenter} onClick={()=>setCenterAction('HOME_CENTER')}>Home + Center</button><button disabled={!canCenter} onClick={()=>setCenterAction('CENTER')}>Center</button><button onClick={()=>openClassic('control')}>More controls</button></div><p className="motion-hint">{centering.available?centering.targetLabel||'Uses this printer’s configured center.':'Center controls require a configured printer recipe.'}</p></div>
      <div className="extrusion"><label htmlFor="extrusion-amount">Extrusion (mm)</label><div><button disabled={!enabled||!extrusionValid} onClick={()=>dispatch({type:'EXTRUDE',amount:Number(amount)})}>Extrude</button><input id="extrusion-amount" aria-label="Extrusion amount" type="number" inputMode="decimal" min=".1" max="10" step=".1" value={amount} disabled={!enabled} onChange={e=>setAmount(e.target.value)}/><button disabled={!enabled||!extrusionValid} onClick={()=>dispatch({type:'EXTRUDE',amount:-Number(amount)})}>Retract</button></div><p className="motion-hint">Up to 10 mm per request. Heat the nozzle before extruding.</p></div>
    </div>
    <p className="motion-status">Job Z: {number(state.projectedZ,2)} mm <span>Reported job coordinate · measured XYZ position unavailable</span></p>
    {centerAction&&<Dialog title={centerAction==='HOME_CENTER'?'Home + Center':'Center'} onClose={()=>setCenterAction(null)}><p>{centerAction==='HOME_CENTER'?centering.homeConfirmation:centering.centerConfirmation}</p><div className="dialog-actions"><button onClick={()=>setCenterAction(null)}>Cancel</button><button className="accent" disabled={!canCenter} onClick={()=>{if(canCenter){const action=centerAction;setCenterAction(null);dispatch({type:action,confirmed:true});}}}>{centerAction==='HOME_CENTER'?'Home + Center':'Center'}</button></div></Dialog>}
  </section>;
}
function Dialog({title,children,onClose,wide=false}) {
  const ref=useRef(null),titleId=useId();
  useEffect(()=>{
    const previous=document.activeElement;
    ref.current.querySelector('button')?.focus();
    const keydown=e=>{
      if(document.querySelector('.modal.in'))return;
      if(e.key==='Escape'){e.preventDefault();onClose();}
      if(e.key==='Tab'){
        const items=[...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')];
        if(!items.length)return;
        const first=items[0],last=items[items.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    };
    document.addEventListener('keydown',keydown);
    return()=>{document.removeEventListener('keydown',keydown);previous?.focus();};
  },[]);
  // Avoid the browser top layer so native reauthentication/confirmation modals
  // at z-index1050 stay above the dashboard's stacking context at1000.
  return <div className="dashboard-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose();}}><dialog open ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={wide?'wide':''}><div className="dialog-heading"><h2 id={titleId}>{title}</h2><button aria-label="Close dialog" onClick={onClose}><X size={22}/></button></div>{children}</dialog></div>;
}
function ConnectionControls({state,mountConnectionPanel,openClassic}) {
  const host=useRef(null),[mounted,setMounted]=useState(false);
  const permitted=state.permissions.connection===true;
  useLayoutEffect(()=>{
    if(!permitted){setMounted(false);return;}
    let cleanup=null;
    try{cleanup=mountConnectionPanel?.(host.current);}catch{/* Keep the classic fallback available if the native panel cannot be mounted. */}
    setMounted(typeof cleanup==='function');
    return()=>{if(typeof cleanup==='function')cleanup();};
  },[mountConnectionPanel,permitted]);
  const current=state.serverOnline&&!state.stale&&state.permissions.status;
  const printerState=state.permissions.status?state.stateText||'Not reported':'Status permission required';
  return <div className="connection-dialog">
    <div className="connection-summary" aria-label="Connection status">
      <div><span>OctoPrint server</span><strong><i className={`dot ${state.serverOnline?'online':'offline'}`}/>{state.serverOnline?'Online':'Offline'}</strong><small>{state.serverOnline?state.stale?'Waiting for fresh updates':'Receiving realtime updates':'Dashboard connection interrupted'}</small></div>
      <div><span>Printer state</span><strong>{printerState}</strong><small>{current?'Reported by OctoPrint':'Last reported state · fresh updates required'}</small></div>
    </div>
    {state.errorText&&state.permissions.status&&<p className="connection-error" role="status">{state.errorText}</p>}
    <p className="connection-explanation">Choose the serial port, baud rate, and printer profile using OctoPrint’s connection controls. Connecting can start the printer’s normal firmware handshake.</p>
    {!permitted&&<p className="connection-unavailable" role="status">Connection permission required. Ask your OctoPrint administrator for access.</p>}
    <fieldset className="connection-native-frame" disabled={!state.serverOnline||state.stale||!state.permissions.status||!permitted} aria-label="Native OctoPrint connection controls"><div className="connection-native" ref={host}/></fieldset>
    {permitted&&!mounted&&<div className="connection-unavailable"><p>OctoPrint’s connection panel is unavailable in this view.</p><button onClick={()=>openClassic('connection')}>Open classic connection controls <ArrowRight size={16}/></button></div>}
    {mounted&&(!state.serverOnline||state.stale)&&<p className="connection-unavailable" role="status">Fresh server updates are required before changing the connection.</p>}
  </div>;
}
function FileThumbnail({url}) {
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[url]);
  return url&&!failed?<img className="file-thumbnail" src={url} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<Package size={27} aria-hidden="true"/>;
}
function DashboardSection({sectionKey,label,collapsed,onToggle,children}) {
  const id=useId();
  return <div className={`dashboard-section-slot ${collapsed?'is-collapsed':''}`} data-section={sectionKey}><div className="section-display-controls">{collapsed&&<strong>{label}</strong>}<button className="text-button" aria-label={`${collapsed?'Expand':'Collapse'} ${label}`} aria-expanded={!collapsed} aria-controls={id} onClick={onToggle}>{collapsed?'Expand':'Collapse'}</button></div><div id={id} hidden={collapsed}>{!collapsed&&children}</div></div>;
}
export function App(props) {
  const state=useSyncExternalStore(props.adapter.subscribe,props.adapter.getSnapshot);
  return <Dashboard key={state.authenticated?state.accountId||'authenticated-session':'signed-out'} {...props} state={state}/>;
}
function Dashboard({adapter,state,openClassic,mountConnectionPanel,mountGcodePanel,getToolpathSource,fixture=false}) {
  const [modal,setModal]=useState(null),[query,setQuery]=useState(''),[sort,setSort]=useState('name'),[direction,setDirection]=useState('asc'),[toast,setToast]=useState(''),[mobileDestination,setMobileDestination]=useState('overview'),fileInput=useRef(null);
  const preferenceStore=useMemo(()=>createDashboardPreferencesStore({origin:window.location.origin,accountId:state.accountId}),[state.accountId]);
  const [preferences,setPreferences]=useState(()=>preferenceStore.load());
  const changePreferences=next=>{preferenceStore.save(next);setPreferences(next);};
  const resetPreferences=()=>{preferenceStore.reset();setPreferences(preferenceStore.load());};
  const summary=statusSummary(state);
  const visibleFiles=useMemo(()=>fileLibrary(state.files,{query,sort,direction}),[state.files,query,sort,direction]);
  const labels=new Map(DASHBOARD_SECTIONS.map(section=>[section.key,section.label]));
  const summaryAction=()=>{if(summary.action?.type==='connection')setModal('connection');else if(summary.action?.type==='files')showFiles();else openClassic();};
  const revealMotion=()=>{let next=setDashboardSectionPreference(preferences,'motion','hidden',false);next=setDashboardSectionPreference(next,'motion','collapsed',false);changePreferences(next);requestAnimationFrame(()=>document.getElementById('motion-controls')?.scrollIntoView({behavior:'smooth',block:'center'}));};
  const dispatch=async action=>{try{const result=await adapter.dispatch(action);if(result?.message)setToast(result.message);}catch(error){setToast(error.message||'Request failed. Check OctoPrint before trying again.');}};
  useEffect(()=>{if(state.lastCommand?.message)setToast(state.lastCommand.message);},[state.lastCommand]);useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),6000);return()=>clearTimeout(timer);},[toast]);
  useEffect(()=>{if(!state.authenticated){setModal(null);setQuery('');}else if(!state.permissions.filesList){setModal(current=>current==='files'?null:current);setQuery('');}},[state.authenticated,state.permissions.filesList]);
  const canManageConnection=state.serverOnline&&state.authenticated;
  const printerConnected=state.serverOnline&&!state.stale&&["idle","printing","paused"].includes(state.mode);
  const selected=state.jobFile,filename=selected?.display||selected?.name||'No file selected';
  const showFiles=()=>{setQuery('');setModal('files');adapter.refreshFiles().catch(error=>setToast(error.message));};
  const upload=async event=>{const file=event.target.files?.[0];event.target.value='';if(file){await dispatch({type:'UPLOAD',file});if(state.permissions.filesList)showFiles();}};
  const fullscreen=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{setToast('Full-screen view is unavailable in this browser panel.');}};
  const nav=[{name:'Overview',Icon:House,action:()=>{setModal(null);document.getElementById('mane-slice-dashboard-root').scrollTo({top:0,behavior:'smooth'});}},{name:'Files',Icon:FolderOpen,action:showFiles},{name:'Controls',Icon:SlidersHorizontal,action:revealMotion},{name:'History',Icon:Clock,action:()=>setModal('history')},{name:'Settings',Icon:GearSix,action:()=>setModal('settings')}];
  const mobileNavigate=key=>{
    if(key==='files'&&!canBrowseMobileFiles(state))return;
    setMobileDestination(key);
    if(key==='overview'){nav[0].action();return;}
    if(key==='files'){showFiles();return;}
    if(key==='more'){setModal('more');return;}
    if(key==='preview'||key==='controls'){
      setModal(null);changePreferences(revealMobileSections(preferences,key));
      requestAnimationFrame(()=>document.querySelector(key==='preview'?'#mane-slice-dashboard-root [data-section="preview"]':'#mane-slice-dashboard-root [data-section="temperatures"]')?.scrollIntoView({behavior:'smooth',block:'start'}));
    }
  };
  const alert=!state.authenticated?'Sign in to OctoPrint to view and control your printer':!state.permissions.status?'Printer status permission required':state.stale?'Updates interrupted · controls paused':state.mode==='error'?'Printer reports an error · review classic OctoPrint':state.mode==='disconnected'?'Printer connection unavailable':'No reported alerts';
  const sections={
    temperatures: <section className="heating section"><div className="section-heading"><h2>Heating &amp; Cooling</h2><span>Actual <i className="legend actual"/> Target <i className="legend target"/></span></div><PreheatControls state={state} dispatch={dispatch}/><div className={`thermal-grid ${!state.profile.hasBed?'single-heater':''}`}><TargetControl name="Nozzle" control="nozzle" reading={state.nozzle} limit={state.profile.toolLimit} state={state} dispatch={dispatch}/>{state.profile.hasBed&&<TargetControl name="Bed" control="bed" reading={state.bed} limit={state.profile.bedLimit} state={state} dispatch={dispatch}/>}</div></section>,
    overrides: <div className="overrides section"><OverrideControl name="Part cooling fan" control="fan" Icon={Fan} value={state.fan} state={state} dispatch={dispatch}/><OverrideControl name="Print speed override" control="speed" Icon={Gauge} value={state.speed} state={state} dispatch={dispatch}/><OverrideControl name="Extrusion flow override" control="flow" Icon={GearSix} value={state.flow} state={state} dispatch={dispatch}/></div>,
    motion: <Motion state={state} dispatch={dispatch} openClassic={openClassic}/>,
    preview: <PreviewPanel state={state} dispatch={dispatch} onManageConnection={()=>setModal('connection')} openClassic={openClassic} mountGcodePanel={mountGcodePanel} getToolpathSource={getToolpathSource} fixture={fixture} defaultSource={preferences.preview}/>,
    selectedFile: <section className="selected-file section"><h2>Selected file</h2><p title={filename}>{filename}</p><div><button disabled={!state.serverOnline||!state.authenticated||!state.permissions.filesList} onClick={showFiles}><FolderOpen size={19}/>Browse files</button><button disabled={!state.serverOnline||!state.authenticated||state.stale||!state.permissions.filesUpload||state.busy['file:upload']} onClick={()=>fileInput.current.click()}><UploadSimple size={19}/>Upload</button></div></section>,
    activity: <section className="activity section"><div className="section-heading"><h2>Recent activity</h2><button className="text-button cyan" onClick={()=>setModal('history')}>View all <ArrowRight size={17}/></button></div><ol>{state.activity.slice(0,3).map((entry,i)=><li key={entry.id}><i className={`dot ${i===0?'cyan-dot':'offline'}`}/><time>{typeof entry.time==='string'?entry.time:time(entry.time)}</time><span>{entry.message}</span></li>)}</ol>{!state.activity.length&&<p className="empty-message">No dashboard activity yet.</p>}</section>,
    attention: <section className="attention section"><h2>Attention</h2><div>{state.mode==='error'?<WarningCircle size={32} weight="fill" className="red"/>:state.stale||!state.authenticated?<Info size={30} className="muted"/>:<CheckCircle size={32} weight="fill" className="green"/>}<span>{alert}</span></div></section>
  };
  const renderSections=keys=>preferences.order.filter(key=>keys.includes(key)&&!preferences.hidden.includes(key)).map(key=><DashboardSection key={key} sectionKey={key} label={labels.get(key)} collapsed={preferences.collapsed.includes(key)} onToggle={()=>changePreferences(setDashboardSectionPreference(preferences,key,'collapsed',!preferences.collapsed.includes(key)))}>{sections[key]}</DashboardSection>);
  return <div className={`app ${preferences.compact?'compact':''}`}><header className="topbar"><a className="brand" href="#mane-slice" onClick={e=>{e.preventDefault();setModal(null);}} aria-label="Mane Slice overview"><Cube size={51} weight="duotone"/><span>Mane <strong>Slice</strong></span></a><div className="product-meta"><span>OctoPrint dashboard</span><small>Printer profile: {state.profileName||'Unavailable'}</small></div><div className="connection-status"><span><i className={`dot ${state.serverOnline?'online':'offline'}`}/>{state.serverOnline?'Server online':'Server offline'}</span><span><i className={`dot ${printerConnected?'online':'offline'}`}/>{printerConnected?'Printer connected':modes[state.mode]||'Status unavailable'}</span></div><button className="connection-button" disabled={!canManageConnection} onClick={()=>setModal('connection')}>Printer connection<small>Port, profile &amp; connect controls</small></button></header>
    <div className="demo-strip"><span><span className="demo-label">{fixture?'Browser simulation':'Live dashboard'}</span><span className="strip-divider">/</span>{state.authenticated?state.stale?'Waiting for fresh updates':'Generated sample readings':'Sign in through classic OctoPrint'}</span><button className="text-button" onClick={()=>openClassic()}><ArrowRight size={16}/>Open classic interface</button></div>
    <div className="shell"><aside className="sidebar"><nav aria-label="Dashboard navigation">{nav.map(({name,Icon,action})=><button key={name} aria-label={name} title={name} className={`${(modal===null&&name==='Overview')||modal===name.toLowerCase()?'active':''}`} disabled={name==='Files'&&(!state.serverOnline||!state.authenticated||!state.permissions.filesList)} onClick={action}><Icon size={25} weight={name==='Overview'&&!modal?'fill':'regular'}/><span>{name}</span></button>)}</nav><div className="sidebar-bottom"><button onClick={fullscreen} aria-label="Full screen" title="Full screen"><ArrowsOut size={20}/><span>Full screen</span></button><span className="version">Mane Slice · 0.1.0</span></div></aside>
    <JobStatusStrip state={state}/><main className="dashboard"><div className="primary-column"><section className="job"><div className="job-heading"><div><h1 className={state.mode==='error'?'error-heading':''}>{summary.headline}</h1><h2 title={filename}>{filename}</h2></div><span className="freshness"><i className={`dot ${!state.stale&&state.serverOnline?'online':'offline'}`}/>{state.stale?'Updates unavailable':'Realtime updates'}</span></div><div className={`status-summary ${summary.tone}`} role="status"><p>{summary.detail}</p>{summary.thermals.length>0&&<div className="status-thermals">{summary.thermals.map(item=><span key={item.key} className={`thermal-${item.status}`}><strong>{item.label}</strong> {item.text}</span>)}</div>}{summary.action&&<button className="small" onClick={summaryAction}>{summary.action.label} <ArrowRight size={16}/></button>}</div><div className="job-progress"><div className="progress-track" role="progressbar" aria-label="Print progress" aria-valuenow={state.progress??undefined} aria-valuemin={0} aria-valuemax={100}><div style={{width:`${state.progress??0}%`}}/></div><strong>{number(state.progress)}<span>%</span></strong></div><div className="job-times"><div><span>Elapsed</span><strong>{duration(state.elapsed)}</strong></div><div><span>Estimated remaining</span><strong>{state.remaining===null?'—':`~${duration(state.remaining)}`}</strong></div><FinishEstimate state={state}/></div><div className="job-review"><span>{selected?.size!=null?`${(selected.size/1048576).toFixed(2)} MB file`:'File size unavailable'}</span><button disabled={!state.authenticated||!state.permissions.status||!selected} onClick={()=>setModal('summary')}><Package size={17}/>Before-print summary</button></div><div className="job-actions"><button className="accent primary" disabled={!(state.mode==='printing'?state.canPause:state.mode==='paused'?state.canResume:state.canStart)} onClick={()=>dispatch({type:state.mode==='printing'?'PAUSE':state.mode==='paused'?'RESUME':'START'})}>{state.mode==='printing'?<Pause size={23} weight="fill"/>:<Play size={23} weight="fill"/>}{state.mode==='printing'?'Pause':state.mode==='paused'?'Resume':'Start print'}</button><button className="primary cancel" disabled={!state.canCancel} onClick={()=>dispatch({type:'CANCEL'})}><Stop size={19} weight="fill"/>Cancel print</button></div>{state.mode==='paused'&&<p className="state-message">Job paused. Resume when you're ready.</p>}{state.stale&&<p className="state-message">Fresh updates are required before controls become available.</p>}{['disconnected','error'].includes(state.mode)&&<div className="state-message connection-prompt"><span>{state.mode==='error'?'Review the printer’s reported connection state.':'Connect when your printer is ready.'}</span><button disabled={!canManageConnection} onClick={()=>setModal('connection')}>Manage connection <ArrowRight size={16}/></button></div>}</section>
    {renderSections(['temperatures','overrides','motion'])}</div>
    <aside className="secondary-column">{renderSections(['preview','selectedFile','activity','attention'])}<p className="command-note"><Info size={17}/><span>Edited values require <strong>Set</strong>. Sample readings update in this browser. All actions affect this demonstration only.</span></p></aside></main></div>
    <input ref={fileInput} className="visually-hidden" tabIndex={-1} type="file" accept=".gcode,.gco,.gc" onChange={upload}/>{toast&&<div className="toast" role="status"><Info size={21}/><span>{toast}</span><button onClick={()=>setToast('')} aria-label="Dismiss notification"><X size={17}/></button></div>}
    {modal==='files'&&<Dialog title="File library" wide onClose={()=>setModal(null)}><div className="library-tools"><input aria-label="Search files" placeholder="Search names or folders…" value={query} onChange={e=>setQuery(e.target.value)}/><button disabled={!state.serverOnline||!state.authenticated||state.stale||!state.permissions.filesUpload||state.busy['file:upload']} onClick={()=>fileInput.current.click()}><UploadSimple size={19}/>Upload</button><button onClick={()=>adapter.refreshFiles().catch(error=>setToast(error.message))}>Refresh</button></div><div className="library-sort"><label htmlFor="library-sort">Sort by</label><select id="library-sort" value={sort} onChange={e=>setSort(e.target.value)}><option value="name">Name</option><option value="date">Upload date</option><option value="size">File size</option><option value="estimatedSeconds">Reported print time</option></select><button aria-label={direction==='asc'?'Sort descending':'Sort ascending'} onClick={()=>setDirection(value=>value==='asc'?'desc':'asc')}>{direction==='asc'?'Ascending ↑':'Descending ↓'}</button><span>{visibleFiles.length} {visibleFiles.length===1?'file':'files'}</span></div><p className="dialog-hint">Generated sample files only. Uploading is disabled. Selecting does not start the simulated job.</p><div className="file-list">{visibleFiles.map(file=><div key={file.id} className={file.id===state.selectedId?'chosen':''}><FileThumbnail url={state.authenticated&&state.permissions.filesDownload?sanitizeThumbnailUrl(file.thumbnailRef,{baseUrl:window.location.href,sourceProvided:true}):null}/><div><strong>{file.display||file.name}</strong><span className="file-path">{file.path}</span><span className="file-metadata"><span>{file.size==null?'Size unavailable':`${(file.size/1048576).toFixed(2)} MB`}</span><span>{file.date==null?'Date unavailable':new Date(file.date*1000).toLocaleDateString()}</span><span>{file.estimatedSeconds==null?'Print time unavailable':`~${duration(file.estimatedSeconds)} print time`}</span></span></div><button disabled={!state.serverOnline||!state.authenticated||state.stale||state.mode!=='idle'||!state.permissions.filesSelect||state.busy['file:select']} onClick={()=>dispatch({type:'SELECT_FILE',id:file.id})}>{file.id===state.selectedId?'Selected':'Select'}</button></div>)}</div>{state.filesLoading?<p className="empty-message">Loading local files…</p>:state.filesError?<p className="empty-message" role="alert">{state.filesError}</p>:!visibleFiles.length&&<p className="empty-message">{state.files.length?'No files match this search.':'No local printable files available.'}</p>}</Dialog>}
    <MobileNavigation state={state} active={mobileDestination} onNavigate={mobileNavigate}/>
    {modal==='more'&&<Dialog title="More" onClose={()=>setModal(null)}><MobileMoreMenu canManageConnection={canManageConnection} onSelect={key=>{if(key==='classic'){setModal(null);openClassic();}else if(['history','settings','connection'].includes(key))setModal(key);}}/></Dialog>}
    {modal==='history'&&<Dialog title="Activity history" wide onClose={()=>setModal(null)}><p className="dialog-hint">Dashboard events from this browser session.</p><ol className="history-list">{state.activity.map(entry=><li key={entry.id}><time>{typeof entry.time==='string'?entry.time:time(entry.time)}</time><span>{entry.message}</span></li>)}</ol>{!state.activity.length&&<p className="empty-message">No events yet.</p>}</Dialog>}
    {modal==='connection'&&<Dialog title="Printer connection" onClose={()=>setModal(null)}><ConnectionControls state={state} mountConnectionPanel={mountConnectionPanel} openClassic={openClassic}/></Dialog>}
    {modal==='summary'&&<Dialog title="Before-print summary" wide onClose={()=>setModal(null)}><BeforePrintSummary state={state}/></Dialog>}
    {modal==='settings'&&<Dialog title="Dashboard settings" onClose={()=>setModal(null)}><DashboardPreferences value={preferences} onChange={changePreferences} onReset={resetPreferences} persistent={preferenceStore.persistent}/><div className="settings-row"><div><strong>Printer connection</strong><p>Serial port, baud rate, and active printer profile.</p></div><button disabled={!canManageConnection} onClick={()=>setModal('connection')}>Manage</button></div><div className="settings-row"><div><strong>OctoPrint settings</strong><p>Profiles, connections, and plugin configuration.</p></div><button onClick={()=>{setModal(null);openClassic('settings');}}>Open</button></div><p className="dialog-hint">Mane Slice 0.1.0 · GNU AGPL v3 · <a href={'./corresponding-source.zip'}>Source &amp; licenses</a><br/>Temperatures here are hypothetical demonstration values, not recommended printer settings.</p></Dialog>}
  </div>;
}
