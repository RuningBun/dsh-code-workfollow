import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {createStageSessionController} from '../src/host/stage-session-controller.js';
import {stageAttemptOp} from '../src/host/stage-attempt-store.js';

async function project(t){
  const base=await fs.realpath(os.tmpdir()),p=await fs.mkdtemp(path.join(base,'sess-test-'));
  t.after(async()=>{await fs.rm(p,{recursive:true,force:true})});
  await fs.mkdir(path.join(p,'.dsh','work-follow'),{recursive:true});
  await fs.writeFile(path.join(p,'.dsh','work-follow','workfollow.json'),'{"version":2}');
  return p;
}
function fakeHost(calls){
  const sessions=new Map();
  const sessionController={
    async create(x){calls.push(['create',x.sessionId]);sessions.set(x.sessionId,{model:{async select(m){calls.push(['select',x.sessionId,m])}}});return {sessionId:x.sessionId};},
    async prompt(x,signal){signal.throwIfAborted();calls.push(['prompt',x.sessionId,x.requestId]);return {accepted:true};},
    async state(x,signal){signal.throwIfAborted();return {sessionId:x.sessionId,cursor:0,active:false,running:false,pendingInput:[],queue:[]};},
    async wait(){return {reason:'idle',state:{running:false,pendingInput:[],queue:[]},output:{records:[],truncated:false}};},
    async cancel(x){calls.push(['cancel',x.sessionId]);return {accepted:true};},
  };
  return {sessionController,agents:{get:id=>sessions.get(id)},sessions};
}
const args=(cwd,workflowId,stage=0,extra={})=>({workflowId,stage,cwd,requirement:'需求',rules:'规则',documents:[],approved:true,model:{provider:'p',model:'m'},...extra});

test('creation joins the matching registered workspace',async t=>{const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p}]}});let request;const create=sessionController.create;sessionController.create=async x=>{request=x;return create(x)};await c.start(args(p,randomUUID()));assert.equal(request.workspaceId,'workspace-1');assert.equal(request.cwd,undefined)});
test('unregistered project refuses start before creating attempt or session',async t=>{const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[]}}),w=randomUUID();await assert.rejects(c.start(args(p,w)),/尚未登记/);assert.equal(calls.length,0);assert.equal(await c.attempt({workflowId:w,stage:0,cwd:p}),null)});
test('start persists a durable started attempt and dispatches once',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),r=await c.start(args(p,w));
  assert.ok(r.sessionId&&r.requestId);
  assert.equal(calls.filter(x=>x[0]==='create').length,1);
  assert.equal(calls.filter(x=>x[0]==='prompt').length,1);
  const a=await c.attempt({workflowId:w,stage:0,cwd:p});
  assert.equal(a.status,'started');assert.equal(a.sessionId,r.sessionId);
});

test('after reconciliation a new request reuses the same live session',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),first=await c.start(args(p,w));
  await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:first.revision,status:'finished'});
  const second=await c.start(args(p,w,0,{feedback:'修改意见'}));
  assert.equal(first.sessionId,second.sessionId);assert.notEqual(first.requestId,second.requestId);
  assert.equal(calls.filter(x=>x[0]==='create').length,1);
  assert.equal(calls.filter(x=>x[0]==='prompt').length,2);
});

test('cold session resumes under the same id via selectModel',async t=>{
  const p=await project(t),calls=[],{sessionController,agents,sessions}=fakeHost(calls);
  sessionController.selectModel=async x=>{calls.push(['selectModel',x.sessionId]);sessions.set(x.sessionId,{model:{async select(){}}});return{selected:{provider:x.provider,model:x.model}};};
  const restored=[];
  const defaultModel={currentSelection:()=>({provider:'old',model:'oldm'}),saveSelection:async s=>{restored.push(s);}};
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,defaultModel,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),first=await c.start(args(p,w));
  await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:first.revision,status:'finished'});
  sessions.delete(first.sessionId);
  const second=await c.start(args(p,w,0,{feedback:'修改'}));
  assert.equal(second.sessionId,first.sessionId);
  assert.equal(calls.filter(x=>x[0]==='create').length,1);
  assert.equal(calls.filter(x=>x[0]==='selectModel').length,1);
  assert.equal(calls.filter(x=>x[0]==='prompt').length,2);
  assert.deepEqual(restored,[{provider:'old',model:'oldm'}]);
});

test('idle and old output cannot prove this request completed',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  sessionController.wait=async()=>({reason:'idle',state:{running:false,pendingInput:[],queue:[]},output:{truncated:false,records:[{type:'event',event:{type:'assistant/message',data:{message:{content:[{type:'text',text:'旧结果'}]}}}}]}});
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await c.start(args(p,w));await c.wait({workflowId:w,stage:0,cwd:p,afterSeq:-1});
  assert.equal((await c.attempt({workflowId:w,stage:0,cwd:p})).status,'started');
  await assert.rejects(c.start(args(p,w)),/进行中/);
});

test('stages are independent and open without requiring prior artifacts',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),s0=await c.start(args(p,w,0));
  const s1=await c.start(args(p,w,1));
  assert.notEqual(s0.sessionId,s1.sessionId);
  const s2=await c.start(args(p,w,2,{documents:[{approved:true,stage:0,content:'方案'},{approved:true,stage:1,content:'实现'}]}));
  assert.notEqual(s1.sessionId,s2.sessionId);
});

test('requires explicit approval and a valid model before any side effect',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();
  await assert.rejects(c.start(args(p,w,0,{approved:false})),/批准/);
  await assert.rejects(c.start(args(p,w,0,{model:{provider:'',model:'m'}})),/模型/);
  assert.equal(calls.length,0);
});

test('an in-flight attempt is not re-dispatched',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();
  await stageAttemptOp(p,'create',{workflowId:w,stage:0,phase:'阶段1',sessionId:randomUUID(),requestId:randomUUID()});
  await assert.rejects(c.start(args(p,w)),/进行中/);assert.equal(calls.length,0);
});

test('a prompt failure leaves the attempt in-flight and is not auto-retried',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  sessionController.prompt=async()=>{throw new Error('network lost');};
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await assert.rejects(c.start(args(p,w)),/不确定/);
  assert.equal((await c.attempt({workflowId:w,stage:0,cwd:p})).status,'started');
  await assert.rejects(c.start(args(p,w)),/进行中/);
});

test('state, wait and cancel resolve the persisted session',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),r=await c.start(args(p,w));
  assert.equal((await c.state({workflowId:w,stage:0,cwd:p})).sessionId,r.sessionId);
  await c.wait({workflowId:w,stage:0,cwd:p});await c.cancel({workflowId:w,stage:0,cwd:p});
  assert.equal(calls.filter(x=>x[0]==='cancel').length,1);
});

test('wait marks finished only when this request turn completed in durable events',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),r=await c.start(args(p,w));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:2,hasMore:false,records:[
    {type:'event',event:{type:'user/message',seq:1,data:{source:{rpcId:r.requestId}}}},
    {type:'event',event:{type:'turn/end',seq:2,data:{reason:{kind:'completed'}}}},
  ]}};
  const res=await c.wait({workflowId:w,stage:0,cwd:p,afterSeq:0});
  assert.equal(res.attemptStatus,'finished');
  assert.equal((await c.attempt({workflowId:w,stage:0,cwd:p})).status,'finished');
});

test('an aborted turn reconciles to failed so the stage can re-run',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),r=await c.start(args(p,w));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:2,hasMore:false,records:[
    {type:'event',event:{type:'user/message',seq:1,data:{source:{rpcId:r.requestId}}}},
    {type:'event',event:{type:'turn/end',seq:2,data:{reason:{kind:'aborted',reason:{kind:'user'}}}}},
  ]}};
  const res=await c.wait({workflowId:w,stage:0,cwd:p,afterSeq:0});
  assert.equal(res.attemptStatus,'failed');
  assert.equal((await c.attempt({workflowId:w,stage:0,cwd:p})).status,'failed');
});

test('an error turn also reconciles to failed',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),r=await c.start(args(p,w));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:2,hasMore:false,records:[
    {type:'event',event:{type:'user/message',seq:1,data:{source:{rpcId:r.requestId}}}},
    {type:'event',event:{type:'turn/end',seq:2,data:{reason:{kind:'error'}}}},
  ]}};
  assert.equal((await c.wait({workflowId:w,stage:0,cwd:p,afterSeq:0})).attemptStatus,'failed');
});

test('a turn ending for an unrelated request does not reconcile this attempt',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await c.start(args(p,w));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:2,hasMore:false,records:[
    {type:'event',event:{type:'user/message',seq:1,data:{source:{rpcId:randomUUID()}}}},
    {type:'event',event:{type:'turn/end',seq:2,data:{reason:{kind:'aborted'}}}},
  ]}};
  assert.equal((await c.wait({workflowId:w,stage:0,cwd:p,afterSeq:0})).attemptStatus,'started');
});

test('a failed attempt can restart reusing the session with a fresh request',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),first=await c.start(args(p,w));
  await stageAttemptOp(p,'transition',{workflowId:w,stage:0,revision:first.revision,status:'failed'});
  const second=await c.start(args(p,w));
  assert.equal(second.sessionId,first.sessionId);assert.notEqual(second.requestId,first.requestId);
});

test('completion detection pages backward to find the request turn',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID(),r=await c.start(args(p,w));
  sessionController.events=async (req,signal)=>{
    signal.throwIfAborted();
    if(req.beforeSeq===undefined)return{cursor:50,hasMore:true,records:[{type:'event',event:{type:'assistant/message',seq:50,data:{message:{content:[{type:'text',text:'x'}]}}}}]};
    return{cursor:2,hasMore:false,records:[
      {type:'event',event:{type:'user/message',seq:1,data:{source:{rpcId:r.requestId}}}},
      {type:'event',event:{type:'turn/end',seq:2,data:{reason:{kind:'completed'}}}},
    ]};
  };
  const res=await c.wait({workflowId:w,stage:0,cwd:p,afterSeq:0});
  assert.equal(res.attemptStatus,'finished');
  assert.equal((await c.attempt({workflowId:w,stage:0,cwd:p})).status,'finished');
});

test('transcript extracts ordered user/assistant text and clips long input',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await c.start(args(p,w));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:3,hasMore:false,records:[
    {type:'event',event:{type:'assistant/message',seq:3,data:{message:{content:[{type:'reasoning',text:'隐藏推理'},{type:'text',text:'助手回答'}]}}}},
    {type:'event',event:{type:'user/message',seq:1,data:{content:[{type:'text',text:'x'.repeat(900)}]}}},
    {type:'event',event:{type:'tool/result',seq:2,data:{}}},
  ]}};
  const r=await c.transcript({workflowId:w,stage:0,cwd:p});
  assert.equal(r.messages.length,2);
  assert.equal(r.messages[0].role,'user');assert.ok(r.messages[0].text.includes('已截断'));
  assert.equal(r.messages[1].role,'assistant');assert.equal(r.messages[1].text,'助手回答');
  assert.ok(!JSON.stringify(r.messages).includes('隐藏推理'));
});

test('prepare creates a session and injects context with zero prompt; idempotent reuse',async t=>{
  const p=await project(t),calls=[],{sessionController,agents,sessions}=fakeHost(calls);
  const create=sessionController.create;
  sessionController.create=async x=>{const r=await create(x);const a=sessions.get(x.sessionId);a.inject=async msg=>{calls.push(['inject',x.sessionId,msg]);};return r;};
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();
  const r=await c.prepare({workflowId:w,stage:0,cwd:p,rules:'规则',documents:[],model:{provider:'p',model:'m'}});
  assert.ok(r.sessionId);assert.equal(r.reused,false);
  assert.equal(calls.filter(x=>x[0]==='inject').length,1);
  const injected=calls.find(x=>x[0]==='inject')[2];
  assert.equal(injected.role,'user');assert.match(injected.id,/^[0-9a-f-]{36}$/);
  assert.equal(calls.filter(x=>x[0]==='prompt').length,0);
  const r2=await c.prepare({workflowId:w,stage:0,cwd:p,rules:'规则',documents:[],model:{provider:'p',model:'m'}});
  assert.equal(r2.sessionId,r.sessionId);assert.equal(r2.reused,true);
  assert.equal(calls.filter(x=>x[0]==='create').length,1);
});

test('prepare failure marks the attempt failed and fabricates nothing',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  sessionController.create=async()=>{throw new Error('create failed');};
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p}]}});
  const w=randomUUID();
  await assert.rejects(c.prepare({workflowId:w,stage:0,cwd:p,rules:'规则',documents:[],model:{provider:'p',model:'m'}}),/准备失败/);
  assert.equal((await c.attempt({workflowId:w,stage:0,cwd:p})).status,'failed');
});

test('latest returns the newest non-empty assistant text',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await c.start(args(p,w,1));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:3,hasMore:false,records:[
    {type:'event',event:{type:'assistant/message',seq:1,data:{message:{content:[{type:'text',text:'旧回复'}]}}}},
    {type:'event',event:{type:'assistant/message',seq:3,data:{message:{content:[{type:'text',text:'最新回复'}]}}}},
  ]}};
  const r=await c.latest({workflowId:w,stage:1,cwd:p});
  assert.equal(r.text,'最新回复');
});

test('stage-1 latest skips confirmations and returns most recent complete plan',async t=>{
 const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
 const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
 const w=randomUUID();await c.start(args(p,w));
 sessionController.events=async()=>({hasMore:false,records:[{event:{type:'assistant/message',seq:2,data:{message:{content:[{type:'text',text:'已核对方案，无需修改。'}]}}}},{event:{type:'assistant/message',seq:1,data:{message:{content:[{type:'text',text:'# 实施方案\n\n## 目标\n内容\n\n## 验收\n内容'}]}}}}]});
 const r=await c.latest({workflowId:w,stage:0,cwd:p});assert.equal(r.seq,1);assert.match(r.text,/实施方案/);
});
test('stage-1 accepts a descriptive title without the words plan or proposal',async t=>{
 const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
 const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
 const w=randomUUID();await c.start(args(p,w));
 sessionController.events=async()=>({hasMore:false,records:[{event:{type:'assistant/message',seq:2,data:{message:{content:[{type:'text',text:'已完成，请查看方案。'}]}}}},{event:{type:'assistant/message',seq:1,data:{message:{content:[{type:'text',text:'# Entity 属性重构\n\n## 目标\n内容\n\n## 验收\n内容'}]}}}}]});
 const r=await c.latest({workflowId:w,stage:0,cwd:p});assert.equal(r.seq,1);assert.match(r.text,/Entity 属性重构/);
});
test('latest returns empty text when the session has no assistant reply',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await c.start(args(p,w));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:0,hasMore:false,records:[]}};
  const r=await c.latest({workflowId:w,stage:0,cwd:p});
  assert.equal(r.text,'');
});

test('changes aggregates workspace/changes summaries into a de-duplicated file list',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const summaries={
    10:{added:5,deleted:1,total:2,files:[{path:'src/a.ts',display:'src/a.ts',added:5,deleted:1},{path:'src/b.ts',display:'src/b.ts',added:0,deleted:0,binary:true}]},
    20:{added:3,deleted:2,total:1,files:[{path:'src/a.ts',display:'src/a.ts',added:3,deleted:2}]},
  };
  const workspaceChanges={summary:(_id,seq)=>summaries[seq]};
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]},workspaceChanges});
  const w=randomUUID();await c.start(args(p,w,1));
  sessionController.events=async(req,signal)=>{signal.throwIfAborted();return {cursor:20,hasMore:false,records:[
    {type:'event',event:{type:'workspace/changes',seq:20,data:{turn:2}}},
    {type:'event',event:{type:'workspace/changes',seq:10,data:{turn:1}}},
  ]}};
  const r=await c.changes({workflowId:w,stage:1,cwd:p});
  assert.equal(r.files.length,2);
  assert.deepEqual(r.files[0],{path:'src/a.ts',display:'src/a.ts',added:8,deleted:3});
  assert.equal(r.files[1].binary,true);
  assert.equal(r.added,8);assert.equal(r.deleted,3);assert.equal(r.truncated,false);
});

test('changes fails clearly when the host provides no workspace-change service',async t=>{
  const p=await project(t),calls=[],{sessionController,agents}=fakeHost(calls);
  const c=createStageSessionController({sessionController,agents,attemptOp:stageAttemptOp,workspaceRegistry:{list:()=>[{id:'workspace-1',path:p,attachSession:async()=>{}}]}});
  const w=randomUUID();await c.start(args(p,w,1));
  await assert.rejects(c.changes({workflowId:w,stage:1,cwd:p}),/变更记录/);
});
