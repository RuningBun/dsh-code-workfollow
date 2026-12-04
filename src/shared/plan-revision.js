// Pure state transition for returning to the plan; no file or Git operations.
export function revisePlan(state, reason) {
  const note = typeof reason === 'string' ? reason.trim() : '';
  if (!note) throw new Error('请填写需要补充方案的原因。');
  if (!Array.isArray(state.status) || !Array.isArray(state.docs) || state.status[0] !== 'approved' || !state.docs[0]) throw new Error('需要已有已批准方案才能退回补充。');
  const history = Array.isArray(state.revisionHistory) ? state.revisionHistory : [];
  const entry = { reason: note, plan: state.docs[0], superseded: state.docs.slice(1), at: new Date().toISOString() };
  return {...state, stage:0, status:['review','locked','locked','locked'], docs:[state.docs[0],null,null,null], checked:false, implementationEvidence:'', returnNote:note, q:2, revisionHistory:[...history,entry]};
}
