import { createDynamicArtifact, inspectDynamicProject } from './project-store.js';
import { historyOp } from './history-store.js';
import { createWorkflowState, workflowStage } from '../shared/workflow-state.js';
import { effectiveStageSettings } from '../shared/stage-settings.js';
import { loadWorkflowRules, loadCustomWorkflowRules } from './workflow-config.js';
import { snapshotArtifact } from '../../artifact-review.js';
import { syncArchivedPlanDocuments } from './plan-document-sync.js';

/** Workflow result capture and plan operations, sharing a per-host capture gate. */
export function createWorkflowOperations({ sessionController, isDeleting }) {
 const captures = new Set();
 // Create a new-format workflow from server-owned configuration and rule text.
 async function createConfiguredWorkflow(dir,input){
   const flow=input.flowId==='custom'?await loadCustomWorkflowRules(input.stageIds):await loadWorkflowRules(input.flowId);
  return historyOp(dir,'create',{name:input.name,state:createWorkflowState(flow)});
 }
 // Resolve workflow overrides against the latest project-level defaults on disk.
 async function effectiveSettings(dir,record,stageId){
  const stage=workflowStage(record.state,stageId);
  const project=await inspectDynamicProject(dir);
  return effectiveStageSettings(record.state.entries[stageId],stage.stageId,project.stageDefaults);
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
  if(stage.capability==='implementation')return {path:null};
  return createDynamicArtifact(dir,(await effectiveSettings(dir,record,input.stage)).artifactDir,record.name+' · '+stage.name,latest.text);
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
  if(isDeleting()||typeof dir!=='string'||typeof input?.workflowId!=='string'||typeof input.stage!=='string')throw Error('导入参数无效或工作流正在删除。');
  const key=JSON.stringify([dir,input.workflowId,input.stage]);
  if(captures.has(key))throw Error('本阶段正在处理结果，请稍后重试。');
  captures.add(key);
  try{
  const record=await historyOp(dir,'load',{id:input.workflowId});
  if(record.revision!==input.revision||workflowStage(record.state,input.stage).capability!=='plan')throw Error('工作流已变化或当前阶段不是方案分析。');
  if(typeof input.text!=='string'||!input.text.trim()||input.text.includes('\0')||Buffer.byteLength(input.text)>524288)throw Error('方案为空、包含空字符或超过 512 KiB。');
  const entry=record.state.entries[input.stage];
  if(entry.document)throw Error('本阶段已有结果，未覆盖。');
  const artifact=await createDynamicArtifact(dir,(await effectiveSettings(dir,record,input.stage)).artifactDir,record.name+' · 方案',input.text);
  const state={...record.state,entries:{...record.state.entries,[input.stage]:{...entry,status:'review',document:{path:artifact.path,rendered:input.text,manualImport:true}}}};
  try{return await historyOp(dir,'save',{id:input.workflowId,revision:record.revision,state})}
  catch(error){throw Error('方案保存未完成，请核对工作流'+(artifact.path?'及已创建文件：'+artifact.path:'')+'。原因：'+(error.message||'未知错误'))}
  }finally{captures.delete(key)}
 }
 /** 捕获已完成的最新正文及实现变更；同一 Host 内拒绝并发捕获。 */
 async function captureResult(dir,input){
  if(isDeleting())throw Error('工作流正在删除，请稍后重试。');
  if(typeof dir!=='string'||typeof input?.workflowId!=='string'||typeof input.stage!=='string'||!Number.isSafeInteger(input.revision))throw Error('捕获参数无效。');
  const key=JSON.stringify([dir,input.workflowId,input.stage]);
  if(captures.has(key))throw Error('本阶段正在捕获结果，请稍后重试。');
  captures.add(key);
  try{
   const record=await historyOp(dir,'load',{id:input.workflowId}),stage=workflowStage(record.state,input.stage),entry=record.state.entries[input.stage];
   if(record.revision!==input.revision)throw Error('工作流已更改，请重新读取。');
   if(entry.document?.manualImport===true)return {status:'already-captured',record};
   if(entry.document){
    const synced=await syncArchivedPlanDocuments(dir,record);
    if(synced.revision!==record.revision)return {status:'refreshed-from-file',record:synced};
    return {status:'already-captured',record};
   }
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
   const rechecked=await historyOp(dir,'load',{id:input.workflowId});
   if(rechecked.revision!==record.revision)throw Error('工作流已更改，请重新读取。');
   const artifact=stage.capability==='implementation'?{path:null}:await createDynamicArtifact(dir,(await effectiveSettings(dir,record,input.stage)).artifactDir,record.name+' · '+stage.name,latest.text);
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
  const record=await syncArchivedPlanDocuments(dir,await historyOp(dir,'load',{id:input.id}));
  if(record.revision!==input.revision)throw Error('工作流已在其他位置更新，请重新加载。');
  for(const stage of record.state.flow.stages){
   if(JSON.stringify(record.state.entries[stage.instanceId].changes)!==JSON.stringify(input.state?.entries?.[stage.instanceId]?.changes))throw Error('变更清单只能由宿主采集保存。');
  }
  return historyOp(dir,'save',input);
 }

 return { createConfiguredWorkflow, effectiveSettings, createConfiguredArtifact, inspectProjectPlan, selectProjectPlan, importProjectPlan, captureResult, saveImplementationChanges, saveWorkflow };
}
