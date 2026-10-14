// SPDX-License-Identifier: AGPL-3.0-or-later
import {useEffect, useRef, useState} from 'react';
import {Chart, LineController, LinearScale, PointElement, LineElement, Filler, Tooltip} from 'chart.js';
import {createGraphFrameTicker, temperatureCoverage, temperatureRequestMarkers, temperatureSeries, temperatureSnapshot, temperatureWindow, TEMPERATURE_RANGES_MINUTES} from './temperature-graph.js';

Chart.register(LineController, LinearScale, PointElement, LineElement, Filler, Tooltip);
const number = (value, digits=1) => Number.isFinite(value) ? value.toFixed(digits) : 'Unavailable';
const time = value => new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const preciseTime = value => new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});

// Annotations are request receipts, never additional measured data. Pointer
// feedback identifies the request time/value without claiming physical effect.
export const temperatureRequestPlugin = {
  id:'temperatureRequests',
  afterEvent(instance, args, options) {
    const event = args.event;
    const {x, y} = event || {};
    const area = instance.chartArea;
    const range = {min:instance.scales.x.min,max:instance.scales.x.max};
    const markers = temperatureRequestMarkers(options.markers, range);
    const inside = area && event?.type !== 'mouseout' && Number.isFinite(x) && Number.isFinite(y)
      && x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
    const nearest = inside ? markers.reduce((best, marker) => {
      const distance = Math.abs(instance.scales.x.getPixelForValue(marker.time) - x);
      return distance <= 7 && (!best || distance < best.distance) ? {marker,distance} : best;
    }, null)?.marker : null;
    if (options.hoveredTime !== (nearest?.time ?? null) || options.hoveredTarget !== (nearest?.target ?? null)) {
      options.hoveredTime = nearest?.time ?? null;
      options.hoveredTarget = nearest?.target ?? null;
      args.changed = true;
    }
  },
  afterDatasetsDraw(instance, _args, options) {
    const {ctx,chartArea:area,scales:{x}} = instance;
    if (!area) return;
    const markers = temperatureRequestMarkers(options.markers, {min:x.min,max:x.max});
    ctx.save();
    ctx.strokeStyle = 'rgba(255,195,78,.45)';
    ctx.fillStyle = '#ffc34e';
    ctx.lineWidth = 1;
    ctx.setLineDash([2,4]);
    for (const marker of markers) {
      const pixel = x.getPixelForValue(marker.time);
      ctx.beginPath();
      ctx.moveTo(pixel, area.top);
      ctx.lineTo(pixel, area.bottom);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pixel - 3, area.bottom);
      ctx.lineTo(pixel + 3, area.bottom);
      ctx.lineTo(pixel, area.bottom - 5);
      ctx.closePath();
      ctx.fill();
    }
    const hovered = markers.find(marker => marker.time === options.hoveredTime && marker.target === options.hoveredTarget);
    if (hovered) {
      const label = `Target request: ${number(hovered.target)}°C`;
      const stamp = preciseTime(hovered.time);
      ctx.font = '11px sans-serif';
      const width = Math.min(area.right-area.left, Math.max(ctx.measureText(label).width,ctx.measureText(stamp).width) + 12);
      const left = Math.max(area.left, Math.min(x.getPixelForValue(hovered.time) - width / 2, area.right - width));
      ctx.fillStyle = '#17252e';
      ctx.fillRect(left, area.top, width, 34);
      ctx.fillStyle = '#ffc34e';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, left + 6, area.top + 10, Math.max(1,width-12));
      ctx.fillText(stamp, left + 6, area.top + 24, Math.max(1,width-12));
    }
    ctx.restore();
  }
};

export function TemperatureChart({samples=[], name, stale, markers=[]}) {
  const [rangeMinutes,setRangeMinutes] = useState(15);
  const canvas=useRef(null), chart=useRef(null), snapshot=useRef(null), controller=useRef(null), range=useRef(15*60*1000);
  range.current=rangeMinutes*60*1000;
  useEffect(() => {
    const instance=new Chart(canvas.current,{type:'line',plugins:[temperatureRequestPlugin],data:{datasets:[
      {label:'Actual',data:[],borderColor:'#29ceec',backgroundColor:'rgba(41,206,236,.14)',borderWidth:2,pointRadius:0,tension:0,spanGaps:false,fill:true},
      {label:'Target',data:[],borderColor:'rgba(255,195,78,.65)',borderWidth:1,borderDash:[4,4],pointRadius:0,tension:0,spanGaps:false}
    ]},options:{responsive:true,maintainAspectRatio:false,animation:false,parsing:false,normalized:true,interaction:{mode:'index',intersect:false},plugins:{legend:{display:false},temperatureRequests:{markers:[],hoveredTime:null,hoveredTarget:null},tooltip:{displayColors:false,callbacks:{title:items=>items.length?preciseTime(items[0].parsed.x):'',label:context=>`${context.dataset.label}: ${Number.isFinite(context.parsed.y)?`${number(context.parsed.y)}°C`:'Unavailable'}`}}},scales:{
      x:{type:'linear',grid:{color:'rgba(164,188,200,.15)'},ticks:{color:'#9fafb9',maxRotation:0,maxTicksLimit:5,font:{size:10},callback:value=>time(value)},border:{display:false}},
      y:{beginAtZero:true,grid:{color:'rgba(164,188,200,.15)'},ticks:{color:'#9fafb9',maxTicksLimit:3,font:{size:11}},border:{display:false}}
    }}});
    chart.current=instance;
    const draw=frameTime=>{
      if(!snapshot.current)return;
      const window=temperatureWindow({...snapshot.current,frameTime,durationMs:range.current});
      instance.options.scales.x.min=window.min;
      instance.options.scales.x.max=window.max;
      instance.options.scales.x.ticks.callback=value=>range.current===60*1000?preciseTime(value):time(value);
      instance.update('none');
    };
    const ticker=createGraphFrameTicker({requestFrame:callback=>requestAnimationFrame(callback),cancelFrame:id=>cancelAnimationFrame(id),onFrame:draw});
    let onScreen=typeof IntersectionObserver==='undefined';
    const syncVisibility=()=>ticker.setActive(onScreen&&!document.hidden&&!snapshot.current?.stale&&Number.isFinite(snapshot.current?.latestTime));
    const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{onScreen=entries.some(entry=>entry.isIntersecting);syncVisibility();});
    observer?.observe(canvas.current);
    document.addEventListener('visibilitychange',syncVisibility);
    controller.current={redraw:frameTime=>{syncVisibility();ticker.redraw(frameTime);}};
    return()=>{controller.current=null;ticker.dispose();observer?.disconnect();document.removeEventListener('visibilitychange',syncVisibility);instance.destroy();chart.current=null;};
  },[]);
  useEffect(()=>{
    const series=temperatureSeries(samples),capturedFrameTime=performance.now();
    snapshot.current=temperatureSnapshot({latestTime:series.latestTime,wallTime:Date.now(),frameTime:capturedFrameTime,stale},snapshot.current);
    chart.current.data.datasets[0].data=series.actual;
    chart.current.data.datasets[1].data=series.target;
    chart.current.options.plugins.temperatureRequests.markers=temperatureRequestMarkers(markers);
    controller.current.redraw(capturedFrameTime);
  },[samples,stale,markers]);
  useEffect(()=>{controller.current?.redraw(performance.now());},[rangeMinutes]);
  const coverage=temperatureCoverage(samples,range.current);
  const receipts=temperatureRequestMarkers(markers,{min:(coverage.latestTime??Date.now())-range.current,max:Math.max(coverage.latestTime??0,Date.now())});
  const recorded=coverage.spanMs>=60*1000?`${Math.floor(coverage.spanMs/(60*1000))}m ${Math.floor(coverage.spanMs/1000)%60}s recorded`:`${Math.floor(coverage.spanMs/1000)}s recorded`;
  return <div className="temperature-chart"><div className="temperature-chart-toolbar"><div className="temperature-chart-legend"><span className="actual">Actual</span><span className="target">Target</span><span className="request" title="Accepted request; physical execution is unconfirmed">Target request</span></div><div className="temperature-range" role="group" aria-label={`${name} graph time range`}>{TEMPERATURE_RANGES_MINUTES.map(minutes=><button type="button" key={minutes} aria-pressed={rangeMinutes===minutes} onClick={()=>setRangeMinutes(minutes)}>{minutes}m</button>)}</div></div><div className={`chart ${stale?'stale':''}`}><canvas ref={canvas} role="img" aria-label={`${name} temperature history from OctoPrint over ${rangeMinutes} minutes; solid actual, dashed target, dotted target requests`}/>{!coverage.sampleCount&&<span className="chart-empty">Waiting for temperature samples</span>}</div><p className="temperature-chart-coverage">{coverage.sampleCount?`${coverage.sampleCount} real sample${coverage.sampleCount===1?'':'s'}${coverage.sampleCount>1?` · ${recorded}`:''}`:'No native samples available'}{stale?' · Last received history':''}</p>{receipts.length>0&&<details className="temperature-request-history"><summary>{receipts.length} target request{receipts.length===1?'':'s'} · acceptance only</summary><ul>{receipts.slice(-5).reverse().map((marker,index)=><li key={`${marker.time}:${index}`}><time>{preciseTime(marker.time)}</time> · {number(marker.target)}°C target request</li>)}</ul></details>}</div>;
}
