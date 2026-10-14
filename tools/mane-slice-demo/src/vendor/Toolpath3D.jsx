// SPDX-License-Identifier: AGPL-3.0-or-later
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {buildToolpathGeometry} from './toolpath-geometry.js';
import {canRetainToolpath, createToolpathRenderer, toolpathFileKey, toolpathProgressSnapshot, TOOLPATH_TOOL_COLORS} from './toolpath-renderer.js';
import {validateBedVolume} from './toolpath-scene.js';
import './toolpath3d.css';
const degrees = value => Number.isFinite(value) ? `${Number(value.toFixed(2))} mm` : 'Unavailable';
const seconds = value => Number.isFinite(value) ? value >= 3600 ? `${Math.floor(value / 3600)}h ${Math.floor(value / 60) % 60}m` : `${Math.floor(value / 60)}m` : 'Unavailable';

function ToolpathCanvas({geometry, cursor, inspecting, active, frozen = false, bed = null, displayMode = 'whole', futureOpacity = .18, marker = true, followActive = false, colorMode = 'progress', multiview = false, expanded = false, cameraPreferences, onCameraChange, onCaptureReady, onSelectLayer, onUnavailable}) {
  const canvas = useRef(null), renderer = useRef(null), pointers = useRef(new Map()), activeRef = useRef(active), synchronize = useRef(null), callbacks = useRef({}), cameraTimer = useRef(null), lastTap = useRef(null), producedCamera = useRef(null);
  const [activePane,setActivePane] = useState(0), [enlargedPane,setEnlargedPane] = useState(null), [selection,setSelection] = useState(null), [selectArea,setSelectArea] = useState(false), [selectionRect,setSelectionRect] = useState(null);
  activeRef.current = active; callbacks.current = {onCameraChange,onCaptureReady,onSelectLayer};
  useLayoutEffect(() => {
    const instance = createToolpathRenderer(canvas.current, {onUnavailable, onPaneChange:setActivePane, onSelection:value=>{setSelection(value);if(Number.isInteger(value?.layer))callbacks.current.onSelectLayer?.(value.layer);}, onCameraChange:value=>{
      producedCamera.current=JSON.stringify(value);
      clearTimeout(cameraTimer.current);cameraTimer.current=setTimeout(()=>callbacks.current.onCameraChange?.(value),400);
    }});
    if (!instance) return;
    renderer.current=instance;let onScreen=typeof IntersectionObserver==='undefined',captureAlive=true;
    const displayedListeners=new Set(),notifyDisplayed=()=>{for(const listener of [...displayedListeners])listener();};
    const sync=()=>{instance.setVisible(activeRef.current&&onScreen&&!document.hidden);notifyDisplayed();};synchronize.current=sync;instance.setVisible(false);
    try {instance.setBed?.(bed);instance.setGeometry(geometry);instance.restoreCamera?.(cameraPreferences);} catch(error){onUnavailable(error.message);instance.dispose();renderer.current=null;return;}
    const capture=()=>instance.capture();
    capture.isDisplayed=()=>captureAlive&&instance.getViewSnapshot().visible&&activeRef.current&&!document.hidden;
    capture.subscribeDisplayed=listener=>{displayedListeners.add(listener);return ()=>displayedListeners.delete(listener);};
    callbacks.current.onCaptureReady?.(capture);
    const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{onScreen=entries.some(entry=>entry.isIntersecting);sync();});
    observer?.observe(canvas.current);document.addEventListener('visibilitychange',sync);
    const wheel=event=>{event.preventDefault();instance.pickView?.(event.clientX,event.clientY);instance.zoom(Math.exp(Math.max(-.5,Math.min(.5,event.deltaY*.001))),event.clientX,event.clientY);};
    const element=canvas.current;element.addEventListener('wheel',wheel,{passive:false});sync();
    return ()=>{clearTimeout(cameraTimer.current);callbacks.current.onCaptureReady?.(null);instance.dispose();captureAlive=false;notifyDisplayed();displayedListeners.clear();observer?.disconnect();document.removeEventListener('visibilitychange',sync);element.removeEventListener('wheel',wheel);renderer.current=null;synchronize.current=null;pointers.current.clear();};
  },[geometry,onUnavailable]);
  useLayoutEffect(()=>{renderer.current?.setBed?.(bed);},[geometry,bed?.width,bed?.depth,bed?.height,bed?.origin,bed?.formFactor,bed?.customBox]);
  useLayoutEffect(()=>{renderer.current?.setMultiview?.(multiview);setEnlargedPane(null);setActivePane(0);},[geometry,multiview]);
  useLayoutEffect(()=>{if(JSON.stringify(cameraPreferences)!==producedCamera.current)renderer.current?.restoreCamera?.(cameraPreferences);},[geometry,JSON.stringify(cameraPreferences)]);
  useLayoutEffect(()=>{renderer.current?.setDisplay?.({mode:displayMode,futureOpacity,marker,followActive,colorMode});},[geometry,displayMode,futureOpacity,marker,followActive,colorMode]);
  useLayoutEffect(()=>{renderer.current?.setProgress(cursor,inspecting,{frozen});},[geometry,cursor?.layer,cursor?.command,inspecting,frozen]);
  useLayoutEffect(()=>{synchronize.current?.();},[active]);
  const enlarge=pane=>{setEnlargedPane(pane);renderer.current?.enlargePane?.(pane);};
  const pointerDown=event=>{
    if(event.button!==0&&event.button!==2&&event.pointerType!=='touch')return;
    event.preventDefault();renderer.current?.pickView?.(event.clientX,event.clientY);canvas.current.focus();
    pointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,moved:false,pan:event.button===2||event.shiftKey,area:selectArea});
    if(selectArea)setSelectionRect({x:event.nativeEvent?.offsetX??0,y:event.nativeEvent?.offsetY??0,width:0,height:0});canvas.current.setPointerCapture?.(event.pointerId);
  };
  const pointerMove=event=>{
    const old=pointers.current.get(event.pointerId);if(!old)return;
    const oldPair=[...pointers.current.values()],next={...old,x:event.clientX,y:event.clientY,moved:old.moved||Math.hypot(event.clientX-old.startX,event.clientY-old.startY)>4};pointers.current.set(event.pointerId,next);const pair=[...pointers.current.values()];
    if(pair.length===2){
      for(const point of pair)point.moved=true;
      const distance=points=>Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y),mid=points=>({x:(points[0].x+points[1].x)/2,y:(points[0].y+points[1].y)/2});
      const before=mid(oldPair),after=mid(pair);renderer.current?.pan?.(after.x-before.x,after.y-before.y);
      if(distance(pair)>1&&distance(oldPair)>1)renderer.current?.zoom(distance(oldPair)/distance(pair),after.x,after.y);
    }else if(old.area){const rect=canvas.current.getBoundingClientRect();setSelectionRect({x:Math.min(old.startX,event.clientX)-rect.left,y:Math.min(old.startY,event.clientY)-rect.top,width:Math.abs(event.clientX-old.startX),height:Math.abs(event.clientY-old.startY)});}
    else if(old.pan)renderer.current?.pan?.(event.clientX-old.x,event.clientY-old.y);else renderer.current?.orbit(event.clientX-old.x,event.clientY-old.y);
  };
  const pointerUp=event=>{
    const old=pointers.current.get(event.pointerId);
    if(old&&event.type!=='pointercancel'&&event.type!=='lostpointercapture'){
      if(old.area&&old.moved)renderer.current?.selectArea?.(old.startX,old.startY,event.clientX,event.clientY);else if(!old.moved&&!old.pan){
        if(event.pointerType==='touch'&&lastTap.current&&Date.now()-lastTap.current.time<350&&Math.hypot(event.clientX-lastTap.current.x,event.clientY-lastTap.current.y)<20){renderer.current?.focus?.(event.clientX,event.clientY);lastTap.current=null;}
        else {renderer.current?.select?.(event.clientX,event.clientY);if(event.pointerType==='touch')lastTap.current={time:Date.now(),x:event.clientX,y:event.clientY};}
      }
    }
    pointers.current.delete(event.pointerId);setSelectionRect(null);if(canvas.current.hasPointerCapture?.(event.pointerId))canvas.current.releasePointerCapture(event.pointerId);
  };
  const keyboard=event=>{
    if(event.ctrlKey||event.altKey||event.metaKey)return;
    const movement=(x,y)=>event.shiftKey?renderer.current?.pan?.(x,y):renderer.current?.orbit(x,y);
    const actions={ArrowLeft:()=>movement(-20,0),ArrowRight:()=>movement(20,0),ArrowUp:()=>movement(0,-20),ArrowDown:()=>movement(0,20),'+':()=>renderer.current?.zoom(.85),'=':()=>renderer.current?.zoom(.85),'-':()=>renderer.current?.zoom(1.15),Home:()=>renderer.current?.fit('bed'),'1':()=>renderer.current?.view('iso'),'2':()=>renderer.current?.view('top'),'3':()=>renderer.current?.view('front'),'4':()=>renderer.current?.view('side')};
    if(actions[event.key]){event.preventDefault();actions[event.key]();}
  };
  return <div className={`toolpath-canvas-wrapper${multiview?' toolpath-multiview':''}`}>
    <div className="toolpath-canvas-stage"><canvas ref={canvas} className="toolpath-canvas" tabIndex="0" role="img" aria-label={`${multiview?'3D toolpath multiview with ISO, top, front and side panes.':'3D G-code toolpath.'} Drag to orbit, Shift or right drag to pan, two fingers to pan and pinch. Scroll or plus and minus zoom up to 25 times closer. Tap a strand to inspect; double click or tap to focus.`} data-renderer="webgl" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onLostPointerCapture={pointerUp} onKeyDown={keyboard} onContextMenu={event=>event.preventDefault()} onDoubleClick={event=>renderer.current?.focus?.(event.clientX,event.clientY)}/>
      {multiview&&<div className={`toolpath-pane-labels${enlargedPane!==null?' enlarged':''}`}>{['ISO','Top','Front','Side'].map((label,index)=>enlargedPane===null||enlargedPane===index?<span className={activePane===index?'active-pane':''} key={label}><strong>{label}{activePane===index?' · active':''}</strong>{expanded&&<button aria-label={enlargedPane===null?`Enlarge ${label} 3D pane`:'Return to four 3D views'} onClick={()=>enlarge(enlargedPane===null?index:null)}>{enlargedPane===null?'Expand':'Grid'}</button>}</span>:null)}</div>}
      {selectionRect&&<div className="toolpath-selection-rect" style={{left:selectionRect.x,top:selectionRect.y,width:selectionRect.width,height:selectionRect.height}}/>}
      <div className="toolpath-axis-guide" aria-hidden="true"><span className="axis-x">X</span><span className="axis-y">Y</span><span className="axis-z">Z up</span></div>
    </div>
    <div className="toolpath-view-controls" role="group" aria-label="3D view controls"><div role="group" aria-label="3D camera orientation">{[['iso','ISO'],['top','Top'],['front','Front'],['side','Side']].map(([view,label])=><button key={view} onClick={()=>renderer.current?.view(view)}>{label}</button>)}</div><div role="group" aria-label="3D framing"><button disabled={!bed} onClick={()=>renderer.current?.fit('bed')}>Fit bed</button><button onClick={()=>renderer.current?.fit('toolpath')}>Fit toolpath</button><button disabled={inspecting===null&&!Number.isInteger(cursor?.layer)} onClick={()=>renderer.current?.fit('layer')}>Focus layer</button><button disabled={!selection} onClick={()=>renderer.current?.fit('selection')}>Fit selected area</button><button aria-pressed={selectArea} onClick={()=>setSelectArea(!selectArea)}>Select area</button></div><div role="group" aria-label="3D zoom"><button aria-label="Zoom in 3D preview" onClick={()=>renderer.current?.zoom(.8)}>+</button><button aria-label="Zoom out 3D preview" onClick={()=>renderer.current?.zoom(1.25)}>-</button></div></div>
    {selection&&<div className="toolpath-selection-info" role="status">{Number.isInteger(selection.index)?<><strong>Selected strand · layer {selection.layer+1}</strong><span>{selection.start.map(value=>value.toFixed(2)).join(', ')} to {selection.end.map(value=>value.toFixed(2)).join(', ')} mm</span><span>Length {selection.length.toFixed(2)} mm · tool {selection.tool??'unknown'}{selection.feedrate!==null?` · commanded F ${selection.feedrate}`:''}</span></>:<strong>{selection.count.toLocaleString()} source strands selected</strong>}<small>Parsed toolpath coordinates · commanded F uses source units/min</small></div>}
    <p className="toolpath-navigation-note">{selectArea?'Drag a rectangle to select visible strands · ':''}{multiview?'Select a pane · ':''}Drag to orbit · Shift/right drag to pan · two fingers pan &amp; pinch · double click to focus</p>
  </div>;
}

export function Toolpath3D({state, getToolpathSource, active = true, multiview = false, expanded = false, fixture = false, onAvailabilityChange, onUse2D, linkedLayer, onLayerChange, preferences, onPreferencesChange, onCaptureReady, onProgressInfo}) {
  const [model, setModel] = useState(null), [loading, setLoading] = useState(false), [problem, setProblem] = useState(null), [gpuProblem, setGpuProblem] = useState(null),
    [inspection, setLocalInspection] = useState(null), [displayMode, setDisplayMode] = useState('whole'), [futureOpacity, setFutureOpacity] = useState(.18), [marker, setMarker] = useState(true), [followActive, setFollowActive] = useState(false), [colorMode, setColorMode] = useState('progress'), progressRef = useRef(null);
  const setInspection = value => {if(linkedLayer===undefined)setLocalInspection(value);onLayerChange?.(value);};
  const savePreferences = patch => onPreferencesChange?.({...preferences,displayMode,futureOpacity,marker,followActive,colorMode,...patch});
  useLayoutEffect(() => {
    if (!preferences) return;
    if (['whole','through','layer','last5','last10'].includes(preferences.displayMode)) setDisplayMode(preferences.displayMode);
    if (Number.isFinite(preferences.futureOpacity)) setFutureOpacity(Math.max(0,Math.min(1,preferences.futureOpacity)));
    if (typeof preferences.marker === 'boolean') setMarker(preferences.marker);
    if (typeof preferences.followActive === 'boolean') setFollowActive(preferences.followActive);
    if (['progress','tool','feedrate'].includes(preferences.colorMode)) setColorMode(preferences.colorMode);
  }, [JSON.stringify(preferences)]);
  const retained = canRetainToolpath(state), fileKey = toolpathFileKey(state), fresh = retained && state.serverOnline === true && state.stale === false;
  let source = null;
  try {if (fresh && typeof getToolpathSource === 'function') source = getToolpathSource(state);} catch { /* Use native loading/error/permission UI. */ }
  const sourceIdentity = source?.identity || null;
  const geometry = retained && model?.fileKey === fileKey && (!fresh || model.identity === sourceIdentity) ? model.geometry : null;
  const identity = JSON.stringify([fileKey, sourceIdentity || model?.identity || null]);
  const progress = toolpathProgressSnapshot(state, source, progressRef.current, identity);
  useLayoutEffect(() => {progressRef.current = progress;}, [progress]);
  useLayoutEffect(() => {setModel(null); setProblem(null); setGpuProblem(null); setLocalInspection(null); if(!preferences){setDisplayMode('whole');setFutureOpacity(.18);setMarker(true);setFollowActive(false);setColorMode('progress');}}, [fileKey]);
  useLayoutEffect(() => {if (!retained) {setModel(null); setProblem(null); setGpuProblem(null);}}, [retained]);
  useEffect(() => {
    if (!fresh || !source || !active) {setLoading(false); return;}
    if (model?.fileKey === fileKey && model.identity === sourceIdentity) return;
    const controller = new AbortController();
    setLoading(true); setProblem(null); setGpuProblem(null);
    buildToolpathGeometry(source, {signal: controller.signal, maxSegments: 300000}).then(result => {
      if (controller.signal.aborted || !source.isCurrent()) return;
      if (!result.segmentCount) throw new Error('This file has no supported extrusion paths to show in 3D. Use the native 2D viewer.');
      setModel({fileKey, identity: sourceIdentity, geometry: result});
    }).catch(error => {if (!controller.signal.aborted) setProblem(error.message || 'The native toolpath could not be prepared in 3D. Use the 2D viewer.');})
      .finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [fresh, sourceIdentity, fileKey, active]);
  useLayoutEffect(() => {setLocalInspection(null); if(!preferences){setDisplayMode('whole');setFutureOpacity(.18);setMarker(true);setFollowActive(false);setColorMode('progress');}}, [geometry?.identity]);
  const unavailable = useCallback(message => {setGpuProblem(message);}, []);
  const available = Boolean(geometry) && !gpuProblem;
  useLayoutEffect(() => {onAvailabilityChange?.(available);}, [available, onAvailabilityChange]);
  const layerCount = geometry?.layerRanges.length || 0;
  const cursorLayer = Number.isInteger(progress.cursor?.layer) && progress.cursor.layer < layerCount ? progress.cursor.layer : null;
  const selectedLayer = linkedLayer === undefined ? inspection : linkedLayer;
  useLayoutEffect(() => {if(linkedLayer!==undefined)setLocalInspection(Number.isInteger(linkedLayer)&&linkedLayer>=0?linkedLayer:null);}, [linkedLayer, geometry?.identity, fileKey]);
  const inspected = Number.isInteger(selectedLayer) && selectedLayer >= 0 && selectedLayer < layerCount ? selectedLayer : null;
  const shownLayer = inspected ?? cursorLayer, layerZ = shownLayer === null ? null : geometry?.layerRanges[shownLayer]?.z;
  const status = inspected !== null ? `Inspecting layer ${inspected + 1} · geometry preview` : progress.frozenReason ? `Frozen · ${progress.frozenReason.toLowerCase()}` : 'Following reported print progress';
  const bed = validateBedVolume(state.profile?.volume);
  useLayoutEffect(() => {onProgressInfo?.({layer:cursorLayer,z:cursorLayer===null?null:geometry?.layerRanges[cursorLayer]?.z??null,layers:layerCount,shownLayer,inspecting:inspected!==null});}, [cursorLayer, geometry?.identity, layerCount, shownLayer, inspected, onProgressInfo]);
  return <div className="toolpath-3d" hidden={!active}>
    {available ? <>
      <div className="toolpath-mode-row"><strong>{status}</strong>{progress.percent !== null && <span>{Number(progress.percent.toFixed(1))}% reported</span>}</div>
      <div className="toolpath-display-controls"><div className="toolpath-display-modes" role="group" aria-label="3D layer visibility">{[['whole','Whole model'],['through','Through layer'],['layer','Current layer'],['last5','Last 5 layers'],['last10','Last 10 layers']].map(([mode, label]) => <button key={mode} aria-pressed={displayMode === mode} className={displayMode === mode ? 'selected' : ''} onClick={() => {setDisplayMode(mode);savePreferences({displayMode:mode});}}>{label}</button>)}</div><label className="toolpath-ghost-control">Future opacity <input aria-label="Future toolpath opacity" type="range" min="0" max="100" step="1" value={Math.round(futureOpacity * 100)} disabled={displayMode !== 'whole'} onChange={event => {const value = Number(event.target.value); if (Number.isFinite(value)) {const opacity=Math.max(0,Math.min(100,value))/100;setFutureOpacity(opacity);savePreferences({futureOpacity:opacity});}}}/><output>{Math.round(futureOpacity * 100)}%</output></label><label className="toolpath-marker-control"><input type="checkbox" checked={marker} onChange={event => {setMarker(event.target.checked);savePreferences({marker:event.target.checked});}}/>Estimated path marker</label><label className="toolpath-marker-control"><input type="checkbox" checked={followActive} disabled={inspected!==null} onChange={event=>{setFollowActive(event.target.checked);savePreferences({followActive:event.target.checked});}}/>Follow active area</label><label className="toolpath-color-control">Color <select aria-label="3D toolpath color mode" value={colorMode} onChange={event=>{setColorMode(event.target.value);savePreferences({colorMode:event.target.value});}}><option value="progress">Print progress</option><option value="tool" disabled={!geometry.segmentTools}>Tool</option><option value="feedrate" disabled={!geometry.segmentFeedrates?.some(Number.isFinite)}>Commanded F</option></select></label></div>
      <div className={`toolpath-bed-source ${bed ? '' : 'unavailable'}`}><span>{bed ? `Configured bed · ${bed.width} × ${bed.depth} × ${bed.height} mm · ${bed.formFactor}` : 'Configured bed unavailable · toolpath framing'}</span><small>{bed ? 'Nominal profile dimensions · physical limits unverified' : 'A supported full-bed profile is required to center the bed'}</small></div>
      <ToolpathCanvas geometry={geometry} cursor={progress.cursor} inspecting={inspected} active={active} frozen={Boolean(progress.frozenReason)} bed={bed} displayMode={displayMode} futureOpacity={futureOpacity} marker={marker} followActive={followActive} colorMode={colorMode} multiview={multiview} expanded={expanded} cameraPreferences={preferences?.camera} onCameraChange={camera=>savePreferences({camera})} onCaptureReady={onCaptureReady} onSelectLayer={setInspection} onUnavailable={unavailable}/>
      {colorMode!=='progress'&&<p className="toolpath-notice">{colorMode==='tool'?'Colors distinguish parsed tool numbers; the palette repeats every six tool numbers.':geometry.metadata?.feedrate?'Cool to warm indicates relative commanded F; source unit state is unavailable.':'Commanded F is unavailable for this file; reached strands keep their progress colors.'} Future paths remain ghosted; colors do not measure physical speed.</p>}
      {colorMode==='progress'?<div className="toolpath-legend" aria-label="Toolpath color legend"><span><i className="reported"/>{inspected!==null&&['through','last5','last10'].includes(displayMode)?'Earlier layers in inspection':'Reported path'}</span><span><i className="active"/>{inspected!==null?'Inspected layer':'Active layer path'}</span><span><i className="future"/>Future path</span></div>:<div className="toolpath-legend" aria-label="Toolpath color legend">{colorMode==='tool'?(geometry.metadata?.tools??[]).map(tool=><span key={tool}><i style={{background:`rgb(${TOOLPATH_TOOL_COLORS[tool%6].slice(0,3).join(',')})`}}/>Tool {tool}</span>):<span><i className="feedrate-key"/>{geometry.metadata?.feedrate?`Commanded F ${geometry.metadata.feedrate.min} to ${geometry.metadata.feedrate.max} · source units/min`:'Commanded F unknown'}</span>}<span><i className="future"/>Future path</span></div>}

      <div className="toolpath-details"><div className="toolpath-layer-readout"><div><span>{inspected !== null ? 'Inspected layer' : 'Reported layer'}</span><strong>{shownLayer === null ? 'Unavailable' : `${shownLayer + 1} / ${layerCount}`}</strong></div><div><span>Parsed Z height</span><strong>{degrees(layerZ)}</strong></div><div><span>Last progress update</span><strong>{progress.receivedAt === null ? 'Unavailable' : new Date(progress.receivedAt).toLocaleTimeString()}</strong></div></div>
      <div className="toolpath-layer-controls"><label htmlFor="toolpath-inspect-layer">Inspect layer</label><input id="toolpath-inspect-layer" aria-label="Inspect 3D layer" type="range" min="1" max={layerCount} value={(shownLayer ?? 0) + 1} onChange={event => setInspection(Number(event.target.value) - 1)}/><div><label><input type="checkbox" checked={inspected === null} onChange={event => setInspection(event.target.checked ? null : cursorLayer ?? 0)}/>Follow print</label><button disabled={inspected === null} onClick={() => setInspection(null)}>Return to live</button></div></div></div>
      <div className="toolpath-estimates"><span>{layerCount} parsed layers · {geometry.segmentCount.toLocaleString()} extrusion segments</span><span>Estimated total: {seconds(state.jobFile?.estimatedSeconds)}</span></div>
      {geometry.warnings?.length > 0 && <p className="toolpath-notice" role="status">{geometry.warnings.join(' ')}</p>}
      <p className="toolpath-disclosure">{fixture ? 'Generated example toolpath. ' : ''}The installed dashboard uses OctoPrint’s parsed G-code; this demo uses generated geometry. {inspected !== null ? 'Inspection shows parsed layer geometry; its colors do not indicate reported completion. The estimated marker hides while inspecting. Inspection changes only this view.' : 'Color and the estimated marker follow reported extrusion progress, not measured nozzle position.'}</p>
    </> : <div className="toolpath-prepare" role="status"><strong>{gpuProblem ? '3D graphics unavailable' : problem ? '3D toolpath unavailable' : loading ? 'Preparing 3D toolpath…' : 'Waiting for the native toolpath'}</strong><p>{gpuProblem || problem || (!retained ? 'Sign in with Status, G-code viewer and File download permissions, then select a local G-code file.' : !fresh ? 'Fresh updates are needed to load a toolpath. An existing preview can be retained for this same file.' : 'OctoPrint loads and parses the selected file. Large files retain its normal approval below.')}</p>{(problem || gpuProblem) && <button onClick={onUse2D}>Use native 2D preview</button>}</div>}
  </div>;
}
