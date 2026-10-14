// SPDX-License-Identifier: AGPL-3.0-or-later
// Exact native integration: OctoPrint 1.11.8 plugins/gcodeviewer/{__init__.py,
// static/js/gcodeviewer.js,templates/gcodeviewer_tab.jinja2}. Reuse the bound
// renderer and sliders; never clone, rebind, parse, select or print a file.
import {createNativeGcodeSmoothing} from './native-gcode-smoothing.js';
import {createNativeGcodePresentation} from './native-gcode-presentation.js';
const read = value => typeof value === 'function' ? value() : value;
export const GCODE_PLAYBACK_INTERVAL_MS = 800;
export function canViewGcode(state) {
  return state?.serverOnline === true && state.authenticated === true && state.stale === false &&
    state.permissions?.status === true && state.permissions.gcodeViewer === true &&
    state.permissions.filesDownload === true && state.jobFile?.origin === 'local' &&
    typeof state.jobFile.path === 'string' && state.jobFile.path.length > 0;
}
const fileToken = state => JSON.stringify([state?.accountId,state?.jobFile?.origin, state?.jobFile?.path,
  state?.jobFile?.date, state?.jobFile?.size, state?.mode]);

export function createGcodePanelMount({document, getSnapshot, getViewModel,
  getGcode = () => globalThis.GCODE,
  subscribe = () => () => {}, getClassicTab = () => '#mane-slice',
  createObserver = callback => typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(callback),
  setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = id => clearTimeout(id)}) {
  let release = null;
  const mount = host => {
    release?.();
    const panel = document.getElementById('gcode'), canvas = document.getElementById('gcode_canvas');
    let viewer;
    try {
      if (!canViewGcode(getSnapshot())) return null;
      viewer = getViewModel(panel);
      if (viewer?.enabled !== true || typeof viewer.onTabChange !== 'function' ||
          typeof viewer.shiftLayer !== 'function') return null;
    } catch { return null; }
    if (!host || !panel?.parentNode || !canvas || !panel.contains(canvas) || panel.contains(host)) return null;
    const parent = panel.parentNode, marker = document.createComment('Mane Slice native G-code location');
    parent.insertBefore(marker, panel);
    let active = true, playing = false, timer = null, playbackToken = null, onScreen = true, displayedVisible = true, observer = null, smoothing = null,
      presentation = null, attachingPresentation = false, advanced=false;
    const displayObservables = ['renderer_centerModel','renderer_centerViewport','renderer_zoomOnModel','renderer_showMoves','renderer_showRetracts',
      'renderer_showPrinthead','renderer_showPrevious','renderer_showCurrent','renderer_showNext'];
    const savedDisplay = new Map(displayObservables.filter(key=>typeof viewer[key]==='function').map(key=>[key,read(viewer[key])]));
    const listeners = new Set(), subscriptions = [];
    let state = Object.freeze({ready: false, layer: null, layers: null, playing: false});
    const allowed = () => { try { return active && canViewGcode(getSnapshot()); } catch { return false; } };
    const visible = () => active && displayedVisible && onScreen && !document.hidden &&
      (typeof host.getClientRects !== 'function' || host.getClientRects().length > 0);
    // Native automatic progress sync updates the slider, not currentLayer.
    // Read the slider so the displayed layer and playback start match the canvas.
    const currentLayer = () => viewer.layerSlider?.slider?.('getValue');
    const loaded = () => {
      try {
        const file = getSnapshot().jobFile;
        const layer = currentLayer();
        return allowed() && (viewer.status===undefined||viewer.status==='idle') && read(viewer.waitForApproval)!==true &&
          viewer.loadedFilepath === file.path && (viewer.loadedFileDate ?? null) === (file.date ?? null) &&
          (viewer.loadedFileSize ?? null) === (file.size ?? null) && read(viewer.layerSelectionEnabled) === true &&
          Number.isInteger(layer) && layer >= 0 && Number.isInteger(viewer.maxLayer) && viewer.maxLayer >= layer;
      } catch { return false; }
    };
    const publish = () => {
      const ready = loaded();
      if(ready&&!presentation&&!attachingPresentation) {
        attachingPresentation=true;
        try {
          const renderer=getGcode()?.renderer, actualCanvas=canvas.tagName?.toLowerCase()==='canvas'?canvas:canvas.querySelector?.('canvas');
          if(actualCanvas) {
            presentation=createNativeGcodePresentation({renderer,canvas:actualCanvas,host,isAuthorized:loaded,isVisible:visible,
              getLayer:currentLayer,onChange:()=>{if(!attachingPresentation)publish();},onLockChange:locked=>{
                for(const key of ['renderer_centerModel','renderer_centerViewport','renderer_zoomOnModel'])
                  if(typeof viewer[key]==='function'&&read(viewer[key])!==(key!=='renderer_centerModel'&&!locked))viewer[key](key!=='renderer_centerModel'&&!locked);
              }});
            if(presentation)for(const key of ['renderer_centerModel','renderer_centerViewport','renderer_zoomOnModel','renderer_showMoves','renderer_showRetracts',
              'renderer_showPrevious','renderer_showCurrent','renderer_showNext']) if(typeof viewer[key]==='function')viewer[key](false);
            const snapshot=getSnapshot();
            if(presentation&&['printing','paused'].includes(snapshot.mode)&&Number.isFinite(snapshot.progress)&&read(viewer.renderer_syncProgress)===true) {
              smoothing?.interaction();viewer._renderPercentage?.(snapshot.progress);
            }
          }
        }catch{/* Unsupported native display APIs retain the classic rendering. */}
        finally{attachingPresentation=false;}
      }
      let z=null;
      try{const value=ready?getGcode()?.renderer?.getZ?.(currentLayer()):null;if(typeof value==='number'&&Number.isFinite(value)&&value>=0)z=value;}catch{/* Unknown Z remains unknown. */}
      const display = presentation?.getSnapshot();
      const next = {ready, layer: ready ? currentLayer() + 1 : null,
        layers: ready ? viewer.maxLayer + 1 : null, playing, z,
        following: typeof viewer.renderer_syncProgress==='function'?read(viewer.renderer_syncProgress)===true:false,
        locked:display?.locked??null,preset:display?.preset??null,displaySupported:Boolean(presentation),advanced,displayed:visible()};
      if (Object.keys(next).every(key => next[key] === state[key])) return;
      state = Object.freeze(next);
      listeners.forEach(listener => listener());
    };
    const pause = () => {
      if (timer !== null) clearTimer(timer);
      timer = null; playing = false; playbackToken = null; publish();
    };
    const step = distance => {
      if (!loaded() || !visible()) { pause(); return false; }
      const layer = currentLayer() + distance;
      if (layer < 0 || layer > viewer.maxLayer) return false;
      try {if(typeof viewer.renderer_syncProgress==='function')viewer.renderer_syncProgress(false);viewer.shiftLayer(layer); publish(); return currentLayer() === layer; } catch { pause(); return false; }
    };
    const tick = () => {
      timer = null;
      let sameFile = false;
      try { sameFile = playbackToken === fileToken(getSnapshot()); } catch { /* Deny unavailable state. */ }
      if (!playing || !sameFile || document.hidden || !step(1)) { pause(); return; }
      if (currentLayer() >= viewer.maxLayer) { pause(); return; }
      timer = setTimer(tick, GCODE_PLAYBACK_INTERVAL_MS);
    };
    const controller = {
      getSnapshot: () => state,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      setVisible: value => {displayedVisible = value === true; if (!displayedVisible) pause(); smoothing?.update();presentation?.resize();publish();},
      setLayer: value => {
        if(!Number.isInteger(value)||!loaded()||!visible()||value<1||value>viewer.maxLayer+1)return false;
        smoothing?.interaction();pause();
        if(typeof viewer.renderer_syncProgress==='function')viewer.renderer_syncProgress(false);
        try{viewer.shiftLayer(value-1);publish();return currentLayer()===value-1;}catch{return false;}
      },
      setFollow: value => {
        if(!loaded()||!visible()||typeof viewer.renderer_syncProgress!=='function')return false;
        pause();smoothing?.interaction();viewer.renderer_syncProgress(value===true);
        if(value===true) {
          // Use only the current reported native percentage; never infer a
          // completion or reveal commands based on elapsed wall time.
          const snapshot=getSnapshot(),percentage=snapshot.progress;
          if(Number.isFinite(percentage)&&typeof viewer._renderPercentage==='function')viewer._renderPercentage(percentage);
        }
        smoothing?.update();publish();return true;
      },
      returnLive: () => controller.setFollow(true),
      setLocked: value => {
        if(!loaded()||!visible()||!presentation)return false;
        return presentation.setLocked(value);
      },
      fit: mode => {if(!loaded()||!visible()||!presentation)return false;controller.setLocked(true);return presentation.fit(mode);},
      resetViewport: () => controller.fit('bed'),
      zoom: factor => loaded()&&visible()&&presentation?presentation.zoom(factor):false,
      setAdvanced: value => {if(!loaded()||!visible())return false;advanced=value===true;host.classList?.toggle('native-advanced-visible',advanced);publish();return true;},
      setPreset: value => {
        if(!loaded()||!visible()||!presentation||!['clean','travel','neighbors'].includes(value))return false;
        const options={renderer_showMoves:value==='travel',renderer_showRetracts:value==='travel',renderer_showPrinthead:true,
          renderer_showPrevious:value==='neighbors',renderer_showCurrent:false,renderer_showNext:value==='neighbors'};
        for(const [key,next]of Object.entries(options))if(typeof viewer[key]==='function')viewer[key](next);
        return presentation.setPreset(value);
      },
      capture: async () => {
        if(!loaded()||!visible()||!presentation)return null;
        const token=fileToken(getSnapshot()),renderer=getGcode()?.renderer,model=renderer?.debugGetModel?.(),blob=await presentation.capture();
        return loaded()&&visible()&&token===fileToken(getSnapshot())&&getGcode()?.renderer===renderer&&renderer?.debugGetModel?.()===model?blob:null;
      },
      play: () => {
        if (!loaded() || !visible()) return false;
        smoothing?.interaction();
        pause();
        if(typeof viewer.renderer_syncProgress==='function')viewer.renderer_syncProgress(false);
        if (currentLayer() >= viewer.maxLayer && !step(-currentLayer())) return false;
        if (viewer.maxLayer === 0) return false;
        playbackToken = fileToken(getSnapshot()); playing = true; publish();
        timer = setTimer(tick, GCODE_PLAYBACK_INTERVAL_MS); return true;
      },
      pause,
      previous: () => { smoothing?.interaction(); pause(); return step(-1); },
      next: () => { smoothing?.interaction(); pause(); return step(1); },
    };
    const guard = event => {
      if (allowed()) { smoothing?.interaction(); if (playing) pause(); return; }
      event.preventDefault(); event.stopImmediatePropagation(); pause();
    };
    const guardEvents = ['click', 'submit', 'keydown', 'mousedown', 'touchstart', 'pointerdown'];
    const visibility = () => { if (document.hidden) pause(); smoothing?.update();presentation?.resize();publish(); };
    const update = () => {
      let unchanged = false;
      try { unchanged = playbackToken === fileToken(getSnapshot()); } catch { /* Fail closed. */ }
      if (!allowed() || playing && !unchanged) pause();
      smoothing?.update();
      publish();
    };
    const classicTab = getClassicTab();
    release = () => {
      if (!active) return;
      pause(); active = false;
      smoothing?.dispose(); smoothing = null;
      presentation?.dispose();presentation=null;
      host.classList?.remove('native-advanced-visible');
      for(const [key,value]of savedDisplay){try{viewer[key](value);}catch{/* Always restore native location. */}}
      for (const type of guardEvents) host.removeEventListener(type, guard, true);
      document.removeEventListener('visibilitychange', visibility);
      observer?.disconnect();
      subscriptions.forEach(dispose => { try { if (typeof dispose === 'function') dispose(); } catch { /* Always restore DOM. */ } });
      try { viewer.onTabChange(classicTab || '#mane-slice', '#gcode'); } catch { /* Always restore DOM. */ }
      if (marker.parentNode) { marker.parentNode.insertBefore(panel, marker); marker.parentNode.removeChild(marker); }
      else parent.appendChild(panel);
      listeners.clear(); release = null;
    };
    const cleanup = release;
    cleanup.controller = controller;
    try {
      for (const type of guardEvents) host.addEventListener(type, guard, true);
      document.addEventListener('visibilitychange', visibility);
      host.appendChild(panel);
      smoothing = createNativeGcodeSmoothing({viewer, getSnapshot, getGcode, isAuthorized: allowed,
        isVisible: visible, isPlaying: () => playing, onRender: publish});
      observer = createObserver(entries => {
        onScreen = entries.some(entry => entry.isIntersecting);
        if (!onScreen) pause();
        smoothing?.update();
        presentation?.resize();
        publish();
      });
      observer?.observe(host);
      subscriptions.push(subscribe(update));
      for (const observable of [viewer.ui_layerInfo, viewer.ui_modelInfo, viewer.layerSelectionEnabled,viewer.renderer_syncProgress]) {
        if (typeof observable?.subscribe === 'function') {
          const subscription = observable.subscribe(publish);
          subscriptions.push(() => subscription.dispose());
        }
      }
      for (const observable of [viewer.renderer_syncProgress, viewer.waitForApproval]) {
        if (typeof observable?.subscribe === 'function') {
          const subscription = observable.subscribe(() => smoothing?.update());
          subscriptions.push(() => subscription.dispose());
        }
      }
      // The native hook loads only its already-selected local file and retains
      // the native large-file approval, worker, analysis and realtime callbacks.
      viewer.onTabChange('#gcode', classicTab || '#mane-slice');
      publish();
      return cleanup;
    } catch { cleanup(); return null; }
  };
  mount.restore = () => release?.();
  return mount;
}
