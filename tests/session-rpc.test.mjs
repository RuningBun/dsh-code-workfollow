import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {apply,endpoint} from '../index.js';
import {projectOp} from '../src/host/project-store.js';
import {historyOp} from '../src/host/history-store.js';
import {accumulateSessionOutput} from '../src/shared/session-output.js';

const blank=()=>({stage:0,status:['ready','locked','locked','locked'],name:'',source:'实现防御塔升级',answers:['',''],q:0,docs:[null,null,null,null],checked:false,desc:'',returnNote:'',file:0});
async function project(t){
  const base=await fs.realpath(os.tmpdir()),p=await fs.mkdtemp(path.join(base,'sess-rpc-'));
  t.after(async()=>{await fs.rm(p,{recursive:true,force:true})});
  const cfg=await projectOp(p,'initialize',await projectOp(p,'inspect'));
  const stages=Object.fromEntries(Object.entries(cfg.stages).map(([k,v])=>[k,{...v,model:'p:m'}]));
  await projectOp(p,'save',{...cfg,stages});
  return p;
}
function harness(){
  const calls=[],sessions=new Map(),archived=[],running=new Set();let currentDir;
  const sc={
    async create(x){calls.push(['create',x.sessionId]);sessions.set(x.sessionId,{model:{async select(m){calls.push(['select',m])}},inject:async(...a)=>{calls.push(['inject',x.sessionId,...a])}});return{sessionId:x.sessionId};},
    async prompt(x){calls.push(['prompt',x.requestId,x.content?.[0]?.text]);return{accepted:true};},
    async state(x){return{sessionId:x.sessionId,cursor:0,active:running.has(x.sessionId),running:running.has(x.sessionId),pendingInput:[],queue:[]};},
    async wait(){return{reason:'idle',state:{cursor:0,running:false,pendingInput:[],queue:[]},output:{records:[{type:'event',event:{type:'assistant/message',seq:0,data:{message:{content:[{type:'reasoning',text:'推理'},{type:'text',text:'塔升级方案正文'}]}}}}],truncated:false}};},
    async cancel(x){calls.push(['cancel',x.sessionId]);running.delete(x.sessionId);return{accepted:true};},
  };
  let route;
  apply({llm:null,effect:fn=>fn(),get:name=>name==='sessionController'?sc:name==='agents'?{get:id=>sessions.get(id)}:name==='workspaceRegistry'?{list:()=>[{id:'workspace-1',path:currentDir,attachSession:async()=>{}}],archiveSession:async(id,opts)=>{archived.push([id,opts?.stopActivity===true])}}:undefined,connection:{fetch:{register:r=>{route=r}}}});
  async function invoke(op,dir,input){
    currentDir=dir;
    if(op==='session/start')input={...input,confirmed:true,configRevision:(await projectOp(dir,'open')).revision};
    const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});
    return (await(await route.fetch(req)).json()).result;
  }
  return {invoke,calls,archived,running};
}

test('session/start dispatches an independent session for an approved-ready stage',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const r=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(r.ok,true);assert.ok(r.value.sessionId&&r.value.requestId);
  assert.equal(calls.filter(x=>x[0]==='prompt').length,1);
  const a=await invoke('session/attempt',p,{workflowId:w.id,stage:0});
  assert.equal(a.value.status,'started');
});

test('session/prepare creates all four stage sessions for a fresh workflow',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'新工作流',state:blank()});
  for(const stage of [0,1,2,3]){
    const r=await invoke('session/prepare',p,{workflowId:w.id,stage});
    assert.equal(r.ok,true,'stage '+stage+': '+JSON.stringify(r.error));
    assert.ok(r.value.sessionId);
  }
  assert.equal(new Set(calls.filter(x=>x[0]==='create').map(x=>x[1])).size,4);
});

test('session/prepare is not blocked by a stale client config revision',async t=>{
  const p=await project(t),{invoke}=harness();
  const w=await historyOp(p,'create',{name:'新工作流',state:blank()});
  // A revision the client cached before an unrelated config save must not stop
  // session creation: the host reads the real config from disk.
  const r=await invoke('session/prepare',p,{workflowId:w.id,stage:1,configRevision:'stale-revision'});
  assert.equal(r.ok,true,JSON.stringify(r.error));
  assert.ok(r.value.sessionId);
});

test('session/start opens a later stage without requiring prior approval',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const r=await invoke('session/start',p,{workflowId:w.id,stage:1});
  assert.equal(r.ok,true);assert.ok(r.value.sessionId&&r.value.requestId);
  assert.equal(calls.filter(x=>x[0]==='prompt').length,1);
});

test('acceptance session receives the plan and the stage-2 changed-file list as context',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const plan={path:null,rendered:'防御塔升级方案正文',model:'p:m',stageRules:'r',draft:false};
  const changes={files:[{path:'src/Tower.ts',display:'src/Tower.ts',added:12,deleted:3}],added:12,deleted:3,truncated:false};
  const w=await historyOp(p,'create',{name:'塔升级',state:{...blank(),docs:[plan,null,null,null],changes}});
  const r=await invoke('session/start',p,{workflowId:w.id,stage:2});
  assert.equal(r.ok,true);
  const prompt=calls.filter(x=>x[0]==='prompt').map(x=>x[2]).join('\n');
  assert.match(prompt,/防御塔升级方案正文/);
  assert.match(prompt,/第二阶段变更文件清单/);
  assert.match(prompt,/src\/Tower\.ts/);
});

test('session/start rejects local-template mode',async t=>{
  const p=await project(t),{invoke}=harness();
  const cfg=await projectOp(p,'open');
  const stages=Object.fromEntries(Object.entries(cfg.stages).map(([k,v])=>[k,{...v,model:'local:template'}]));
  await projectOp(p,'save',{...cfg,stages});
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const r=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(r.ok,false);assert.match(r.error.message,/本地模式/);
});

test('session ops fail clearly when the session service is absent',async t=>{
  const p=await project(t);
  let route;apply({llm:null,effect:fn=>fn(),get:()=>undefined,connection:{fetch:{register:r=>{route=r}}}});
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op:'session/start',dir:p,input:{workflowId:w.id,stage:0}}})});
  const r=(await(await route.fetch(req)).json()).result;
  assert.equal(r.ok,false);assert.match(r.error.message,/会话服务/);
});

test('session/wait output is consumable by the client accumulator (host→client contract)',async t=>{
  const p=await project(t),{invoke}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const start=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(start.ok,true);
  const wait=await invoke('session/wait',p,{workflowId:w.id,stage:0,afterSeq:-1,timeoutMs:2000,maxMessages:50});
  assert.equal(wait.ok,true);assert.equal(wait.value.reason,'idle');
  const acc=accumulateSessionOutput({text:'',afterSeq:-1},wait.value.output.records);
  assert.equal(acc.text,'塔升级方案正文');
  assert.ok(!acc.text.includes('推理'));
});

test('stage-0 revision passes the saved current plan and feedback into the session prompt',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const state={...blank(),status:['review','locked','locked','locked'],docs:[{path:null,rendered:'旧方案正文',model:'p:m',stageRules:'规则',draft:false},null,null,null]};
  await historyOp(p,'save',{id:w.id,revision:w.revision,state});
  const r=await invoke('session/start',p,{workflowId:w.id,stage:0,feedback:'请缩小范围'});
  assert.equal(r.ok,true);
  const prompt=calls.find(x=>x[0]==='prompt');
  assert.ok(prompt[2].includes('旧方案正文'));
  assert.ok(prompt[2].includes('请缩小范围'));
});

test('deleting a workflow archives its running session with stopActivity, never refused',async t=>{
  const p=await project(t),{invoke,running,archived}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const start=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(start.ok,true);
  running.add(start.value.sessionId);
  // Deletion is an explicit user intent: it must not be refused by session state.
  // archiveSession(stopActivity:true) stops the session's work as part of archiving.
  const del=await invoke('history/delete',p,{id:w.id,revision:w.revision});
  assert.equal(del.ok,true,JSON.stringify(del.error));
  assert.deepEqual(archived,[[start.value.sessionId,true]]);
  await assert.rejects(historyOp(p,'load',{id:w.id}),/不存在/);
});

test('a created-but-idle session does not block workflow deletion',async t=>{
  const p=await project(t),{invoke,archived}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const start=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(start.ok,true);
  // No manual transition to 'finished': the attempt is still 'started', which
  // only means "a session was created", not "it is running".
  const del=await invoke('history/delete',p,{id:w.id,revision:w.revision});
  assert.equal(del.ok,true,JSON.stringify(del.error));
  assert.deepEqual(archived.map(x=>x[0]),[start.value.sessionId]);
});

test('deleting a workflow archives the sessions it created',async t=>{
  const p=await project(t),{invoke,archived}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  for(const stage of [0,1]){
   const r=await invoke('session/start',p,{workflowId:w.id,stage});
   assert.equal(r.ok,true);
   // Mark the attempt finished so the workflow is deletable.
   await invoke('session/attempt',p,{workflowId:w.id,stage});
  }
  // Finish the attempts through the durable transition the host exposes.
  const {stageAttemptOp}=await import('../src/host/stage-attempt-store.js');
  for(const stage of [0,1]){
   const a=await stageAttemptOp(p,'load',{workflowId:w.id,stage});
   await stageAttemptOp(p,'transition',{workflowId:w.id,stage,revision:a.revision,status:'finished'});
  }
  const rec=await historyOp(p,'load',{id:w.id});
  const del=await invoke('history/delete',p,{id:w.id,revision:rec.revision});
  assert.equal(del.ok,true,JSON.stringify(del.error));
  assert.equal(archived.length,2);
  assert.ok(archived.every(([,stop])=>stop===true));
  for(const stage of [0,1])await assert.rejects(stageAttemptOp(p,'load',{workflowId:w.id,stage}),e=>e.code==='ATTEMPT_NOT_FOUND');
  await assert.rejects(historyOp(p,'load',{id:w.id}),/不存在/);
});

test('session/execute kicks off a prepared stage 2-4 session and guards prerequisites',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'流',state:blank()});
  const early=await invoke('session/execute',p,{workflowId:w.id,stage:1});
  assert.equal(early.ok,false);assert.match(early.error.message,/先进入本阶段/);
  const s0=await invoke('session/execute',p,{workflowId:w.id,stage:0});
  assert.equal(s0.ok,false);assert.match(s0.error.message,/2-4/);
  await invoke('session/prepare',p,{workflowId:w.id,stage:1});
  const r=await invoke('session/execute',p,{workflowId:w.id,stage:1});
  assert.equal(r.ok,true,JSON.stringify(r.error));
  const prompts=calls.filter(x=>x[0]==='prompt');
  assert.ok(prompts.length>=1);
  assert.match(prompts.at(-1)[2],/编码实现/);
});

test('session/send pushes requirement text to a prepared stage session',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'流',state:blank()});
  const empty=await invoke('session/send',p,{workflowId:w.id,stage:0,text:'  '});
  assert.equal(empty.ok,false);
  const early=await invoke('session/send',p,{workflowId:w.id,stage:0,text:'需求'});
  assert.equal(early.ok,false);assert.match(early.error.message,/先进入本阶段/);
  await invoke('session/prepare',p,{workflowId:w.id,stage:0});
  const r=await invoke('session/send',p,{workflowId:w.id,stage:0,text:'实现防御塔升级'});
  assert.equal(r.ok,true,JSON.stringify(r.error));
  const prompts=calls.filter(x=>x[0]==='prompt');
  assert.match(prompts.at(-1)[2],/防御塔升级/);
});

test('session/model re-selects the model of an existing stage session',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'流',state:blank()});
  const none=await invoke('session/model',p,{workflowId:w.id,stage:0,provider:'p',model:'m2'});
  assert.equal(none.ok,true);assert.equal(none.value.synced,false);
  await invoke('session/prepare',p,{workflowId:w.id,stage:0});
  const r=await invoke('session/model',p,{workflowId:w.id,stage:0,provider:'p',model:'m2'});
  assert.equal(r.ok,true,JSON.stringify(r.error));assert.equal(r.value.synced,true);
  const selects=calls.filter(x=>x[0]==='select');
  assert.ok(selects.some(x=>x[1].model==='m2'));
});

test('stage-2 context prefers the stage-1 on-disk plan over stale state',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const planFile=path.join(p,'plan.md');
  await fs.writeFile(planFile,'磁盘上的方案正文');
  const w=await historyOp(p,'create',{name:'流',state:{...blank(),docs:[{path:planFile,rendered:'状态里的旧方案',model:'p:m',stageRules:'r',draft:false},null,null,null]}});
  await invoke('session/prepare',p,{workflowId:w.id,stage:1});
  const r=await invoke('session/execute',p,{workflowId:w.id,stage:1});
  assert.equal(r.ok,true,JSON.stringify(r.error));
  const injects=calls.filter(x=>x[0]==='inject').map(x=>JSON.stringify(x)).join('\n');
  assert.match(injects,/磁盘上的方案正文/);
  assert.doesNotMatch(injects,/状态里的旧方案/);
});

test('stage-2 context includes the configured artifactDir for unified archiving',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const cfg=await projectOp(p,'open');
  await projectOp(p,'save',{...cfg,stages:{...cfg.stages,'stage-2':{...cfg.stages['stage-2'],artifactDir:'AIWork'}}});
  const w=await historyOp(p,'create',{name:'流',state:blank()});
  await invoke('session/prepare',p,{workflowId:w.id,stage:1});
  const injects=calls.filter(x=>x[0]==='inject').map(x=>JSON.stringify(x)).join('\n');
  assert.match(injects,/产物归档根目录/);
  assert.match(injects,/AIWork/);
});
