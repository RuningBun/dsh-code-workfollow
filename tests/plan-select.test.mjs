import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {apply,endpoint} from '../index.js';
import {initializeDynamicProject} from '../src/host/project-store.js';

test('project plan is previewed and only unchanged snapshot is saved without overwrite',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'plan-select-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await initializeDynamicProject(dir);let route;
 apply({llm:null,effect:fn=>fn(),get:()=>undefined,connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const created=await invoke('history/create-configured',{name:'测试',flowId:'development'});assert.equal(created.ok,true);const id=created.value.id,stage=created.value.state.currentStageId;
 await fs.writeFile(path.join(dir,'plan.md'),'方案一');
 const preview=await invoke('plan/inspect',{workflowId:id,stage,path:'plan.md'});assert.equal(preview.ok,true);
 await fs.writeFile(path.join(dir,'plan.md'),'方案二');
 const stale=await invoke('plan/select',{workflowId:id,stage,path:'plan.md',sha256:preview.value.sha256,revision:preview.value.revision});assert.equal(stale.ok,false);
 const fresh=await invoke('plan/inspect',{workflowId:id,stage,path:'plan.md'});
 const selected=await invoke('plan/select',{workflowId:id,stage,path:'plan.md',sha256:fresh.value.sha256,revision:fresh.value.revision});assert.equal(selected.ok,true);assert.equal(selected.value.state.entries[stage].document.rendered,'方案二');assert.equal(selected.value.state.entries[stage].status,'review');
 const again=await invoke('plan/inspect',{workflowId:id,stage,path:'plan.md'});const overwrite=await invoke('plan/select',{workflowId:id,stage,path:'plan.md',sha256:again.value.sha256,revision:again.value.revision});assert.equal(overwrite.ok,false);
 assert.equal((await invoke('plan/inspect',{workflowId:id,stage,path:'../outside.md'})).ok,false);
});

test('imported plan remains authoritative and rejects stale or duplicate imports',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'plan-import-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await initializeDynamicProject(dir);let route;apply({llm:null,effect:fn=>fn(),get:name=>name==='sessionController'?{}:name==='agents'?{}:undefined,connection:{fetch:{register:r=>{route=r}}}});
 async function invoke(op,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'t',payload:{op,dir,input}})});return (await(await route.fetch(req)).json()).result}
 const record=(await invoke('history/create-configured',{name:'测试',flowId:'development'})).value,stage=record.state.currentStageId;
 const input={workflowId:record.id,stage,revision:record.revision,text:'已有方案'};
 assert.equal((await invoke('plan/import',{...input,text:'  '})).ok,false);
 assert.equal((await invoke('plan/import',{...input,text:'x'.repeat(524289)})).ok,false);
 const imported=await invoke('plan/import',input);assert.equal(imported.ok,true);assert.equal(imported.value.state.entries[stage].document.manualImport,true);
 const captured=await invoke('session/capture-result',{workflowId:record.id,stage,revision:imported.value.revision});assert.equal(captured.ok,true);assert.equal(captured.value.status,'already-captured');assert.equal(captured.value.record.state.entries[stage].document.rendered,'已有方案');
 assert.equal((await invoke('plan/import',input)).ok,false);
 assert.equal((await invoke('plan/import',{...input,revision:imported.value.revision})).ok,false);
});
