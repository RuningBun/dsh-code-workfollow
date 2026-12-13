// Two-resource session creation protocol, not connected to DSH yet.
// Journal is the trusted durable owner; adapters MUST implement CAS/flush semantics.
import {reconcileReservation} from './session-reservation.js';
export async function ensureStageSession(journal,adapter,request){
 const {dir,stage,revision,sessionId,model,preset}=request??{};
 if(typeof dir!=='string'||!dir||!Number.isInteger(stage)||stage<0||stage>3||!Number.isSafeInteger(revision)||!sessionId||!model?.provider||!model?.model||typeof preset!=='string'||!preset)throw Error('会话创建参数无效。');
 const reservation={sessionId,cwd:dir,stage,model,preset};
 // reserve must be durable before DSH sees the identity. Retries must preserve all fields.
 const reserved=await journal.reserve(dir,{revision,reservation});
 if(!reserved||reserved.reservation?.sessionId!==sessionId||reserved.reservation?.cwd!==dir||reserved.reservation?.stage!==stage||reserved.reservation?.model?.provider!==model.provider||reserved.reservation?.model?.model!==model.model||reserved.reservation?.preset!==preset)throw Error('会话预留未确认或参数不匹配，禁止创建。');
 let observation;
 try{observation=await adapter.observe(sessionId)}catch{throw Error('无法确认预留会话状态，请重新对账。')}
 const decision=reconcileReservation(reservation,observation);
 if(decision.action==='hold')throw Error(decision.reason);
 if(decision.action==='create'){
  // A repeated operation always uses the same reserved id; it must not mint a replacement.
  await adapter.createExact({sessionId,cwd:dir,model,preset});
 }
 // Every attach, including recovery of an observed live session, must first pass a durability barrier.
 await adapter.flush(sessionId);
 // Re-read after flush: the identity, cwd, preset or lifecycle may have changed while flushing.
 observation=await adapter.observe(sessionId);
 if(reconcileReservation(reservation,observation).action!=='attach')throw Error('持久化后会话身份未能核实，请重新对账。');
 // attach is an optimistic durable CAS, never grants execution by itself.
 return journal.attach(dir,{revision:reserved.revision,sessionId,stage});
}
