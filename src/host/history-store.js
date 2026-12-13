// Persistent project workflow instances. This store does not execute a workflow.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {validateWorkflowState} from '../shared/history-policy.js';
import {validateDynamicWorkflowState} from '../shared/workflow-state.js';
import {validateDynamicArtifactDirectory} from './project-store.js';
import {acquireLock,releaseLock} from './lock.js';

const META='.dsh/work-follow',DIR='workflows',LOCK='.workflows.lock';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const chains=new Map();
const fail=m=>{throw Error(m)};
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>obj(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const summary=({id,name,createdAt,updatedAt,revision,state})=>({id,name,createdAt,updatedAt,revision,stageId:state.currentStageId,stageName:state.flow.stages.find(s=>s.instanceId===state.currentStageId)?.name??null,status:state.entries[state.currentStageId]?.status??null});
// The v2 flow snapshot is immutable: configuration edits cannot retarget an existing session.
function checkSnapshot(oldState,newState){if(oldState.version===2&&JSON.stringify(oldState.flow)!==JSON.stringify(newState.flow))fail('工作流流程快照不可修改。')}
async function stat(p){try{return await fs.lstat(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
async function safeDir(p){const st=await stat(p);if(!st||!st.isDirectory()||st.isSymbolicLink()||path.relative(p,await fs.realpath(p))!=='')fail('目录不存在或包含链接：'+p)}
async function rootOf(dir){if(typeof dir!=='string'||!path.isAbsolute(dir)||dir.includes('\0')||dir.split(/[\\/]/).includes('..')||/^\\\\/.test(dir))fail('工作目录必须是本地绝对路径。');const root=path.resolve(dir),base=path.parse(root).root;if(root===base)fail('不能选择磁盘根目录。');let p=base;for(const part of path.relative(base,root).split(path.sep)){p=path.join(p,part);await safeDir(p)}return root}
async function readSafe(p,limit){await safeDir(path.dirname(p));const a=await stat(p);if(!a||!a.isFile()||a.isSymbolicLink()||a.nlink!==1||a.size>limit)fail('工作流文件不存在、超出大小或不是独占普通文件：'+path.basename(p));const h=await fs.open(p,constants.O_RDONLY|(constants.O_NOFOLLOW||0));try{const b=await h.stat();if(!b.isFile()||b.nlink!==1||a.dev!==b.dev||a.ino!==b.ino||b.size>limit)fail('读取时文件已变化。');const bytes=Buffer.alloc(b.size+1);let n=0;while(n<bytes.length){const r=await h.read(bytes,n,bytes.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead}const c=await h.stat(),now=await stat(p);if(n>limit||n!==b.size||c.size!==b.size||c.mtimeMs!==b.mtimeMs||c.ctimeMs!==b.ctimeMs||!now||now.isSymbolicLink()||now.nlink!==1||now.ino!==b.ino||now.dev!==b.dev)fail('读取时文件已变化。');try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n)).replace(/^\uFEFF/,'')}catch{fail('工作流文件不是有效 UTF-8。')}}finally{await h.close()}}
async function location(dir){const root=await rootOf(dir),meta=path.join(root,META);await safeDir(meta);let cfg;try{cfg=JSON.parse(await readSafe(path.join(meta,'workfollow.json'),8192))}catch(e){fail('项目工作流配置不可用：'+e.message)}if(!exact(cfg,['version'])||cfg.version!==3)fail('旧版或不支持的项目配置；原文件未修改。');return {root,meta}}
function validName(value){if(typeof value!=='string'||!value.trim()||Buffer.byteLength(value)>160||value.includes('\0'))fail('工作流名称须为 1 至 160 字节。');return value.trim()}
function copyState(value){if(!obj(value))fail('工作流状态必须是 JSON 对象。');const seen=new Set();function visit(v,depth){if(depth>80)fail('工作流状态嵌套过深。');if(v===null||typeof v==='string'||typeof v==='boolean')return;if(typeof v==='number'){if(!Number.isFinite(v))fail('工作流状态含无效数字。');return}if(typeof v!=='object'||seen.has(v))fail('工作流状态必须是无循环的 JSON。');seen.add(v);if(Array.isArray(v)){if(Object.keys(v).length!==v.length)fail('工作流数组不能有空洞或额外属性。');for(const x of v)visit(x,depth+1)}else{if(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)fail('工作流状态必须是普通对象。');for(const k of Object.keys(v))visit(v[k],depth+1)}seen.delete(v)}visit(value,0);let str;try{str=JSON.stringify(value)}catch{fail('工作流状态不可序列化。')}if(!str)fail('工作流状态不可序列化。');if(Buffer.byteLength(str)>16*1024*1024)fail('工作流记录超过 16 MiB，未保存。');return JSON.parse(str)}
// Validate project-relative paths before any dynamic workflow state is persisted.
function validateDynamicState(state){validateDynamicWorkflowState(state);for(const entry of Object.values(state.entries))validateDynamicArtifactDirectory(entry.artifactDir);return state}
function parse(raw,id){let x;try{x=JSON.parse(raw)}catch{fail('工作流数据损坏，已保留原文件。')}if(!exact(x,['version','id','name','createdAt','updatedAt','revision','state'])||![1,2].includes(x.version)||x.id!==id||!ID.test(x.id)||validName(x.name)!==x.name||!Number.isSafeInteger(x.revision)||x.revision<1||!Number.isSafeInteger(x.createdAt)||!Number.isSafeInteger(x.updatedAt)||x.updatedAt<x.createdAt||!obj(x.state))fail('工作流记录无效，已保留原文件。');copyState(x.state);if(x.version===2)validateDynamicState(x.state);return x}
function validateId(id){if(typeof id!=='string'||!ID.test(id))fail('工作流标识无效。');return id}
async function loadRecord(folder,id){const raw=await readSafe(path.join(folder,validateId(id)+'.json'),16*1024*1024);return {raw,value:parse(raw,id)}}
async function ensureFolder(meta,create){const p=path.join(meta,DIR);if(!await stat(p)){if(!create)return null;try{await fs.mkdir(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}}await safeDir(p);return p}
async function withLock(meta,fn){const lock=path.join(meta,LOCK);await acquireLock(lock);try{return await fn()}finally{await releaseLock(lock)}}
async function exclusive(file,raw){const h=await fs.open(file,'wx',0o600);try{await h.writeFile(raw,'utf8');await h.sync()}catch(e){await h.close();await fs.unlink(file);throw e}await h.close()}
function encode(value){const raw=JSON.stringify(value,null,2)+'\n';if(Buffer.byteLength(raw)>16*1024*1024)fail('工作流记录超过 16 MiB，未保存。');return raw}
async function perform(dir,op,input){const {meta}=await location(dir);if(!obj(input))fail('工作流参数无效。');return withLock(meta,async()=>{
 const folder=await ensureFolder(meta,op==='create');
 if(op==='inspect')return {exists:folder!==null};
 if(op==='list'){
   if(!folder)return {items:[]};const names=(await fs.readdir(folder)).filter(n=>ID.test(n.slice(0,-5))&&n.endsWith('.json'));if(names.length>10000)fail('工作流记录超过 10000 条，无法安全读取列表。');const items=[],errors=[];for(const n of names){try{const value=(await loadRecord(folder,n.slice(0,-5))).value;if(value.version!==2){errors.push({id:value.id,message:'旧版工作流不受支持，原文件未修改。'});continue}items.push(summary(value))}catch(e){errors.push({id:n.slice(0,-5),message:e.message||'读取失败'})}}items.sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id));return {items,errors};
 }
 if(op==='create'){
   const name=validName(input.name),rawState=copyState(input.state),version=2,state=validateDynamicState(rawState),now=Date.now();const value={version,id:randomUUID(),name,createdAt:now,updatedAt:now,revision:1,state};await exclusive(path.join(folder,value.id+'.json'),encode(value));return value;
 }
  if(op==='load'){if(!folder)fail('工作流不存在。');const value=(await loadRecord(folder,input.id)).value;if(value.version!==2)fail('旧版工作流不受支持，原文件未修改。');return value}
 if(op==='delete'){
  // Deletion is an explicit destructive intent: remove by id, idempotently.
  // Do NOT enforce the client's revision — auto-save keeps bumping it, so a
  // stale list revision must not block deletion (that made workflows reappear).
  // Integrity/safety checks still apply; only a genuinely absent file is a no-op.
  if(!folder)fail('工作流不存在。');const id=validateId(input.id);const file=path.join(folder,id+'.json');
  try{await fs.stat(file)}catch(e){if(e.code==='ENOENT')return {id,deleted:true};throw e}
    const record=await loadRecord(folder,id);if(record.value.version!==2)fail('旧版工作流不受支持，原文件未修改。');if(input.expectedRevision!==undefined&&record.value.revision!==input.expectedRevision)fail('工作流删除前已更新，请重新加载后确认。');await safeDir(folder);await fs.unlink(file);return {id,deleted:true};
 }
 if(op==='save'){
   if(!folder)fail('工作流不存在。');const id=validateId(input.id),rawState=copyState(input.state);if(!Number.isSafeInteger(input.revision)||input.revision<1)fail('版本无效。');const old=await loadRecord(folder,id);if(old.value.version!==2)fail('旧版工作流不受支持，原文件未修改。');const state=validateDynamicState(rawState);checkSnapshot(old.value.state,state);if(old.value.revision!==input.revision)fail('工作流已在其他位置更新，请重新加载。');if(old.value.revision===Number.MAX_SAFE_INTEGER)fail('工作流版本已达上限。');const next={...old.value,...(input.name===undefined?{}:{name:validName(input.name)}),state,updatedAt:Math.max(Date.now(),old.value.updatedAt),revision:old.value.revision+1};const tmp=path.join(folder,'.workflow-'+randomUUID()+'.tmp');try{await exclusive(tmp,encode(next));if((await loadRecord(folder,id)).raw!==old.raw)fail('工作流已在其他位置更新，请重新加载。');await safeDir(folder);await fs.rename(tmp,path.join(folder,id+'.json'));return next}finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
 }
 fail('未知工作流操作。');
})}
export async function historyOp(dir,op,input={}){if(!['inspect','list','create','load','save','delete'].includes(op))fail('未知工作流操作。');const root=await rootOf(dir),key=process.platform==='win32'?root.toLowerCase():root;const p=(chains.get(key)||Promise.resolve()).catch(()=>{}).then(()=>perform(root,op,input));chains.set(key,p);try{return await p}finally{if(chains.get(key)===p)chains.delete(key)}}
