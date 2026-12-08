import { projectOp } from './src/host/project-store.js';
import { executeProject } from './src/host/bridge.js';
import { createTaskManager } from './src/host/task-manager.js';
import { historyOp } from './src/host/history-store.js';
import { stageAttemptOp, findAttemptBySession } from './src/host/stage-attempt-store.js';
import { createStageSessionController } from './src/host/stage-session-controller.js';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
const sessionOverlay='\n\n【真实 DSH 会话执行模式】以下会话约束优先于文档模式中“仅生成文档”的限制。\n'+readFileSync(new URL('./docs/stages/session-execution.md',import.meta.url),'utf8');
export const inject=['connection','llm'];
export const endpoint='localDevWorkbench/project';
export function apply(ctx){
 const manager=createTaskManager(projectOp,ctx.llm);
 let deleting=false;
 ctx.effect(()=>()=>manager.dispose());
 // Archive (delete) the sessions a workflow bound. Individual failures are
 // collected instead of aborting, so the workflow record is still removed.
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
  if(!Number.isInteger(stage)||stage<0||stage>3)throw Error('阶段无效。');
  if(typeof text!=='string'||!text.trim())throw Error('请输入需求内容。');
  return sessionController().send({workflowId,stage,cwd:dir,text});
 }
 async function sessionModel(dir,input){
  const {workflowId,stage,provider,model}=input;
  if(!Number.isInteger(stage)||stage<0||stage>3)throw Error('阶段无效。');
  return sessionController().setModel({workflowId,stage,cwd:dir,provider,model});
 }
 async function sessionOp(op,dir,input){
  const c=sessionController();
  if(op==='session/start')return sessionStart(dir,input);
  if(op==='session/state')return c.state({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/wait')return c.wait({workflowId:input.workflowId,stage:input.stage,cwd:dir,afterSeq:input.afterSeq,timeoutMs:input.timeoutMs,maxMessages:input.maxMessages});
  if(op==='session/cancel')return c.cancel({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/attempt')return c.attempt({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/prepare')return sessionPrepare(dir,input);
  if(op==='session/execute')return sessionExecute(dir,input);
  if(op==='session/send')return sessionSend(dir,input);
  if(op==='session/model')return sessionModel(dir,input);
  if(op==='session/latest')return c.latest({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/changes')return c.changes({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/locate')return findAttemptBySession(dir,input.sessionId);
  if(op==='session/transcript')return c.transcript({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  throw Error('未知会话操作。');
 }
 // Connection dispatches exact routes for authenticated owner peers only, before gateway fallback.
 ctx.connection.fetch.register({path:'/api/'+endpoint,methods:['POST'],requestBody:'buffered',async fetch(request){
  let rpcId='invalid-request',result;try{const raw=await request.text();const m=JSON.parse(raw);if(m.type!=='client-request'||m.method!==endpoint||typeof m.rpcId!=='string'||!m.payload)throw Error('无效工作台请求。');rpcId=m.rpcId;const {op,dir,input}=m.payload;if(op==='run')throw Error('阶段任务必须通过可停止的任务入口启动。');if(op==='start'&&deleting)throw Error('工作流正在删除，请稍后重试。');let value;if(op?.startsWith('session/')){value=await sessionOp(op,dir,input)}else if(op==='history/delete'){if(deleting)throw Error('工作流正在删除，请稍后重试。');if(manager.invoke('active',dir).state!=='none')throw Error('项目有运行中的任务，请等待任务结束后再删除。');const bound=[];for(let s=0;s<4;s++){let a=null;try{a=await stageAttemptOp(dir,'load',{workflowId:input.id,stage:s})}catch(e){if(e?.code!=='ATTEMPT_NOT_FOUND')throw e;}if(a?.sessionId)bound.push(a.sessionId);}// Deleting is an explicit user intent and must not be blocked by session state.
  // archiveSession(stopActivity:true) stops each session's work as part of archiving.
  deleting=true;try{const failed=await archiveSessions(bound);value={...(await historyOp(dir,'delete',input)),...(failed.length?{sessionArchiveFailed:failed}:{})};const cleanup=[];for(let stage=0;stage<4;stage++){try{await stageAttemptOp(dir,'delete',{workflowId:input.id,stage})}catch(e){if(e?.code!=='ATTEMPT_NOT_FOUND')cleanup.push({stage,message:e.message||'清理失败'})}}if(cleanup.length)value.attemptCleanupFailed=cleanup}finally{deleting=false}}else value=['start','active','status','cancel'].includes(op)?manager.invoke(op,dir,input):op==='artifact'?await projectOp(dir,'artifact',input):op?.startsWith('history/')?await historyOp(dir,op.slice(8),input):await executeProject(projectOp,ctx.llm,dir,op,input);result={ok:true,value}}catch(e){result={ok:false,error:{code:'dev-workbench/failed',message:e.message||'项目操作失败。',details:{}}}}return Response.json({type:'server-response',rpcId,result},{headers:{'Cache-Control':'no-store'}})
 }});
}
