// Pure stage/session mapping and handoff construction; does not start an Agent.
const STAGES = ['方案分析','代码实现','代码验收','代码提交'];

/** Resolve a stage label from a validated snapshot or the current legacy index. */
function stageName(stage, definition) {
  if (typeof stage === 'string' && definition?.instanceId === stage && typeof definition.name === 'string' && definition.name.trim()) return definition.name;
  if (Number.isInteger(stage) && stage >= 0 && stage < STAGES.length) return STAGES[stage];
  throw Error('阶段会话身份无效。');
}

export function stageSessionKey(workflowId, stage) {
  if (typeof workflowId !== 'string' || !workflowId.trim() || !Number.isInteger(stage) || stage < 0 || stage >= STAGES.length) throw Error('工作流或阶段无效。');
  return `${workflowId}:${stage}`;
}

export function buildStageSessionPrompt({stage, requirement, rules, documents, feedback = '', currentDocument = ''}) {
  if (!Number.isInteger(stage) || stage < 0 || stage >= STAGES.length || typeof requirement !== 'string' || !requirement.trim() || typeof rules !== 'string' || !rules.trim() || !Array.isArray(documents)) throw Error('阶段会话素材无效。');
  const previous = [];
  for (const doc of documents) {
    if (!doc || doc.approved !== true || typeof doc.content !== 'string' || !doc.content.trim()) continue;
    const label = Number.isInteger(doc.stage) && doc.stage >= 0 && doc.stage < STAGES.length ? `第 ${doc.stage + 1} 阶段已批准产物：${STAGES[doc.stage]}` : '已批准产物';
    previous.push(`【${label}】\n${doc.content}`);
  }
  return [`【当前阶段】\n${STAGES[stage]}`, `【阶段约束】\n${rules}`, `【原始需求】\n${requirement}`, ...previous, ...(typeof currentDocument === 'string' && currentDocument.trim() ? ['【当前待审方案，供修订参考】', currentDocument] : []), ...(feedback.trim() ? [`【修改意见】\n${feedback.trim()}`] : [])].join('\n\n');
}

// Context injected at session preparation (agent.inject, zero turn). Carries the
// stage constraints and prior approved artifacts only; the requirement/material
// arrives later through the user's chat messages, so no requirement is baked in.
export function buildStageContext({stage, definition, rules, documents}) {
  const name = stageName(stage, definition);
  if (typeof rules !== 'string' || !rules.trim() || !Array.isArray(documents)) throw Error('阶段会话上下文无效。');
  const previous = [];
  for (const doc of documents) {
    if (!doc || typeof doc.content !== 'string' || !doc.content.trim()) continue;
    // Dynamic workbench snapshots carry unapproved prior documents as reference,
    // without promoting their presence to an authorization or approval.
    if (doc.approved !== true && !(typeof stage === 'string' && doc.approved === false)) continue;
    const label = typeof doc.stageName === 'string' && doc.stageName.trim() ? `${doc.approved?'上游已批准产物':'上游参考产物（未标记批准）'}：${doc.stageName}` : Number.isInteger(doc.stage) && doc.stage >= 0 && doc.stage < STAGES.length ? `第 ${doc.stage + 1} 阶段已批准产物：${STAGES[doc.stage]}` : '已批准产物';
    previous.push(`【${label}】\n${doc.content}`);
  }
  return [`【当前阶段】\n${name}`, `【阶段约束】\n${rules}`, ...previous, '【素材提供方式】本阶段的需求与策划素材由用户在对话中直接提供（可拖入文件附件）。请等待用户输入后再开始工作，不要凭空假设需求；本条为预置上下文，无需单独回复。'].join('\n\n');
}
