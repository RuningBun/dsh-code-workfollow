import { inspectDynamicProject } from './project-store.js';
import { historyOp } from './history-store.js';
import { findAttemptBySession } from './stage-attempt-store.js';
import { workflowStage, workflowInputs, requireWorkflowInputs } from '../shared/workflow-state.js';
import { effectiveStageSettings } from '../shared/stage-settings.js';
import { syncArchivedPlanDocuments } from './plan-document-sync.js';

/** Session RPC operations for configured workflows. */
export function createSessionOperations({ sessionController, sessionOverlay, effectiveSettings, captureResult, isDeleting }) {
 async function sessionPrepare(dir,input){
  const {workflowId,stage}=input;
   const record=await syncArchivedPlanDocuments(dir,await historyOp(dir,'load',{id:workflowId}));
   const definition=workflowStage(record.state,stage);
   const project=await inspectDynamicProject(dir);
   const settings=effectiveStageSettings(record.state.entries[stage],definition.stageId,project.stageDefaults);
   const model=settings.model;
   if(typeof model!=='string'||model==='local:template')throw Error('本阶段未配置 DSH 模型。');
   const split=model.indexOf(':');if(split<=0||split===model.length-1)throw Error('模型配置无效。');
   const documents=workflowInputs(record.state,stage);
   const currentDocument=record.state.entries[stage]?.document;
   const documentPath=definition.capability==='plan'&&typeof currentDocument?.path==='string'?currentDocument.path:null;
   return sessionController().prepare({workflowId,stage,definition,cwd:dir,rules:definition.rules+sessionOverlay,documents,artifactDir:settings.artifactDir,documentPath,model:{provider:model.slice(0,split),model:model.slice(split+1)}});
 }
 async function sessionExecute(dir,input){
   const {workflowId,stage}=input;
    const record=await syncArchivedPlanDocuments(dir,await historyOp(dir,'load',{id:workflowId}));
    const definition=workflowStage(record.state,stage);
    const documents=requireWorkflowInputs(record.state,stage);
    if(definition.capability==='commit'&&input.confirmed!==true)throw Error('提交前需要明确授权。');
    const settings=await effectiveSettings(dir,record,stage);
    return sessionController().execute({workflowId,stage,definition,cwd:dir,rules:definition.rules+sessionOverlay,documents,artifactDir:settings.artifactDir});
 }
 async function sessionSend(dir,input){
  const {workflowId,stage,text}=input;
  if(typeof text!=='string'||!text.trim())throw Error('请输入需求内容。');
  return sessionController().send({workflowId,stage,cwd:dir,text});
 }
 async function sessionModel(dir,input){
  const {workflowId,stage,provider,model}=input;
  if(typeof provider!=='string'||typeof model!=='string')throw Error('模型配置无效。');
   const record=await historyOp(dir,'load',{id:workflowId});workflowStage(record.state,stage);
   if((await effectiveSettings(dir,record,stage)).model!==provider+':'+model)throw Error('会话模型必须与已保存的阶段配置一致。');
  return sessionController().setModel({workflowId,stage,cwd:dir,provider,model});
 }
  async function sessionOp(op,dir,input){
   if(isDeleting()&&['session/prepare','session/execute','session/send','session/model'].includes(op))throw Error('工作流正在删除，请稍后重试。');
   const c=sessionController();
   // A stable stage reference is valid only within the owning workflow snapshot.
   if(op!=='session/locate'){
    const record=await historyOp(dir,'load',{id:input.workflowId});
    workflowStage(record.state,input.stage);
   }
  if(op==='session/state')return c.state({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/attempt')return c.attempt({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/prepare')return sessionPrepare(dir,input);
  if(op==='session/execute')return sessionExecute(dir,input);
  if(op==='session/send')return sessionSend(dir,input);
  if(op==='session/model')return sessionModel(dir,input);
   if(op==='session/latest'){
    const record=await historyOp(dir,'load',{id:input.workflowId});
    return c.latest({workflowId:input.workflowId,stage:input.stage,definition:workflowStage(record.state,input.stage),cwd:dir});
   }
   if(op==='session/changes')return c.changes({workflowId:input.workflowId,stage:input.stage,cwd:dir});
   if(op==='session/capture-result')return captureResult(dir,input);
  if(op==='session/locate')return findAttemptBySession(dir,input.sessionId);
  throw Error('未知会话操作。');
 }

 return { sessionOp };
}
