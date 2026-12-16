import { readFile } from 'node:fs/promises';
import { projectOp, inspectDynamicProject } from './project-store.js';
import { historyOp } from './history-store.js';
import { findAttemptBySession } from './stage-attempt-store.js';
import { workflowStage, workflowInputs, requireWorkflowInputs } from '../shared/workflow-state.js';
import { effectiveStageSettings } from '../shared/stage-settings.js';
import { syncArchivedPlanDocuments } from './plan-document-sync.js';

/** Session RPC operations for dynamic and legacy workflows. */
export function createSessionOperations({ sessionController, sessionOverlay, effectiveSettings, captureResult, isDeleting }) {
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
    const record=await syncArchivedPlanDocuments(dir,await historyOp(dir,'load',{id:workflowId}));
    const definition=workflowStage(record.state,stage);
    const documents=requireWorkflowInputs(record.state,stage);
    if(definition.capability==='commit'&&input.confirmed!==true)throw Error('提交前需要明确授权。');
    const settings=await effectiveSettings(dir,record,stage);
    return sessionController().execute({workflowId,stage,definition,cwd:dir,rules:definition.rules+sessionOverlay,documents,artifactDir:settings.artifactDir});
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
   if((await effectiveSettings(dir,record,stage)).model!==provider+':'+model)throw Error('会话模型必须与已保存的阶段配置一致。');
  }
  return sessionController().setModel({workflowId,stage,cwd:dir,provider,model});
 }
  async function sessionOp(op,dir,input){
   if(isDeleting()&&['session/start','session/prepare','session/execute','session/send','session/model'].includes(op))throw Error('工作流正在删除，请稍后重试。');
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

 return { sessionOp };
}
