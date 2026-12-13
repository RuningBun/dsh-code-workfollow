// Floating tree toggled ONLY by the workbench entry; it never auto-closes on
// outside clicks or on navigation, so it stays put until the entry is clicked again.
function WorkbenchEntry({wide,ctx,panel,Icon,control,t,navigate,useWorkspaces}){
 const [open,setOpen]=React.useState(false),[expanded,setExpanded]=React.useState(null),[rows,setRows]=React.useState({});
 const data=useWorkspaces(s=>s);
 const items=data?.items??[];
 async function load(w){
  setRows(r=>({...r,[w.path]:{loading:true}}));
  try{const info=await projectAPI(ctx,'project/inspect-configured',w.path);if(!info.initialized){setRows(r=>({...r,[w.path]:{uninitialized:true}}));return}const list=await projectAPI(ctx,'history/list',info.dir,{});setRows(r=>({...r,[w.path]:{items:list.items??[],errors:list.errors??[]}}))}
  catch(e){setRows(r=>({...r,[w.path]:{error:e.message||'读取失败'}}))}
 }
 // On workflow create/delete, reload the expanded workspace in place so a deleted
 // entry disappears without collapsing the tree.
 React.useEffect(()=>{if(!open||!expanded)return;const refresh=()=>{const w=items.find(x=>x.path===expanded);if(w)load(w)};window.addEventListener('workbench-workflows-changed',refresh);return()=>window.removeEventListener('workbench-workflows-changed',refresh)},[open,expanded,items,ctx]);
 function toggle(w){if(expanded===w.path){setExpanded(null);return}setExpanded(w.path);load(w)}
 function choose(dir,id){navigate(dir,id)}
 const button={...control,width:'100%',textAlign:'left',justifyContent:'flex-start',overflowWrap:'anywhere'};
 const listAction={...button,borderTop:'1px solid var(--dsw-alias-border-l1)',marginTop:6,paddingTop:8,color:'var(--dsw-alias-label-secondary)',fontSize:12};
 return h('div',{style:{position:'relative'}},
  h('button',{type:'button',style:control,title:t('entry'),'aria-label':t('entry'),'aria-expanded':open,onClick:()=>setOpen(v=>!v)},h(Icon),wide?h('span',null,t('entry')):null),
  open?h('div',{style:{position:'absolute',bottom:'100%',left:0,width:300,maxHeight:'min(70vh,560px)',overflow:'auto',zIndex:1000,background:'var(--dsw-alias-bg-layer-1)',color:'var(--dsw-alias-label-primary)',border:'1px solid var(--dsw-alias-border-l2)',borderRadius:8,padding:8,boxShadow:'0 8px 24px rgba(0,0,0,.25)'}},
   h('strong',null,'研发工作台'),
   h('button',{type:'button',style:button,onClick:()=>ctx.layout.selectPanel(panel)},'打开工作台'),
   items.length?items.map(w=>h('div',{key:w.workspaceId??w.path},
    h('button',{type:'button',style:button,'aria-expanded':expanded===w.path,title:w.path,onClick:()=>toggle(w)},(expanded===w.path?'▾ ':'▸ ')+(w.title||w.name||w.path)),
    expanded===w.path?h('div',{style:{paddingLeft:16}},
     rows[w.path]?.loading?'正在读取…'
     :rows[w.path]?.uninitialized?h('button',{type:'button',style:button,onClick:()=>choose(w.path,null)},'未初始化 · 打开项目')
     :rows[w.path]?.error?h('div',{role:'alert'},rows[w.path].error)
     :h(React.Fragment,null,
      (rows[w.path]?.items??[]).map(it=>h('button',{type:'button',key:it.id,style:button,onClick:()=>choose(w.path,it.id)},it.name)),
      rows[w.path]?.errors?.length?h('div',{role:'alert'},'部分工作流读取失败'):null,
      rows[w.path]?.items?.length?null:h('div',null,'暂无工作流'),
      h('button',{type:'button',style:listAction,onClick:()=>choose(w.path,null)},'≡ 打开工作流列表'))):null)):h('div',null,'暂无历史工作区')):null);
}
