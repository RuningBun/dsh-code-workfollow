// Stable identifiers are data keys, never file paths or array positions.
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const CAPABILITIES = new Set(['plan', 'implementation', 'acceptance', 'commit']);
const ARTIFACT_BY_CAPABILITY = { plan:'plan', implementation:'changes', acceptance:'acceptance', commit:'document' };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
const validId = value => typeof value === 'string' && ID.test(value);
const exact = (value,keys) => plain(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));

/** Reject unsupported capability and artifact combinations in configuration and snapshots. */
export function isStageCapability(capability, artifact) {
  return typeof capability === 'string' && CAPABILITIES.has(capability) && ARTIFACT_BY_CAPABILITY[capability] === artifact;
}

/** Validate stage definitions and resolve one ordered flow without executing configuration. */
export function resolveWorkflowDefinition(flow, definitions) {
  if (!exact(flow,['id','name','stages']) || !validId(flow.id) || typeof flow.name !== 'string' || !flow.name.trim() || flow.name.includes('\0') || flow.name.length>160 || !Array.isArray(flow.stages) || flow.stages.length === 0 || flow.stages.length > 100) throw Error('流程配置无效。');
  if (!Array.isArray(definitions)) throw Error('阶段定义无效。');
  const stagesById = new Map();
  for (const stage of definitions) {
    if (!exact(stage,['id','name','rule','capability','artifact']) || !validId(stage.id) || typeof stage.name !== 'string' || !stage.name.trim() || stage.name!==stage.name.trim() || stage.name.includes('\0') || new TextEncoder().encode(stage.name).length>128 || stage.rule !== `${stage.id}.md` || !isStageCapability(stage.capability, stage.artifact) || stagesById.has(stage.id)) throw Error('阶段定义无效或重复。');
    stagesById.set(stage.id, stage);
  }
  const instances = new Set(), usedStages = new Set();
  const stages = flow.stages.map(entry => {
    if (!exact(entry,['id','stageId']) || !validId(entry.id) || !validId(entry.stageId) || instances.has(entry.id) || usedStages.has(entry.stageId)) throw Error('阶段实例无效或重复。');
    const definition = stagesById.get(entry.stageId);
    if (!definition) throw Error('流程引用了不存在的阶段。');
    instances.add(entry.id);
    usedStages.add(entry.stageId);
    return { instanceId: entry.id, ...definition };
  });
  return { id: flow.id, name: flow.name, stages };
}
