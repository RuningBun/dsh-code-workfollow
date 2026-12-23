import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {apply,endpoint} from '../index.js';
import {initializeDynamicProject,saveDynamicStageDefaults} from '../src/host/project-store.js';
import {stageAttemptOp} from '../src/host/stage-attempt-store.js';

test('捕获完成正文、去重、无结果与空变更',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'auto-capture-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await initializeDynamicProject(dir);await saveDynamicStageDefaults(dir,{stageId:'dev-implementation',settings:{artifactDir:'AIWork'}});let route,events=[],cursor=10,running=false;
 const sc={async state(){return {cursor,running,pendingInput:[],queue:[]}},async events(){return {records:events.map(event=>({event})),hasMore:false}}};
 apply({llm:null,effect:fn=>fn(),get:name=>({sessionController:sc,agents:{get:()=>({})},workspaceChanges:{summary:()=>null}})[name],connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const record=(await invoke('history/create-configured',{name:'测试',flowId:'development'})).value;
 const stage=record.state.flow.stages.find(s=>s.capability==='implementation').instanceId,sessionId=randomUUID();
 const a=await stageAttemptOp(dir,'create',{workflowId:record.id,stage,phase:'实现',sessionId,requestId:randomUUID()});
 await stageAttemptOp(dir,'transition',{workflowId:record.id,stage,revision:a.revision,status:'started',baseline:0});
 const input={workflowId:record.id,stage,revision:record.revision};
 running=true;assert.equal((await invoke('session/capture-result',input)).value.status,'no-result');running=false;
 const empty=await invoke('session/capture-result',input);assert.equal(empty.value.status,'no-result');
 events=[{seq:2,type:'assistant/message',data:{message:{content:[{type:'text',text:'实现结果'}]}}},{seq:3,type:'turn/end',data:{reason:{kind:'completed'}}}];
 const concurrent=await Promise.all([invoke('session/capture-result',input),invoke('session/capture-result',input)]);
 assert.equal(concurrent.filter(x=>x.ok).length,1);
 const result=concurrent.find(x=>x.ok);assert.equal(result.value.status,'captured');assert.equal(result.value.record.state.entries[stage].document.rendered,'实现结果');assert.equal(result.value.record.state.entries[stage].document.path,null);assert.equal(result.value.record.state.entries[stage].changes.truncated,true);
 await assert.rejects(fs.access(path.join(dir,'AIWork')),{code:'ENOENT'});
 assert.equal((await invoke('session/capture-result',input)).ok,false);
 const again=await invoke('session/capture-result',{...input,revision:result.value.record.revision});assert.equal(again.value.status,'already-captured');
 events[0].data.message.content[0].text='不同结果';const settled=await invoke('session/capture-result',{...input,revision:result.value.record.revision});assert.equal(settled.ok,true);assert.equal(settled.value.status,'already-captured');assert.equal(settled.value.record.state.entries[stage].document.rendered,'实现结果');
});

test('动态方案识别描述性标题并跳过普通确认',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'plan-title-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));await initializeDynamicProject(dir);
 let route;const events=[{seq:1,type:'assistant/message',data:{message:{content:[{type:'text',text:'# Entity 属性重构\n\n## 目标\n内容\n\n## 验收\n内容'}]}}},{seq:2,type:'turn/end',data:{reason:{kind:'completed'}}},{seq:3,type:'user/message',data:{}},{seq:4,type:'assistant/message',data:{message:{content:[{type:'text',text:'已核对。'}]}}},{seq:5,type:'turn/end',data:{reason:{kind:'completed'}}}];
 const sc={async state(){return {cursor:10,running:false,pendingInput:[],queue:[]}},async events(){return {records:events.map(event=>({event})),hasMore:false}}};
 apply({llm:null,effect:fn=>fn(),get:name=>({sessionController:sc,agents:{get:()=>({})}})[name],connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const record=(await invoke('history/create-configured',{name:'测试',flowId:'development'})).value,stage=record.state.currentStageId,sessionId=randomUUID();
 const attempt=await stageAttemptOp(dir,'create',{workflowId:record.id,stage,phase:'方案分析',sessionId,requestId:randomUUID()});await stageAttemptOp(dir,'transition',{workflowId:record.id,stage,revision:attempt.revision,status:'started',baseline:0});
 const latest=await invoke('session/latest',{workflowId:record.id,stage});assert.equal(latest.ok,true);assert.equal(latest.value.seq,1);
});

test('only complete, successful session turns can be captured',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'capture-completion-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));await initializeDynamicProject(dir);
 let route,events=[],hasMore=false;const sc={async state(){return {cursor:10,running:false,pendingInput:[],queue:[]}},async events(){return {records:events.map(event=>({event})),hasMore}}};
 apply({llm:null,effect:fn=>fn(),get:name=>({sessionController:sc,agents:{get:()=>({})}})[name],connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const record=(await invoke('history/create-configured',{name:'测试',flowId:'development'})).value,stage=record.state.currentStageId,sessionId=randomUUID();
 const attempt=await stageAttemptOp(dir,'create',{workflowId:record.id,stage,phase:'方案',sessionId,requestId:randomUUID()});await stageAttemptOp(dir,'transition',{workflowId:record.id,stage,revision:attempt.revision,status:'started',baseline:0});
 const message={seq:1,type:'assistant/message',data:{message:{content:[{type:'text',text:'# 标题\n\n## 目标\n内容\n\n## 验收\n内容'}]}}};
 events=[message,{seq:2,type:'turn/end',data:{reason:{kind:'aborted'}}}];assert.equal((await invoke('session/latest',{workflowId:record.id,stage})).value.text,'');
 events=[message,{seq:2,type:'turn/end',data:{reason:{kind:'completed'}}}];hasMore=true;assert.equal((await invoke('session/latest',{workflowId:record.id,stage})).ok,false);
 hasMore=false;assert.equal((await invoke('session/latest',{workflowId:record.id,stage})).value.seq,1);
});
