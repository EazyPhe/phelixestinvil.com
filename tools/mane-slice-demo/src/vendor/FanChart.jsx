// SPDX-License-Identifier: AGPL-3.0-or-later
import {useEffect, useRef, useState} from 'react';
import {Chart, LineController, LinearScale, PointElement, LineElement, Filler, Tooltip} from 'chart.js';
import {createGraphFrameTicker, temperatureSnapshot, temperatureWindow, TEMPERATURE_RANGES_MINUTES} from './temperature-graph.js';
import {fanCoverage, fanSeries} from './fan-graph.js';

Chart.register(LineController, LinearScale, PointElement, LineElement, Filler, Tooltip);
const time = value => new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const preciseTime = value => new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
const EMPTY_OBSERVATIONS = Object.freeze([]);

export function FanChart({observations=EMPTY_OBSERVATIONS, stale=false, paused=false}) {
  const [rangeMinutes,setRangeMinutes] = useState(15);
  const canvas=useRef(null), chart=useRef(null), snapshot=useRef(null), controller=useRef(null), range=useRef(15*60*1000);
  range.current=rangeMinutes*60*1000;
  const frozen=stale||paused;
  useEffect(()=>{
    const instance=new Chart(canvas.current,{type:'line',data:{datasets:[
      {label:'Commanded percentage',data:[],borderColor:'#29ceec',backgroundColor:'rgba(41,206,236,.12)',borderWidth:2,pointRadius:0,tension:0,stepped:'before',spanGaps:false,fill:true}
    ]},options:{responsive:true,maintainAspectRatio:false,animation:false,parsing:false,normalized:true,interaction:{mode:'nearest',intersect:false},plugins:{legend:{display:false},tooltip:{displayColors:false,callbacks:{title:items=>items.length?preciseTime(items[0].parsed.x):'',label:context=>`Commanded percentage: ${Number.isFinite(context.parsed.y)?`${context.parsed.y.toFixed(1)}%`:'Unavailable'}`,footer:()=> 'Last command reported by OctoPrint'}}},scales:{
      x:{type:'linear',grid:{color:'rgba(164,188,200,.15)'},ticks:{color:'#9fafb9',maxRotation:0,maxTicksLimit:4,font:{size:10},callback:value=>time(value)},border:{display:false}},
      y:{min:0,max:100,grid:{color:'rgba(164,188,200,.15)'},ticks:{color:'#9fafb9',stepSize:50,font:{size:10},callback:value=>`${value}%`},border:{display:false}}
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
    const syncVisibility=()=>ticker.setActive(onScreen&&!document.hidden&&!snapshot.current?.stale&&snapshot.current?.hasDuty===true);
    const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{onScreen=entries.some(entry=>entry.isIntersecting);syncVisibility();});
    observer?.observe(canvas.current);
    document.addEventListener('visibilitychange',syncVisibility);
    controller.current={redraw:frameTime=>{syncVisibility();ticker.redraw(frameTime);}};
    return()=>{controller.current=null;ticker.dispose();observer?.disconnect();document.removeEventListener('visibilitychange',syncVisibility);instance.destroy();chart.current=null;};
  },[]);
  useEffect(()=>{
    const series=fanSeries(observations),capturedFrameTime=performance.now();
    snapshot.current={...temperatureSnapshot({latestTime:series.latestTime,wallTime:Date.now(),frameTime:capturedFrameTime,stale:frozen},snapshot.current),hasDuty:series.points.some(point=>point.y!==null)};
    chart.current.data.datasets[0].data=series.points;
    controller.current.redraw(capturedFrameTime);
  },[observations,frozen]);
  useEffect(()=>{controller.current?.redraw(performance.now());},[rangeMinutes]);
  const latestTime=fanSeries(observations).latestTime;
  const coverage=fanCoverage(observations,latestTime===null?null:{min:latestTime-range.current,max:latestTime});
  const recorded=coverage.spanMs>=60*1000?`${Math.floor(coverage.spanMs/(60*1000))}m ${Math.floor(coverage.spanMs/1000)%60}s observed`:`${Math.floor(coverage.spanMs/1000)}s observed`;
  return <div className="fan-chart"><div className="fan-chart-toolbar"><span className="fan-chart-legend">Commanded percentage</span><div className="temperature-range" role="group" aria-label="Part cooling fan graph time range">{TEMPERATURE_RANGES_MINUTES.map(minutes=><button type="button" key={minutes} aria-pressed={rangeMinutes===minutes} onClick={()=>setRangeMinutes(minutes)}>{minutes}m</button>)}</div></div><div className={`chart ${frozen?'stale':''}`}><canvas ref={canvas} role="img" aria-label={`Part cooling fan commanded percentage history over ${rangeMinutes} minutes, 0 to 100 percent`}/>{!coverage.observationCount&&<span className="chart-empty">No known fan duty observations</span>}</div><p className="fan-chart-coverage">{coverage.observationCount?`${coverage.observationCount} dashboard observation${coverage.observationCount===1?'':'s'}${coverage.observationCount>1?` · ${recorded}`:''}`:'Fan duty is unknown'}{stale?' · Last received history':paused?' · Print paused':''}</p><p className="fan-chart-source">Last command reported by OctoPrint</p></div>;
}
