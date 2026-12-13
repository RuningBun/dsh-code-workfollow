// Pure, fail-closed decisions. This module does not install a guard or sandbox.
// The caller MUST supply independently verified synchronous tool-identity and
// filesystem enforcement checks. Never construct them from model arguments.
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const str=x=>typeof x==='string'&&x.length>0&&!x.includes('\0');
const bounded=x=>Number.isSafeInteger(x)&&x>0;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const fields=(o,required,optional=[])=>obj(o)&&required.every(k=>own(o,k))&&Object.keys(o).every(k=>[...required,...optional].includes(k));
const validQuestion=a=>fields(a,['questions'])&&Array.isArray(a.questions)&&a.questions.length>0&&a.questions.length<=20&&a.questions.every(q=>fields(q,['id','question'],['header','multi_select','options'])&&str(q.id)&&str(q.question)&&(!own(q,'header')||typeof q.header==='string')&&(!own(q,'multi_select')||typeof q.multi_select==='boolean')&&(!own(q,'options')||Array.isArray(q.options)&&q.options.length<=20&&q.options.every(o=>fields(o,['label'],['description'])&&str(o.label)&&(!own(o,'description')||typeof o.description==='string'))));
const valid={
 read:a=>fields(a,['file_path'],['offset','limit'])&&str(a.file_path)&&(!own(a,'offset')||bounded(a.offset))&&(!own(a,'limit')||bounded(a.limit)),
 glob:a=>fields(a,['pattern'],['path'])&&str(a.pattern)&&(!own(a,'path')||str(a.path)),
 grep:a=>fields(a,['pattern'],['path','include'])&&typeof a.pattern==='string'&&(!own(a,'path')||str(a.path))&&(!own(a,'include')||str(a.include)),
 write:a=>fields(a,['file_path','content'])&&str(a.file_path)&&typeof a.content==='string',
 edit:a=>fields(a,['file_path','old_string','new_string'],['replace_all'])&&str(a.file_path)&&str(a.old_string)&&typeof a.new_string==='string'&&(!own(a,'replace_all')||typeof a.replace_all==='boolean'),
 ask_user_question:validQuestion,
};
const READ=new Set(['read','glob','grep']),WRITE=new Set(['write','edit']);
/**
 * Tool decision: undefined permits further DSH checks, never grants access.
 * stage is 0..3. state is {phase:'running', sessionId, enforcement}.
 * enforcement.verifyTool(execution) must verify the exact trusted registered
 * implementation, not merely its name. enforcement.authorizePath(path, access,
 * execution) must attest real enforced confinement for this exact operation,
 * including symlinks, protected paths and race handling. Both must return true
 * synchronously; throws, promises and all other values fail closed.
 */
export function policy(execution,stage,state){
 if(!Number.isInteger(stage)||stage<0||stage>3||!obj(state)||state.phase!=='running'||!str(state.sessionId))return '阶段未处于可执行状态。';
 if(!obj(execution)||execution.agent?.id!==state.sessionId||typeof execution.name!=='string')return '会话身份不匹配。';
 const name=execution.name,a=execution.arguments;if(!own(valid,name))return '该工具不在阶段允许列表中。';
 if(WRITE.has(name)&&stage!==1)return '此阶段不允许修改文件。';
 if(!valid[name](a))return '工具参数不符合阶段安全规则。';
 const e=state.enforcement;if(!obj(e)||typeof e.verifyTool!=='function')return '缺少可信工具身份校验。';
 try{if(e.verifyTool(execution)!==true)return '工具身份未验证。';}catch{return '工具身份校验失败。'}
 if(READ.has(name)||WRITE.has(name)){
  if(typeof e.authorizePath!=='function')return '缺少文件访问强制边界。';
  const p=name==='glob'||name==='grep'?(a.path??'.'):a.file_path;
  try{if(e.authorizePath(p,WRITE.has(name)?'write':'read',execution)!==true)return '文件路径未获有效的强制保护。';}catch{return '文件边界校验失败。'}
 }
 return undefined;
}
/** Phase-level step admission; install at agent/pre-step in addition to guard. */
export function mayEnterStep(stage,state,sessionId){return Number.isInteger(stage)&&stage>=0&&stage<4&&obj(state)&&state.phase==='running'&&str(sessionId)&&state.sessionId===sessionId}
