import { projectOp } from './src/host/project-store.js';
import { executeProject } from './src/host/bridge.js';
import { createTaskManager } from './src/host/task-manager.js';
import { historyOp } from './src/host/history-store.js';
import { stageAttemptOp, findAttemptBySession } from './src/host/stage-attempt-store.js';
import { createStageSessionController } from './src/host/stage-session-controller.js';
import {readFileSync} from 'node:fs';
const sessionOverlay='\n\n【真实 DSH 会话执行模式】以下会话约束优先于文档模式中“仅生成文档”的限制。\n'+readFileSync(new URL('./docs/stages/session-execution.md',import.meta.url),'utf8');
export const inject=['connection','llm'];
export const endpoint='localDevWorkbench/project';
export function apply(ctx){
 const manager=createTaskManager(projectOp,ctx.llm);
 let deleting=false;
 ctx.effect(()=>()=>manager.dispose());
 function sessionController(){
  const sc=ctx.get('sessionController'),agents=ctx.get('agents');
  if(!sc||!agents)throw Error('当前 DSH 未提供会话服务，无法启动独立会话。');
  return createStageSessionController({sessionController:sc,agents,attemptOp:stageAttemptOp,defaultModel:ctx.get('agentDefaultModel'),workspaceRegistry:ctx.get('workspaceRegistry')});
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
  const documents=[];
  for(let i=0;i<stage;i++){
   if(state.status[i]!=='approved'||!state.docs[i])throw Error('第 '+(i+1)+' 阶段尚未批准，不能进入后续会话。');
   documents.push({approved:true,content:state.docs[i].rendered});
  }
  const extras=[state.answers?.[0]&&'范围补充：'+state.answers[0],state.answers?.[1]&&'验收补充：'+state.answers[1],state.returnNote&&'返工要求：'+state.returnNote,stage===3&&state.desc&&'提交说明草案：'+state.desc].filter(Boolean).join('\n\n');
  const currentDocument=stage===0&&typeof feedback==='string'&&feedback.trim()&&state.docs[0]?state.docs[0].rendered:'';
  return sessionController().start({workflowId,stage,cwd:dir,requirement:state.source+(extras?'\n\n'+extras:''),rules:cfg.rules[stage]+sessionOverlay,documents,feedback:typeof feedback==='string'?feedback:'',currentDocument,model:{provider:model.slice(0,split),model:model.slice(split+1)},approved:true});
 }
 async function sessionPrepare(dir,input){
  const {workflowId,stage,configRevision}=input;
  if(!Number.isInteger(stage)||stage<0||stage>3)throw Error('阶段无效。');
  const cfg=await projectOp(dir,'open');
  if(configRevision!==undefined&&cfg.revision!==configRevision)throw Error('项目配置已更改，请重新核对。');
  const record=await historyOp(dir,'load',{id:workflowId});
  const state=record.state;
  const model=cfg.stages['stage-'+(stage+1)].model;
  if(model==='local:template')throw Error('本地模式不创建会话，请选择 DSH 模型。');
  const split=model.indexOf(':');if(split<=0)throw Error('模型配置无效。');
  const documents=[];
  for(let i=0;i<stage;i++){
   if(state.status[i]!=='approved'||!state.docs[i])throw Error('第 '+(i+1)+' 阶段尚未批准，不能进入后续阶段。');
   documents.push({approved:true,content:state.docs[i].rendered});
  }
  return sessionController().prepare({workflowId,stage,cwd:dir,rules:cfg.rules[stage]+sessionOverlay,documents,model:{provider:model.slice(0,split),model:model.slice(split+1)}});
 }
 async function sessionOp(op,dir,input){
  const c=sessionController();
  if(op==='session/start')return sessionStart(dir,input);
  if(op==='session/state')return c.state({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/wait')return c.wait({workflowId:input.workflowId,stage:input.stage,cwd:dir,afterSeq:input.afterSeq,timeoutMs:input.timeoutMs,maxMessages:input.maxMessages});
  if(op==='session/cancel')return c.cancel({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/attempt')return c.attempt({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/prepare')return sessionPrepare(dir,input);
  if(op==='session/latest')return c.latest({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  if(op==='session/locate')return findAttemptBySession(dir,input.sessionId);
  if(op==='session/transcript')return c.transcript({workflowId:input.workflowId,stage:input.stage,cwd:dir});
  throw Error('未知会话操作。');
 }
 // Connection dispatches exact routes for authenticated owner peers only, before gateway fallback.
 ctx.connection.fetch.register({path:'/api/'+endpoint,methods:['POST'],requestBody:'buffered',async fetch(request){
  let rpcId='invalid-request',result;try{const raw=await request.text();const m=JSON.parse(raw);if(m.type!=='client-request'||m.method!==endpoint||typeof m.rpcId!=='string'||!m.payload)throw Error('无效工作台请求。');rpcId=m.rpcId;const {op,dir,input}=m.payload;if(op==='run')throw Error('阶段任务必须通过可停止的任务入口启动。');if(op==='start'&&deleting)throw Error('工作流正在删除，请稍后重试。');let value;if(op?.startsWith('session/')){value=await sessionOp(op,dir,input)}else if(op==='history/delete'){if(deleting)throw Error('工作流正在删除，请稍后重试。');if(manager.invoke('active',dir).state!=='none')throw Error('项目有运行中的任务，请等待任务结束后再删除。');for(let s=0;s<4;s++){let a=null;try{a=await stageAttemptOp(dir,'load',{workflowId:input.id,stage:s})}catch(e){if(e?.code!=='ATTEMPT_NOT_FOUND')throw e;}if(a&&(a.status==='intent'||a.status==='started'))throw Error('该工作流有进行中的 DSH 会话，请先停止或核对后再删除。');}deleting=true;try{value=await historyOp(dir,'delete',input)}finally{deleting=false}}else value=['start','active','status','cancel'].includes(op)?manager.invoke(op,dir,input):op?.startsWith('history/')?await historyOp(dir,op.slice(8),input):await executeProject(projectOp,ctx.llm,dir,op,input);result={ok:true,value}}catch(e){result={ok:false,error:{code:'dev-workbench/failed',message:e.message||'项目操作失败。',details:{}}}}return Response.json({type:'server-response',rpcId,result},{headers:{'Cache-Control':'no-store'}})
 }});
}
