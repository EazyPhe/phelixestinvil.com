// SPDX-License-Identifier: AGPL-3.0-or-later
// Display-only contract verified against OctoPrint 1.11.8 renderer.js:
// setOption/getOptions/render/resetViewport/getLayer, its tracked 2D transform,
// and the 10-unit bed grid. Source geometry, native parsing and files stay owned
// by OctoPrint. No replacement parser or physical commands are involved.
export const NATIVE_2D_THEME = Object.freeze({colorGrid:'#334954',bgColorGrid:'#101c24',bgColorOffGrid:'#0a141a',
  colorLine:['#efad56','#66d7e8','#d594eb','#86dba5','#e8c96a'],colorMove:'#728fa5',
  colorRetract:'#f58e99',colorRestart:'#b995e2',colorHead:'#50d4ee',colorSegmentStart:'#9eb5bf'});
const finite = value => typeof value === 'number' && Number.isFinite(value);
const PRESETS = Object.freeze({clean:{showMoves:false,showRetracts:false,showHead:true,showPreviousLayer:false,showCurrentLayer:false,showNextLayer:false},
  travel:{showMoves:true,showRetracts:true,showHead:true,showPreviousLayer:false,showCurrentLayer:false,showNextLayer:false},
  neighbors:{showMoves:false,showRetracts:false,showHead:true,showPreviousLayer:true,showCurrentLayer:false,showNextLayer:true}});
export function nativeLayerBounds(commands) {
  if (!Array.isArray(commands)) return null;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for (const command of commands) {
    if (!command || command.extrude !== true) continue;
    // Arc framing is delegated to the native renderer rather than understating
    // its sweep from endpoints alone. Linear bounds are exact parsed endpoints.
    if (command.i !== undefined || command.j !== undefined || command.direction !== undefined) return null;
    for (const [x,y] of [[command.prevX,command.prevY],[command.x ?? command.prevX,command.y ?? command.prevY]]) {
      if (!finite(x)||!finite(y)) continue;
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    }
  }
  return finite(minX)&&finite(minY)&&finite(maxX)&&finite(maxY)?{minX,minY,maxX,maxY}:null;
}
export function createNativeGcodePresentation({renderer, canvas, host, isAuthorized, isVisible, getLayer, onChange=()=>{},onLockChange=()=>{},
  createResizeObserver=callback=>typeof ResizeObserver==='function'?new ResizeObserver(callback):null}) {
  if (typeof renderer?.setOption!=='function'||typeof renderer.getOptions!=='function'||typeof renderer.render!=='function') return null;
  let context;
  try {context=canvas?.getContext?.('2d');} catch {return null;}
  if (!context || typeof context.getTransform!=='function'||typeof context.setTransform!=='function') return null;
  const originalOptions=renderer.getOptions();
  if (!originalOptions || typeof originalOptions!=='object') return null;
  const keys=[...Object.keys(NATIVE_2D_THEME),...Object.keys(PRESETS.clean),'moveModel','centerViewport','zoomInOnModel'];
  const saved=Object.fromEntries(keys.filter(key=>key in originalOptions).map(key=>[key,originalOptions[key]]));
  const originalRender=renderer.render,originalFill=context.fill, originalWidth=canvas.width,originalHeight=canvas.height,
    originalStyle=canvas.getAttribute?.('style') ?? null,
    originalTransform=Object.fromEntries(['a','b','c','d','e','f'].map(key=>[key,context.getTransform()[key]]));
  let lastRender=null,locked=true,preset='clean',disposed=false,observer=null,resizing=false,gesture=null;
  const supported = () => !disposed && isAuthorized() && renderer.render===wrapped;
  const ownsContext=()=>!disposed&&renderer.render===wrapped;
  // Native lineWidthFactor is updated only by resetViewport (bed fitting).
  // Our direct layer framing must keep native pixel-width multipliers stable,
  // rather than magnifying grid/extrusion strokes into apparent bead widths.
  let pixelMetric=null;
  function nativePixelMetric(){
    const matrix=context.getTransform(),bed=renderer.getOptions()?.bed;
    if(!bed)return null;
    if(pixelMetric&&pixelMetric.width===canvas.width&&pixelMetric.height===canvas.height&&pixelMetric.x===bed.x&&pixelMetric.y===bed.y&&
      pixelMetric.r===bed.r&&pixelMetric.circular===bed.circular&&pixelMetric.a===matrix.a&&pixelMetric.b===matrix.b)return pixelMetric;
    const width=bed.circular?bed.r*2:bed.x,height=bed.circular?bed.r*2:bed.y,currentScale=Math.hypot(matrix.a,matrix.b),
      bedScale=Math.min((canvas.width-10)/width,(canvas.height-10)/height);
    if(!finite(currentScale)||currentScale<=0||!finite(bedScale)||bedScale<=0)return null;
    pixelMetric={width:canvas.width,height:canvas.height,x:bed.x,y:bed.y,r:bed.r,circular:bed.circular,a:matrix.a,b:matrix.b,currentScale,factor:bedScale/currentScale};return pixelMetric;
  }
  const originalWidthDescriptor=Object.getOwnPropertyDescriptor(context,'lineWidth');
  let widthPrototype=context,widthDescriptor;
  while(widthPrototype&&!widthDescriptor){widthDescriptor=Object.getOwnPropertyDescriptor(widthPrototype,'lineWidth');widthPrototype=Object.getPrototypeOf(widthPrototype);}
  function pixelLineWidth(){return widthDescriptor.get.call(this);}
  function setPixelLineWidth(value){
    // Per-stroke work uses only this owned context and numeric camera values;
    // outer native mount/smoothing callbacks retain the current access gates.
    const metric=ownsContext()&&finite(value)&&value>0?nativePixelMetric():null;
    // Retain the native pixel multipliers, with a one-CSS-pixel minimum so
    // high-DPI phone grids do not become faint subpixel strokes.
    widthDescriptor.set.call(this,metric?Math.max(value*metric.factor,(globalThis.devicePixelRatio||1)/metric.currentScale):value);
  }
  const normalizesWidth=typeof widthDescriptor?.get==='function'&&typeof widthDescriptor?.set==='function'&&originalWidthDescriptor?.configurable!==false&&
    (Object.isExtensible(context)||Boolean(originalWidthDescriptor));
  if(normalizesWidth)Object.defineProperty(context,'lineWidth',{configurable:true,enumerable:originalWidthDescriptor?.enumerable??true,get:pixelLineWidth,set:setPixelLineWidth});
  const originalCircleDescriptor=Object.getOwnPropertyDescriptor(context,'circle'),originalCircle=context.circle;
  function pixelCircle(x,y,radius){
    const metric=ownsContext()&&finite(radius)&&radius>=0?nativePixelMetric():null;
    if(metric){
      const cssWidth=canvas.getBoundingClientRect?.().width,ratio=finite(cssWidth)&&cssWidth>0?canvas.width/cssWidth:globalThis.devicePixelRatio||1;
      radius=Math.min(radius*metric.factor,4*ratio/metric.currentScale);
    }
    return originalCircle.call(this,x,y,radius);
  }
  const normalizesCircle=typeof originalCircle==='function'&&originalCircleDescriptor?.configurable!==false&&(Object.isExtensible(context)||Boolean(originalCircleDescriptor));
  if(normalizesCircle)Object.defineProperty(context,'circle',{configurable:true,enumerable:originalCircleDescriptor?.enumerable??true,writable:true,value:pixelCircle});
  const viewLocked=()=>{const options=renderer.getOptions();return !options.moveModel&&!options.centerViewport&&!options.zoomInOnModel;};
  // The exact native rectangular/circular bed drawing hardcodes white instead
  // of consulting bgColorGrid. Map only that bound context's white grid fill;
  // keep every native path, stroke and tool marker intact.
  function fill(...args){
    const style=this.fillStyle;
    if(supported()&&['#ffffff','white','rgb(255, 255, 255)'].includes(style))this.fillStyle=NATIVE_2D_THEME.bgColorGrid;
    try{return originalFill.apply(this,args);}finally{this.fillStyle=style;}
  }
  if(typeof originalFill==='function')context.fill=fill;
  function wrapped(...args) {const result=originalRender.apply(this,args);if(!disposed){lastRender=args;onChange();}return result;}
  renderer.render=wrapped;
  const redraw=()=>{if(lastRender)originalRender.apply(renderer,lastRender);};
  const setOptions=options=>{const prefix=lastRender;renderer.setOption(options);if(prefix)lastRender=prefix;redraw();};
  const setLocked=value=>{
    if(!supported())return false;
    locked=value===true;
    // Freeze camera automation while retaining manual native pan/zoom.
    const prefix=lastRender;
    onLockChange(locked);setOptions({moveModel:false,centerViewport:!locked,zoomInOnModel:!locked});if(prefix){lastRender=prefix;redraw();}onChange();return true;
  };
  const zoom=(factor,from={x:canvas.width/2,y:canvas.height/2},to=from)=>{
    if(!supported()||!isVisible()||!finite(factor)||factor<=0||!finite(from.x)||!finite(from.y)||!finite(to.x)||!finite(to.y))return false;
    if(!viewLocked())setLocked(true);
    const transform=context.getTransform(),currentScale=Math.hypot(transform.a,transform.b);
    if(!finite(currentScale)||currentScale<=0)return false;
    const nextScale=Math.max(.01,Math.min(500,currentScale*factor)),ratio=nextScale/currentScale;
    context.setTransform(transform.a*ratio,transform.b*ratio,transform.c*ratio,transform.d*ratio,
      to.x+(transform.e-from.x)*ratio,to.y+(transform.f-from.y)*ratio);
    redraw();onChange();return true;
  };
  function touchPoints(event){
    if(event.touches?.length!==2)return null;
    const rect=canvas.getBoundingClientRect?.();if(!rect||rect.width<=0||rect.height<=0)return null;
    const points=Array.from(event.touches).map(touch=>({x:(touch.clientX-rect.left)*canvas.width/rect.width,y:(touch.clientY-rect.top)*canvas.height/rect.height}));
    const center={x:(points[0].x+points[1].x)/2,y:(points[0].y+points[1].y)/2},distance=Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y);
    return finite(distance)&&distance>0?{center,distance}:null;
  }
  function touchStart(event){
    if(!supported()||!isVisible()){gesture=null;return;}
    gesture=touchPoints(event);
    if(gesture){event.preventDefault();if(!viewLocked())setLocked(true);}
    // A single finger retains normal page scrolling. Only a two-finger canvas
    // gesture owns panning/pinching; native desktop mouse handlers stay intact.
  }
  function touchMove(event){
    const next=touchPoints(event);
    if(!gesture||!next||!supported()||!isVisible()){gesture=null;return;}
    event.preventDefault();zoom(next.distance/gesture.distance,gesture.center,next.center);gesture=next;
  }
  function touchEnd(){gesture=null;}
  const fit=mode=>{
    if(!supported()||!isVisible())return false;
    setLocked(true);
    if(mode==='bed'){renderer.resetViewport?.();redraw();onChange();return true;}
    if(mode!=='layer')return false;
    const bounds=nativeLayerBounds(renderer.getLayer?.(getLayer()));
    if(!bounds)return false;
    const width=Math.max(1,bounds.maxX-bounds.minX),height=Math.max(1,bounds.maxY-bounds.minY),
      scale=Math.min(Math.max(1,canvas.width-40)/width,Math.max(1,canvas.height-40)/height);
    const inverted=renderer.getOptions()?.invertAxes ?? {}, sx=inverted.x?-scale:scale,sy=inverted.y?scale:-scale;
    context.setTransform(sx,0,0,sy,canvas.width/2-sx*(bounds.minX+bounds.maxX)/2,canvas.height/2-sy*(bounds.minY+bounds.maxY)/2);
    redraw();onChange();return true;
  };
  function resize() {
    if(resizing||!supported()||!isVisible())return;
    const cssWidth=Math.floor(host.getBoundingClientRect?.().width ?? 0);
    if(cssWidth<80)return;
    const ratio=globalThis.devicePixelRatio||1,cssHeight=Math.max(210,Math.min(580,Math.round(cssWidth*.68))),
      width=Math.round(cssWidth*ratio),height=Math.round(cssHeight*ratio);
    if(canvas.width===width&&canvas.height===height)return;
    resizing=true;
    try {
      const matrix=context.getTransform(),transform=Object.fromEntries(['a','b','c','d','e','f'].map(key=>[key,matrix[key]])),
        oldWidth=canvas.width,oldHeight=canvas.height,scale=Math.min(width/oldWidth,height/oldHeight);
      canvas.width=width;canvas.height=height;
      if(canvas.style){canvas.style.width=`${cssWidth}px`;canvas.style.height=`${cssHeight}px`;}
      renderer.resetViewport?.();
      // Preserve the viewed location and framing across size/orientation changes.
      if(viewLocked()&&oldWidth>0&&oldHeight>0&&finite(transform.a)&&finite(transform.d))
        context.setTransform(transform.a*scale,transform.b*scale,transform.c*scale,transform.d*scale,
          width/2+(transform.e-oldWidth/2)*scale,height/2+(transform.f-oldHeight/2)*scale);
      redraw();onChange();
    } finally {resizing=false;}
  }
  try {setOptions({...NATIVE_2D_THEME,...PRESETS.clean,moveModel:false,centerViewport:false,zoomInOnModel:false});
    observer=createResizeObserver(resize);observer?.observe(host);resize();
    canvas.addEventListener?.('touchstart',touchStart,{passive:false});canvas.addEventListener?.('touchmove',touchMove,{passive:false});
    canvas.addEventListener?.('touchend',touchEnd);canvas.addEventListener?.('touchcancel',touchEnd);
  } catch {dispose();return null;}
  function dispose(){
    if(disposed)return;disposed=true;observer?.disconnect();gesture=null;
    canvas.removeEventListener?.('touchstart',touchStart);canvas.removeEventListener?.('touchmove',touchMove);
    canvas.removeEventListener?.('touchend',touchEnd);canvas.removeEventListener?.('touchcancel',touchEnd);
    if(renderer.render===wrapped)renderer.render=originalRender;
    if(context.fill===fill)context.fill=originalFill;
    const currentWidthDescriptor=Object.getOwnPropertyDescriptor(context,'lineWidth');
    if(normalizesWidth&&currentWidthDescriptor?.get===pixelLineWidth&&currentWidthDescriptor?.set===setPixelLineWidth){
      if(originalWidthDescriptor)Object.defineProperty(context,'lineWidth',originalWidthDescriptor);else delete context.lineWidth;
    }
    if(normalizesCircle&&context.circle===pixelCircle){if(originalCircleDescriptor)Object.defineProperty(context,'circle',originalCircleDescriptor);else delete context.circle;}
    try {
      canvas.width=originalWidth;canvas.height=originalHeight;
      if(originalStyle===null)canvas.removeAttribute?.('style');else canvas.setAttribute?.('style',originalStyle);
      renderer.setOption(saved);renderer.resetViewport?.();
      if(Object.values(originalTransform).every(finite))context.setTransform(originalTransform.a,originalTransform.b,originalTransform.c,originalTransform.d,originalTransform.e,originalTransform.f);
      if(lastRender)originalRender.apply(renderer,lastRender);
    }catch{/* Native DOM restoration must continue even after renderer loss. */}
  }
  return {setLocked,fit,zoom,resize,dispose,getSnapshot:()=>{
    const options=renderer.getOptions(),matched=Object.entries(PRESETS).find(([,values])=>Object.entries(values).every(([key,value])=>options[key]===value));
    return{locked:viewLocked(),preset:matched?.[0]??'custom'};
  },
    setPreset(value){if(!supported()||!PRESETS[value])return false;preset=value;setOptions(PRESETS[value]);onChange();return true;},
    async capture(){
      if(!supported()||!isVisible()||typeof canvas.toBlob!=='function')return null;
      redraw();return new Promise(resolve=>{try{canvas.toBlob(blob=>resolve(supported()&&isVisible()?blob:null),'image/png');}catch{resolve(null);}});
    }};
}
