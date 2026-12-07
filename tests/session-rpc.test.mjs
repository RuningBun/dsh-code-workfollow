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
    async create(x){calls.push(['create',x.sessionId]);sessions.set(x.sessionId,{model:{async select(m){calls.push(['select',m])}}});return{sessionId:x.sessionId};},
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

test('deleting a workflow stops its running session first, then deletes',async t=>{
  const p=await project(t),{invoke,running,calls,archived}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const start=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(start.ok,true);
  // The attempt marker stays 'started' for the session's whole lifetime, so the
  // decision must use the session's real running state, never that marker.
  running.add(start.value.sessionId);
  // Deletion is an explicit user intent: it must not be refused by session state.
  const del=await invoke('history/delete',p,{id:w.id,revision:w.revision});
  assert.equal(del.ok,true,JSON.stringify(del.error));
  assert.ok(calls.some(x=>x[0]==='cancel'&&x[1]===start.value.sessionId),'running session is cancelled first');
  assert.deepEqual(archived.map(x=>x[0]),[start.value.sessionId]);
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
  await assert.rejects(historyOp(p,'load',{id:w.id}),/不存在/);
});
