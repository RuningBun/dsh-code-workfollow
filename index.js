import { projectOp } from './project-store.js';
import { executeProject } from './bridge.js';
import { createTaskManager } from './task-manager.js';
import { historyOp } from './history-store.js';
export const inject=['connection','llm'];
export const endpoint='localDevWorkbench/project';
export function apply(ctx){
 const manager=createTaskManager(projectOp,ctx.llm);
 ctx.effect(()=>()=>manager.dispose());
 // Connection dispatches exact routes for authenticated owner peers only, before gateway fallback.
 ctx.connection.fetch.register({path:'/api/'+endpoint,methods:['POST'],requestBody:'buffered',async fetch(request){
  let rpcId='invalid-request',result;try{const raw=await request.text();if(Buffer.byteLength(raw)>2*1024*1024)throw Error('请求过大。');const m=JSON.parse(raw);if(m.type!=='client-request'||m.method!==endpoint||typeof m.rpcId!=='string'||!m.payload)throw Error('无效工作台请求。');rpcId=m.rpcId;const {op,dir,input}=m.payload;if(op==='run')throw Error('阶段任务必须通过可停止的任务入口启动。');result={ok:true,value:['start','active','status','cancel'].includes(op)?manager.invoke(op,dir,input):op?.startsWith('history/')?await historyOp(dir,op.slice(8),input):await executeProject(projectOp,ctx.llm,dir,op,input)}}catch(e){result={ok:false,error:{code:'dev-workbench/failed',message:e.message||'项目操作失败。'}}}return Response.json({type:'server-response',rpcId,result},{headers:{'Cache-Control':'no-store'}})
 }});
}
