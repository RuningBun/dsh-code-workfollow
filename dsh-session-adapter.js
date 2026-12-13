// Experimental dependency-injected DSH adapter. Not mounted or an authorization boundary.
import path from 'node:path';
const ID=/^workbench-session-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID_NAME='SESSION_QUERY_SESSION_NOT_FOUND';
function validId(id){if(typeof id!=='string'||!ID.test(id))throw Error('无效的阶段会话身份。')}
function required(value,label,max){if(typeof value!=='string'||!value.trim()||value.length>max||value.includes('\0'))throw Error(label+'无效。');return value}
function inspectSnapshot(id,result){
 if(!result||typeof result!=='object'||!result.session||!Array.isArray(result.events)||!Number.isSafeInteger(result.inheritedEventCount))throw Error('会话快照无效。');
 const h=result.session;if(h.id!==id||typeof h.cwd!=='string'||!path.isAbsolute(h.cwd)||typeof h.isSeeded!=='boolean')throw Error('会话头信息无效。');
 let preset=h.agentPreset??null;
 for(const e of result.events){if(!e||typeof e!=='object'||typeof e.type!=='string')throw Error('会话事件无效。');if(e.type==='agent-preset/selected'){const selected=e.data?.agentPreset;if(typeof selected!=='string'||!selected)throw Error('会话预设事件无效。');preset=selected}}
 return {available:true,id:h.id,cwd:h.cwd,origin:h.origin??null,seeded:h.isSeeded||result.inheritedEventCount!==0||h.parentSession!==undefined,preset,eventsValid:true,started:result.events.some(e=>e.type==='turn/start')};
}
/**
 * Own only newly created AgentHandles; observe never resumes an Agent.
 * Caller must separately enforce stage policy and provide a trusted preset.
 */
export function createDshSessionAdapter(ctx){
 if(!ctx?.agents||!ctx?.sessionQuery||!ctx?.sessionPersistence||!ctx?.agentPresets)throw Error('DSH 会话服务未就绪。');
 const handles=new Map(),pending=new Map();let closing=false,closed;
 async function observe(id){
  validId(id);let snapshot;try{snapshot=await ctx.sessionQuery.readSession(id)}catch(e){if(e?.code===ID_NAME)return null;throw e}
  return inspectSnapshot(id,snapshot);
 }
 async function createExact({sessionId,cwd,model,preset,signal}={}){
  if(closing)throw Error('会话适配器正在关闭。');validId(sessionId);required(cwd,'工作目录',2048);if(!path.isAbsolute(cwd)||cwd.includes('\0')||cwd.split(/[\\/]/).includes('..'))throw Error('工作目录须是绝对路径。');required(preset,'预设',128);if(!/^[-a-z0-9]+$/.test(preset))throw Error('预设标识无效。');required(model?.provider,'模型供应商',256);required(model?.model,'模型',256);
  if(signal?.aborted)signal.throwIfAborted();if(handles.has(sessionId)||pending.has(sessionId))throw Error('该阶段会话已由此适配器创建或正在创建。');
  const work=(async()=>{let handle;try{handle=await ctx.agents.create({sessionId,meta:{cwd,agentPreset:preset},agentOptions:{provider:model.provider,model:model.model},...(signal===undefined?{}:{signal}),setup:async agentCtx=>{await ctx.agentPresets.mount(agentCtx,preset)}});
    if(!handle||typeof handle.dispose!=='function'||handle.agent?.id!==sessionId){if(handle&&typeof handle.dispose==='function')await handle.dispose();throw Error('创建返回的会话身份不匹配。')}
    if(closing||signal?.aborted){await handle.dispose();signal?.throwIfAborted();throw Error('会话适配器正在关闭。')}
    handles.set(sessionId,handle);return {sessionId};
  }finally{pending.delete(sessionId)}})();pending.set(sessionId,work);return work;
 }
 async function flush(id){validId(id);if(closing)throw Error('会话适配器正在关闭。');await ctx.sessionPersistence.flush()}
 function close(){if(closed)return closed;closing=true;closed=(async()=>{await Promise.allSettled([...pending.values()]);const owned=[...handles.values()];handles.clear();const results=await Promise.allSettled(owned.map(h=>h.dispose()));const failed=results.filter(r=>r.status==='rejected').map(r=>r.reason);if(failed.length)throw new AggregateError(failed,'阶段会话清理失败。')})();return closed}
 return {observe,createExact,flush,close};
}
