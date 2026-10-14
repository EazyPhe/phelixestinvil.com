import {createHash} from 'node:crypto';
import {readFile,mkdir,copyFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=dirname(fileURLToPath(import.meta.url));
const modules=process.env.MANE_SLICE_DEMO_TOOLCHAIN||resolve(root,'node_modules');
const scratch=process.env.MANE_SLICE_DEMO_SCRATCH||resolve(root,'../../../artifacts/mane-slice-demo');
for(const name of ['TEMP','TMP'])if(!/^M:[\\/]/i.test(process.env[name]||''))throw new Error(`${name} must use an explicit M: path for this build.`);
if(!/^M:[\\/]/i.test(scratch))throw new Error('Demo scratch must be on M:.');
const provenance=JSON.parse(await readFile(resolve(root,'provenance.json'),'utf8'));
for(const file of provenance.files){
  const hash=createHash('sha256').update(await readFile(resolve(root,file.path))).digest('hex');
  if(hash!==file.sha256)throw new Error(`Vendored component differs from recorded derivative: ${file.path}`);
}
await mkdir(scratch,{recursive:true});
const {build}=await import(pathToFileURL(resolve(modules,'vite/dist/node/index.js')).href);
const {default:react}=await import(pathToFileURL(resolve(modules,'@vitejs/plugin-react/dist/index.js')).href);
const host='#mane-slice-dashboard-root';
const scopedCss={postcssPlugin:'mane-slice-public-scope',Rule(rule){
  if(!rule.source?.input?.file?.replaceAll('\\','/').endsWith('/src/vendor/styles.css'))return;
  if(rule.parent?.type==='atrule'&&/keyframes$/.test(rule.parent.name))return;
  rule.selectors=rule.selectors.map(selector=>selector.startsWith(host)?selector:selector===':root'||selector==='body'?host:`${host} ${selector}`);
}};
await build({root,configFile:false,base:'./',publicDir:false,plugins:[react()],cacheDir:resolve(scratch,'vite-cache'),
  define:{'process.env.NODE_ENV':JSON.stringify('production')},
  resolve:{alias:['react','react-dom','@phosphor-icons/react','chart.js'].map(name=>({find:name,replacement:resolve(modules,name)}))},
  css:{postcss:{plugins:[scopedCss]}},
  build:{outDir:resolve(root,'../../src/demos/mane-slice'),emptyOutDir:true,sourcemap:false,target:'es2022'}});
const output=resolve(root,'../../src/demos/mane-slice');
for(const name of ['LICENSE','THIRD_PARTY_NOTICES.txt','provenance.json'])await copyFile(resolve(root,name),resolve(output,name));
const python=process.env.MANE_SLICE_DEMO_PYTHON||'python';
const archived=spawnSync(python,['-B',resolve(root,'archive-source.py'),resolve(output,'corresponding-source.zip')],{stdio:'inherit',env:process.env});
if(archived.status!==0)throw new Error('Corresponding source archive failed.');
console.log('Public Mane Slice static demo built with source and license download.');
