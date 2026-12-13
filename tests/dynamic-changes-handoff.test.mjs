import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {apply,endpoint} from '../index.js';
import {initializeDynamicProject} from '../src/host/project-store.js';
import {workflowInputs,validateDynamicWorkflowState} from '../src/shared/workflow-state.js';
import {stageAttemptOp} from '../src/host/stage-attempt-store.js';
import {randomUUID} from 'node:crypto';

test('Host refuses forged lists, missing sessions and unsafe quick handoff',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'handoff-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await initializeDynamicProject(dir);let route;
 apply({llm:null,effect:fn=>fn(),get:()=>undefined,connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const created=(await invoke('history/create-configured',{name:'测试',flowId:'development'})).value;
 const impl=created.state.flow.stages.find(s=>s.capability==='implementation'),accept=created.state.flow.stages.find(s=>s.capability==='acceptance');
 const changes={sessionId:'11111111-1111-4111-8111-111111111111',files:[{path:'a.js',display:'a.js',added:1,deleted:0}],added:1,deleted:0,truncated:false};
 const forged=structuredClone(created.state);forged.entries[impl.instanceId].changes=changes;
 assert.equal((await invoke('history/save',{id:created.id,revision:created.revision,state:forged})).ok,false);
 assert.equal((await invoke('implementation/save-changes',{workflowId:created.id,stage:impl.instanceId,revision:created.revision})).ok,false);
 assert.equal((await invoke('session/execute',{workflowId:created.id,stage:accept.instanceId})).ok,false);
 const inputs=workflowInputs(forged,accept.instanceId);assert.match(inputs.find(x=>x.capability==='changes').content,/a.js/);
 forged.entries[impl.instanceId].changes.truncated=true;assert.match(workflowInputs(forged,accept.instanceId).find(x=>x.capability==='changes').content,/清单不完整/);
 forged.entries[impl.instanceId].changes.files[0].added=-1;assert.throws(()=>validateDynamicWorkflowState(forged));
});

test('Host captures session changes and passes them into authorized acceptance',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'handoff-live-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await initializeDynamicProject(dir);let route,eventsPresent=true;const injected=[],prompts=[];
 const agents=new Map();
 const sc={async state(){return {cursor:10,running:false,pendingInput:[],queue:[]}},async events(){return {records:eventsPresent?[{event:{seq:5,type:'workspace/changes',data:{}}}]:[],hasMore:false}},async prompt(x){prompts.push(x);return {accepted:true}}};
 const registry={list:()=>[{id:'w',path:dir,attachSession:async()=>{}}]};
 const changes={summary:()=>({files:[{path:'a.ts',display:'a.ts',added:2,deleted:1}],total:1,added:2,deleted:1})};
 apply({llm:null,effect:fn=>fn(),get:name=>({sessionController:sc,agents:{get:id=>agents.get(id)},workspaceRegistry:registry,workspaceChanges:changes})[name],connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const created=(await invoke('history/create-configured',{name:'测试',flowId:'development'})).value;
 const plan=created.state.flow.stages.find(s=>s.capability==='plan'),impl=created.state.flow.stages.find(s=>s.capability==='implementation'),accept=created.state.flow.stages.find(s=>s.capability==='acceptance');
 const state=structuredClone(created.state);state.entries[plan.instanceId].document={path:null,rendered:'方案正文'};state.entries[impl.instanceId].document={path:null,rendered:'实现摘要'};
 const saved=await invoke('history/save',{id:created.id,revision:created.revision,state});assert.equal(saved.ok,true);
 for(const stage of [impl,accept]){const sessionId=randomUUID(),a=await stageAttemptOp(dir,'create',{workflowId:created.id,stage:stage.instanceId,phase:stage.name,sessionId,requestId:randomUUID()});await stageAttemptOp(dir,'transition',{workflowId:created.id,stage:stage.instanceId,revision:a.revision,status:'started',baseline:0});agents.set(sessionId,{inject:async x=>injected.push(x)});}
 const captured=await invoke('implementation/save-changes',{workflowId:created.id,stage:impl.instanceId,revision:saved.value.revision});assert.equal(captured.ok,true);assert.equal(captured.value.state.entries[impl.instanceId].changes.truncated,false);
 const execution=await invoke('session/execute',{workflowId:created.id,stage:accept.instanceId});assert.equal(execution.ok,true);assert.equal(prompts.length,1);assert.match(JSON.stringify(injected),/a\.ts/);
 eventsPresent=false;
 const missing=await invoke('implementation/save-changes',{workflowId:created.id,stage:impl.instanceId,revision:captured.value.revision});assert.equal(missing.ok,true);assert.equal(missing.value.state.entries[impl.instanceId].changes.truncated,true);
});
