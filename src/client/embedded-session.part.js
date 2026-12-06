// Two-layer embedded stage conversation, mirroring the shipped sidebar-chat
// structure (ui-subagent src/client/sidebar-chat/index.tsx):
//   layer 1 (root-scoped workbench entry): retain the stage session, then
//     SessionProvider -> renderSlot('workbench.stage.conversation')
//   layer 2 (session-scoped child slot occupant): compute phase/hero from the
//     bound session and render the conversation.content factory.
// Why two layers: ui-renderer standardKit hands SessionProvider/renderSlot to
// an entry ONLY when its registration declares a non-root child slot, so the
// workbench main registration declares 'workbench.stage.conversation'.
// SAFE retain: retain() synchronously publishes retention into the session
// list store (retainScope -> publishRetention -> list.set), so it must never
// run inside a list.subscribe callback (the prior GUI freeze cause).
// Error/placeholder states are text-only; the session stays reachable from the
// DSH sidebar (no in-workbench jump button by design).
function EmbeddedStageConversation({ctx,sessionId,SessionProvider,renderSlot}){
 const sessions=ctx.get('sessions');
 const [reference,setReference]=React.useState(null),[error,setError]=React.useState('');
 const summary=sessionId&&sessions?sessions.list.getSnapshot().byId[sessionId]:undefined;
 const ready=!!summary&&summary.blank===false;
 React.useEffect(()=>{
  if(!sessionId||!ready||!sessions)return;
  let alive=true,ref;const controller=new AbortController();
  setReference(null);setError('');
  try{
   ref=sessions.retain(sessionId,{source:'workbench-stage',facets:{conversation:true},signal:controller.signal});
   Promise.resolve(ref.ready).then(()=>{if(alive)setReference(ref)}).catch(e=>{if(alive)setError(e?.message||'会话连接失败')});
  }catch(e){if(alive)setError(e?.message||'会话尚未就绪')}
  return()=>{alive=false;controller.abort();ref?.release()};
 },[ctx,sessionId,ready,sessions]);
 if(!sessions)return h('div',{role:'alert'},'当前 DSH 未提供会话服务，无法嵌入；会话仍可从 DSH 侧栏打开。');
 if(!ready)return h('div',{role:'status'},'阶段会话尚未开始或正在同步…');
 if(error)return h('div',{role:'alert'},'无法嵌入该阶段会话：'+error+'。会话仍可从 DSH 侧栏打开。');
 if(!reference||reference.sessionId!==sessionId)return h('div',{role:'status'},'正在连接阶段会话…');
 // Defensive: never hand React an undefined component type (prior #130 crash).
 if(typeof SessionProvider!=='function'||typeof renderSlot!=='function')return h('div',{role:'alert'},'当前 DSH 未提供会话嵌入渲染位。');
 return h('div',{style:{flex:1,minHeight:0,display:'flex',flexDirection:'column',overflow:'hidden',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:12}},h(SessionProvider,{session:reference},renderSlot('workbench.stage.conversation',{})));
}
// Layer 2 occupant: session-scoped standard props are bound by the renderer at
// this slot position; phase/hero follow the shipped ConversationSlotPanel formula.
function StageConversationPanel({sessionId,useSession,useConversation,useSessions,renderFactorySlot,openWorkspace}){
 const session=useSession(v=>v);
 const conversation=useConversation(v=>v);
 const active=conversation.activeTargets.size>0||(!session.blank&&!session.awaitingFirstTurn)||session.running;
 const shellPhase=active?'active':session.promptAttempted?'engaging':'blank';
 const summaryBlank=useSessions(state=>state.byId[sessionId]?.blank);
 const settling=shellPhase==='blank'&&session.openState==='loading'&&summaryBlank!==true;
 const hero=shellPhase==='blank'&&(session.openState==='open'||summaryBlank===true);
 const phase=settling?'settling':hero?'hero':'active';
 return renderFactorySlot('conversation.content',{variant:'embedded',phase,hero,onWorkspaceSelected:openWorkspace},{slots:{views:EmbeddedChatView},fallback:h('div',{role:'alert'},'当前 DSH 未提供原生会话组件。')});
}
function EmbeddedChatView(props){return props.renderSlot('conversation.session',{view:'chat'})}
