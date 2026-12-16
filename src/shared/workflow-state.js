// Workflow state owns a resolved flow snapshot; array positions never identify sessions.
import { isStageCapability } from './workflow-definitions.js';
import { validStageModel } from './stage-settings.js';
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const STATUSES = new Set(['ready', 'running', 'review', 'approved', 'failed']);
const isPlain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const validId = value => typeof value === 'string' && ID.test(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Resolve an exact stage instance from a validated workflow snapshot. */
export function workflowStage(state, instanceId) {
  validateDynamicWorkflowState(state);
  if (!validId(instanceId)) throw Error('阶段实例标识无效。');
  const stage = state.flow.stages.find(item => item.instanceId === instanceId);
  if (!stage) throw Error('工作流中不存在该阶段实例。');
  return stage;
}

/** Update a single instance without changing another instance or its identity. */
export function updateWorkflowStage(state, instanceId, changes) {
  workflowStage(state, instanceId);
  if (!isPlain(changes) || Object.keys(changes).some(key => !['status', 'document', 'sessionId', 'model', 'artifactDir'].includes(key))) throw Error('阶段状态更新无效。');
  const next = { ...state, entries:{ ...state.entries, [instanceId]:{ ...state.entries[instanceId], ...changes } } };
  return validateDynamicWorkflowState(next);
}

/** Gather named prior artifacts without inferring approval or execution authority. */
export function workflowInputs(state, instanceId) {
  workflowStage(state, instanceId);
  const previous = [];
  for (const item of state.flow.stages) {
    if (item.instanceId === instanceId) break;
    const document = state.entries[item.instanceId].document;
    if (document?.rendered?.trim()) previous.push({ approved:state.entries[item.instanceId].status==='approved', stageId:item.instanceId, stageName:item.name, capability:item.capability, content:document.rendered });
    const changes=state.entries[item.instanceId].changes;
    if(item.capability==='implementation'&&changes){
      const list=changes.files.map(f=>'- '+f.display+'（路径：'+f.path+'；+'+f.added+' / −'+f.deleted+'）'+(f.binary?' [二进制]':'')+(f.oversized?' [过大，未计数]':'')).join('\n');
      previous.push({approved:false,stageId:item.instanceId,stageName:item.name,capability:'changes',content:'【实现阶段变更文件清单】\n'+(list||'（未记录文件变更）')+'\n'+(changes.truncated?'注意：清单不完整，不能据此认定全部变更。':'事件记录清单完整；仍需核对实际工作区。')});
    }
  }
  return previous;
}

/** Require capability-specific source artifacts before a quick-execute request. */
export function requireWorkflowInputs(state, instanceId) {
  const stage=workflowStage(state,instanceId), inputs=workflowInputs(state,instanceId);
  const requirements={implementation:['plan'],acceptance:['plan','implementation'],commit:['implementation']}[stage.capability];
  if(!requirements)throw Error('当前阶段不支持快速执行。');
  const names={plan:'方案',implementation:'实现结果'};
  for(const capability of requirements)if(!inputs.some(item=>item.capability===capability))throw Error(`缺少快速执行前置产物：${names[capability]}。`);
  return inputs;
}

/** Create a new workflow state from a validated flow with stage rule snapshots. */
export function createWorkflowState(flow) {
  if (!isPlain(flow) || !validId(flow.id) || typeof flow.name !== 'string' || !flow.name.trim() || flow.name.includes('\0') || flow.name.length>160 || typeof flow.revision !== 'string' || !/^[a-f0-9]{64}$/.test(flow.revision) || !Array.isArray(flow.stages) || flow.stages.length === 0 || flow.stages.length > 100) throw Error('流程快照无效。');
  const seen = new Set(), definitions = new Set();
  const stages = flow.stages.map(stage => {
    if (!isPlain(stage) || !validId(stage.instanceId) || !validId(stage.id) || seen.has(stage.instanceId) || definitions.has(stage.id) || typeof stage.name !== 'string' || !stage.name.trim() || stage.name!==stage.name.trim() || stage.name.includes('\0') || new TextEncoder().encode(stage.name).length>128 || typeof stage.rules !== 'string' || !stage.rules.trim() || stage.rules.includes('\0') || new TextEncoder().encode(stage.rules).length>64*1024+3 || !isStageCapability(stage.capability, stage.artifact)) throw Error('阶段快照无效或重复。');
    seen.add(stage.instanceId);
    definitions.add(stage.id);
    return { instanceId:stage.instanceId, stageId:stage.id, name:stage.name, rules:stage.rules, capability:stage.capability, artifact:stage.artifact };
  });
  const entries = Object.fromEntries(stages.map(stage => [stage.instanceId, { status:'ready', document:null, sessionId:null }]));
  return { version:2, flow:{ id:flow.id, name:flow.name, revision:flow.revision, stages }, currentStageId:stages[0].instanceId, entries };
}

/** Validate a persisted snapshot and require exactly one state entry per instance. */
export function validateDynamicWorkflowState(state) {
  if (!isPlain(state) || state.version !== 2 || !isPlain(state.flow) || !isPlain(state.entries)) throw Error('工作流状态版本或结构无效。');
  const candidate = createWorkflowState({
    id:state.flow.id,
    name:state.flow.name,
    revision:state.flow.revision,
    stages:Array.isArray(state.flow.stages) ? state.flow.stages.map(stage => ({ ...stage, id:stage.stageId })) : state.flow.stages,
  });
  const ids = candidate.flow.stages.map(stage => stage.instanceId);
  if (!ids.includes(state.currentStageId) || Object.keys(state.entries).length !== ids.length || ids.some(id => !Object.hasOwn(state.entries, id))) throw Error('工作流阶段实例不匹配。');
  for (const id of ids) {
    const entry = state.entries[id];
    if (!isPlain(entry) || !STATUSES.has(entry.status) || !(entry.document === null || (isPlain(entry.document) && typeof entry.document.rendered === 'string' && (entry.document.path === null || typeof entry.document.path === 'string'))) || !(entry.sessionId === null || (typeof entry.sessionId === 'string' && UUID.test(entry.sessionId))) || (entry.requirement!==undefined&&(typeof entry.requirement!=='string'||new TextEncoder().encode(entry.requirement).length>524288||entry.requirement.includes('\0')))) throw Error('工作流阶段状态无效。');
    // model/artifactDir are optional overrides. Missing means "use project default".
    if (entry.model !== undefined && !validStageModel(entry.model)) throw Error('工作流阶段模型格式无效。');
    if (entry.artifactDir !== undefined && !(entry.artifactDir === null || typeof entry.artifactDir === 'string')) throw Error('工作流阶段状态无效。');
    if(entry.changes!==undefined){
      const c=entry.changes,stage=candidate.flow.stages.find(item=>item.instanceId===id);
      if(stage.capability!=='implementation'||!isPlain(c)||typeof c.sessionId!=='string'||!UUID.test(c.sessionId)||!Array.isArray(c.files)||typeof c.truncated!=='boolean'||!Number.isSafeInteger(c.added)||c.added<0||!Number.isSafeInteger(c.deleted)||c.deleted<0)throw Error('实现阶段变更清单无效。');
      const paths=new Set();
      for(const f of c.files){if(!isPlain(f)||typeof f.path!=='string'||!f.path.trim()||f.path.includes('\0')||typeof f.display!=='string'||!f.display.trim()||f.display.includes('\0')||!Number.isSafeInteger(f.added)||f.added<0||!Number.isSafeInteger(f.deleted)||f.deleted<0||(f.binary!==undefined&&typeof f.binary!=='boolean')||(f.oversized!==undefined&&typeof f.oversized!=='boolean')||paths.has(f.path))throw Error('实现阶段变更文件无效。');paths.add(f.path)}
    }
    if ((entry.status === 'review' || entry.status === 'approved') && (!entry.document || !entry.document.rendered.trim())) throw Error('待审阅或已批准的阶段缺少正文。');
  }
  return state;
}
