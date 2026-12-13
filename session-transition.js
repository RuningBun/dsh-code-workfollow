// Versioned workflow state, independent of the UI and DSH session implementation.
export const STAGES=4;
export function freshWorkflow(){return {version:1,revision:0,stage:0,stages:Array.from({length:STAGES},()=>({sessionId:null,state:'locked',approval:null,deliverable:null})),history:[]}}
export function createWorkflow(){const x=freshWorkflow();x.stages[0].state='ready';return x}
export function validateWorkflow(value){
 if(!value||value.version!==1||!Number.isSafeInteger(value.revision)||value.revision<0||!Number.isInteger(value.stage)||value.stage<0||value.stage>=STAGES||!Array.isArray(value.stages)||value.stages.length!==STAGES||!Array.isArray(value.history))throw Error('工作流状态无效。');
 let incomplete=false;const ids=new Set();let active=0;
 for(const stage of value.stages){
  if(!stage||!['locked','ready','running','review','approved'].includes(stage.state)||(stage.sessionId!==null&&(typeof stage.sessionId!=='string'||!stage.sessionId.trim())))throw Error('阶段状态无效。');
  if(stage.sessionId){if(ids.has(stage.sessionId))throw Error('阶段会话重复。');ids.add(stage.sessionId)}
  if(incomplete&&stage.state!=='locked')throw Error('阶段顺序无效。');if(stage.state!=='approved')incomplete=true;
  if(['running','review','approved'].includes(stage.state)&&!stage.sessionId)throw Error('阶段会话缺失。');
  if(stage.state==='running')active++;
  if(['review','approved'].includes(stage.state)&&!(typeof stage.deliverable==='string'&&stage.deliverable.trim()))throw Error('阶段产物缺失。');
  if(stage.state==='approved'&&(!stage.approval||(stage.approval.deliverable!==stage.deliverable||!/^[a-f0-9]{64}$/.test(stage.approval.sha256??''))))throw Error('阶段批准与产物不一致。');
  if(stage.state!=='approved'&&stage.approval!==null)throw Error('阶段审批状态无效。');
  if(['ready','running','locked'].includes(stage.state)&&stage.deliverable!==null)throw Error('阶段产物状态无效。');
 }
 if(active>1)throw Error('存在多个运行中的阶段。');
 return structuredClone(value);
}
export function transition(source,command){
 const x=validateWorkflow(source),i=command.stage;
 if(!Number.isInteger(i)||i<0||i>=STAGES)throw Error('阶段无效。');
 if(command.revision!==x.revision)throw Error('工作流已改变，请重新加载。');
 const s=x.stages[i];
 if(command.type==='bind'){
  if(s.state!=='ready'||s.sessionId!==null||typeof command.sessionId!=='string'||!command.sessionId)throw Error('阶段不能绑定会话。');
  if(x.stages.some(v=>v.sessionId===command.sessionId))throw Error('每阶段必须使用不同会话。');s.sessionId=command.sessionId;
 }else if(command.type==='start'){
  if(s.state!=='ready'||!s.sessionId)throw Error('阶段未就绪。');s.state='running';x.stage=i;
 }else if(command.type==='finish'){
  if(s.state!=='running'||typeof command.deliverable!=='string'||!command.deliverable.trim())throw Error('尚无可审阅的阶段产物。');s.state='review';s.deliverable=command.deliverable;
 }else if(command.type==='stop'){
  if(s.state!=='running'||command.confirmed!==true)throw Error('阶段停止尚未得到宿主确认。');s.state='ready';
 }else if(command.type==='approve'){
  if(s.state!=='review'||!s.deliverable||typeof command.sha256!=='string'||!/^[a-f0-9]{64}$/.test(command.sha256))throw Error('阶段产物尚未审阅或摘要无效。');s.state='approved';s.approval={deliverable:s.deliverable,sha256:command.sha256};if(i+1<STAGES){x.stages[i+1].state='ready';x.stage=i+1}
 }else if(command.type==='return'){
  if(i<1||!['ready','running','review','approved'].includes(s.state)||typeof command.reason!=='string'||!command.reason.trim())throw Error('无法返回方案。');
  if(x.stages.some(v=>v.state==='running'))throw Error('请先停止正在执行的会话。');
  x.history.push({reason:command.reason.trim(),stages:structuredClone(x.stages)});x.stages[0].state='ready';x.stages[0].approval=null;x.stages[0].deliverable=null;
  for(let n=1;n<STAGES;n++){x.stages[n].state='locked';x.stages[n].approval=null;x.stages[n].deliverable=null}x.stage=0;
 }else throw Error('无效阶段操作。');
 x.revision++;return x;
}
