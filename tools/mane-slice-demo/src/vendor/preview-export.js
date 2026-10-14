// SPDX-License-Identifier: AGPL-3.0-or-later
const cleanText=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,240):'';
export async function decodePreviewImage(blob) {
  if(typeof globalThis.createImageBitmap==='function')return globalThis.createImageBitmap(blob);
  if(typeof globalThis.Image!=='function'||typeof globalThis.URL?.createObjectURL!=='function')return null;
  const href=globalThis.URL.createObjectURL(blob),image=new globalThis.Image();
  try{return await new Promise((resolve,reject)=>{image.onload=()=>{image.width=image.naturalWidth;image.height=image.naturalHeight;resolve(image);};image.onerror=()=>reject(new Error('Preview image could not be decoded'));image.src=href;});}
  finally{globalThis.URL.revokeObjectURL(href);}
}
/** Wait for the current viewer's actual visibility observer after scrolling it
 * into view. The timer bounds failure; elapsed time never implies readiness. */
export function waitForPreviewDisplay({isDisplayed,subscribe,isCurrent,document:doc=globalThis.document,
  setTimer=setTimeout,clearTimer=clearTimeout,timeoutMs=5000}={}) {
  return new Promise(resolve=>{
    let finished=false,unsubscribe=null,timer=null;
    const finish=value=>{if(finished)return;finished=true;if(timer!==null)clearTimer(timer);unsubscribe?.();doc?.removeEventListener?.('visibilitychange',check);resolve(value);};
    const check=()=>{try{if(typeof isCurrent!=='function'||!isCurrent()||doc?.hidden===true)finish(false);else if(typeof isDisplayed==='function'&&isDisplayed())finish(true);}catch{finish(false);}};
    check();if(finished)return;
    try{unsubscribe=subscribe?.(check)||null;}catch{finish(false);}
    if(finished){unsubscribe?.();return;}
    doc?.addEventListener?.('visibilitychange',check);
    timer=setTimer(()=>finish(false),timeoutMs);check();
  });
}
export function previewExportMetadata(state={}, {source='threeD',layer=null,following=true}={}) {
  const authorized=state.authenticated===true&&state.permissions?.status===true;
  return {title:'Mane Slice · '+(source==='model'?'2D layer preview':'3D toolpath preview'),
    file:authorized?cleanText(state.jobFile?.display||state.jobFile?.name)||'Selected G-code':'Printer details unavailable',
    detail:[following?'Reported progress':'Layer inspection',authorized&&Number.isInteger(layer)&&layer>=0?`Layer ${layer+1}`:null,
      authorized&&typeof state.progress==='number'&&Number.isFinite(state.progress)&&state.progress>=0&&state.progress<=100?`${Number(state.progress.toFixed(1))}% reported`:null,
      state.stale||state.serverOnline!==true?'Last received data':null].filter(Boolean).join(' · ')};
}
/** Snapshot only the already-displayed current source. Recheck identity after
 * every asynchronous step so source/account/permission changes cannot export
 * a previous user's model. This helper does not fetch G-code or contact a printer. */
export async function createPreviewExport(capture,{metadata,isCurrent,createBitmap=decodePreviewImage,
  createCanvas=()=>document.createElement('canvas')}={}) {
  if(typeof capture!=='function'||typeof isCurrent!=='function'||!isCurrent())return null;
  const blob=await capture();
  if(!blob||!isCurrent()||typeof createBitmap!=='function')return null;
  const bitmap=await createBitmap(blob);
  try {
    if(!isCurrent()||!bitmap?.width||!bitmap.height)return null;
    const canvas=createCanvas(),context=canvas.getContext('2d');if(!context)return null;
    canvas.width=bitmap.width;canvas.height=bitmap.height+92;
    context.fillStyle='#11212b';context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(bitmap,0,0);context.font='600 16px sans-serif';context.fillStyle='#e1edf4';
    context.fillText(cleanText(metadata?.title),16,bitmap.height+25,Math.max(1,canvas.width-32));
    context.font='13px sans-serif';context.fillStyle='#a4bdca';
    context.fillText(cleanText(metadata?.file),16,bitmap.height+48,Math.max(1,canvas.width-32));
    context.fillText(cleanText(metadata?.detail),16,bitmap.height+72,Math.max(1,canvas.width-32));
    if(!isCurrent())return null;
    const output=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return isCurrent()?output:null;
  } finally {bitmap?.close?.();}
}
export function downloadPreviewImage(blob,{document:doc=globalThis.document,url=globalThis.URL}={}) {
  if(!blob||!doc||!url?.createObjectURL)return false;
  const href=url.createObjectURL(blob),link=doc.createElement('a');
  try {link.href=href;link.download='mane-slice-preview.png';link.click();return true;}
  finally {setTimeout(()=>url.revokeObjectURL(href),1000);}
}
