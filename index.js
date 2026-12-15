import { projectOp, createDynamicArtifact, initializeDynamicProject, inspectDynamicProject } from './src/host/project-store.js';
import { executeProject } from './src/host/bridge.js';
import { createTaskManager } from './src/host/task-manager.js';
import { historyOp } from './src/host/history-store.js';
import { stageAttemptOp, findAttemptBySession } from './src/host/stage-attempt-store.js';
import { createStageSessionController } from './src/host/stage-session-controller.js';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import { createWorkflowState, workflowStage, workflowInputs, requireWorkflowInputs } from './src/shared/workflow-state.js';
import { loadWorkflowRules, loadCustomWorkflowRules, listWorkflowConfigs, listWorkflowStages } from './src/host/workflow-config.js';
import { snapshotArtifact } from './artifact-review.js';
const sessionOverlay='\n\n【真实 DSH 会话执行模式】以下会话约束优先于文档模式中“仅生成文档”的限制。\n'+readFileSync(new URL('./docs/stages/session-execution.md',import.meta.url),'utf8');
export const inject=['connection','llm'];
export const endpoint='localDevWorkbench/project';
export function apply(ctx){
 const manager=createTaskManager(projectOp,ctx.llm);
 let deleting=false;
 const captures=new Set();
 ctx.effect(()=>()=>manager.dispose());
 // Archive sessions and report individual failures before deleting the workflow.
 async function archiveSessions(ids){
  const failed=[];if(!ids.length)return failed;
  const registry=ctx.get('workspaceRegistry');
  if(!registry||typeof registry.archiveSession!=='function'){return ids.map(id=>({id,message:'当前 DSH 未提供会话删除能力。'}))}
  for(const id of ids){try{await registry.archiveSession(id,{stopActivity:true})}catch(e){failed.push({id,message:e.message||'归档失败'})}}
  return failed;
 }
 function sessionController(){
  const sc=ctx.get('sessionController'),agents=ctx.get('agents');
  if(!sc||!agents)throw Error('当前 DSH 未提供会话服务，无法启动独立会话。');
  return createStageSessionController({sessionController:sc,agents,attemptOp:stageAttemptOp,defaultModel:ctx.get('agentDefaultModel'),workspaceRegistry:ctx.get('workspaceRegistry'),workspaceChanges:ctx.get('workspaceChanges')});
 }
 // Create a new-format workflow from server-owned configuration and rule text.
 async function createConfiguredWorkflow(dir,input){
   const flow=input.flowId==='custom'?await loadCustomWorkflowRules(input.stageIds):await loadWorkflowRules(input.flowId);
  return historyOp(dir,'create',{name:input.name,state:createWorkflowState(flow)});
 }
 // Save only a specific committed assistant message selected by its sequence.
 async function createConfiguredArtifact(dir,input){
  const record=await historyOp(dir,'load',{id:input.workflowId});
  const stage=workflowStage(record.state,input.stage);
  if(!Number.isSafeInteger(input.revision)||input.revision!==record.revision)throw Error('工作流已更改，请重新读取后选择结果。');
  if(!Number.isSafeInteger(input.seq)||input.seq<0)throw Error('请选择明确的会话消息。');
  if(typeof input.text!=='string'||!input.text.trim())throw Error('请选择明确的结果正文。');
  const controller=sessionController();
  const current=await controller.state({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(!Number.isSafeInteger(current.cursor)||current.cursor<0||current.running!==false||!Array.isArray(current.pendingInput)||current.pendingInput.length||!Array.isArray(current.queue)||current.queue.length)throw Error('无法确认会话空闲，不能保存尚未完成的结果。');
  const latest=await controller.latest({workflowId:input.workflowId,stage:input.stage,definition:stage,cwd:dir});
  if(latest.seq!==input.seq||latest.text!==input.text)throw Error('会话结果已变化，请重新选择。');
  const after=await controller.state({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  const binding=await controller.attempt({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(!binding||binding.status!=='started'||binding.sessionId!==latest.sessionId||after.running!==false||!Array.isArray(after.pendingInput)||after.pendingInput.length||!Array.isArray(after.queue)||after.queue.length||after.cursor!==current.cursor)throw Error('会话状态已变化或无法确认，请重新选择结果。');
  const rechecked=await historyOp(dir,'load',{id:input.workflowId});
  if(rechecked.revision!==record.revision)throw Error('工作流已更改，请重新读取后选择结果。');
  return createDynamicArtifact(dir,record.state.entries[input.stage].artifactDir,record.name+' · '+stage.name,latest.text);
 }
 /** 读取项目内方案快照，供用户核对后再保存。 */
 async function inspectProjectPlan(dir,input){
  const record=await historyOp(dir,'load',{id:input.workflowId});
  if(workflowStage(record.state,input.stage).capability!=='plan')throw Error('当前阶段不是方案分析。');
  if(typeof input.path!=='string'||!/\.md$/i.test(input.path))throw Error('请选择项目内的 Markdown 方案文件。');
  const doc=await snapshotArtifact(dir,input.path);
  if(!doc.text.trim())throw Error('方案文件为空。');
  return {...doc,revision:record.revision};
 }
 /** 重新校验文件与工作流版本后，将用户确认的方案保存为待审阅结果。 */
 async function selectProjectPlan(dir,input){
  const record=await historyOp(dir,'load',{id:input.workflowId});
  if(record.revision!==input.revision||workflowStage(record.state,input.stage).capability!=='plan')throw Error('工作流已变化，请重新查看方案。');
  if(typeof input.path!=='string'||!/\.md$/i.test(input.path))throw Error('请选择项目内的 Markdown 方案文件。');
  const doc=await snapshotArtifact(dir,input.path);
  if(!doc.text.trim()||doc.sha256!==input.sha256)throw Error('方案文件已变化或为空，请重新查看。');
  const entry=record.state.entries[input.stage];
  if(entry.document)throw Error('本阶段已有结果，未覆盖。');
  const state={...record.state,entries:{...record.state.entries,[input.stage]:{...entry,status:'review',document:{path:doc.path,rendered:doc.text,manualImport:true}}}};
  return historyOp(dir,'save',{id:input.workflowId,revision:record.revision,state});
 }
 /** 导入用户选取的方案，创建阶段产物并写入独立快照。 */
 async function importProjectPlan(dir,input){
  if(deleting||typeof dir!=='string'||typeof input?.workflowId!=='string'||typeof input.stage!=='string')throw Error('导入参数无效或工作流正在删除。');
  const key=JSON.stringify([dir,input.workflowId,input.stage]);
  if(captures.has(key))throw Error('本阶段正在处理结果，请稍后重试。');
  captures.add(key);
  try{
  const record=await historyOp(dir,'load',{id:input.workflowId});
  if(record.revision!==input.revision||workflowStage(record.state,input.stage).capability!=='plan')throw Error('工作流已变化或当前阶段不是方案分析。');
  if(typeof input.text!=='string'||!input.text.trim()||input.text.includes('\0')||Buffer.byteLength(input.text)>524288)throw Error('方案为空、包含空字符或超过 512 KiB。');
  const entry=record.state.entries[input.stage];
  if(entry.document)throw Error('本阶段已有结果，未覆盖。');
  const artifact=await createDynamicArtifact(dir,entry.artifactDir,record.name+' · 方案',input.text);
  const state={...record.state,entries:{...record.state.entries,[input.stage]:{...entry,status:'review',document:{path:artifact.path,rendered:input.text,manualImport:true}}}};
  try{return await historyOp(dir,'save',{id:input.workflowId,revision:record.revision,state})}
  catch(error){throw Error('方案保存未完成，请核对工作流'+(artifact.path?'及已创建文件：'+artifact.path:'')+'。原因：'+(error.message||'未知错误'))}
  }finally{captures.delete(key)}
 }
 /** 捕获已完成的最新正文及实现变更；同一 Host 内拒绝并发捕获。 */
 async function captureResult(dir,input){
  if(deleting)throw Error('工作流正在删除，请稍后重试。');
  if(typeof dir!=='string'||typeof input?.workflowId!=='string'||typeof input.stage!=='string'||!Number.isSafeInteger(input.revision))throw Error('捕获参数无效。');
  const key=JSON.stringify([dir,input.workflowId,input.stage]);
  if(captures.has(key))throw Error('本阶段正在捕获结果，请稍后重试。');
  captures.add(key);
  try{
   const record=await historyOp(dir,'load',{id:input.workflowId}),stage=workflowStage(record.state,input.stage),entry=record.state.entries[input.stage];
   if(record.revision!==input.revision)throw Error('工作流已更改，请重新读取。');
   if(entry.document?.manualImport===true)return {status:'already-captured',record};
   const controller=sessionController(),args={workflowId:input.workflowId,stage:input.stage,cwd:dir};
    const idle=s=>Number.isSafeInteger(s?.cursor)&&s.cursor>=0&&s.running===false&&Array.isArray(s.pendingInput)&&!s.pendingInput.length&&Array.isArray(s.queue)&&!s.queue.length;
    const before=await controller.state(args);
    if(before?.running===true||Array.isArray(before?.pendingInput)&&before.pendingInput.length||Array.isArray(before?.queue)&&before.queue.length)return {status:'no-result',record};
    if(!idle(before))throw Error('无法确认会话空闲，不能捕获结果。');
   const latest=await controller.latest({...args,definition:stage});
   let changes;
   const hasResult=typeof latest.text==='string'&&latest.text.trim()&&Number.isSafeInteger(latest.seq)&&latest.seq>=0;
   if(hasResult&&stage.capability==='implementation'){
    changes=await controller.changes(args);
    if(changes.sessionId!==latest.sessionId)throw Error('会话绑定已变化，不能捕获结果。');
    if(!changes.files.length)changes.truncated=true;
   }
   const after=await controller.state(args),binding=await controller.attempt(args);
   if(!idle(after)||after.cursor!==before.cursor||!binding||binding.status!=='started'||binding.sessionId!==latest.sessionId)throw Error('会话状态已变化，不能捕获结果。');
   if(!hasResult){
    const rechecked=await historyOp(dir,'load',{id:input.workflowId});
    if(rechecked.revision!==record.revision)throw Error('工作流已更改，请重新读取。');
    return {status:'no-result',record};
   }
   if(entry.document){
    if(entry.document.rendered===latest.text&&(!changes||JSON.stringify(entry.changes)===JSON.stringify(changes))){
     const rechecked=await historyOp(dir,'load',{id:input.workflowId});
     if(rechecked.revision!==record.revision)throw Error('工作流已更改，请重新读取。');
     return {status:'already-captured',record};
    }
    throw Error('本阶段已有结果，未覆盖。');
   }
   const rechecked=await historyOp(dir,'load',{id:input.workflowId});
   if(rechecked.revision!==record.revision)throw Error('工作流已更改，请重新读取。');
   const artifact=await createDynamicArtifact(dir,entry.artifactDir,record.name+' · '+stage.name,latest.text);
   const state={...record.state,entries:{...record.state.entries,[input.stage]:{...entry,status:'review',document:{path:artifact.path,rendered:latest.text},...(changes?{changes}:{})}}};
   try{return {status:'captured',record:await historyOp(dir,'save',{id:input.workflowId,revision:record.revision,state})}}
   catch(e){throw Error('结果文件与工作流未能同时保存，请先核对工作流'+(artifact.path?'及已创建文件：'+artifact.path:'')+'。原因：'+(e.message||'保存失败'))}
  }finally{captures.delete(key)}
 }
 /** 从空闲的实现会话采集变更，并以版本检查保存；空清单不能证明无变更。 */
 async function saveImplementationChanges(dir,input){
  const record=await historyOp(dir,'load',{id:input.workflowId});
  if(record.revision!==input.revision||workflowStage(record.state,input.stage).capability!=='implementation')throw Error('工作流已变化或当前阶段不是实现阶段。');
  const controller=sessionController(),args={workflowId:input.workflowId,stage:input.stage,cwd:dir};
  const before=await controller.state(args);
  if(!Number.isSafeInteger(before.cursor)||before.cursor<0||before.running!==false||!Array.isArray(before.pendingInput)||before.pendingInput.length||!Array.isArray(before.queue)||before.queue.length)throw Error('无法确认会话空闲，不能保存变更清单。');
  const changes=await controller.changes(args),after=await controller.state(args),binding=await controller.attempt(args);
  if(!binding||binding.status!=='started'||binding.sessionId!==changes.sessionId||after.running!==false||!Array.isArray(after.pendingInput)||after.pendingInput.length||!Array.isArray(after.queue)||after.queue.length||after.cursor!==before.cursor)throw Error('会话状态已变化，不能保存变更清单。');
  // The event API cannot distinguish a genuinely empty change set from absent events.
  if(!changes.files.length)changes.truncated=true;
  const entry=record.state.entries[input.stage],state={...record.state,entries:{...record.state.entries,[input.stage]:{...entry,changes}}};
  return historyOp(dir,'save',{id:input.workflowId,revision:record.revision,state});
 }
 /** 客户端普通保存不得伪造或修改由 Host 采集的清单。 */
 async function saveWorkflow(dir,input){
  const record=await historyOp(dir,'load',{id:input.id});
  if(record.revision!==input.revision)throw Error('工作流已在其他位置更新，请重新加载。');
  for(const stage of record.state.flow.stages){
   if(JSON.stringify(record.state.entries[stage.instanceId].changes)!==JSON.stringify(input.state?.entries?.[stage.instanceId]?.changes))throw Error('变更清单只能由宿主采集保存。');
  }
  return historyOp(dir,'save',input);
 }
 // Resolve the actual stage identities before any workflow deletion side effect.
 async function deletionStages(dir,workflowId){
  const record=await historyOp(dir,'load',{id:workflowId});
  return {revision:record.revision,stages:record.version===2?record.state.flow.stages.map(stage=>stage.instanceId):[0,1,2,3]};
 }
  // Stage 2's real artifact is its changed-file list; later stages (stage 3 验收
  // verifies exactly these changes) receive it as additional context.
  function changeDocuments(state,stage){
   if(stage<2||!state.changes?.files?.length)return [];
   const list=state.changes.files.map(f=>'- '+f.display+'（+'+f.added+' / −'+f.deleted+'）'+(f.binary?' [二进制]':'')+(f.oversized?' [过大，未计数]':'')).join('\n');
   return [{approved:true,stage:1,content:'【第二阶段变更文件清单】\n'+list+(state.changes.truncated?'\n（清单已截断，未列出全部文件）':'')}];
  }
 // Prior-stage artifacts for context. Prefer the on-disk artifact file (the
 // archived plan) when a path exists, so later stages read the落盘 result; fall
 // back to the captured content if the file cannot be read.
 async function priorDocuments(state,stage){
  const documents=[];
  for(let i=0;i<stage;i++){
   const doc=state.docs[i];if(!doc)continue;
   let content=doc.rendered;
   if(doc.path){try{content=await readFile(doc.path,'utf8')}catch{content=doc.rendered}}
   if(typeof content==='string'&&content.trim())documents.push({approved:true,stage:i,content});
  }
  documents.push(...changeDocuments(state,stage));
  return documents;
 }
async function sessionStart(dir,input){
  const {workflowId,stage,feedback,confirmed,configRevision}=input;
  if(confirmed!==true)throw Error('请确认使用当前模型启动 DSH 会话。');
  if(!Number.isInteger(stage)||stage<0||stage>3)throw Error('阶段无效。');
  const cfg=await projectOp(dir,'open');
  if(cfg.revision!==configRevision)throw Error('项目配置已更改，请重新核对后启动。');
  const record=await historyOp(dir,'load',{id:workflowId});
  const state=record.state;
  const model=cfg.stages['stage-'+(stage+1)].model;
  if(model==='local:template')throw Error('本地模式不启动 DSH 会话，请选择模型。');
  const split=model.indexOf(':');if(split<=0)throw Error('模型配置无效。');
  const documents=await priorDocuments(state,stage);
  const extras=[state.answers?.[0]&&'范围补充：'+state.answers[0],state.answers?.[1]&&'验收补充：'+state.answers[1],state.returnNote&&'返工要求：'+state.returnNote,stage===3&&state.desc&&'提交说明草案：'+state.desc].filter(Boolean).join('\n\n');
  const currentDocument=stage===0&&typeof feedback==='string'&&feedback.trim()&&state.docs[0]?state.docs[0].rendered:'';
  return sessionController().start({workflowId,stage,cwd:dir,requirement:state.source+(extras?'\n\n'+extras:''),rules:cfg.rules[stage]+sessionOverlay,documents,feedback:typeof feedback==='string'?feedback:'',currentDocument,model:{provider:model.slice(0,split),model:model.slice(split+1)},approved:true});
 }
 async function sessionPrepare(dir,input){
  const {workflowId,stage}=input;
  if(typeof stage==='string'){
   const record=await historyOp(dir,'load',{id:workflowId});
   const definition=workflowStage(record.state,stage);
   const entry=record.state.entries[stage];
   const model=entry.model;
   if(typeof model!=='string'||model==='local:template')throw Error('本阶段未配置 DSH 模型。');
   const split=model.indexOf(':');if(split<=0||split===model.length-1)throw Error('模型配置无效。');
   const documents=workflowInputs(record.state,stage);
   return sessionController().prepare({workflowId,stage,definition,cwd:dir,rules:definition.rules+sessionOverlay,documents,artifactDir:entry.artifactDir,model:{provider:model.slice(0,split),model:model.slice(split+1)}});
  }
  if(!Number.isInteger(stage)||stage<0||stage>3)throw Error('阶段无效。');
  const cfg=await projectOp(dir,'open');
  // Creating a session reads the config from disk; a stale in-memory revision
  // from the client must not block it (it only gates edits, not session creation).
  const record=await historyOp(dir,'load',{id:workflowId});
  const state=record.state;
  const model=cfg.stages['stage-'+(stage+1)].model;
  if(model==='local:template')throw Error('本地模式不创建会话，请选择 DSH 模型。');
  const split=model.indexOf(':');if(split<=0)throw Error('模型配置无效。');
  const documents=await priorDocuments(state,stage);
  return sessionController().prepare({workflowId,stage,cwd:dir,rules:cfg.rules[stage]+sessionOverlay,documents,artifactDir:cfg.stages['stage-'+(stage+1)].artifactDir,model:{provider:model.slice(0,split),model:model.slice(split+1)}});
 }
 async function sessionExecute(dir,input){
   const {workflowId,stage}=input;
   if(typeof stage==='string'){
    const record=await historyOp(dir,'load',{id:workflowId});
    const definition=workflowStage(record.state,stage);
     if(definition.capability==='acceptance'||definition.capability==='commit'){
      const prior=record.state.flow.stages.slice(0,record.state.flow.stages.findIndex(item=>item.instanceId===stage)).filter(item=>item.capability==='implementation');
      if(!prior.length||prior.some(item=>!record.state.entries[item.instanceId].changes||record.state.entries[item.instanceId].changes.truncated||!record.state.entries[item.instanceId].changes.files.length))throw Error('实现阶段变更清单缺失或不完整，暂不能快捷执行验收或提交。');
     }
    const documents=requireWorkflowInputs(record.state,stage);
    if(definition.capability==='commit'&&input.confirmed!==true)throw Error('提交前需要明确授权。');
    return sessionController().execute({workflowId,stage,definition,cwd:dir,rules:definition.rules+sessionOverlay,documents,artifactDir:record.state.entries[stage].artifactDir});
  }
  if(!Number.isInteger(stage)||stage<1||stage>3)throw Error('快速执行仅支持第 2-4 阶段。');
  const cfg=await projectOp(dir,'open');
  const record=await historyOp(dir,'load',{id:workflowId});
  const state=record.state;
  const model=cfg.stages['stage-'+(stage+1)].model;
  if(model==='local:template')throw Error('本地模式不支持快速执行，请选择 DSH 模型。');
  const split=model.indexOf(':');if(split<=0)throw Error('模型配置无效。');
  const documents=await priorDocuments(state,stage);
  return sessionController().execute({workflowId,stage,cwd:dir,rules:cfg.rules[stage]+sessionOverlay,documents,artifactDir:cfg.stages['stage-'+(stage+1)].artifactDir});
 }
 async function sessionSend(dir,input){
  const {workflowId,stage,text}=input;
  if(typeof stage!=='string'&&(!Number.isInteger(stage)||stage<0||stage>3))throw Error('阶段无效。');
  if(typeof text!=='string'||!text.trim())throw Error('请输入需求内容。');
  return sessionController().send({workflowId,stage,cwd:dir,text});
 }
 async function sessionModel(dir,input){
  const {workflowId,stage,provider,model}=input;
  if(typeof stage!=='string'&&(!Number.isInteger(stage)||stage<0||stage>3))throw Error('阶段无效。');
  if(typeof provider!=='string'||typeof model!=='string')throw Error('模型配置无效。');
  if(typeof stage==='string'){
   const record=await historyOp(dir,'load',{id:workflowId});workflowStage(record.state,stage);
   if(record.state.entries[stage].model!==provider+':'+model)throw Error('会话模型必须与已保存的阶段配置一致。');
  }
  return sessionController().setModel({workflowId,stage,cwd:dir,provider,model});
 }
  async function sessionOp(op,dir,input){
   if(deleting&&['session/start','session/prepare','session/execute','session/send','session/model'].includes(op))throw Error('工作流正在删除，请稍后重试。');
   const c=sessionController();
   // A stable stage reference is valid only within the owning workflow snapshot.
   if(typeof input.stage==='string'){
    const record=await historyOp(dir,'load',{id:input.workflowId});
    workflowStage(record.state,input.stage);
   }
  if(op==='session/start')return sessionStart(dir,input);
  if(op==='session/state')return c.state({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/wait')return c.wait({workflowId:input.workflowId,stage:input.stage,cwd:dir,afterSeq:input.afterSeq,timeoutMs:input.timeoutMs,maxMessages:input.maxMessages});
  if(op==='session/cancel')return c.cancel({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/attempt')return c.attempt({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/reconcile-quick')return c.reconcileQuick({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/prepare')return sessionPrepare(dir,input);
  if(op==='session/execute')return sessionExecute(dir,input);
  if(op==='session/send')return sessionSend(dir,input);
  if(op==='session/model')return sessionModel(dir,input);
   if(op==='session/latest'){
    const record=typeof input.stage==='string'?await historyOp(dir,'load',{id:input.workflowId}):null;
    return c.latest({workflowId:input.workflowId,stage:input.stage,definition:record?workflowStage(record.state,input.stage):undefined,cwd:dir});
   }
   if(op==='session/changes')return c.changes({workflowId:input.workflowId,stage:input.stage,cwd:dir});
   if(op==='session/capture-result')return captureResult(dir,input);
  if(op==='session/locate')return findAttemptBySession(dir,input.sessionId);
  if(op==='session/transcript')return c.transcript({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  throw Error('未知会话操作。');
 }
 // Connection dispatches exact routes for authenticated owner peers only, before gateway fallback.
 ctx.connection.fetch.register({path:'/api/'+endpoint,methods:['POST'],requestBody:'buffered',async fetch(request){
   let rpcId='invalid-request',result;try{const raw=await request.text();const m=JSON.parse(raw);if(m.type!=='client-request'||m.method!==endpoint||typeof m.rpcId!=='string'||!m.payload)throw Error('无效工作台请求。');rpcId=m.rpcId;const {op,dir,input}=m.payload;if(op==='run')throw Error('阶段任务必须通过可停止的任务入口启动。');if(op==='history/create')throw Error('请使用服务端流程配置创建工作流。');if(op==='start'&&deleting)throw Error('工作流正在删除，请稍后重试。');let value;if(op?.startsWith('session/')){value=await sessionOp(op,dir,input)}else if(op==='history/delete'){if(deleting)throw Error('工作流正在删除，请稍后重试。');deleting=true;try{if(manager.invoke('active',dir).state!=='none')throw Error('项目有运行中的任务，请等待任务结束后再删除。');const target=await deletionStages(dir,input.id),stages=target.stages,bound=[];for(const s of stages){let a=null;try{a=await stageAttemptOp(dir,'load',{workflowId:input.id,stage:s})}catch(e){if(e?.code!=='ATTEMPT_NOT_FOUND')throw e;}if(a?.quick&&['reserved','sent'].includes(a.quick.state))throw Error('存在未确认的快捷请求，请先核对后再删除工作流。');if(a?.sessionId)bound.push(a.sessionId);}// Check unresolved quick requests before destructive actions.
  // archiveSession(stopActivity:true) stops each session's work as part of archiving.
  const failed=await archiveSessions(bound);if(failed.length)throw Error('部分会话归档失败，工作流记录已保留，请核对后重试：'+failed.map(item=>item.id+'（'+item.message+'）').join('；'));value=await historyOp(dir,'delete',{...input,expectedRevision:target.revision});const cleanup=[];for(const stage of stages){try{await stageAttemptOp(dir,'delete',{workflowId:input.id,stage})}catch(e){if(e?.code!=='ATTEMPT_NOT_FOUND')cleanup.push({stage,message:e.message||'清理失败'})}}if(cleanup.length)value.attemptCleanupFailed=cleanup}finally{deleting=false}}else value=['start','active','status','cancel'].includes(op)?manager.invoke(op,dir,input):op==='artifact'?await projectOp(dir,'artifact',input):op==='project/inspect-configured'?await inspectDynamicProject(dir):op==='project/initialize-configured'?await initializeDynamicProject(dir):op==='artifact/create-configured'?await createConfiguredArtifact(dir,input):op==='implementation/save-changes'?await saveImplementationChanges(dir,input):op==='plan/inspect'?await inspectProjectPlan(dir,input):op==='plan/select'?await selectProjectPlan(dir,input):op==='plan/import'?await importProjectPlan(dir,input):op==='flow/list'?await listWorkflowConfigs():op==='stage/list'?await listWorkflowStages():op==='history/create-configured'?await createConfiguredWorkflow(dir,input):op==='history/save'?await saveWorkflow(dir,input):op?.startsWith('history/')?await historyOp(dir,op.slice(8),input):await executeProject(projectOp,ctx.llm,dir,op,input);result={ok:true,value}}catch(e){result={ok:false,error:{code:'dev-workbench/failed',message:e.message||'项目操作失败。',details:{}}}}return Response.json({type:'server-response',rpcId,result},{headers:{'Cache-Control':'no-store'}})
 }});
}
