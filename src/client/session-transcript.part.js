// Read-only transcript of the stage's DSH session, shown inside the workbench.
// Interaction (approval/questions) stays in the native DSH session.
function StageTranscript({ctx,project,workflow,stage,sessionId}){
 const [data,setData]=React.useState(null),[error,setError]=React.useState(''),[loading,setLoading]=React.useState(false);
 const load=React.useCallback(async()=>{
  if(!sessionId)return;
  setLoading(true);setError('');
  try{const r=await projectAPI(ctx,'session/transcript',project.dir,{workflowId:workflow.id,stage});setData(r)}
  catch(e){setError(e?.message||'读取会话记录失败')}
  finally{setLoading(false)}
 },[ctx,project.dir,workflow.id,stage,sessionId]);
 React.useEffect(()=>{setData(null);load()},[load]);
 const box={border:'1px solid var(--dsw-alias-border-l1)',borderRadius:8,padding:12,display:'grid',gap:10,maxHeight:420,overflow:'auto',background:'var(--dsw-alias-bg-base)'};
 const bubble=m=>({alignSelf:m.role==='user'?'flex-end':'flex-start',maxWidth:'92%',padding:'8px 10px',borderRadius:8,whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12,background:m.role==='user'?'var(--dsw-alias-bg-layer-2)':'var(--dsw-alias-bg-layer-1)',border:'1px solid var(--dsw-alias-border-l1)'});
 return h('section',{style:{display:'grid',gap:8,minWidth:0}},
  h('div',{style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
   h('strong',null,'本阶段 DSH 会话记录'),
   h('button',{type:'button',disabled:loading,onClick:load,style:{fontSize:12,padding:'2px 8px'}},loading?'刷新中…':'刷新'),
   h('button',{type:'button',onClick:()=>{try{ctx.uiWorkspace.openSession(sessionId)}catch(e){ctx.layout.selectPanel(null)}},style:{fontSize:12,padding:'2px 8px'}},'在 DSH 中打开本阶段会话')),
  error?h('div',{role:'alert'},error):null,
  !data&&!error?h('div',{role:'status'},loading?'正在读取会话记录…':'暂无会话记录'):null,
  data&&data.messages.length===0?h('div',{role:'status'},'该会话暂无文本消息'):null,
  data&&data.messages.length>0?h('div',{style:box},data.messages.map((m,i)=>h('div',{key:i,style:bubble(m)},h('div',{style:{fontSize:11,opacity:.7,marginBottom:2}},m.role==='user'?'需求 / 输入':'助手'),m.text))):null,
  h('small',{style:{opacity:.7}},'此处为只读记录；审批与提问请在 DSH 原生会话中处理。'));
}
