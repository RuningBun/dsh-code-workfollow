// Durable start intents only; this store never modifies workflow records.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {acquireLock,releaseLock} from './lock.js';
import {parseDynamicProjectConfig} from './project-store.js';

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STAGE_ID=/^[a-z][a-z0-9-]{0,63}$/;
const keys=['version','workflowId','stage','phase','sessionId','requestId','status','revision'];
const quickKeys=['requestId','state','baseline'];
const transitions={intent:['started','failed'],started:['finished','failed'],finished:[],failed:[]};
const fail=m=>{throw new Error(m)};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,k)=>object(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const uuid=x=>typeof x==='string'&&ID.test(x);
async function stat(p){try{return await fs.lstat(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
async function safeDir(p){const s=await stat(p);if(!s||!s.isDirectory()||s.isSymbolicLink()||path.relative(p,await fs.realpath(p))!=='')fail('Unsafe directory: '+p)}
async function project(dir){
 if(typeof dir!=='string'||!path.isAbsolute(dir)||dir.includes('\0')||dir.split(/[\\/]/).includes('..')||/^\\\\/.test(dir))fail('Invalid project path');
 const root=path.resolve(dir),base=path.parse(root).root;if(root===base)fail('Invalid project path');
 let p=base;for(const part of path.relative(base,root).split(path.sep)){p=path.join(p,part);await safeDir(p)}
 for(const part of ['.dsh','work-follow']){p=path.join(p,part);await safeDir(p)}
 parseDynamicProjectConfig(await readSafe(path.join(p,'workfollow.json'),8192));return p;
}
async function readSafe(p,limit=16384){
 await safeDir(path.dirname(p));const a=await stat(p);if(!a||!a.isFile()||a.isSymbolicLink()||a.nlink!==1||a.size>limit)fail('Unsafe or missing file: '+path.basename(p));
 const h=await fs.open(p,constants.O_RDONLY|(constants.O_NOFOLLOW||0));try{
  const b=await h.stat();if(!b.isFile()||b.nlink!==1||a.dev!==b.dev||a.ino!==b.ino||b.size>limit)fail('File changed');
  const bytes=Buffer.alloc(b.size+1);let n=0;while(n<bytes.length){const r=await h.read(bytes,n,bytes.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead}
  const c=await h.stat(),now=await stat(p);if(n!==b.size||c.size!==b.size||c.mtimeMs!==b.mtimeMs||c.ctimeMs!==b.ctimeMs||!now||now.isSymbolicLink()||now.nlink!==1||now.ino!==b.ino||now.dev!==b.dev)fail('File changed');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n)).replace(/^\uFEFF/,'');
 }finally{await h.close()}
}
function validIdentity(x){if(!uuid(x.workflowId)||!(Number.isInteger(x.stage)&&x.stage>=0&&x.stage<=3)&&!(typeof x.stage==='string'&&STAGE_ID.test(x.stage)))fail('Invalid workflow or stage');}
function recordKeysOK(x){
 if(!object(x))return false;
 const optional=['baseline','quick','contextHash'];
 if(!keys.every(key=>Object.hasOwn(x,key)))return false;
 return Object.keys(x).every(key=>keys.includes(key)||optional.includes(key));
}
function validRecord(x){
 if(x?.quick&&(x.version!==2||x.status!=='started'))fail('Invalid quick execution record');
 if(!recordKeysOK(x)||(x.version===2&&x.status==='started'&&!Number.isSafeInteger(x.baseline))||(x.baseline!==undefined&&(!Number.isSafeInteger(x.baseline)||x.baseline<0))||(x.quick!==undefined&&(!exact(x.quick,quickKeys)||!uuid(x.quick.requestId)||!['reserved','sent','finished','failed'].includes(x.quick.state)||!Number.isSafeInteger(x.quick.baseline)||x.quick.baseline<0))||!(x.version===1&&Number.isInteger(x.stage)&&x.stage>=0&&x.stage<=3||x.version===2&&typeof x.stage==='string'&&STAGE_ID.test(x.stage))||!uuid(x.workflowId)||typeof x.phase!=='string'||!x.phase.trim()||x.phase!==x.phase.trim()||Buffer.byteLength(x.phase)>128||x.phase.includes('\0')||!uuid(x.sessionId)||!uuid(x.requestId)||!Object.hasOwn(transitions,x.status)||!Number.isSafeInteger(x.revision)||x.revision<1||(x.contextHash!==undefined&&(x.version!==2||typeof x.contextHash!=='string'||!/^[0-9a-f]{64}$/.test(x.contextHash))))fail('Invalid attempt record');return x;
}
async function folder(meta,create){const p=path.join(meta,'stage-attempts');if(!await stat(p)){if(!create)return null;try{await fs.mkdir(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}}await safeDir(p);return p}
async function load(file,identity){let value;if(!await stat(file)){const e=new Error('Attempt not found');e.code='ATTEMPT_NOT_FOUND';throw e}try{value=validRecord(JSON.parse(await readSafe(file)))}catch(e){throw new Error('Cannot read attempt: '+e.message)}if(value.workflowId!==identity.workflowId||value.stage!==identity.stage)fail('Attempt identity mismatch');return value}
async function exclusive(file,data){const h=await fs.open(file,'wx',0o600);try{await h.writeFile(JSON.stringify(data,null,2)+'\n','utf8');await h.sync()}catch(error){try{await h.close()}catch{}await fs.unlink(file).catch(()=>{});throw error}await h.close()}

// Operations serialize with history-store's cross-process lock. A stale lock requires manual inspection.
export async function stageAttemptOp(dir,op,input={}){
 if(!['create','load','transition','restart','delete','reserveQuick','settleQuick','setContext'].includes(op)||!object(input))fail('Invalid operation');
 validIdentity(input);const meta=await project(dir),lock=path.join(meta,'.workflows.lock');
 await acquireLock(lock);
 try{
  const dir=await folder(meta,op==='create');if(!dir){const e=new Error('Attempt not found');e.code='ATTEMPT_NOT_FOUND';throw e}const file=path.join(dir,input.workflowId+'-'+input.stage+'.json');
  if(op==='create'){
   if(!exact(input,['workflowId','stage','phase','sessionId','requestId']))fail('Invalid create input');
   const record=validRecord({version:typeof input.stage==='string'?2:1,...input,status:'intent',revision:1});await exclusive(file,record);return record;
  }
  if(op==='load'){if(!exact(input,['workflowId','stage']))fail('Invalid load input');return await load(file,input)}
  if(op==='delete'){
   if(!exact(input,['workflowId','stage']))fail('Invalid delete input');
   if(!await stat(file))return {deleted:false};
    const record=await load(file,input);if(record.quick&&['reserved','sent'].includes(record.quick.state))fail('Quick execution is unresolved; verify session before deleting binding');await safeDir(dir);await fs.unlink(file);return {deleted:true};
  }
  if(op==='setContext'){
   if(!exact(input,['workflowId','stage','revision','contextHash'])||!Number.isSafeInteger(input.revision)||input.revision<1||typeof input.contextHash!=='string'||!/^[0-9a-f]{64}$/.test(input.contextHash))fail('Invalid context update');
   const raw=await readSafe(file),old=validRecord(JSON.parse(raw));if(old.workflowId!==input.workflowId||old.stage!==input.stage)fail('Attempt identity mismatch');
   if(old.version!==2||old.status!=='started')fail('Only a started dynamic attempt can record context');
   if(old.revision!==input.revision)fail('Attempt revision conflict');if(old.revision===Number.MAX_SAFE_INTEGER)fail('Revision overflow');
   if(old.contextHash===input.contextHash)return old;
   const next=validRecord({...old,revision:old.revision+1,contextHash:input.contextHash}),tmp=path.join(dir,'.attempt-'+randomUUID()+'.tmp');
   try{await exclusive(tmp,next);if(await readSafe(file)!==raw)fail('Attempt revision conflict');await safeDir(dir);await fs.rename(tmp,file);return next}
   finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
  }
  if(op==='reserveQuick'||op==='settleQuick'){
   const raw=await readSafe(file),old=validRecord(JSON.parse(raw));
   if(old.workflowId!==input.workflowId||old.stage!==input.stage||old.version!==2||old.status!=='started')fail('Invalid quick execution attempt');
   let quick;
   if(op==='reserveQuick'){
     if(!exact(input,['workflowId','stage','revision','requestId','baseline'])||!uuid(input.requestId)||input.requestId===old.requestId||!Number.isSafeInteger(input.baseline)||input.baseline<old.baseline||old.quick&&(['reserved','sent'].includes(old.quick.state)||old.quick.requestId===input.requestId))fail('Quick execution is unresolved, baseline is stale or request ID was reused');
    quick={requestId:input.requestId,state:'reserved',baseline:input.baseline};
   }else{
    if(!exact(input,['workflowId','stage','revision','requestId','state'])||!uuid(input.requestId)||!['sent','finished','failed'].includes(input.state)||!old.quick||old.quick.requestId!==input.requestId)fail('Invalid quick execution transition');
    const allowed={reserved:['sent','finished','failed'],sent:['finished','failed'],finished:[],failed:[]};
    if(!allowed[old.quick.state].includes(input.state))fail('Invalid quick execution transition');
    quick={...old.quick,state:input.state};
   }
   if(old.revision!==input.revision||old.revision===Number.MAX_SAFE_INTEGER)fail('Attempt revision conflict');
   const next=validRecord({...old,revision:old.revision+1,quick}),tmp=path.join(dir,'.attempt-'+randomUUID()+'.tmp');
   try{await exclusive(tmp,next);if(await readSafe(file)!==raw)fail('Attempt revision conflict');await safeDir(dir);await fs.rename(tmp,file);return next}
   finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
  }
  if(op==='restart'){
   if(!exact(input,['workflowId','stage','revision','requestId','sessionId','phase'])||!Number.isSafeInteger(input.revision)||input.revision<1||!uuid(input.requestId)||!uuid(input.sessionId))fail('Invalid restart input');
   const raw=await readSafe(file),old=validRecord(JSON.parse(raw));if(old.workflowId!==input.workflowId||old.stage!==input.stage)fail('Attempt identity mismatch');
   if(old.revision!==input.revision)fail('Attempt revision conflict');if(!['finished','failed'].includes(old.status))fail('Only a finished or failed attempt can restart');if(input.sessionId!==old.sessionId)fail('Restart must reuse the stage session');if(input.requestId===old.requestId)fail('Restart requires a fresh request ID');if(old.revision===Number.MAX_SAFE_INTEGER)fail('Revision overflow');
   const next=validRecord({version:old.version,workflowId:input.workflowId,stage:input.stage,phase:input.phase,sessionId:input.sessionId,requestId:input.requestId,status:'intent',revision:old.revision+1});
   const tmp=path.join(dir,'.attempt-'+randomUUID()+'.tmp');try{await exclusive(tmp,next);if(await readSafe(file)!==raw)fail('Attempt revision conflict');await safeDir(dir);await fs.rename(tmp,file);return next}finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
  }
  if(!(exact(input,['workflowId','stage','revision','status'])||exact(input,['workflowId','stage','revision','status','baseline']))||(input.baseline!==undefined&&(input.status!=='started'||!Number.isSafeInteger(input.baseline)||input.baseline<0))||!Number.isSafeInteger(input.revision)||input.revision<1||typeof input.status!=='string')fail('Invalid transition input');
  const raw=await readSafe(file),old=validRecord(JSON.parse(raw));if(old.workflowId!==input.workflowId||old.stage!==input.stage)fail('Attempt identity mismatch');
  if(old.revision!==input.revision)fail('Attempt revision conflict');if(!transitions[old.status].includes(input.status))fail('Invalid status transition');if(old.revision===Number.MAX_SAFE_INTEGER)fail('Revision overflow');
   const next=validRecord({...old,status:input.status,revision:old.revision+1,...(input.baseline!==undefined?{baseline:input.baseline}:{})}),tmp=path.join(dir,'.attempt-'+randomUUID()+'.tmp');
   try{await exclusive(tmp,next);if(await readSafe(file)!==raw)fail('Attempt revision conflict');await safeDir(dir);await fs.rename(tmp,file);return next}finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
 }finally{await releaseLock(lock)}
}

// Read-only reverse lookup: locate the stage attempt that owns a session id.
// Uses the same project validation, lock and safe reads as the mutating ops;
// scan covers every matching file so a valid result cannot disappear at a cutoff.
// Returns null only when there is no match and all matching files are valid;
// corrupt or ambiguous records are reported instead of guessed around.
export async function findAttemptBySession(dir,sessionId){
 if(!uuid(sessionId))fail('Invalid session id');
 const meta=await project(dir),lock=path.join(meta,'.workflows.lock');
 await acquireLock(lock);
 try{
  const folderPath=await folder(meta,false);if(!folderPath)return null;
  const names=(await fs.readdir(folderPath)).filter(n=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-(?:[0-3]|[a-z][a-z0-9-]{0,63})\.json$/.test(n));
  let match=null,invalid=false;
  for(const name of names){
    let record;try{record=validRecord(JSON.parse(await readSafe(path.join(folderPath,name))))}catch{invalid=true;continue}
    if(name!==record.workflowId+'-'+record.stage+'.json'){invalid=true;continue}
    if(record.sessionId===sessionId){if(match)fail('Session belongs to multiple stage attempts');match={workflowId:record.workflowId,stage:record.stage,status:record.status,phase:record.phase}}
  }
  if(invalid)fail('Stage attempt directory contains invalid records; session ownership cannot be confirmed');
  return match;
 }finally{await releaseLock(lock)}
}
