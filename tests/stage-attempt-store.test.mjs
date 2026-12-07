import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {stageAttemptOp, findAttemptBySession} from '../src/host/stage-attempt-store.js';
import {LOCK_DEFAULTS} from '../src/host/lock.js';

async function project(t){
  const base=await fs.realpath(os.tmpdir()),p=await fs.mkdtemp(path.join(base,'attempt-test-'));
  t.after(async()=>{await fs.rm(p,{recursive:true,force:true})});
  await fs.mkdir(path.join(p,'.dsh','work-follow'),{recursive:true});
  await fs.writeFile(path.join(p,'.dsh','work-follow','workfollow.json'),'{"version":2}');
  return p;
}
const intent=(workflowId,stage)=>({workflowId,stage,phase:'方案分析',sessionId:randomUUID(),requestId:randomUUID()});
const moduleUrl=new URL('../src/host/stage-attempt-store.js',import.meta.url).href;
function childOp(p,op,input){
  const code=`import {stageAttemptOp} from ${JSON.stringify(moduleUrl)}; try { await stageAttemptOp(...JSON.parse(process.argv[1])); process.exitCode=0 } catch { process.exitCode=1 }`;
  return new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--input-type=module','-e',code,JSON.stringify([p,op,input])],{stdio:'ignore'});child.on('error',reject);child.on('exit',(code,signal)=>signal?reject(new Error(signal)):resolve(code));});
}

test('create persists a durable intent and load returns the same ids',async t=>{
  const p=await project(t),w=randomUUID(),input=intent(w,0);
  const created=await stageAttemptOp(p,'create',input);
  assert.equal(created.status,'intent');assert.equal(created.revision,1);
  assert.equal(created.sessionId,input.sessionId);assert.equal(created.requestId,input.requestId);
  const loaded=await stageAttemptOp(p,'load',{workflowId:w,stage:0});
  assert.deepEqual(loaded,created);
});

test('create rejects a duplicate intent for the same workflow and stage',async t=>{
  const p=await project(t),w=randomUUID();
  await stageAttemptOp(p,'create',intent(w,0));
  await assert.rejects(stageAttemptOp(p,'create',intent(w,0)),/EEXIST|exist/i);
});

test('different stages and workflows keep independent attempts',async t=>{
  const p=await project(t),w=randomUUID(),v=randomUUID();
  const a=await stageAttemptOp(p,'create',intent(w,0));
  const b=await stageAttemptOp(p,'create',intent(w,1));
  const c=await stageAttemptOp(p,'create',intent(v,0));
  assert.notEqual(a.sessionId,b.sessionId);assert.notEqual(a.sessionId,c.sessionId);
  assert.equal((await stageAttemptOp(p,'load',{workflowId:w,stage:1})).sessionId,b.sessionId);
});

test('transitions follow intent→started→finished with revision CAS',async t=>{
  const p=await project(t),w=randomUUID();
  const a=await stageAttemptOp(p,'create',intent(w,0));
  const started=await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:a.revision,status:'started'});
  assert.equal(started.status,'started');assert.equal(started.revision,2);
  const finished=await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:started.revision,status:'finished'});
  assert.equal(finished.status,'finished');assert.equal(finished.revision,3);
  await assert.rejects(stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:finished.revision,status:'started'}),/transition/i);
});

test('stale revision and illegal transitions are rejected without mutation',async t=>{
  const p=await project(t),w=randomUUID();
  const a=await stageAttemptOp(p,'create',intent(w,0));
  await assert.rejects(stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:99,status:'started'}),/conflict/i);
  await assert.rejects(stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:a.revision,status:'finished'}),/transition/i);
  assert.equal((await stageAttemptOp(p,'load',{workflowId:w,stage:0})).status,'intent');
});

test('concurrent creates admit exactly one winner',async t=>{
  const p=await project(t),w=randomUUID();
  const results=await Promise.allSettled([1,2,3].map(()=>stageAttemptOp(p,'create',intent(w,0))));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
});

test('cross-process revision CAS permits only one transition',async t=>{
  const p=await project(t),w=randomUUID(),a=await stageAttemptOp(p,'create',intent(w,0));
  const input={workflowId:w,stage:0,revision:a.revision,status:'started'};
  const results=await Promise.all([childOp(p,'transition',input),childOp(p,'transition',input)]);
  assert.deepEqual(results.sort(),[0,1]);
  assert.equal((await stageAttemptOp(p,'load',{workflowId:w,stage:0})).status,'started');
});

test('missing attempts are distinguishable from corrupt records',async t=>{
  const p=await project(t),w=randomUUID();
  await assert.rejects(stageAttemptOp(p,'load',{workflowId:w,stage:0}),e=>e.code==='ATTEMPT_NOT_FOUND');
  await stageAttemptOp(p,'create',intent(w,0));
  await fs.writeFile(path.join(p,'.dsh','work-follow','stage-attempts',w+'-0.json'),'{');
  await assert.rejects(stageAttemptOp(p,'load',{workflowId:w,stage:0}),e=>e.code!=='ATTEMPT_NOT_FOUND');
});

test('a held workflow lock fails closed and is not auto-removed',async t=>{
  LOCK_DEFAULTS.timeoutMs=150;t.after(()=>{LOCK_DEFAULTS.timeoutMs=8000});
  const p=await project(t),w=randomUUID(),lock=path.join(p,'.dsh','work-follow','.workflows.lock');
  await fs.mkdir(lock);
  await assert.rejects(stageAttemptOp(p,'create',intent(w,0)),/lock/i);
  assert.ok(await fs.stat(lock));
  await fs.rmdir(lock);
});

test('invalid identity and missing project are rejected',async t=>{
  const p=await project(t);
  await assert.rejects(stageAttemptOp(p,'create',{workflowId:'not-a-uuid',stage:0,phase:'x',sessionId:randomUUID(),requestId:randomUUID()}),/workflow|stage/i);
  await assert.rejects(stageAttemptOp(p,'create',intent(randomUUID(),9)),/workflow|stage/i);
  const q=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'attempt-empty-'));
  t.after(async()=>{await fs.rm(q,{recursive:true,force:true})});
  await assert.rejects(stageAttemptOp(q,'load',{workflowId:randomUUID(),stage:0}),/initialized|Unsafe|missing/i);
});

test('restart reuses the session and allocates a fresh request only after a terminal state',async t=>{
  const p=await project(t),w=randomUUID();
  const a=await stageAttemptOp(p,'create',intent(w,0));
  await assert.rejects(stageAttemptOp(p,'restart',{workflowId:w,stage:0,revision:a.revision,requestId:randomUUID(),sessionId:randomUUID(),phase:'方案分析'}),/finished or failed/i);
  const s=await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:a.revision,status:'started'});
  const f=await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:s.revision,status:'finished'});
  const newReq=randomUUID();
  await assert.rejects(stageAttemptOp(p,'restart',{workflowId:w,stage:0,revision:f.revision,requestId:newReq,sessionId:randomUUID(),phase:'方案分析'}),/reuse/i);
  await assert.rejects(stageAttemptOp(p,'restart',{workflowId:w,stage:0,revision:f.revision,requestId:a.requestId,sessionId:a.sessionId,phase:'方案分析'}),/fresh/i);
  const r=await stageAttemptOp(p,'restart',{workflowId:w,stage:0,revision:f.revision,requestId:newReq,sessionId:a.sessionId,phase:'方案分析'});
  assert.equal(r.status,'intent');assert.equal(r.sessionId,a.sessionId);assert.equal(r.requestId,newReq);assert.equal(r.revision,f.revision+1);
  await assert.rejects(stageAttemptOp(p,'restart',{workflowId:w,stage:0,revision:f.revision,requestId:randomUUID(),sessionId:randomUUID(),phase:'方案分析'}),/conflict/i);
});

test('reverse lookup finds the attempt owning a session and ignores others',async t=>{
  const p=await project(t),w=randomUUID(),v=randomUUID();
  const a=await stageAttemptOp(p,'create',intent(w,0));
  await stageAttemptOp(p,'create',intent(v,1));
  assert.deepEqual(await findAttemptBySession(p,a.sessionId),{workflowId:w,stage:0,status:'intent',phase:'方案分析'});
  assert.equal(await findAttemptBySession(p,randomUUID()),null);
});

test('reverse lookup returns null without an attempt folder and rejects a bad id',async t=>{
  const p=await project(t);
  assert.equal(await findAttemptBySession(p,randomUUID()),null);
  await assert.rejects(findAttemptBySession(p,'not-a-uuid'),/session/i);
});

test('reverse lookup skips corrupt records and fails closed on a held lock',async t=>{
  LOCK_DEFAULTS.timeoutMs=150;t.after(()=>{LOCK_DEFAULTS.timeoutMs=8000});
  const p=await project(t),w=randomUUID();
  const a=await stageAttemptOp(p,'create',intent(w,0));
  await fs.writeFile(path.join(p,'.dsh','work-follow','stage-attempts',w+'-1.json'),'{');
  assert.deepEqual(await findAttemptBySession(p,a.sessionId),{workflowId:w,stage:0,status:'intent',phase:'方案分析'});
  const lock=path.join(p,'.dsh','work-follow','.workflows.lock');
  await fs.mkdir(lock);
  await assert.rejects(findAttemptBySession(p,a.sessionId),/lock/i);
  await fs.rmdir(lock);
});
