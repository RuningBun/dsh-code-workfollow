// Pure checks shared by the workbench interaction UI and tests.
export function currentInteraction(store, sessionId, pending) {
  return !!sessionId && !!pending && pending.sessionId === sessionId && store?.getSnapshot()?.get(sessionId)?.pendingInteraction === pending;
}
export function questionAnswers(questions, drafts) {
  if (!Array.isArray(questions) || questions.length === 0) throw Error('问题内容无效，请在 DSH 会话中处理。');
  const ids = new Set();
  const answers = questions.map(q => {
    if (!q || typeof q.id !== 'string' || !q.id || ids.has(q.id)) throw Error('问题标识无效，请在 DSH 会话中处理。');
    ids.add(q.id);
    const a = drafts[q.id] ?? { selected: [], custom: '' };
    if (!Array.isArray(a.selected) || typeof a.custom !== 'string') throw Error('回答格式无效。');
    const allowed = new Set((q.options ?? []).map(o => o.label));
    if (a.selected.some(x => !allowed.has(x)) || new Set(a.selected).size !== a.selected.length || (!q.multiSelect && a.selected.length > 1)) throw Error('选择项无效，请重新选择。');
    const custom = a.custom.trim();
    if (!a.selected.length && !custom) throw Error('请回答每个问题；不确定时请到 DSH 会话中处理。');
    return { id:q.id, selected:custom && !q.multiSelect ? [] : a.selected, ...(custom ? {custom} : {}) };
  });
  return {answers};
}
