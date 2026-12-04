// Reuse the DSH-owned session-scoped composer chain. Native approval/question
// plugins own rendering, decisions, authorization, cancellation and timeout.
function StageInteraction({ctx,sessionId,renderSlotChain,SessionProvider}){
 const [reference,setReference]=React.useState(null),[error,setError]=React.useState('');
 const statusStore=ctx.uiSession.sessionStatus;
 const statuses=React.useSyncExternalStore(statusStore.subscribe,statusStore.getSnapshot,statusStore.getSnapshot);
 React.useEffect(()=>{
  let alive=true,ref;setReference(null);setError('');
  if(!sessionId)return;
  const open=()=>{if(!alive||ref)return;try{const acquired=ctx.sessions.retain(sessionId,{source:'workbench-stage'});ref=acquired;Promise.resolve(acquired.ready).then(()=>{if(alive&&ref===acquired){setError('');setReference(acquired)}}).catch(e=>{if(ref===acquired){ref=undefined;acquired.release()}if(alive)setError(e?.message||'会话连接失败，请在 DSH 会话中处理。')})}catch(e){if(alive)setError(e?.message||'等待 DSH 会话列表同步')}};
  const stop=ctx.sessions.list.subscribe(open);open();
  return()=>{alive=false;stop();ref?.release()};
 },[ctx,sessionId]);
 if(error)return h('div',{role:'alert'},'无法连接阶段会话：'+error+'。请在 DSH 会话中处理。');
 if(!reference||reference.sessionId!==sessionId)return null;
 const pending=statuses.get(sessionId)?.pendingInteraction;
 if(!pending||pending.sessionId!==sessionId)return null;
 return h(SessionProvider,{session:reference},renderSlotChain('conversation.composer',{sessionId,session:reference.binding.session.getSnapshot(),pendingInteraction:pending},{fallback:null,overlay:true}));
}
