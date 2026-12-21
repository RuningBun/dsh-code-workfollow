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
 const [preview,setPreview]=React.useState(null);
 const request=React.useRef(null);
 React.useEffect(()=>{
  const layout=ctx.get('layout');
  const clear=()=>{if(layout?.panelInfo?.getSnapshot?.().activePanelId!=='local-dev-workbench'){request.current?.abort();setPreview(null)}};
  const unsubscribe=layout?.panelInfo?.subscribe?.(clear);
  return()=>{request.current?.abort();unsubscribe?.()};
 },[ctx,sessionId]);
 React.useEffect(()=>{setPreview(null)},[sessionId]);
 React.useEffect(()=>{
  if(!preview?.loading)return;
  const controller=new AbortController();request.current=controller;
  Promise.resolve().then(()=>{
   const remote=ctx.remote?.workspaceFiles;
   if(!remote?.read)throw Error('当前 DSH 未提供会话文件读取接口。');
   return readWorkbenchPreview((...args)=>remote.read(...args),preview.sessionId,preview.path,controller.signal,page=>{
    if(!controller.signal.aborted)setPreview(p=>p?{...p,text:page.text,notice:page.notice}:p);
   });
  }).then(()=>{if(!controller.signal.aborted)setPreview(p=>p?{...p,loading:false}:p)}).catch(e=>{if(!controller.signal.aborted)setPreview(p=>p?{...p,loading:false,error:(e.message||'文件读取失败。')+' 预览可能不完整。'}:p)});
  return()=>controller.abort();
 },[ctx,preview?.sessionId,preview?.path,preview?.loading]);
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
 return h('div',{style:{flex:1,minHeight:0,minWidth:0,display:'flex',gap:8}},h('div',{className:'workbench-native-chat',onClickCapture:e=>{const layout=ctx.get('layout');if(layout?.panelInfo?.getSnapshot?.().activePanelId!=='local-dev-workbench')return;const target=e.target instanceof Element?e.target.closest('button[title]'):null;if(!target||!e.currentTarget.contains(target))return;const path=target.getAttribute('title');if(!path||target.disabled||!target.matches('[class*="fileLink"],[class*="fileMention"]'))return;e.preventDefault();e.stopPropagation();setPreview({sessionId,path,loading:true})},style:{flex:1,minWidth:0,minHeight:0,display:'flex',flexDirection:'column',overflow:'hidden',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:12}},h(SessionProvider,{session:reference},renderSlot('workbench.stage.conversation',{}))),preview?h('div',{style:{position:'fixed',inset:0,zIndex:1001,background:'rgba(0,0,0,.5)',display:'flex',alignItems:'center',justifyContent:'center',padding:24},onClick:()=>setPreview(null)},h('section',{'aria-label':'工作台文件预览',role:'dialog','aria-modal':true,onClick:e=>e.stopPropagation(),style:{width:'min(900px,100%)',height:'85vh',minWidth:0,minHeight:0,display:'flex',flexDirection:'column',background:'var(--dsw-alias-bg-base)',color:'var(--dsw-alias-label-primary)',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:12,padding:20}},h('div',{style:{display:'flex',gap:8,alignItems:'center'}},h('strong',{style:{flex:1,overflowWrap:'anywhere'}},preview.path),h('button',{type:'button',onClick:()=>setPreview(null)},'关闭')),h(React.Fragment,null,preview.loading?h('p',{role:'status'},'正在读取文件…'):null,preview.error?h('p',{role:'alert'},preview.error):null,preview.notice?h('p',{role:'status'},preview.notice):null,h('pre',{style:{flex:1,minHeight:0,overflow:'auto',whiteSpace:'pre',fontSize:12}},preview.text??'')))):null);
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
