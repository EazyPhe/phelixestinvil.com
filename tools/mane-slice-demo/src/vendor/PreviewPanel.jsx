// SPDX-License-Identifier: AGPL-3.0-or-later
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ArrowsOut, Camera, DownloadSimple, Package, X} from '@phosphor-icons/react';
import {canViewGcode} from './native-gcode-panel.js';
import {Toolpath3D} from './Toolpath3D.jsx';
import {Native2DControls} from './Native2DControls.jsx';
import {PreviewWorkspaceControls} from './PreviewWorkspaceControls.jsx';
import {createPreviewPreferencesStore,defaultPreviewPreferences,mergePreviewPreferences} from './preview-preferences.js';
import {createPreviewExport,downloadPreviewImage,previewExportMetadata,waitForPreviewDisplay} from './preview-export.js';
import './preview-panel.css';
const EMPTY_PREVIEW = {ready: false, layer: null, layers: null, playing: false};

function NativeGcodeView({state, mountGcodePanel, openClassic, fixture, visible = true, onNativeChange,
  onController,onInspectionChange,preferences,onPreferencesChange,previewExportRef}) {
  const host = useRef(null), [mounted, setMounted] = useState(false), [controller, setController] = useState(null),
    [preview, setPreview] = useState(EMPTY_PREVIEW);
  const permitted = canViewGcode(state);
  useLayoutEffect(() => {
    let cleanup, unsubscribe;
    setMounted(false); setController(null); setPreview(EMPTY_PREVIEW);
    if (!permitted) return;
    try {
      cleanup = mountGcodePanel?.(host.current);
      if (typeof cleanup === 'function') {
        setMounted(true);
        if (cleanup.controller) {
          const native = cleanup.controller;
          setController(native);
          setPreview(native.getSnapshot());
          unsubscribe = native.subscribe(() => {setPreview(native.getSnapshot()); onNativeChange?.();});
        }
      }
    } catch { /* Retain the classic fallback for missing/unsupported native markup. */ }
    // Restore before React removes the host. Native nodes must keep their KO bindings.
    return () => { unsubscribe?.(); cleanup?.(); };
  }, [mountGcodePanel, permitted, onNativeChange]);
  useLayoutEffect(() => {controller?.setVisible?.(visible);}, [controller, visible]);
  useLayoutEffect(() => {onController?.(controller);return()=>onController?.(null);}, [controller,onController]);
  const explanation = !state.authenticated ? 'Sign in to view the selected file.' :
    !state.permissions?.gcodeViewer || !state.permissions?.filesDownload ? 'G-code viewer and file download permissions are required.' :
    !state.jobFile ? 'Select a local G-code file to see its toolpath.' :
    state.jobFile.origin !== 'local' ? 'The native viewer supports local files. SD-card geometry is unavailable.' :
    state.stale || !state.serverOnline ? 'Fresh OctoPrint updates are required to open the selected file.' :
    'The native G-code viewer is unavailable. It may be disabled in OctoPrint.';
  return <div className={`gcode-preview-content ${!visible ? 'native-preview-hidden' : ''}`} aria-hidden={!visible}>
    {!mounted && <div className="gcode-empty"><Package size={45} aria-hidden="true"/><h3>G-code preview</h3><p>{explanation}</p><button onClick={() => openClassic('gcode')}>Open classic G-code viewer</button></div>}
    {mounted&&controller&&<Native2DControls controller={controller} preview={preview} state={state} onInspectionChange={onInspectionChange} preferences={preferences} onPreferencesChange={onPreferencesChange} previewExportRef={previewExportRef}/>}
    <div className={`native-gcode-frame ${!mounted ? 'unmounted' : ''}`}><div ref={host} className="native-gcode-host"/></div>
    {mounted && <>
      <p className="preview-note">{fixture ? 'Generated example layer viewer. ' : ''}Selected-file toolpath · layer inspection and preview playback change only the display.</p>
    </>}
  </div>;
}

export function CameraView({camera = {}, state, openClassic, fixture}) {
  const [mode, setMode] = useState(!camera.streamUrl && camera.snapshotUrl ? 'snapshot' : 'stream'), [retry, setRetry] = useState(0), [status, setStatus] = useState('loading'),
    [visible, setVisible] = useState(!document.hidden);
  const source = mode === 'snapshot' ? camera.snapshotUrl : camera.streamUrl;
  const permitted = state.authenticated === true && state.permissions?.webcam === true && state.serverOnline === true;
  useEffect(() => {
    const change = () => { setVisible(!document.hidden); if (!document.hidden) setStatus('loading'); };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useEffect(() => { setStatus('loading'); }, [source, retry, permitted]);
  useEffect(() => {
    if (mode === 'stream' && !camera.streamUrl && camera.snapshotUrl) setMode('snapshot');
    else if (mode === 'snapshot' && !camera.snapshotUrl && camera.streamUrl) setMode('stream');
  }, [mode, camera.streamUrl, camera.snapshotUrl]);
  useEffect(() => {
    if (!source || !permitted || !visible || status !== 'loading') return;
    const timeout = setTimeout(() => setStatus('error'), 12000);
    return () => clearTimeout(timeout);
  }, [source, retry, permitted, visible, status]);
  const transform = `rotate(${camera.rotate90 ? -90 : 0}deg) scale(${camera.flipH ? -1 : 1}, ${camera.flipV ? -1 : 1})`;
  const retryCamera = () => { setStatus('loading'); setRetry(value => value + 1); };
  const cameraMessage = !state.authenticated ? 'Sign in to view the printer camera.' :
    !state.permissions?.webcam ? 'Webcam permission is required.' : !state.serverOnline ? 'The OctoPrint server is offline.' :
    camera.nativeVideo ? 'This camera uses a native video player. Open OctoPrint’s camera view.' :
    'Configure a compatible camera stream or snapshot in OctoPrint settings.';
  return <div className="camera-preview-content">
    {permitted && source ? <>
      <div className="camera-preview-frame" aria-busy={status === 'loading'}>
        {visible && status !== 'error' && <img key={`${source}:${retry}`} src={source} alt={mode === 'snapshot' ? 'Printer camera snapshot' : 'Live printer camera stream'} style={{transform}} onLoad={() => setStatus('loaded')} onError={() => setStatus('error')}/>}
        {(!visible || status !== 'loaded') && <div className="camera-preview-overlay" role="status"><Camera size={34} aria-hidden="true"/><strong>{!visible ? 'Camera paused while this page is hidden' : status === 'error' ? 'Camera unavailable' : mode === 'snapshot' ? 'Loading snapshot…' : 'Connecting to camera…'}</strong>{status === 'error' && <><p>The camera did not provide an image. Check the camera source, then retry.</p><button onClick={retryCamera}>Retry camera</button></>}</div>}
      </div>
      <div className="camera-preview-actions"><span>{fixture ? 'Simulated fixture camera' : camera.name || 'Printer camera'} · {mode === 'snapshot' ? 'Snapshot image' : 'Live stream'}</span><button onClick={retryCamera}>{mode === 'snapshot' ? 'Refresh snapshot' : 'Retry stream'}</button></div>
    </> : <div className="camera-empty"><Camera size={45} aria-hidden="true"/><h3>{camera.nativeVideo ? 'Open native camera' : 'Camera not available'}</h3><p>{cameraMessage}</p><button onClick={() => openClassic(camera.nativeVideo ? 'control' : 'settings')}>{camera.nativeVideo ? 'Open OctoPrint camera' : 'Camera settings'}</button></div>}
    <div className="camera-source-actions" role="group" aria-label="Camera source"><button disabled={!permitted || !camera.streamUrl} className={mode === 'stream' ? 'selected' : ''} onClick={() => setMode('stream')}>Live stream</button><button disabled={!permitted || !camera.snapshotUrl} className={mode === 'snapshot' ? 'selected' : ''} onClick={() => setMode('snapshot')}>Snapshot</button><button className="text-button" onClick={() => openClassic('settings')}>Camera settings</button></div>
    <p className="preview-note">{mode === 'snapshot' ? 'Snapshot updates only when requested.' : 'Camera availability is separate from the printer connection.'}</p>
  </div>;
}

export function PreviewPanel({state, dispatch, onManageConnection, openClassic, mountGcodePanel, getToolpathSource, fixture = false, defaultSource = 'threeD'}) {
  const [source, setSource] = useState(defaultSource === 'model' ? 'model' : 'threeD'), [expanded, setExpanded] = useState(false),
    [has3D, setHas3D] = useState(false), [nativeVersion, setNativeVersion] = useState(0), [layout, setLayout] = useState('single'),
    [preferences,setPreferences]=useState(defaultPreviewPreferences),[linkedLayer,setLinkedLayer]=useState(null),[reported,setReported]=useState({layer:null,z:null,shownLayer:null,inspecting:false}),
    [enlarged2D,setEnlarged2D]=useState(false),[exporting,setExporting]=useState(false),[exportMessage,setExportMessage]=useState(''),section=useRef(null),
    store=useRef(null),nativeController=useRef(null),capture3D=useRef(null),capture2D=useRef(null),captureGate=useRef(null),mounted=useRef(true),lastDefault=useRef(defaultSource),exportSnapshot=useRef(null);
  const nativeChanged = useCallback(() => setNativeVersion(value => value + 1), []);
  const account=state.authenticated===true?state.accountId:null;
  const fileKey=JSON.stringify([account,state.jobFile?.origin,state.jobFile?.path,state.jobFile?.date,state.jobFile?.size]);
  const inspectionFile=useRef(fileKey);
  const gate=JSON.stringify([fileKey,state.authenticated,state.permissions?.status,state.permissions?.gcodeViewer,state.permissions?.filesDownload,state.stale,state.serverOnline,source,enlarged2D,has3D]);
  const multiview=expanded&&source==='threeD'&&has3D&&layout==='multi';
  const nativeVisible=multiview||source==='model'||!has3D;
  const nativeReady=nativeController.current?.getSnapshot?.()?.ready===true;
  const nativeDisplayed=nativeController.current?.getSnapshot?.()?.displayed===true;
  const exportingNative=source==='model'||enlarged2D||!has3D;
  const captureAvailable=exportingNative?nativeVisible&&nativeReady&&nativeController.current?.getSnapshot?.()?.displaySupported===true:has3D;
  captureGate.current=gate;
  exportSnapshot.current={state,reported};
  useLayoutEffect(()=>{
    store.current=createPreviewPreferencesStore({origin:globalThis.location?.origin,accountId:account});
    const next=store.current.load();setPreferences(next);setSource(store.current.persistent?next.source:defaultSource==='model'?'model':'threeD');
    setLinkedLayer(null);setReported({layer:null,z:null,shownLayer:null,inspecting:false});setExportMessage('');
  },[account]);
  useEffect(() => {if(lastDefault.current!==defaultSource){lastDefault.current=defaultSource;const next=defaultSource==='model'?'model':'threeD';setSource(next);changePreferences({source:next});}}, [defaultSource]);
  useLayoutEffect(() => {setLayout(expanded&&store.current?.persistent?preferences.layout:'single');}, [expanded]);
  useLayoutEffect(() => {setLayout('single');}, [source, state.accountId, state.jobFile?.origin, state.jobFile?.path, state.jobFile?.date, state.jobFile?.size]);
  useLayoutEffect(() => {if (!has3D) setLayout('single');}, [has3D]);
  useLayoutEffect(()=>{setLinkedLayer(null);setReported({layer:null,z:null,shownLayer:null,inspecting:false});setEnlarged2D(false);setExportMessage('');},[fileKey,state.permissions?.status,state.permissions?.gcodeViewer,state.permissions?.filesDownload]);
  useLayoutEffect(()=>{setEnlarged2D(false);},[expanded,source,layout]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const changePreferences=useCallback(patch=>setPreferences(current=>{const next=mergePreviewPreferences(current,patch);store.current?.save(next);return next;}),[]);
  const change3DPreferences=useCallback(next=>changePreferences({threeD:next}),[changePreferences]);
  const controllerChanged=useCallback(controller=>{if(nativeController.current!==controller){nativeController.current=controller;setNativeVersion(value=>value+1);}},[]);
  const captureReady=useCallback(capture=>{capture3D.current=capture;},[]);
  const progressInfo=useCallback(info=>setReported(current=>{
    const next={layer:info?.layer??null,z:info?.z??null,shownLayer:info?.shownLayer??info?.layer??null,inspecting:info?.inspecting===true};
    return Object.keys(next).every(key=>current[key]===next[key])?current:next;
  }),[]);
  const inspected3D=useCallback(layer=>{setLinkedLayer(layer);},[]);
  const inspected2D=useCallback(layer=>{if(preferences.linkedLayers)setLinkedLayer(layer);},[preferences.linkedLayers]);
  useLayoutEffect(()=>{
    if(inspectionFile.current!==fileKey){inspectionFile.current=fileKey;return;}
    if(!preferences.linkedLayers||!canViewGcode(state)||!nativeDisplayed)return;
    const controller=nativeController.current,snapshot=controller?.getSnapshot?.();if(!snapshot?.ready)return;
    if(linkedLayer===null){if(snapshot.following===false)controller.returnLive?.();}
    else if(Number.isInteger(linkedLayer)&&linkedLayer>=0&&linkedLayer<snapshot.layers&&(snapshot.layer!==linkedLayer+1||snapshot.following!==false))controller.setLayer?.(linkedLayer+1);
  // Native subscriptions precede the 2D control's passive inspection callback.
  // Retrying on every nativeVersion would push the previous 3D selection over a
  // freshly chosen native layer. Retry only a changed intent or readiness/view.
  },[linkedLayer,preferences.linkedLayers,gate,nativeVisible,nativeReady,nativeDisplayed]);
  useEffect(() => {
    if (!expanded) return;
    const previous = document.activeElement;
    section.current.querySelector('[aria-label="Close expanded preview"]')?.focus();
    const keydown = event => {
      if (document.querySelector('.modal.in')||section.current.closest?.('#mane-slice-dashboard-root')?.querySelector('.dashboard-backdrop')) return;
      if (event.key === 'Escape') {event.preventDefault(); setExpanded(false);}
      if (event.key === 'Tab') {
        const focusable = [...section.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]')].filter(node => node.getClientRects().length);
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
        else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus();}
      }
    };
    document.addEventListener('keydown', keydown);
    // The dashboard bridge owns the body scroll state. A second owner here can
    // restore "hidden" after Classic has already restored its original value.
    return () => {document.removeEventListener('keydown', keydown);previous?.focus();};
  }, [expanded]);
  useEffect(() => { if (!state.authenticated) setExpanded(false); }, [state.authenticated]);
  const changeSource=next=>{setSource(next);changePreferences({source:next});};
  const changeLayout=next=>{setLayout(next);changePreferences({layout:next});};
  const toggleExpanded=()=>setExpanded(value=>!value);
  const exportView=async()=>{
    if(exporting||!canViewGcode(state))return;
    const exportSource=source==='model'||enlarged2D||!has3D?'model':'threeD';
    const capture=exportSource==='model'?capture2D.current:capture3D.current,identity=gate;
    setExporting(true);setExportMessage('');
    try{
      const isCurrent=()=>mounted.current&&captureGate.current===identity;
      const target=section.current?.querySelector(exportSource==='model'?'.native-gcode-host':'.toolpath-canvas');
      target?.scrollIntoView?.({block:'center',inline:'nearest',behavior:'auto'});
      const controller=nativeController.current;
      const displayed=await waitForPreviewDisplay({isCurrent,
        isDisplayed:exportSource==='model'?()=>controller?.getSnapshot?.()?.displayed===true:()=>capture?.isDisplayed?.()===true,
        subscribe:exportSource==='model'?listener=>controller?.subscribe?.(listener):listener=>capture?.subscribeDisplayed?.(listener)});
      if(!displayed){if(isCurrent())setExportMessage('Bring the current preview into view, then try saving it again.');return;}
      const current=exportSnapshot.current,native=controller?.getSnapshot?.();
      const metadata=previewExportMetadata(current.state,{source:exportSource,layer:exportSource==='model'?native?.layer-1:current.reported.shownLayer,
        following:exportSource==='model'?native?.following!==false:!current.reported.inspecting});
      const blob=await createPreviewExport(capture,{metadata,isCurrent});
      if(!mounted.current||captureGate.current!==identity)return;
      setExportMessage(blob&&downloadPreviewImage(blob)?'Preview PNG download requested':'The current view could not be saved. Try again once it is ready.');
    }catch{if(mounted.current&&captureGate.current===identity)setExportMessage('The browser could not save this preview image.');}
    finally{if(mounted.current)setExporting(false);}
  };
  return <>
    {expanded && <div className="preview-expansion-backdrop" onClick={() => setExpanded(false)}/>}
    <section ref={section} className={`model-preview enhanced-preview ${expanded ? 'preview-expanded' : ''}${multiview?' preview-multiview':''}${enlarged2D?' preview-2d-enlarged':''}`} role={expanded ? 'dialog' : undefined} aria-modal={expanded ? true : undefined} aria-label={expanded ? 'Expanded print preview' : 'Print preview'}>
      <div className="preview-heading"><h2>Print preview</h2><div className="tabs" role="tablist" aria-label="Preview source"><button role="tab" aria-selected={source === 'threeD'} className={source === 'threeD' ? 'selected' : ''} onClick={() => changeSource('threeD')}>3D</button><button role="tab" aria-selected={source === 'model'} className={source === 'model' ? 'selected' : ''} onClick={() => changeSource('model')}>2D</button></div><button className="preview-expand" aria-label={expanded ? 'Close expanded preview' : 'Expand preview'} onClick={toggleExpanded}>{expanded ? <X size={19}/> : <ArrowsOut size={19}/>}</button></div>
      {expanded&&<PreviewWorkspaceControls state={state} dispatch={dispatch} onManageConnection={onManageConnection} layer={reported.layer} z={reported.z}/>}
      {expanded&&<div className="preview-layout-controls" role="group" aria-label="Expanded preview layout"><button type="button" aria-pressed={!multiview} className={!multiview?'selected':''} onClick={()=>changeLayout('single')}>Single view</button><button type="button" aria-pressed={multiview} disabled={source!=='threeD'||!has3D} className={multiview?'selected':''} onClick={()=>{if(source==='threeD'&&has3D)changeLayout('multi');}}>Multiview</button>{multiview&&<span>Four 3D views and the native 2D layer view</span>}</div>}
      <div className="preview-inspection-tools"><label><input type="checkbox" aria-label="Link 2D and 3D layer inspection" checked={preferences.linkedLayers} onChange={event=>{if(event.target.checked&&source==='model'){const snapshot=nativeController.current?.getSnapshot?.();setLinkedLayer(snapshot?.following===false&&snapshot?.ready?snapshot.layer-1:null);}changePreferences({linkedLayers:event.target.checked});}}/>Link 2D &amp; 3D layers</label><button type="button" disabled={!canViewGcode(state)||exporting||!captureAvailable} onClick={exportView}><DownloadSimple size={16}/>{exporting?'Saving…':'Save view PNG'}</button>{preferences.linkedLayers&&linkedLayer!==null&&<button type="button" onClick={()=>setLinkedLayer(null)}>Return all views to live</button>}{exportMessage&&<span className="preview-export-status" role="status">{exportMessage}</span>}</div>
      <div className="preview-scenes"><div className="preview-3d-pane"><Toolpath3D state={state} getToolpathSource={getToolpathSource} sourceRevision={nativeVersion} active={source === 'threeD'&&!enlarged2D} multiview={multiview} expanded={expanded} fixture={fixture} onAvailabilityChange={setHas3D} onUse2D={() => changeSource('model')} linkedLayer={preferences.linkedLayers?linkedLayer:undefined} onLayerChange={inspected3D} preferences={preferences.threeD} onPreferencesChange={change3DPreferences} onCaptureReady={captureReady} onProgressInfo={progressInfo}/></div>
      <div className={`native-multiview-pane${nativeVisible?'':' native-preview-hidden'}`} aria-hidden={!nativeVisible}>{multiview&&<div className="native-multiview-heading"><h3>Native 2D layer view</h3><button type="button" onClick={()=>setEnlarged2D(value=>!value)}>{enlarged2D?'Return to multiview':'Enlarge 2D view'}</button></div>}<NativeGcodeView state={state} openClassic={openClassic} mountGcodePanel={mountGcodePanel} fixture={fixture} visible={nativeVisible} onNativeChange={nativeChanged} onController={controllerChanged} onInspectionChange={inspected2D} preferences={preferences} onPreferencesChange={changePreferences} previewExportRef={capture2D}/></div></div>
    </section>
  </>;
}
