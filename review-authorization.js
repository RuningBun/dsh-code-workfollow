// Experimental review authority: caller must obtain identity and stage state from trusted Host services.
import {snapshotArtifact} from './artifact-review.js';
import {buildHandoff} from './session-handoff.js';
export async function beginReview(project,state,stage,file){
 if(!Number.isInteger(stage)||stage<0||stage>3||!state||state.stage!==stage||state.stages?.[stage]?.state!=='review'||!state.stages[stage].sessionId||state.stages[stage].deliverable!==file)throw Error('当前阶段没有可审阅的会话结果。');
 const doc=await snapshotArtifact(project,file);
 return {revision:state.revision,stage,sessionId:state.stages[stage].sessionId,path:doc.path,sha256:doc.sha256,text:doc.text};
}
export async function confirmReview(project,state,view){
 if(!view||state?.revision!==view.revision||state.stage!==view.stage||state.stages?.[view.stage]?.state!=='review'||state.stages[view.stage].sessionId!==view.sessionId||state.stages[view.stage].deliverable!==view.path)throw Error('阶段或会话已改变，请重新审阅。');
 const latest=await snapshotArtifact(project,view.path);if(latest.sha256!==view.sha256)throw Error('文件已改变，请重新审阅。');
 return {stage:view.stage,sessionId:view.sessionId,path:latest.path,sha256:latest.sha256,reviewedRevision:view.revision};
}
export async function handoffReviewed(project,state,target,approval,rules){
 const source=target-1,s=state?.stages?.[source];
 if(!Number.isInteger(target)||target<1||target>3||!s||s.state!=='approved'||!s.approval||!approval||s.sessionId!==approval.sessionId||s.approval.deliverable!==approval.path||typeof s.approval.sha256!=='string'||s.approval.sha256!==approval.sha256||approval.stage!==source)throw Error('上游阶段没有匹配的人工批准。');
 return buildHandoff(project,approval,target,rules);
}
