// SPDX-License-Identifier: AGPL-3.0-or-later
import {useEffect, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, Pause, Play} from '@phosphor-icons/react';
import './native-2d-controls.css';
export function Native2DControls({controller,preview={},state,onInspectionChange,preferences={},onPreferencesChange,previewExportRef}) {
  const [layerInput,setLayerInput]=useState(''),[notice,setNotice]=useState(''),initialized=useRef(null),lastInspection=useRef(undefined);
  const ready=preview.ready===true,display=ready&&preview.displaySupported===true;
  useEffect(()=>{setLayerInput(ready?String(preview.layer):'');},[ready,preview.layer]);
  useEffect(()=>{
    if(!controller||!ready||preview.displayed!==true)return;
    const previous=initialized.current;
    if(previous?.controller===controller&&previous.locked===preferences.native2DLocked&&previous.preset===preferences.native2DPreset)return;
    if(typeof preferences.native2DLocked==='boolean'&&preview.locked!==preferences.native2DLocked&&controller.setLocked(preferences.native2DLocked)!==true)return;
    if(['clean','travel','neighbors'].includes(preferences.native2DPreset)&&preview.preset!==preferences.native2DPreset&&controller.setPreset(preferences.native2DPreset)!==true)return;
    initialized.current={controller,locked:preferences.native2DLocked,preset:preferences.native2DPreset};
  },[controller,ready,preview.displayed,preferences.native2DLocked,preferences.native2DPreset]);
  useEffect(()=>{
    const layer=ready&&!preview.following?preview.layer-1:null;
    if(lastInspection.current!==layer){lastInspection.current=layer;onInspectionChange?.(layer);}
  },[ready,preview.layer,preview.following,onInspectionChange]);
  useEffect(()=>{
    if(!previewExportRef)return;
    const capture=()=>controller?.capture?.()??Promise.resolve(null);
    previewExportRef.current=capture;
    return()=>{if(previewExportRef.current===capture)previewExportRef.current=null;};
  },[controller,previewExportRef]);
  const selectLayer=value=>{const layer=Number(value);if(Number.isInteger(layer)&&layer>=1&&layer<=preview.layers){setNotice('');controller?.setLayer(layer);}else setNotice(`Choose a layer from 1 to ${preview.layers??'the final layer'}.`);};
  const fit=mode=>{setNotice(controller?.fit(mode)?'':mode==='layer'?'This layer cannot be fitted from the available linear path bounds. Use Fit bed or native pan and zoom.':'Viewport framing is unavailable.');};
  const preset=value=>{if(controller?.setPreset(value)){setNotice('');onPreferencesChange?.({native2DPreset:value});}};
  const lock=()=>{const next=!preview.locked;if(controller?.setLocked(next))onPreferencesChange?.({native2DLocked:next});};
  return <div className="native-2d-controls">
    <div className="native-2d-mode" role="group" aria-label="2D preview tracking">
      <strong>{ready?preview.following?'Live layer':'Inspecting layer':'Loading native layers…'}</strong>
      <span>{ready?`${preview.layer} / ${preview.layers}`:'Selected-file toolpath'}{Number.isFinite(preview.z)?` · Z ${preview.z.toFixed(2)} mm`:''}</span>
      <button type="button" disabled={!ready||preview.following} className="text-button" onClick={()=>{setNotice('');controller.returnLive();}}>Return to live</button>
    </div>
    <div className="native-2d-framing" role="group" aria-label="2D viewport controls">
      <button type="button" disabled={!display} onClick={()=>fit('bed')}>Fit bed</button>
      <button type="button" disabled={!display} onClick={()=>fit('layer')}>Fit layer</button>
      <button type="button" disabled={!display} aria-pressed={preview.locked===true} className={preview.locked?'selected':''} onClick={lock}>{preview.locked?'View locked':'Auto fit layers'}</button>
      <button type="button" disabled={!display} onClick={()=>{setNotice('');controller.resetViewport();}}>Reset view</button>
      <button type="button" disabled={!display} aria-label="Zoom in 2D preview" onClick={()=>controller.zoom(1.35)}>Zoom +</button>
      <button type="button" disabled={!display} aria-label="Zoom out 2D preview" onClick={()=>controller.zoom(1/1.35)}>Zoom −</button>
    </div>
    <div className="native-2d-layer-controls" role="group" aria-label="G-code preview playback">
      <button type="button" aria-label="Previous preview layer" disabled={!ready||preview.layer<=1} onClick={()=>controller.previous()}><ArrowLeft size={17}/></button>
      <input type="range" min="1" max={preview.layers??1} step="1" value={preview.layer??1} disabled={!ready} aria-label="Inspect 2D layer" onChange={event=>selectLayer(event.target.value)}/>
      <button type="button" aria-label="Next preview layer" disabled={!ready||preview.layer>=preview.layers} onClick={()=>controller.next()}><ArrowRight size={17}/></button>
      <label>Layer <input type="number" min="1" max={preview.layers??1} step="1" value={layerInput} disabled={!ready} aria-label="2D layer number" onChange={event=>setLayerInput(event.target.value)} onBlur={()=>{if(layerInput!==String(preview.layer))selectLayer(layerInput);}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();selectLayer(layerInput);}}}/></label>
      <button type="button" disabled={!ready||preview.layers<2} className={preview.playing?'':'accent'} onClick={()=>preview.playing?controller.pause():controller.play()}>{preview.playing?<Pause size={17}/>:<Play size={17}/>} {preview.playing?'Pause preview':'Play layers'}</button>
    </div>
    <div className="native-2d-presets" role="group" aria-label="2D display preset">
      {[['clean','Clean'],['travel','Travel & retractions'],['neighbors','Neighboring layers']].map(([value,label])=><button type="button" key={value} disabled={!display} aria-pressed={preview.preset===value} className={preview.preset===value?'selected':''} onClick={()=>preset(value)}>{label}</button>)}
    </div>
    <div className="native-2d-legend" aria-label="2D toolpath legend"><span><i className="extrusion"/>Extrusion</span>{preview.preset==='travel'&&<><span><i className="travel"/>Travel</span><span><i className="retract"/>Retraction</span><span><i className="restart"/>Restart</span></>}{preview.preset==='neighbors'&&<span><i className="neighbor"/>Neighbor layer</span>}<span><i className="endpoint"/>Estimated head</span><span className="axis-key">X/Y bed coordinates · grid 10 mm</span></div>
    <button type="button" className="text-button native-2d-advanced-toggle" disabled={!ready} aria-expanded={preview.advanced===true} onClick={()=>controller.setAdvanced(!preview.advanced)}>{preview.advanced?'Hide':'Show'} native details & advanced options</button>
    {notice&&<p className="native-2d-notice" role="status">{notice}</p>}
    {state?.stale&&<p className="native-2d-notice" role="status">Preview frozen while updates are stale.</p>}
  </div>;
}
