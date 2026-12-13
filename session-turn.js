// Correlate only durable first-insertion events. Unknown/claimed work is never treated as completed.
export function summarizeTurn(events,requestId){
 if(!Array.isArray(events)||typeof requestId!=='string'||!requestId)throw Error('invalid event query');
 const queues={'next-turn':[],'next-step':[]};let messageId=null,turn=null,lastAssistant=null,openTurn=null,completed=null;
 for(const event of events){
  const d=event.data;
  if(event.type==='turn/start')openTurn=d?.turn??null;
  if(event.type==='agent/inbox/spliced'){
   const q=queues[d?.target];if(!q||!Number.isSafeInteger(d.start)||d.start<0||d.start>q.length||!Number.isSafeInteger(d.removedCount??0)||(d.removedCount??0)<0||d.start+(d.removedCount??0)>q.length||!Array.isArray(d.inserted))return {state:'unknown',reason:'invalid-inbox'};
   q.splice(d.start,d.removedCount??0,...d.inserted);
   for(const m of d.inserted)if(m?.source?.rpcId===requestId){if(typeof m.id!=='string'||!m.id||messageId&&messageId!==m.id)return {state:'unknown',reason:'invalid-request'};messageId=m.id}
  }
  if(event.type==='user/message'&&d?.source?.rpcId===requestId){if(messageId&&messageId!==d.id)return {state:'unknown',reason:'duplicate-request'};messageId=d.id}
  if(messageId&&event.type==='user/message'&&d?.id===messageId&&Number.isInteger(openTurn)){if(turn!==null&&turn!==openTurn)return {state:'unknown',reason:'message-reentered'};turn=openTurn;}
  if(turn!==null&&event.type==='assistant/message'&&d?.turn===turn&&!d.interrupted)lastAssistant=d.message;
  if(turn!==null&&event.type==='turn/end'&&d?.turn===turn){completed={state:d.reason?.kind??'unknown',turn,messageId,assistant:lastAssistant,endSeq:event.seq};break}
  if(event.type==='turn/end'&&d?.turn===openTurn)openTurn=null;
 }
 if(completed)return completed;
 const pending=Object.values(queues).some(q=>q.some(m=>m?.id===messageId));
 return {state:turn!==null?'running':messageId?(pending?'queued':'unknown'):'not-found',turn,messageId};
}
