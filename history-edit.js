// Recovery helpers for explicit saving of a named workflow instance.
export function chooseSaveState({dirty,saving,activeJob}){if(activeJob)return '请先等待当前阶段任务结束。';if(saving)return '正在保存，请稍候。';return dirty?'unsaved':'saved'}
export function stableState(state){if(!state||typeof state!=='object'||Array.isArray(state))throw Error('工作流状态无效。');return JSON.parse(JSON.stringify(state))}
