// Pure stage/session handoff construction; does not start an Agent.
/** Resolve a stage label from a validated workflow snapshot. */
function stageName(stage, definition) {
  if (typeof stage === 'string' && definition?.instanceId === stage && typeof definition.name === 'string' && definition.name.trim()) return definition.name;
  throw Error('阶段会话身份无效。');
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
    if (doc.approved !== true && doc.approved !== false) continue;
    const label = typeof doc.stageName === 'string' && doc.stageName.trim() ? `${doc.approved?'上游已批准产物':'上游参考产物（未标记批准）'}：${doc.stageName}` : (doc.approved?'已批准产物':'参考产物（未标记批准）');
    previous.push(`【${label}】\n${doc.content}`);
  }
  return [`【当前阶段】\n${name}`, `【阶段约束】\n${rules}`, ...previous, '【素材提供方式】本阶段的需求与策划素材由用户在对话中直接提供（可拖入文件附件）。请等待用户输入后再开始工作，不要凭空假设需求；本条为预置上下文，无需单独回复。'].join('\n\n');
}
