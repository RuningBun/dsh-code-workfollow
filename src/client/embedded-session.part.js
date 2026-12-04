// Render DSH's own Conversation factory under an explicitly retained stage session.
function EmbeddedStageConversation({ctx,sessionId,renderFactorySlot,SessionProvider}){
 const [reference,setReference]=React.useState(null),[error,setError]=React.useState('');
 React.useEffect(()=>{
  let alive=true,ref;
  setReference(null);setError('');
  if(!sessionId)return;
  const open=()=>{
   if(!alive||ref)return;
   try{
    const acquired=ctx.sessions.retain(sessionId,{source:'workbench-stage'});ref=acquired;
    Promise.resolve(acquired.ready).then(()=>{if(alive&&ref===acquired){setError('');setReference(acquired)}}).catch(e=>{if(ref===acquired){ref=undefined;acquired.release()}if(alive)setError(e?.message||'会话连接失败')});
   }catch(e){/* 会话尚未进入客户端列表；列表订阅更新后会自动重试 */}
  };
  const stop=ctx.sessions.list.subscribe(open);open();
  return()=>{alive=false;stop();ref?.release()};
 },[ctx,sessionId]);
 if(error)return h('div',{role:'alert'},'无法嵌入该阶段会话：'+error+'。请在 DSH 工作区中打开原会话。');
 if(!reference||reference.sessionId!==sessionId)return h('div',{role:'status'},'正在连接阶段会话…');
 return h('div',{style:{height:560,minHeight:300,display:'flex',flexDirection:'column',overflow:'hidden',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:8}},h(SessionProvider,{session:reference},renderFactorySlot('conversation.content',{variant:'embedded',phase:'active',hero:false},{slots:{views:EmbeddedChatView},fallback:h('div',{role:'alert'},'当前 DSH 未提供原生会话组件，请在 DSH 工作区中打开原会话。')})));
}
function EmbeddedChatView(props){return props.renderSlot('conversation.session',{view:'chat'})}
