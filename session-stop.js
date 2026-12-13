// Experimental stop reconciliation. This module is not wired to DSH.
// stopRequest MUST atomically verify requestId and turn at the actual cancellation
// boundary. A plain session-wide cancel is not sufficient; this experimental
// interface requires an explicit capability attestation from the trusted adapter.
import {summarizeTurn} from './session-turn.js';

function input(sessionId,requestId){
 if(typeof sessionId!=='string'||!sessionId.trim()||typeof requestId!=='string'||!requestId.trim())throw Error('会话或请求标识无效。');
}
function summarize(snapshot,requestId){
 if(!snapshot||!Array.isArray(snapshot.events))throw Error('会话快照无效。');
 return summarizeTurn(snapshot.events,requestId);
}
function terminal(result){
 if(result.state==='completed'&&result.assistant)return {state:'completed',turn:result.turn,endSeq:result.endSeq};
 if(result.state==='completed')return {state:'unknown',reason:'completed-without-assistant',turn:result.turn,endSeq:result.endSeq};
 if(['error','blocked','interrupted','forked','max-tokens'].includes(result.state))return {state:'failed',reason:result.state,turn:result.turn,endSeq:result.endSeq};
 return null;
}
/** Inspect one snapshot and, for an aborted turn, verify it again after flush. */
export async function reconcileStop(port,sessionId,requestId){
 input(sessionId,requestId);
 try{
  const first=summarize(await port.snapshot(sessionId),requestId);
  const done=terminal(first);if(done)return done;
  if(first.state!=='aborted')return {state:first.state==='running'||first.state==='queued'?'pending':'unknown',reason:first.state};
  if(!Number.isSafeInteger(first.turn)||first.turn<1||!Number.isSafeInteger(first.endSeq)||first.endSeq<0||typeof first.messageId!=='string'||!first.messageId)return {state:'unknown',reason:'invalid-terminal'};
  await port.flush(sessionId);
  const second=summarize(await port.snapshot(sessionId),requestId);
  if(second.state==='aborted'&&second.turn===first.turn&&second.messageId===first.messageId&&second.endSeq===first.endSeq)return {state:'stopped',turn:second.turn,endSeq:second.endSeq};
  return {state:'unknown',reason:'terminal-changed'};
 }catch(e){return {state:'unknown',reason:'port-error',message:e?.message||'无法确认会话状态。'}}
}
/** Request stop only if the target was observed running; confirmation is separate. */
export async function requestStop(port,sessionId,requestId){
 input(sessionId,requestId);
 try{
  const current=summarize(await port.snapshot(sessionId),requestId);
  const done=terminal(current);if(done)return done;
  if(current.state==='aborted')return reconcileStop(port,sessionId,requestId);
  if(current.state!=='running')return {state:current.state==='queued'?'pending':'unknown',reason:current.state};
  if(port.atomicRequestFence!==true)return {state:'unknown',reason:'atomic-fence-unavailable'};
  const accepted=await port.stopRequest(sessionId,{requestId,turn:current.turn});
  if(accepted?.accepted!==true)return {state:'unknown',reason:'stop-not-accepted'};
  return {state:'pending',reason:'stop-requested',turn:current.turn};
 }catch(e){return {state:'unknown',reason:'port-error',message:e?.message||'停止请求未确认。'}}
}
