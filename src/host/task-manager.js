import path from 'node:path';
import {createHash} from 'node:crypto';
import {executeProject} from './bridge.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[4][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TTL=24*60*60*1000, MAX=200;
const activeState=s=>s==='running'||s==='cancelling';
function projectKey(dir){if(typeof dir!=='string'||!path.isAbsolute(dir)||dir.length>2048)throw Error('项目路径无效。');const p=path.resolve(dir);return process.platform==='win32'?p.toLowerCase():p}
export function createTaskManager(store,llm){
 const tasks=new Map(),projects=new Map();let disposed=false;
 function clean(){const now=Date.now();for(const [id,t] of tasks)if(!activeState(t.state)&&now-t.updatedAt>TTL)tasks.delete(id)}
 function valid(input){if(!input||typeof input.taskId!=='string'||!UUID.test(input.taskId))throw Error('任务标识无效。');return input.taskId}
 function view(t){return {taskId:t.taskId,state:t.state,dir:t.dir,stage:t.stage,workflowId:t.workflowId,startedAt:t.startedAt,updatedAt:t.updatedAt,phase:t.phase,outputChars:t.outputChars,preview:t.preview,...(t.value!==undefined?{value:t.value}:{}),...(t.error?{error:t.error}:{})}}
 function entry(dir,input){const id=valid(input),t=tasks.get(id);if(t&&t.key!==projectKey(dir))throw Error('任务与当前项目不匹配。');return t}
 function start(dir,input){
  if(disposed)throw Error('工作台服务正在关闭。');const id=valid(input),key=projectKey(dir);
  if(!Number.isInteger(input.stage)||input.stage<0||input.stage>3||typeof input.title!=='string'||input.title.length>160||typeof input.content!=='string'||!input.content.trim()||typeof input.revision!=='string'||typeof input.allowModel!=='string'||(input.implementationEvidence!==undefined&&typeof input.implementationEvidence!=='string'))throw Error('阶段任务参数无效。');
  const fingerprint=createHash('sha256').update(JSON.stringify({key,input})).digest('hex'),existing=tasks.get(id);
  if(existing){if(existing.fingerprint!==fingerprint)throw Error('任务标识已用于不同请求。');return view(existing)}
  if(projects.has(key))throw Error('该项目已有运行中的阶段任务。');if(tasks.size>=MAX)throw Error('任务记录已满，请稍后重试。');
  const controller=new AbortController(),now=Date.now(),t={taskId:id,key,dir,stage:input.stage,workflowId:typeof input.workflowId==='string'?input.workflowId:null,startedAt:now,updatedAt:now,state:'running',phase:'preparing',outputChars:0,preview:'',fingerprint,controller,committing:false};tasks.set(id,t);projects.set(key,id);
  const control={signal:controller.signal,progress(phase){if(t.state!=='running'||controller.signal.aborted)return;t.phase=phase;t.updatedAt=Date.now()},modelDelta(text){if(t.state!=='running'||controller.signal.aborted)return;t.phase='streaming';t.outputChars+=text.length;t.preview=(t.preview+text).slice(-4096);t.updatedAt=Date.now()},beginCommit(){controller.signal.throwIfAborted();t.committing=true;t.updatedAt=Date.now()}};
  Promise.resolve().then(()=>executeProject(store,llm,dir,'run',input,control)).then(value=>{t.value=value;t.state='completed';t.updatedAt=Date.now();if(projects.get(key)===id)projects.delete(key)}).catch(error=>{if(controller.signal.aborted&&!t.committing){t.state='cancelled'}else{t.state='failed';t.error=error?.message||'阶段任务失败。'}t.updatedAt=Date.now();if(projects.get(key)===id)projects.delete(key)});
  return view(t);
 }
 function cancel(t){if(activeState(t.state)){if(!t.committing){t.state='cancelling';t.updatedAt=Date.now();t.controller.abort()}else t.updatedAt=Date.now()}return view(t)}
 return {
  invoke(op,dir,input={}){clean();if(op==='active'){const key=projectKey(dir),t=tasks.get(projects.get(key));return t?view(t):{state:'none'}}if(op==='start')return start(dir,input);if(op==='status'||op==='cancel'){const t=entry(dir,input);if(!t)return {taskId:input.taskId,state:'unknown'};return op==='cancel'?cancel(t):view(t)}throw Error('无效任务操作。')},
  dispose(){disposed=true;for(const t of tasks.values())if(activeState(t.state)&&!t.committing){t.state='cancelling';t.controller.abort()}}
 };
}
