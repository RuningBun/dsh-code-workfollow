function useRemoteBranches(ctx,dir,workflowId,enabled){
 const [items,setItems]=React.useState([]),[choice,setChoice]=React.useState(''),[status,setStatus]=React.useState(''),[refresh,setRefresh]=React.useState(0);
 React.useEffect(()=>{
  if(!enabled){setItems([]);setChoice('');setStatus('');return}
  let alive=true;setStatus('正在自动查询远端分支…');
  projectAPI(ctx,'git/remote-branches',dir,{workflowId}).then(result=>{if(!alive)return;setItems(result.branches);setChoice(old=>result.branches.some(item=>JSON.stringify([item.remote,item.branch])===old)?old:'');const stale=result.staleRemotes??[];setStatus(stale.length?'部分远端无法连接：'+stale.join('、')+'；显示其本地缓存，可能不是最新。':result.branches.length?'已自动获取远端分支。':'未找到远端分支，请检查远端仓库配置。')}).catch(e=>{if(alive)setStatus('读取远端分支失败：'+(e.message||'未知错误')+'；请检查服务是否已更新并重试。')});
  return()=>{alive=false};
 },[ctx,dir,workflowId,enabled,refresh]);
 const selected=items.find(item=>JSON.stringify([item.remote,item.branch])===choice)||null;
 return {items,choice,setChoice,selected,status,reload:()=>setRefresh(n=>n+1)};
}
function RemoteBranchSelector({data,disabled,field}){
 return h('div',{style:{display:'grid',gap:6}},h('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},h('select',{'aria-label':'合并请求目标分支',style:{...field,width:'auto'},value:data.choice,disabled:disabled||!data.items.length,onChange:e=>data.setChoice(e.target.value)},h('option',{value:''},'选择远端 / 目标分支'),...data.items.map(item=>{const key=JSON.stringify([item.remote,item.branch]);return h('option',{key,value:key},item.remote+' / '+item.branch)})),h('button',{type:'button',disabled,onClick:data.reload},'刷新分支列表')),h('small',{role:'status'},data.status));
}
