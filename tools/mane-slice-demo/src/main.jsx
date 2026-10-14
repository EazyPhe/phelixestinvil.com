/* Isolated browser acceptance fixture — GNU AGPL v3.
 * All data and clients below are in-memory mocks. No printer or serial I/O.
 * Thumbnail requests stay at this isolated fixture origin; browser
 * checks fulfill these routes with explicitly simulated image assets.
 */
import React from 'react';
import {advanceDemo, initialDemoState, scrubDemoProgress, scenarioDemoState, DEMO_SCENARIOS} from './demo-model.js';
import {createRoot} from 'react-dom/client';
import {App} from './vendor/App.jsx';
import {createOctoPrintAdapter} from './vendor/octoprint-adapter.js';
import {createConnectionPanelMount} from './vendor/native-connection-panel.js';
import {createGcodePanelMount} from './vendor/native-gcode-panel.js';
import {createNativeToolpathSource} from './vendor/native-toolpath-source.js';
import './demo.css';

const dashboardRoot = document.getElementById('mane-slice-dashboard-root');
const classicRoot = document.getElementById('fixture-classic');
const dialogHost = document.getElementById('fixture-native-dialog-host');
const toolbar = document.getElementById('demo-toolbar');
const feedbackElement = document.getElementById('demo-feedback');
let frozen = matchMedia('(prefers-reduced-motion: reduce)').matches;
let guideIndex = 0;
let mockActionCount = 0;
const permissionNames = ['STATUS', 'CONNECTION', 'CONTROL', 'PRINT', 'FILES_LIST', 'FILES_UPLOAD', 'FILES_SELECT', 'FILES_DOWNLOAD', 'GCODE_VIEWER'];
const sampleFile = {
  name: 'demo-gear-housing.gcode', path: 'demo-gear-housing.gcode', origin: 'local', type: 'machinecode',
  display: 'demo-gear-housing.gcode', size: 3145728, date: 1735689600,
  gcodeAnalysis: {estimatedPrintTime: 7200, dimensions:{width:70,depth:70,height:10},
    printingArea:{minX:115,maxX:185,minY:115,maxY:185,minZ:.25,maxZ:10},
    filament:{tool0:{length:1800,volume:4.33}}},
};
const fixtureFiles = [sampleFile];
let mode = 'printing';
let serverOnline = true;
let authenticated = true;
let readOnly = false;
let accountId = 'public-demo';
const deniedPermissions = new Set();
let selectedFile = sampleFile;
let nozzleTarget = 205;
let bedTarget = 60;
let nozzleActual = 204.3;
let bedActual = 59.8;
let fan = 75;
let fanSupported = true;
let fixtureReceiptClock = null;
let fixtureBedVolume = {width: 300, depth: 300, height: 350, formFactor: 'rectangular', origin: 'lowerleft', custom_box: false};
let speed = 100;
let flow = 100;
let completion = 64;
let elapsed = 4620;
let remaining = 2580;
let sampleCount = 0;
let confirmation = null;
let adapter;
let mountConnectionPanel;
let mountGcodePanel;
let connectionRequestPending = false;

// This native-looking panel stays outside React ownership. The production
// mount moves the very same node into a dashboard host and restores its origin.
// Every handler here is an in-memory fixture, including explicit port refresh.
const connectionOrigin = document.createElement('div');
connectionOrigin.id = 'fixture-native-connection-origin';
const connectionWrapper = document.createElement('div');
connectionWrapper.id = 'connection_wrapper';
connectionWrapper.className = 'accordion-group';
connectionWrapper.innerHTML = `
  <div class="accordion-heading">
    <span class="accordion-toggle">Connection</span>
    <button class="refresh-trigger" type="button" title="Refresh connection options" aria-label="Refresh connection options">Refresh</button>
  </div>
  <div id="connection" class="accordion-body collapse in">
    <div class="accordion-inner">
      <label for="connection_ports">Serial Port</label>
      <select id="connection_ports"><option value="AUTO">AUTO</option><option value="DEMO_ONLY">Demo serial port (virtual)</option></select>
      <label for="connection_baudrates">Baudrate</label>
      <select id="connection_baudrates"><option value="0">AUTO</option><option value="115200">115200</option><option value="250000">250000</option></select>
      <label for="connection_printers">Printer Profile</label>
      <select id="connection_printers"><option value="anycubic_kobra_plus">Virtual demo printer</option><option value="fixture_alternate">Alternate virtual profile</option></select>
      <label class="checkbox" for="connection_save"><input id="connection_save" type="checkbox"> Save connection settings</label>
      <label class="checkbox" for="connection_autoconnect"><input id="connection_autoconnect" type="checkbox"> Auto-connect on server startup</label>
      <button id="printer_connect" class="btn btn-block" type="button">Disconnect</button>
    </div>
  </div>`;
connectionOrigin.append(connectionWrapper);
classicRoot.append(connectionOrigin);
const connectionFields = {
  port: connectionWrapper.querySelector('#connection_ports'),
  baudrate: connectionWrapper.querySelector('#connection_baudrates'),
  printerProfile: connectionWrapper.querySelector('#connection_printers'),
  save: connectionWrapper.querySelector('#connection_save'),
  autoconnect: connectionWrapper.querySelector('#connection_autoconnect'),
};
const connectionButton = connectionWrapper.querySelector('#printer_connect');
const connectionRefresh = connectionWrapper.querySelector('.refresh-trigger');

function canUseFixtureConnection() {
  const state = adapter?.getSnapshot();
  return serverOnline && permissionAllowed('STATUS') && permissionAllowed('CONNECTION') &&
    state?.serverOnline === true && state.stale === false && !connectionRequestPending;
}

function updateNativeConnectionState() {
  const enabled = canUseFixtureConnection();
  const connected = ['idle', 'printing', 'paused'].includes(mode);
  connectionButton.textContent = connected ? 'Disconnect' : 'Connect';
  connectionButton.disabled = !enabled || !['idle', 'printing', 'paused', 'disconnected', 'error'].includes(mode);
  connectionRefresh.disabled = !enabled;
  Object.values(connectionFields).forEach(field => {field.disabled = !enabled || connected;});
}

connectionRefresh.addEventListener('click', () => {
  if (!canUseFixtureConnection()) return;
  record('connection.getSettings', {refresh: true, fixture: true});
});
connectionButton.addEventListener('click', () => {
  if (!canUseFixtureConnection()) return;
  if (['printing', 'paused'].includes(mode)) showConfirmation('disconnect');
  else if (mode === 'idle') client.connection.disconnect();
  else if (['disconnected', 'error'].includes(mode)) client.connection.connect({
    port: connectionFields.port.value,
    baudrate: Number(connectionFields.baudrate.value),
    printerProfile: connectionFields.printerProfile.value,
    save: connectionFields.save.checked,
    autoconnect: connectionFields.autoconnect.checked,
  });
});

function record(method) {
  mockActionCount += 1;
  feedbackElement.textContent = `${friendlyAction(method)} — this browser demo only.`;
  dashboardRoot.dataset.demoActionCount = String(mockActionCount);
}
function friendlyAction(method) {
  return ({'job.pause':'Simulated job paused','job.resume':'Simulated job resumed','job.start':'Simulated job started','job.cancel':'Simulated job cancelled','connection.connect':'Simulated printer connected','connection.disconnect':'Simulated printer disconnected','printer.setToolTargetTemperatures':'Example nozzle target set','printer.setBedTargetTemperature':'Example bed target set','printer.setFeedrate':'Example speed percentage set','printer.setFlowrate':'Example extrusion percentage set','control.sendGcode':'Example control updated','printer.jog':'Example movement requested','printer.home':'Example home requested','printer.extrude':'Example extrusion requested'})[method] || 'Example data refreshed';
}

function permissionAllowed(name) {
  return name !== 'FILES_UPLOAD' && authenticated && !deniedPermissions.has(name) &&
    (!readOnly || ['STATUS', 'FILES_LIST', 'FILES_DOWNLOAD', 'GCODE_VIEWER'].includes(name));
}

// The actual mount/controller consumes this native-shaped mock. The canvas
// intentionally draws a synthetic fixture diagram, never file geometry.
function fixtureObservable(initial) {
  let value = initial;
  const listeners = new Set();
  const observable = next => {
    if (next !== undefined) {value = next; listeners.forEach(listener => listener(value));}
    return value;
  };
  observable.subscribe = listener => {listeners.add(listener); return {dispose: () => listeners.delete(listener)};};
  return observable;
}
const gcodeOrigin = document.createElement('div');
gcodeOrigin.id = 'fixture-native-gcode-origin';
const gcodePanel = document.createElement('section');
gcodePanel.id = 'gcode';
gcodePanel.innerHTML = `<p class="fixture-viewer-warning">Generated sample model · no actual file is parsed</p>
  <canvas id="gcode_canvas" width="420" height="260" role="img" aria-label="Generated sample toolpath diagram"></canvas>
  <p id="fixture-gcode-layer">Example layer 1 of 40</p>`;
gcodeOrigin.append(gcodePanel);
classicRoot.append(gcodeOrigin);
let fixtureLayer = 0, fixtureViewerActive = false, fixturePlanarPurge = false;
function makeFixtureModel() {
  const layers=[];
  for(let layer=0;layer<40;layer++) {
    const z=(layer+1)*.25, commands=[];
    for(const [count,radius] of [[64,35],[32,13]]) {
      const points=Array.from({length:count},(_,i)=>{
        const angle=i/count*Math.PI*2, r=radius===35?radius-(Math.floor(i/2)%2)*4:radius;
        return {x:150+Math.cos(angle)*r,y:150+Math.sin(angle)*r};
      });
      for(let i=0;i<count;i++) {
        const a=points[i],b=points[(i+1)%count];
        commands.push({prevX:a.x,prevY:a.y,prevZ:z,x:b.x,y:b.y,z:undefined,extrude:true,retract:0,noMove:false,extrusion:.8,tool:0,speed:1200});
      }
    }
    commands.push({prevX:185,prevY:150,prevZ:z,x:163,y:150,extrude:false,retract:-.8,noMove:false,tool:0,speed:2400});
    layers.push(commands);
  }
  const total=layers.reduce((n,layer)=>n+layer.length,0);let index=0;
  for(const layer of layers)for(const command of layer){command.percentage=index/total*100;command.gcodeLine=++index;}
  if(fixturePlanarPurge) {
    for(const layer of layers)for(const command of layer)command.percentage=1+command.percentage*.99;
    layers[0][0].z=layers[0][0].prevZ;
  }
  return layers;
}
let fixtureModel=makeFixtureModel();
let fixtureRendererOptions={centerViewport:false,zoomInOnModel:false,zoomInOnBed:false,moveModel:false,showMoves:true,showRetracts:true,showHead:true,showPreviousLayer:false,showCurrentLayer:false,showNextLayer:false,colorGrid:'#284552',bgColorGrid:'#10212c',bgColorOffGrid:'#0d1820',colorLine:['#ffc34e'],bed:{x:300,y:300}};
const fixtureGcode={
  renderer:{getLayer:index=>fixtureModel[index],getModelNumLayers:()=>fixtureModel.length,debugGetModel:()=>fixtureModel,
    getZ:index=>fixtureModel[index]?.[0]?.prevZ,
    getOptions:()=>({...fixtureRendererOptions}),
    setOption(options){fixtureRendererOptions={...fixtureRendererOptions,...options};drawFixtureLayer();gcodePanel.querySelector('#gcode_canvas').dataset.displayOptions=JSON.stringify(fixtureRendererOptions);},
    resetViewport(){resetGeneratedViewport();drawFixtureLayer();},
    render(layer,from,to) {
      if(!Number.isInteger(layer)||!fixtureModel[layer]||!Number.isInteger(to)||to<0||to>=fixtureModel[layer].length)return;
      fixtureLayer=layer;drawFixtureLayer(to);
      const canvas=gcodePanel.querySelector('#gcode_canvas');
      canvas.dataset.renderLayer=String(layer);canvas.dataset.renderCommand=String(to);canvas.dataset.renderAt=String(performance.now());
    }},
  gCodeReader:{clear(){},processLayersFromWorker(){},processAnalyzeModelDone(){},getCmdIndexForPercentage:percentage=>{
    let found={layer:0,cmd:0};
    for(let layer=0;layer<fixtureModel.length;layer++)for(let cmd=0;cmd<fixtureModel[layer].length;cmd++) {
      if(fixtureModel[layer][cmd].percentage<=percentage)found={layer,cmd};else return found;
    }
    return found;
  }}
};
let generatedRenderedTo = Infinity;
function resetGeneratedViewport() {
  const canvas = gcodePanel.querySelector('#gcode_canvas'), context = canvas.getContext('2d');
  const scale = Math.min((canvas.width-10)/300, (canvas.height-10)/300);
  context.setTransform(scale,0,0,-scale,(canvas.width-scale*300)/2,(canvas.height+scale*300)/2);
}
function drawFixtureLayer(to = generatedRenderedTo) {
  generatedRenderedTo = to;
  const canvas = gcodePanel.querySelector('#gcode_canvas'), context = canvas.getContext('2d');
  const matrix = context.getTransform();
  if (matrix.a===1 && matrix.d===1 && matrix.e===0 && matrix.f===0) resetGeneratedViewport();
  context.save(); context.setTransform(1,0,0,1,0,0);
  context.fillStyle = fixtureRendererOptions.bgColorOffGrid || '#0a141a'; context.fillRect(0,0,canvas.width,canvas.height); context.restore();
  context.fillStyle = fixtureRendererOptions.bgColorGrid; context.fillRect(0,0,300,300);
  const scale = Math.hypot(context.getTransform().a, context.getTransform().b);
  context.strokeStyle = fixtureRendererOptions.colorGrid; context.lineWidth = 1/scale;
  context.beginPath(); for(let n=0;n<=300;n+=10){context.moveTo(n,0);context.lineTo(n,300);context.moveTo(0,n);context.lineTo(300,n);} context.stroke();
  const draw = (layer, alpha, limit) => {
    context.globalAlpha = alpha;
    for (const command of (fixtureModel[layer]||[]).slice(0,limit+1)) {
      if (command.extrude!==true && !fixtureRendererOptions.showMoves) continue;
      context.strokeStyle = command.extrude===true ? fixtureRendererOptions.colorLine[0] : (fixtureRendererOptions.colorMove || '#728fa5');
      context.lineWidth = (command.extrude===true ? 1.4 : 1)/scale;
      context.beginPath();context.moveTo(command.prevX,command.prevY);context.lineTo(command.x,command.y);context.stroke();
      if(command.retract && fixtureRendererOptions.showRetracts){context.fillStyle=fixtureRendererOptions.colorRetract||'#f58e99';context.beginPath();context.arc(command.x,command.y,2.5/scale,0,Math.PI*2);context.fill();}
    }
  };
  if(fixtureRendererOptions.showPreviousLayer)draw(fixtureLayer-1,.22,Infinity);
  if(fixtureRendererOptions.showNextLayer)draw(fixtureLayer+1,.14,Infinity);
  draw(fixtureLayer,1,to);context.globalAlpha=1;
  const head=fixtureModel[fixtureLayer]?.[Math.min(to,fixtureModel[fixtureLayer].length-1)];
  if(head&&fixtureRendererOptions.showHead){context.fillStyle=fixtureRendererOptions.colorHead||'#50d4ee';context.beginPath();context.arc(head.x,head.y,3/scale,0,Math.PI*2);context.fill();}
  gcodePanel.querySelector('#fixture-gcode-layer').textContent = `Generated layer ${fixtureLayer+1} of 40`;
}

const fixtureViewer = {
  enabled: true, status:'idle', maxLayer:39, loadedFilepath: null, loadedFileDate: null, loadedFileSize: null,
  waitForApproval: fixtureObservable(false),
  renderer_syncProgress: fixtureObservable(true),
  renderer_centerViewport:fixtureObservable(false),renderer_zoomOnModel:fixtureObservable(false),renderer_centerModel:fixtureObservable(false),
  renderer_showMoves:fixtureObservable(true),renderer_showRetracts:fixtureObservable(true),renderer_showPrinthead:fixtureObservable(true),
  renderer_showPrevious:fixtureObservable(false),renderer_showCurrent:fixtureObservable(false),renderer_showNext:fixtureObservable(false),
  layerSelectionEnabled: fixtureObservable(false), ui_layerInfo: fixtureObservable(''), ui_modelInfo: fixtureObservable(''),
  layerSlider: {slider: method => method === 'getValue' ? fixtureLayer : undefined},
  shiftLayer(layer) {
    if (!Number.isInteger(layer) || layer < 0 || layer > this.maxLayer) return;
    this.renderer_syncProgress(false);
    fixtureGcode.renderer.render(layer,0,fixtureModel[layer].length-1); this.ui_layerInfo(`Simulated layer ${layer + 1}`);
  },
  synchronizeOptions(extra={}){fixtureGcode.renderer.setOption({centerViewport:this.renderer_centerViewport(),zoomInOnModel:this.renderer_zoomOnModel(),moveModel:this.renderer_centerModel(),showMoves:this.renderer_showMoves(),showRetracts:this.renderer_showRetracts(),showHead:this.renderer_showPrinthead(),showPreviousLayer:this.renderer_showPrevious(),showCurrentLayer:this.renderer_showCurrent(),showNextLayer:this.renderer_showNext(),...extra});},
  resetViewport(){fixtureGcode.renderer.resetViewport();},
  _renderPercentage(percentage) {
    const cursor=fixtureGcode.gCodeReader.getCmdIndexForPercentage(percentage);
    if(!cursor)return;
    fixtureGcode.renderer.render(cursor.layer,0,cursor.cmd);
    gcodePanel.querySelector('#gcode_canvas').dataset.renderPercentage=String(percentage);
    this.ui_layerInfo(`Simulated layer ${cursor.layer + 1}`);
  },
  onTabChange(next) {
    fixtureViewerActive = next === '#gcode';
    if (fixtureViewerActive) loadFixtureViewer();
  },
};
for(const name of ['renderer_centerViewport','renderer_zoomOnModel','renderer_centerModel','renderer_showMoves','renderer_showRetracts','renderer_showPrinthead','renderer_showPrevious','renderer_showCurrent','renderer_showNext'])fixtureViewer[name].subscribe(()=>fixtureViewer.synchronizeOptions());
function loadFixtureViewer() {
  if (!fixtureViewerActive) return;
  fixtureViewer.status='idle'; fixtureViewer.waitForApproval(false);
  fixtureViewer.loadedFilepath = selectedFile?.path ?? null;
  fixtureViewer.loadedFileDate = selectedFile?.date ?? null;
  fixtureViewer.loadedFileSize = selectedFile?.size ?? null;
  fixtureModel=makeFixtureModel(); fixtureLayer = 0; fixtureGcode.renderer.render(0,0,fixtureModel[0].length-1); fixtureViewer.renderer_syncProgress(true);
  fixtureGcode.gCodeReader.clear();
  if(fixturePlanarPurge) {
    const discardedTravel=[{prevX:150,prevY:150,prevZ:undefined,x:150,y:150,z:.25,extrude:false,retract:0,percentage:.5}];
    fixtureGcode.gCodeReader.processLayersFromWorker({layers:[0,...fixtureModel.map((_,index)=>index+1)],model:[discardedTravel,...fixtureModel]});
    fixtureGcode.gCodeReader.processAnalyzeModelDone({emptyLayers:[true,...fixtureModel.map(()=>false)],layerTotal:fixtureModel.length+1});
  }
  fixtureViewer.layerSelectionEnabled(Boolean(selectedFile));
  fixtureViewer.ui_modelInfo('Generated sample model · 40 layers');
  if(selectedFile&&['printing','paused'].includes(mode))fixtureViewer._renderPercentage(completion);
}
const approvalPrompt=document.createElement('div');approvalPrompt.id='fixture-gcode-approval';approvalPrompt.hidden=true;
approvalPrompt.innerHTML='<p>Simulated native large-file approval · no file download</p><button id="fixture-approve-gcode" type="button">Approve mock large file</button>';
gcodePanel.prepend(approvalPrompt);
approvalPrompt.querySelector('button').addEventListener('click',()=>{approvalPrompt.hidden=true;loadFixtureViewer();pushCurrent();});

function clientResult(method, detail, apply) {
  record(method, detail);
  apply?.();
  // A later fixture push represents the server response; request acceptance
  // alone never updates the real adapter's telemetry or command observables.
  window.setTimeout(() => pushCurrent(), 20);
  return Promise.resolve({});
}

function fixtureConnectionResult(method, detail, nextMode) {
  if (!canUseFixtureConnection()) return Promise.resolve({});
  connectionRequestPending = true;
  record(method, detail);
  updateNativeConnectionState();
  // Simulate a later native connection-state push. No real setting is saved.
  window.setTimeout(() => {
    connectionRequestPending = false;
    mode = nextMode;
    pushCurrent();
  }, 20);
  return Promise.resolve({});
}

function dismissConfirmation() {
  if (!confirmation) return;
  const previousFocus = confirmation.previousFocus;
  confirmation = null;
  dialogHost.replaceChildren();
  previousFocus?.focus?.();
}

function showConfirmation(kind) {
  if (confirmation) return;
  record(kind === 'disconnect' ? 'connectionViewModel.connect' : `printerState.${kind === 'start' ? 'print' : 'cancel'}`, {confirmation: 'requested'});
  const previousFocus = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop in fixture-native-backdrop';
  const modal = document.createElement('section');
  modal.className = 'modal hide in fixture-native-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'fixture-native-dialog-title');
  modal.setAttribute('tabindex', '-1');
  const title = document.createElement('h2');
  title.id = 'fixture-native-dialog-title';
  title.textContent = kind === 'disconnect' ? 'Disconnect the simulated printer?' : kind === 'start' ? 'Start the simulated job?' : 'Cancel the simulated job?';
  const message = document.createElement('p');
  message.textContent = kind === 'disconnect'
    ? 'The example job is active. This confirmation shows the kind of deliberate step used by the installed dashboard. No printer is connected.'
    : kind === 'start'
    ? 'This starts the generated example inside your browser. It cannot start a real printer.'
    : 'This stops only the generated example. The installed dashboard uses OctoPrint’s normal cancellation confirmation.';
  const footer = document.createElement('footer');
  const decline = document.createElement('button');
  decline.type = 'button';
  decline.textContent = kind === 'disconnect' ? 'Stay connected' : kind === 'start' ? 'Do not start' : 'Keep printing';
  decline.addEventListener('click', dismissConfirmation);
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'fixture-confirm';
  accept.textContent = kind === 'disconnect' ? 'Confirm disconnect' : kind === 'start' ? 'Confirm start' : 'Confirm cancel';
  accept.addEventListener('click', () => {
    if (!(kind === 'disconnect' ? canUseFixtureConnection() : permissionAllowed('PRINT') && serverOnline) ||
      (kind === 'start' ? mode !== 'idle' : !['printing', 'paused'].includes(mode))) {
      record('native.confirmation', {result: 'state changed; request skipped'});
      dismissConfirmation();
      return;
    }
    dismissConfirmation();
    if (kind === 'disconnect') client.connection.disconnect();
    else if (kind === 'start') client.job.start();
    else client.job.cancel();
  });
  footer.append(decline, accept);
  modal.append(title, message, footer);
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); dismissConfirmation(); }
    if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === decline ? accept : decline).focus();
    }
  });
  confirmation = {kind, previousFocus};
  dialogHost.append(backdrop, modal);
  decline.focus();
}

const viewModels = {
  loginState: {
    loggedIn: () => authenticated,
    username: () => authenticated ? accountId : null,
    currentUser: () => authenticated ? {name: accountId} : null,
    hasPermission: token => permissionAllowed(token),
  },
  access: {permissions: Object.fromEntries(permissionNames.map(name => [name, name]))},
  settings: {temperature_profiles: () => [
    {name: 'Example A (demo only)', extruder: 205, bed: 60}, {name: 'Example B (demo only)', extruder: 220, bed: 70},
  ], settings: {controls: () => [{name: 'Offline fixture group', children: () => [{
    name: 'Home + Center XYZ (Kobra Plus)',
    input: [],
    commands: ['G21','G90','G28','G1 Z175 F600','G1 X150 Y150 F1500','M400','M114'],
    confirm: 'Home all axes, then move to X150 Y150 Z175 mm. Clear the bed before continuing.',
  }]}]}, printerProfiles: {currentProfileData: () => ({
    id: 'anycubic_kobra_plus', name: 'Virtual demo printer', heatedBed: true,
    volume: fixtureBedVolume,
    extruder: {count: 1},
    axes: {x: {inverted: false}, y: {inverted: false}, z: {inverted: false}},
  })}},
  temperature: {hasBed: () => true},
  printerState: {
    enablePrint: () => serverOnline && permissionAllowed('PRINT') && mode === 'idle' && selectedFile?.name,
    enablePause: () => serverOnline && permissionAllowed('PRINT') && ['printing', 'paused'].includes(mode),
    enableCancel: () => serverOnline && permissionAllowed('PRINT') && ['printing', 'paused'].includes(mode),
    print: () => showConfirmation('start'),
    cancel: () => showConfirmation('cancel'),
  },
};

const client = {
  connection: {
    connect: options => fixtureConnectionResult('connection.connect', options, 'idle'),
    disconnect: () => fixtureConnectionResult('connection.disconnect', {}, 'disconnected'),
  },
  printer: {
    setToolTargetTemperatures: targets => clientResult('printer.setToolTargetTemperatures', targets, () => {nozzleTarget = targets.tool0;}),
    setBedTargetTemperature: target => clientResult('printer.setBedTargetTemperature', target, () => {bedTarget = target;}),
    setFeedrate: value => clientResult('printer.setFeedrate', value, () => {speed = value;}),
    setFlowrate: value => clientResult('printer.setFlowrate', value, () => {flow = value;}),
    jog: payload => clientResult('printer.jog', payload),
    home: axes => clientResult('printer.home', axes),
    extrude: amount => clientResult('printer.extrude', amount),
  },
  control: {
    sendGcode: commands => clientResult('control.sendGcode', commands, () => {
      const command = commands[0];
      if (command === 'M107') fan = 0;
      else {
        const match = /^M106 S(\d+)$/.exec(command);
        if (match) fan = Math.round(Number(match[1]) * 100 / 255);
      }
    }),
  },
  job: {
    start: () => clientResult('job.start', {}, () => {mode = 'printing'; completion = 0; elapsed = 0; remaining = 7200;}),
    cancel: () => clientResult('job.cancel', {}, () => {mode = 'idle'; completion = null; elapsed = null; remaining = null;}),
    pause: () => clientResult('job.pause', {}, () => {mode = 'paused';}),
    resume: () => clientResult('job.resume', {}, () => {mode = 'printing';}),
  },
  files: {
    listForLocation: (location, recursively) => {
      record('files.listForLocation', {location, recursively});
      return Promise.resolve({files: fixtureFiles.map(file => ({...file, gcodeAnalysis: file.gcodeAnalysis ? {...file.gcodeAnalysis} : undefined}))});
    },
    select: (location, path, print) => clientResult('files.select', {location, path, print}, () => {
      selectedFile = fixtureFiles.find(file => file.path === path) ?? null;
      loadFixtureViewer();
    }),
    upload: (location, file, options) => clientResult('files.upload', {
      location, file: {name: file.name, size: file.size}, options,
    }),
  },
};

function pluginPayload() {
  return {fan, speed, flow, fanSupported, firmware: fanSupported ? 'Marlin (generated demo identity)' : 'Unknown example firmware'};
}

function temperatureRow(time, offset = 0) {
  return {time, tool0: {actual: nozzleActual + offset, target: nozzleTarget}, bed: {actual: bedActual + offset / 8, target: bedTarget}};
}

function dataPayload(history = false) {
  const now = Math.floor(Date.now() / 1000);
  const operational = ['idle', 'printing', 'paused'].includes(mode);
  return {
    state: {
      text: {idle: 'Operational', printing: 'Printing', paused: 'Paused', disconnected: 'Offline', error: 'Simulated error'}[mode],
      error: mode === 'error' ? 'Example interruption. Choose Printing or Reset to continue the demonstration.' : undefined,
      flags: {operational, ready: mode === 'idle', printing: mode === 'printing', paused: mode === 'paused', error: mode === 'error', closedOrError: ['disconnected', 'error'].includes(mode)},
    },
    job: {file: selectedFile ? {...selectedFile, gcodeAnalysis: selectedFile.gcodeAnalysis ? {...selectedFile.gcodeAnalysis} : undefined} : null,
      estimatedPrintTime: selectedFile?.gcodeAnalysis?.estimatedPrintTime ?? null},
    progress: {completion, filepos:selectedFile&&completion!==null?Math.floor(selectedFile.size*completion/100):null, printTime: elapsed, printTimeLeft: remaining, printTimeLeftOrigin:'analysis'},
    plugins: {mane_slice: pluginPayload()},
    // OctoPrint's job coordinate is deliberately distinct from measured XYZ.
    currentZ: ['printing', 'paused'].includes(mode) ? Math.min(40,Math.floor((completion??0)/100*40)+1)*.25 : null,
    temps: mode === 'disconnected' ? [] : history
      ? Array.from({length: 180}, (_, index) => temperatureRow(now - (179 - index) * 5, Math.sin(index / 8) * .8))
      : [temperatureRow(now, Math.sin(sampleCount / 8) * .3)],
  };
}

function updateFixtureChrome() {
  const scenario = document.getElementById('demo-scenario');
  scenario.value = mode;
  const progress = document.getElementById('demo-progress');
  progress.value = String(completion ?? 0);
  document.getElementById('demo-progress-value').textContent = `${Math.round(completion ?? 0)}%`;
  const freezeButton = document.getElementById('demo-freeze');
  freezeButton.textContent = frozen ? 'Resume demo' : 'Freeze demo';
  freezeButton.setAttribute('aria-pressed', String(frozen));
  dashboardRoot.dataset.demoScenario = mode;
  dashboardRoot.dataset.demoFrozen = String(frozen);
  updateNativeConnectionState();
}

function pushCurrent(history = false) {
  updateFixtureChrome();
  if (!serverOnline || !authenticated) return;
  if (history) adapter.ingestHistory(dataPayload(true));
  else adapter.ingestCurrent(dataPayload());
  if(fixtureViewerActive&&fixtureViewer.status==='idle'&&fixtureViewer.layerSelectionEnabled()&&
     fixtureViewer.renderer_syncProgress()&&['printing','paused'].includes(mode)) {
    gcodePanel.querySelector('#gcode_canvas').dataset.progressCallback=fixtureViewer._renderPercentage.name;
    fixtureViewer._renderPercentage(completion);
  }
}

function chooseMode(next) {
  dismissConfirmation();
  const reconnecting = !serverOnline;
  serverOnline = true;
  mode = next;
  if (reconnecting) adapter.serverConnected();
  adapter.permissionChanged();
  pushCurrent();
  updateFixtureChrome();
}

function openClassic(tab = 'control') {
  dismissConfirmation();
  const modal = document.createElement('dialog');
  modal.className = 'demo-explanation';
  modal.setAttribute('aria-labelledby', 'classic-explanation-title');
  modal.innerHTML = `<h2 id="classic-explanation-title">The original interface stays available</h2><p>The installed Mane Slice dashboard keeps OctoPrint’s original ${tab === 'settings' ? 'settings' : 'interface'}, native connection tools and plugin controls available. This public example does not include an OctoPrint server.</p><p>Continue exploring the generated dashboard, or read the case study for before-and-after screenshots.</p><div><a href="../../projects/mane-slice/">Read the case study</a><button type="button">Return to demo</button></div>`;
  const trigger = document.activeElement;
  modal.querySelector('button').addEventListener('click', () => modal.close());
  modal.addEventListener('close', () => {modal.remove(); trigger?.focus?.();}, {once:true});
  document.body.append(modal); modal.showModal();
}

function sizeHost() {
  const top = `${toolbar.getBoundingClientRect().height}px`;
  document.documentElement.style.setProperty('--demo-toolbar-height', top);
  dashboardRoot.style.top = top;
  dashboardRoot.style.bottom = '0px'; dashboardRoot.style.height = `calc(100dvh - ${top})`; dashboardRoot.style.setProperty('--demo-toolbar-height', top);
  classicRoot.style.top = top;
}

adapter = createOctoPrintAdapter({client, viewModels, softwareInputLimit: 999, clock: () => fixtureReceiptClock ?? Date.now()});
mountConnectionPanel = createConnectionPanelMount({document, getSnapshot: adapter.getSnapshot});
mountGcodePanel = createGcodePanelMount({document, getSnapshot: adapter.getSnapshot, subscribe: adapter.subscribe,
  getViewModel: () => fixtureViewer, getGcode: () => fixtureGcode, getClassicTab: () => '#mane-slice'});
const getToolpathSource=createNativeToolpathSource({getSnapshot:adapter.getSnapshot,getViewer:()=>fixtureViewer,getGcode:()=>fixtureGcode});
const unsubscribeConnectionState = adapter.subscribe(()=>{
  updateNativeConnectionState();
  const state=adapter.getSnapshot();
  if(!state.authenticated||!state.permissions.status||!state.permissions.gcodeViewer||!state.permissions.filesDownload) getToolpathSource.clear?.();
});
const fixtureReactRoot = createRoot(dashboardRoot);
const renderFixtureDashboard = () => fixtureReactRoot.render(<App adapter={adapter} openClassic={openClassic}
  getToolpathSource={getToolpathSource} mountConnectionPanel={mountConnectionPanel} mountGcodePanel={mountGcodePanel} fixture />);
renderFixtureDashboard();

function readDemoState() {return {mode,completion,elapsed,remaining,nozzleTarget,bedTarget,nozzleActual,bedActual,fan,speed,flow};}
function applyDemoState(next) {
  ({mode,completion,elapsed,remaining,nozzleTarget,bedTarget,nozzleActual,bedActual,fan,speed,flow}=next);
}
const tips = [
  {name:'Read the status',try:'Try this: change Scenario from Printing to Paused, Disconnected or Error.',watch:'Watch for: the headline, status strip and available actions change together. Every reading is generated sample data.'},
  {name:'Inspect a layer',try:'Try this: open Preview, switch between 2D and 3D, then move the layer slider. On a phone, use the Preview navigation button.',watch:'Watch for: inspection changes the shown geometry while the example job keeps its own progress. Return to live rejoins the generated job.'},
  {name:'Explore multiple views',try:'Try this: expand the preview, choose Multiview, enlarge a pane and zoom in. Drag to orbit; use Shift-drag or two fingers to pan.',watch:'Watch for: 3D perspectives and the 2D layer pane show the same generated part. View controls change the display only.'},
  {name:'Explore charts and controls',try:'Try this: choose the 1-minute chart window. In Printing, press Pause and Resume. In Idle, edit an example target, then press Set.',watch:'Watch for: editing a value creates a draft. Set applies it only to this example. Fan data is the commanded percentage, not measured RPM.'},
];
function updateGuide() {
  const tip=tips[guideIndex];
  document.getElementById('demo-guide-name').textContent=`${guideIndex+1} of ${tips.length} · ${tip.name}`;
  document.getElementById('demo-guide-try').textContent=tip.try;
  document.getElementById('demo-guide-watch').textContent=tip.watch;
  document.getElementById('demo-guide-back').disabled=guideIndex===0;
  document.getElementById('demo-guide-next').textContent=guideIndex===tips.length-1?'Restart tips':'Next tip';
}
document.getElementById('demo-scenario').addEventListener('change',event=>{
  if(!DEMO_SCENARIOS.includes(event.target.value))return;
  dismissConfirmation();applyDemoState(scenarioDemoState(readDemoState(),event.target.value));
  pushCurrent();feedbackElement.textContent=`${event.target.selectedOptions[0].textContent} scenario — generated example only.`;
});
document.getElementById('demo-progress').addEventListener('input',event=>{
  applyDemoState(scrubDemoProgress(readDemoState(),event.target.value));pushCurrent();
});
document.getElementById('demo-freeze').addEventListener('click',()=>{
  frozen=!frozen;updateFixtureChrome();
  feedbackElement.textContent=frozen?'Playback frozen. Controls remain available.':'Accelerated example playback resumed.';
});
document.getElementById('demo-reset').addEventListener('click',()=>{
  dismissConfirmation();applyDemoState(initialDemoState());frozen=matchMedia('(prefers-reduced-motion: reduce)').matches;
  selectedFile=sampleFile;guideIndex=0;updateGuide();loadFixtureViewer();pushCurrent(true);
  feedbackElement.textContent='Generated example reset to 64%. Display preferences remain available in Settings.';
});
document.getElementById('demo-guide-back').addEventListener('click',()=>{guideIndex=Math.max(0,guideIndex-1);updateGuide();});
document.getElementById('demo-guide-next').addEventListener('click',()=>{guideIndex=(guideIndex+1)%tips.length;updateGuide();});
const resizeObserver=new ResizeObserver(sizeHost);resizeObserver.observe(toolbar);
const desktopDemoControls=matchMedia('(min-width:951px), (min-width:621px) and (min-height:501px)');
const showDemoControls=()=>{document.getElementById('demo-tools').open=desktopDemoControls.matches;};
desktopDemoControls.addEventListener('change',showDemoControls);showDemoControls();
updateGuide();sizeHost();adapter.serverConnected();pushCurrent(true);
// Seed a varied command history so the fan percentage chart is useful at entry.
const historyNow=Date.now();
for(const [secondsAgo,duty] of [[240,0],[180,25],[120,50],[65,75],[45,100],[20,35],[0,75]]) {
  fixtureReceiptClock=historyNow-secondsAgo*1000;fan=duty;adapter.ingestPluginMessage(pluginPayload());
}
fixtureReceiptClock=null;pushCurrent();
const heartbeat=window.setInterval(()=>{
  sampleCount+=1;applyDemoState(advanceDemo(readDemoState(),1,{frozen}));pushCurrent();
},1000);
window.addEventListener('pagehide',()=>{
  clearInterval(heartbeat);resizeObserver.disconnect();mountConnectionPanel.restore();mountGcodePanel.restore();
  desktopDemoControls.removeEventListener('change',showDemoControls);
  unsubscribeConnectionState();getToolpathSource.dispose?.();adapter.dispose();
},{once:true});
