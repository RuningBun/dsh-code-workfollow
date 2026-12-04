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
  const calls=[],sessions=new Map();let currentDir;
  const sc={
    async create(x){calls.push(['create',x.sessionId]);sessions.set(x.sessionId,{model:{async select(m){calls.push(['select',m])}}});return{sessionId:x.sessionId};},
    async prompt(x){calls.push(['prompt',x.requestId,x.content?.[0]?.text]);return{accepted:true};},
    async state(x){return{sessionId:x.sessionId,cursor:0,active:false,running:false,pendingInput:[],queue:[]};},
    async wait(){return{reason:'idle',state:{cursor:0,running:false,pendingInput:[],queue:[]},output:{records:[{type:'event',event:{type:'assistant/message',seq:0,data:{message:{content:[{type:'reasoning',text:'推理'},{type:'text',text:'塔升级方案正文'}]}}}}],truncated:false}};},
    async cancel(x){calls.push(['cancel',x.sessionId]);return{accepted:true};},
  };
  let route;
  apply({llm:null,effect:fn=>fn(),get:name=>name==='sessionController'?sc:name==='agents'?{get:id=>sessions.get(id)}:name==='workspaceRegistry'?{list:()=>[{id:'workspace-1',path:currentDir,attachSession:async()=>{}}]}:undefined,connection:{fetch:{register:r=>{route=r}}}});
  async function invoke(op,dir,input){
    currentDir=dir;
    if(op==='session/start')input={...input,confirmed:true,configRevision:(await projectOp(dir,'open')).revision};
    const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});
    return (await(await route.fetch(req)).json()).result;
  }
  return {invoke,calls};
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

test('session/start refuses a later stage until prior stages are approved',async t=>{
  const p=await project(t),{invoke,calls}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const r=await invoke('session/start',p,{workflowId:w.id,stage:1});
  assert.equal(r.ok,false);assert.match(r.error.message,/批准/);
  assert.equal(calls.length,0);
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

test('deleting a workflow with an in-flight session is refused',async t=>{
  const p=await project(t),{invoke}=harness();
  const w=await historyOp(p,'create',{name:'塔升级',state:blank()});
  const start=await invoke('session/start',p,{workflowId:w.id,stage:0});
  assert.equal(start.ok,true);
  const del=await invoke('history/delete',p,{id:w.id,revision:w.revision});
  assert.equal(del.ok,false);assert.match(del.error.message,/DSH 会话/);
  assert.ok((await historyOp(p,'load',{id:w.id})).id);
});
