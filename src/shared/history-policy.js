// Pure editor boundary checks for independent workflow records.
export function validateWorkflowState(state){
 if(!state||typeof state!=='object'||Array.isArray(state))throw Error('工作流内容无效。');
 if(!Number.isInteger(state.stage)||state.stage<0||state.stage>3||!Array.isArray(state.status)||state.status.length!==4||!Array.isArray(state.docs)||state.docs.length!==4||!Array.isArray(state.answers)||state.answers.length!==2)throw Error('工作流进度结构无效。');
 const allowed=['locked','ready','review','approved'];if(!state.status.every(v=>allowed.includes(v)))throw Error('工作流阶段状态无效。');let incomplete=false;for(const value of state.status){if(incomplete&&value!=='locked')throw Error('工作流阶段顺序无效。');if(value!=='approved')incomplete=true}
 if(!Number.isInteger(state.q)||state.q<0||state.q>2||!state.answers.every(v=>typeof v==='string'))throw Error('工作流问答无效。');
 for(const x of state.docs)if(x!==null&&(!x||typeof x!=='object'||typeof x.rendered!=='string'||typeof x.stageRules!=='string'||typeof x.model!=='string'||!(x.path===null||typeof x.path==='string')))throw Error('工作流产物无效。');for(let i=0;i<4;i++)if(['review','approved'].includes(state.status[i])&&!state.docs[i])throw Error('待审阅或已批准阶段缺少产物。');
 // Stage-2 artifact: the changed-file list captured from the session (optional, backward compatible).
 if(state.changes!==undefined){const c=state.changes;if(!c||typeof c!=='object'||!Array.isArray(c.files))throw Error('工作流变更文件无效。');for(const f of c.files){if(!f||typeof f.path!=='string'||typeof f.display!=='string'||!Number.isSafeInteger(f.added)||!Number.isSafeInteger(f.deleted))throw Error('工作流变更文件无效。');}}
 if(typeof state.name!=='string'||typeof state.source!=='string'||typeof state.desc!=='string'||typeof state.returnNote!=='string'||typeof state.checked!=='boolean'||!Number.isInteger(state.file)||state.file<0||state.file>2)throw Error('工作流内容字段无效。');
 if(state.revisionHistory!==undefined&&(!Array.isArray(state.revisionHistory)||state.revisionHistory.some(x=>!x||typeof x.reason!=='string'||!x.plan||typeof x.plan.rendered!=='string'||!Array.isArray(x.superseded))))throw Error('工作流返工内容无效。');
 return state;
}
export function canSwitchWorkflow({dirty,saving,activeJob}){return !dirty&&!saving&&!activeJob}
