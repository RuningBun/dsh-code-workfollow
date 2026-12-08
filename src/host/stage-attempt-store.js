// Durable start intents only; this store never modifies workflow records.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {acquireLock,releaseLock} from './lock.js';

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const keys=['version','workflowId','stage','phase','sessionId','requestId','status','revision'];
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
 const cfg=JSON.parse(await readSafe(path.join(p,'workfollow.json'),8192));if(!object(cfg)||![1,2].includes(cfg.version))fail('Project is not initialized');return p;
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
function validIdentity(x){if(!uuid(x.workflowId)||!Number.isInteger(x.stage)||x.stage<0||x.stage>3)fail('Invalid workflow or stage');}
function validRecord(x){
 if(!(exact(x,keys)||exact(x,[...keys,'baseline']))||(x.baseline!==undefined&&(!Number.isSafeInteger(x.baseline)||x.baseline<0))||x.version!==1||!uuid(x.workflowId)||!Number.isInteger(x.stage)||x.stage<0||x.stage>3||typeof x.phase!=='string'||!x.phase.trim()||x.phase!==x.phase.trim()||Buffer.byteLength(x.phase)>128||x.phase.includes('\0')||!uuid(x.sessionId)||!uuid(x.requestId)||!Object.hasOwn(transitions,x.status)||!Number.isSafeInteger(x.revision)||x.revision<1)fail('Invalid attempt record');return x;
}
async function folder(meta,create){const p=path.join(meta,'stage-attempts');if(!await stat(p)){if(!create)return null;try{await fs.mkdir(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}}await safeDir(p);return p}
async function load(file,identity){let value;if(!await stat(file)){const e=new Error('Attempt not found');e.code='ATTEMPT_NOT_FOUND';throw e}try{value=validRecord(JSON.parse(await readSafe(file)))}catch(e){throw new Error('Cannot read attempt: '+e.message)}if(value.workflowId!==identity.workflowId||value.stage!==identity.stage)fail('Attempt identity mismatch');return value}
async function exclusive(file,data){const h=await fs.open(file,'wx',0o600);try{await h.writeFile(JSON.stringify(data,null,2)+'\n','utf8');await h.sync()}finally{await h.close()}}

// Operations serialize with history-store's cross-process lock. A stale lock requires manual inspection.
export async function stageAttemptOp(dir,op,input={}){
 if(!['create','load','transition','restart','delete'].includes(op)||!object(input))fail('Invalid operation');
 validIdentity(input);const meta=await project(dir),lock=path.join(meta,'.workflows.lock');
 await acquireLock(lock);
 try{
  const dir=await folder(meta,op==='create');if(!dir){const e=new Error('Attempt not found');e.code='ATTEMPT_NOT_FOUND';throw e}const file=path.join(dir,input.workflowId+'-'+input.stage+'.json');
  if(op==='create'){
   if(!exact(input,['workflowId','stage','phase','sessionId','requestId']))fail('Invalid create input');
   const record=validRecord({version:1,...input,status:'intent',revision:1});await exclusive(file,record);return record;
  }
  if(op==='load'){if(!exact(input,['workflowId','stage']))fail('Invalid load input');return await load(file,input)}
  if(op==='delete'){
   if(!exact(input,['workflowId','stage']))fail('Invalid delete input');
   if(!await stat(file))return {deleted:false};
   await load(file,input);await safeDir(dir);await fs.unlink(file);return {deleted:true};
  }
  if(op==='restart'){
   if(!exact(input,['workflowId','stage','revision','requestId','sessionId','phase'])||!Number.isSafeInteger(input.revision)||input.revision<1||!uuid(input.requestId)||!uuid(input.sessionId))fail('Invalid restart input');
   const raw=await readSafe(file),old=validRecord(JSON.parse(raw));if(old.workflowId!==input.workflowId||old.stage!==input.stage)fail('Attempt identity mismatch');
   if(old.revision!==input.revision)fail('Attempt revision conflict');if(!['finished','failed'].includes(old.status))fail('Only a finished or failed attempt can restart');if(input.sessionId!==old.sessionId)fail('Restart must reuse the stage session');if(input.requestId===old.requestId)fail('Restart requires a fresh request ID');if(old.revision===Number.MAX_SAFE_INTEGER)fail('Revision overflow');
   const next=validRecord({version:1,workflowId:input.workflowId,stage:input.stage,phase:input.phase,sessionId:input.sessionId,requestId:input.requestId,status:'intent',revision:old.revision+1});
   const tmp=path.join(dir,'.attempt-'+randomUUID()+'.tmp');await exclusive(tmp,next);if(await readSafe(file)!==raw)fail('Attempt revision conflict');await safeDir(dir);await fs.rename(tmp,file);return next;
  }
  if(!(exact(input,['workflowId','stage','revision','status'])||exact(input,['workflowId','stage','revision','status','baseline']))||(input.baseline!==undefined&&(input.status!=='started'||!Number.isSafeInteger(input.baseline)||input.baseline<0))||!Number.isSafeInteger(input.revision)||input.revision<1||typeof input.status!=='string')fail('Invalid transition input');
  const raw=await readSafe(file),old=validRecord(JSON.parse(raw));if(old.workflowId!==input.workflowId||old.stage!==input.stage)fail('Attempt identity mismatch');
  if(old.revision!==input.revision)fail('Attempt revision conflict');if(!transitions[old.status].includes(input.status))fail('Invalid status transition');if(old.revision===Number.MAX_SAFE_INTEGER)fail('Revision overflow');
  const next={...old,status:input.status,revision:old.revision+1,...(input.baseline!==undefined?{baseline:input.baseline}:{})},tmp=path.join(dir,'.attempt-'+randomUUID()+'.tmp');
  await exclusive(tmp,next);if(await readSafe(file)!==raw)fail('Attempt revision conflict');await safeDir(dir);await fs.rename(tmp,file);return next;
 }finally{await releaseLock(lock)}
}

// Read-only reverse lookup: locate the stage attempt that owns a session id.
// Uses the same project validation, lock and safe reads as the mutating ops;
// the scan is bounded so a pathological directory stays cheap. Returns null
// when no attempt folder or no matching record exists.
export async function findAttemptBySession(dir,sessionId){
 if(!uuid(sessionId))fail('Invalid session id');
 const meta=await project(dir),lock=path.join(meta,'.workflows.lock');
 await acquireLock(lock);
 try{
  const folderPath=await folder(meta,false);if(!folderPath)return null;
  const names=(await fs.readdir(folderPath)).filter(n=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-[0-3]\.json$/.test(n)).slice(0,400);
  for(const name of names){
   let record;try{record=validRecord(JSON.parse(await readSafe(path.join(folderPath,name))))}catch{continue}
   if(record.sessionId===sessionId)return {workflowId:record.workflowId,stage:record.stage,status:record.status,phase:record.phase};
  }
  return null;
 }finally{await releaseLock(lock)}
}
