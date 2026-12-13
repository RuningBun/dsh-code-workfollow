// Two-layer embedded stage conversation, mirroring the shipped sidebar-chat
// structure (ui-subagent src/client/sidebar-chat/index.tsx):
//   layer 1 (root-scoped workbench entry): retain the stage session, then
//     SessionProvider -> renderSlot('workbench.stage.conversation')
//   layer 2 (session-scoped child slot occupant): compute phase/hero from the
//     bound session and render the conversation.content factory.
// Why two layers: ui-renderer standardKit hands SessionProvider/renderSlot to
// an entry ONLY when its registration declares a non-root child slot, so the
// workbench main registration declares 'workbench.stage.conversation'.
// Retain in an effect rather than a store subscription, avoiding synchronous
// re-entry when retention publishes a Client snapshot.
// Error/placeholder states are text-only; the session stays reachable from the
// DSH sidebar (no in-workbench jump button by design).
function EmbeddedStageConversation({ctx,sessionId,SessionProvider,renderSlot}){
 const sessions=ctx.get('sessions');
 // Cache retained references per session: switching back to a visited stage reuses
 // the live connection instantly instead of re-retaining (the "正在连接" flash that
 // looked like re-creation). All are released together when the view unmounts.
 const cache=React.useRef(new Map());
 const [,force]=React.useState(0);
 React.useEffect(()=>{
  if(!sessionId||!sessions)return;
  if(cache.current.has(sessionId))return;
  let alive=true;const controller=new AbortController();
  const entry={ref:null,ready:false,error:'',controller};
  cache.current.set(sessionId,entry);
  try{
   const ref=sessions.retain(sessionId,{source:'workbench-stage',facets:{conversation:true},signal:controller.signal});
   entry.ref=ref;
   Promise.resolve(ref.ready).then(()=>{if(alive){entry.ready=true;force(v=>v+1)}}).catch(e=>{if(alive){entry.error=e?.message||'会话连接失败';force(v=>v+1)}});
  }catch(e){if(alive){entry.error=e?.message||'会话尚未就绪';force(v=>v+1)}}
  return()=>{alive=false};
 },[sessionId,sessions]);
 React.useEffect(()=>{const c=cache.current;return()=>{for(const e of c.values()){e.controller.abort();e.ref?.release()}c.clear()}},[]);
 const entry=sessionId?cache.current.get(sessionId):undefined;
 if(!sessions)return h('div',{role:'alert'},'当前 DSH 未提供会话服务，无法嵌入；会话仍可从 DSH 侧栏打开。');
 if(!sessionId)return h('div',{role:'status'},'阶段会话尚未开始。');
 if(entry?.error)return h('div',{role:'alert'},'无法嵌入该阶段会话：'+entry.error+'。会话仍可从 DSH 侧栏打开。');
 const reference=entry?.ready?entry.ref:null;
 if(!reference||reference.sessionId!==sessionId)return h('div',{role:'status'},'正在连接阶段会话…');
 // Defensive: never hand React an undefined component type (prior #130 crash).
 if(typeof SessionProvider!=='function'||typeof renderSlot!=='function')return h('div',{role:'alert'},'当前 DSH 未提供会话嵌入渲染位。');
 return h('div',{className:'workbench-native-chat',style:{flex:1,minHeight:0,display:'flex',flexDirection:'column',overflow:'hidden',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:12}},h(SessionProvider,{session:reference},renderSlot('workbench.stage.conversation',{})));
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
