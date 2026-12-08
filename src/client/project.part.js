async function projectAPI(ctx,op,dir,input){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),op==='run'?180000:20000);try{const result=await ctx.connection.rpc.call('/api','localDevWorkbench/project',{op,dir,input},controller.signal);if(!result.ok)throw Error(result.error?.message||'DSH 工作台服务未就绪，请重新打开面板。');return result.value}catch(e){if(controller.signal.aborted)throw Error('等待 DSH 响应超时，请重试。');throw e}finally{clearTimeout(timer)}}

function ProjectPanel({ctx,ws,allowPick,allowRegister,allowOpenPath,renderFactorySlot,SessionProvider,renderSlot,onNavigationLock,navigationTarget,consumeNavigation,subscribeNavigation,navigate}){
 const [project,select]=React.useState(null),[workflow,setWorkflow]=React.useState(null),[restoring,setRestoring]=React.useState(false),[draft,setDraft]=React.useState(null),[path,setPath]=React.useState(''),[workspace,setWorkspace]=React.useState(''),[error,fail]=React.useState(''),[message,status]=React.useState(''),[opening,setOpening]=React.useState(false),[catalog,setCatalog]=React.useState([]),[catalogState,setCatalogState]=React.useState('loading'),[historyWarning,setHistoryWarning]=React.useState(''),[rememberWarning,setRememberWarning]=React.useState(''),[nativeOpening,setNativeOpening]=React.useState(false),[nativeMessage,setNativeMessage]=React.useState('');
 const gate=React.useRef(false),heading=React.useRef(null),restoreGeneration=React.useRef(0),nativeGate=React.useRef(false),nativeSeq=React.useRef(0),leaveWorkflowRef=React.useRef(null),flushWorkflowRef=React.useRef(null);
 const [confirm,confirmDialog]=useConfirm();
 const [nav,setNav]=React.useState(()=>navigationTarget());
 React.useEffect(()=>subscribeNavigation(()=>setNav(navigationTarget())),[subscribeNavigation,navigationTarget]);
 const lastKey='dev-workbench.last-project.v1';
 function saveLast(dir){try{localStorage.setItem(lastKey,dir);return true}catch{return false}}
 function loadLast(){try{return localStorage.getItem(lastKey)}catch{return null}}
 const page=project?'workbench':draft?'setup':'open';React.useEffect(()=>{onNavigationLock(!!workflow);return()=>onNavigationLock(false)},[!!workflow,onNavigationLock]);
 React.useEffect(()=>{let ok=true;projectAPI(ctx,'models').then(v=>{if(ok){setCatalog(v);setCatalogState('ready')}}).catch(()=>{if(ok)setCatalogState('error')});return()=>{ok=false}},[ctx]);
 React.useEffect(()=>{heading.current?.focus()},[page]);
 React.useEffect(()=>{
  if(navigationTarget())return;
  const dir=loadLast();if(!dir)return;
  const generation=++restoreGeneration.current;setRestoring(true);setOpening(true);status('正在恢复上次打开的项目…');
  projectAPI(ctx,'open',dir).then(snapshot=>{if(restoreGeneration.current!==generation)return;if(!snapshot?.dir||!snapshot.stages||!Array.isArray(snapshot.rules)||snapshot.initialized!==true)throw Error('项目配置不可用');setPath(snapshot.dir);select(snapshot);status('')}).catch(e=>{if(restoreGeneration.current!==generation)return;status('');fail('无法恢复上次项目（'+dir+'），请重新选择：'+(e.message||'项目不可用'))}).finally(()=>{if(restoreGeneration.current===generation){setOpening(false);setRestoring(false)}});
  return()=>{restoreGeneration.current++};
 },[ctx]);
 const lastWorkflowKey=dir=>'dev-workbench.last-workflow.v1:'+dir;
 const workflowRestoreAttempted=React.useRef(null),workflowPickSeq=React.useRef(0);
 function openWorkflow(r){workflowPickSeq.current++;try{if(project)localStorage.setItem(lastWorkflowKey(project.dir),r.id)}catch{} setWorkflow(r)}
 React.useEffect(()=>{
  const dir=project?.dir;
  if(nav)return;
  if(!dir){workflowRestoreAttempted.current=null;return}
  if(workflowRestoreAttempted.current===dir)return;
  workflowRestoreAttempted.current=dir;
  let id=null;try{id=localStorage.getItem(lastWorkflowKey(dir))}catch{}
  if(!id)return;
  let alive=true;const seq=workflowPickSeq.current;
  (async()=>{try{const r=await projectAPI(ctx,'history/load',dir,{id});validateWorkflowState(r.state);if(alive&&workflowPickSeq.current===seq)setWorkflow(r)}catch(e){try{localStorage.removeItem(lastWorkflowKey(dir))}catch{}}})();
  return()=>{alive=false};
 },[project?.dir,ctx]);
 React.useEffect(()=>{if(!nav)return;let alive=true;const generation=++restoreGeneration.current;setOpening(true);fail('');status('正在打开工作区…');(async()=>{try{await flushWorkflowRef.current?.()}catch{}try{const snapshot=await projectAPI(ctx,'inspect',nav.dir);if(!alive||generation!==restoreGeneration.current)return;setWorkflow(null);setDraft(null);setPath(snapshot.dir);if(!snapshot.initialized){setDraft(snapshot);select(null);return}let record=null;if(nav.id){record=await projectAPI(ctx,'history/load',snapshot.dir,{id:nav.id});validateWorkflowState(record.state)}if(!alive||generation!==restoreGeneration.current)return;commitProject(snapshot);workflowRestoreAttempted.current=snapshot.dir;if(record){try{localStorage.setItem(lastWorkflowKey(snapshot.dir),record.id)}catch{}setWorkflow(record)}}catch(e){if(alive)fail('打开失败：'+(e.message||'未知错误'))}finally{if(alive){setOpening(false);status('');consumeNavigation();setNav(null)}}})();return()=>{alive=false}},[nav,ctx]);
 function commitProject(snapshot){if(!saveLast(snapshot.dir))setRememberWarning('项目已打开，但浏览器无法保存上次项目，下次需要重新选择。');else setRememberWarning('');select(snapshot)}
 async function task(label,fn){if(gate.current)return;gate.current=true;setOpening(true);fail('');status(label);try{await fn()}catch(e){status('');fail(e.message||String(e))}finally{gate.current=false;setOpening(false)}}
 async function remember(snapshot){
  setHistoryWarning('');
  if(ws.items.some(w=>w.path===snapshot.dir))return;
  try{if(!allowRegister)throw Error('当前账户没有创建工作区的权限');await ctx.workspaces.create({path:snapshot.dir})}
  catch(e){const reason=e?.rpcError?.message||e?.message||'未知错误';setHistoryWarning('项目已打开，但未能加入历史工作区：'+reason+'。可以在 DSH 工作区中手动添加此目录。')}
 }
 function open(source,value){task(source==='picker'?'等待选择目录…':'正在检查项目配置…',async()=>{
  const picker=globalThis.__DSH_DIRECTORY_PICKER__;
  const p=source==='picker'?(picker?await picker.pick():await ctx.uiWorkspace.pickDirectory()):value.trim();
  if(!p){status('未选择目录。');return}
  setPath(p);status('正在检查：'+p);
  const snapshot=await projectAPI(ctx,'inspect',p);
  if(!snapshot?.dir||!snapshot.stages||!Array.isArray(snapshot.rules)||typeof snapshot.initialized!=='boolean')throw Error('宿主没有返回有效的项目配置。');
  setPath(snapshot.dir);status('');if(snapshot.initialized){commitProject(snapshot);if(source!=='workspace')void remember(snapshot)}else setDraft(snapshot);
 })}
 React.useEffect(()=>{nativeSeq.current++;nativeGate.current=false;setNativeOpening(false);setNativeMessage('');return()=>{nativeSeq.current++}},[project?.dir]);
 async function openProjectDirectory(){
  if(!project||nativeGate.current||!allowOpenPath)return;const seq=nativeSeq.current;nativeGate.current=true;setNativeOpening(true);setNativeMessage('');
  try{const available=await ctx.remote.session.canOpenWorkspacePath();if(!available.ok)throw Error(available.error?.message||'无法检查桌面打开能力');if(!available.value)throw Error('当前环境不支持在桌面打开目录');if(nativeSeq.current!==seq)return;const result=await ctx.remote.session.openWorkspacePath({path:project.dir});if(!result.ok)throw Error(result.error?.message||'系统未能打开目录');if(nativeSeq.current===seq)setNativeMessage('已请求系统打开项目目录。')}
  catch(e){if(nativeSeq.current===seq)setNativeMessage('打开项目失败：'+(e.message||'无法连接宿主'))}
  finally{if(nativeSeq.current===seq){nativeGate.current=false;setNativeOpening(false)}}
 }
 function save(e){e.preventDefault();task('正在保存项目配置…',async()=>{
  const snapshot=await projectAPI(ctx,'initialize',draft.dir,{stages:draft.stages,rules:draft.rules});
  if(snapshot?.initialized!==true)throw Error('未收到配置保存成功的确认，请重新打开该目录。');
  setDraft(null);commitProject(snapshot);status('');void remember(snapshot);
 })}
 const v=n=>'var(--dsw-alias-'+n+')',edge='1px solid '+v('border-l1'),fg=v('label-primary'),muted=v('label-secondary');
 const field={width:'100%',minWidth:0,boxSizing:'border-box',background:v('bg-base'),color:fg,border:edge,borderRadius:8,padding:'8px 10px',font:'inherit'};
 const shell={maxWidth:1060,margin:'0 auto',padding:'clamp(16px,4vw,44px)',color:fg,display:'grid',gap:18};
 const card={minWidth:0,display:'grid',alignContent:'start',gap:10,border:edge,borderRadius:12,padding:'16px',background:v('bg-layer-1')};
 const headingStyle={margin:0,overflowWrap:'anywhere'};
 const hint=x=>h('small',{style:{color:muted,overflowWrap:'anywhere'}},x);
 const label=(name,el)=>h('label',{style:{display:'grid',gap:4}},hint(name),el);
 const btn=(label,opts={})=>h('button',{type:'button',...opts,disabled:opening||opts.disabled,style:{...field,width:'auto',justifySelf:'start',background:opts.type==='submit'?v('bg-layer-2'):v('bg-layer-1'),cursor:opening||opts.disabled?'default':'pointer'}},label);
 const notice=h(React.Fragment,null,message?h('div',{role:'status',style:{overflowWrap:'anywhere'}},message):null,error?h('div',{role:'alert',style:{color:v('state-error-primary'),overflowWrap:'anywhere'}},error):null);
 // Definite height (not min-height) so the embed split's flex:1 chain resolves against the viewport; OFF views set flexShrink:0 and overflow into the Page scroll container instead of being compressed.
 if(project)return h('div',{style:{display:'flex',flexDirection:'column',height:'100%'}},h('header',{style:{flex:'none',padding:'12px clamp(14px,3vw,42px)',borderBottom:edge,color:fg,display:'grid',gap:4}},h('div',{style:{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',minWidth:0}},h('span',{ref:heading,tabIndex:-1,style:{fontWeight:600,flexShrink:0}},'【当前项目】'),h('span',{style:{overflowWrap:'anywhere',userSelect:'text'}},project.dir),h('button',{type:'button',disabled:nativeOpening||!allowOpenPath,title:allowOpenPath?'在系统文件管理器中打开项目目录':'当前账户没有打开目录的权限',style:{...field,width:'auto',cursor:nativeOpening||!allowOpenPath?'default':'pointer'},onClick:openProjectDirectory},nativeOpening?'正在打开…':'打开项目'),h('button',{type:'button',title:'返回项目选择页',style:{...field,width:'auto',justifySelf:'start',cursor:'pointer'},onClick:async()=>{try{if(flushWorkflowRef.current)await flushWorkflowRef.current()}catch(e){setNativeMessage('保存未完成，无法返回：'+(e.message||'未知错误'));return}restoreGeneration.current++;nativeSeq.current++;setWorkflow(null);select(null);setHistoryWarning('');setRememberWarning('');fail('');status('')}},'返回项目选择页'),workflow?h('button',{type:'button',className:'wb-btn',onClick:()=>leaveWorkflowRef.current?.(),style:{...field,width:'auto',cursor:'pointer'}},'返回工作流列表'):null),nativeMessage?h('div',{role:'status',style:{color:muted,overflowWrap:'anywhere'}},nativeMessage):null,historyWarning?h('div',{role:'alert',style:{color:v('state-warn-primary'),overflowWrap:'anywhere'}},historyWarning):null,rememberWarning?h('div',{role:'alert',style:{color:v('state-warn-primary'),overflowWrap:'anywhere'}},rememberWarning):null),workflow?h(Workbench,{key:workflow.id,ctx,project,onProject:select,catalog,workflow,renderFactorySlot,SessionProvider,renderSlot,onCloseWorkflow:()=>setWorkflow(null),leaveRef:leaveWorkflowRef,flushRef:flushWorkflowRef}):h(WorkflowHome,{ctx,project,onOpen:openWorkflow}),confirmDialog);
 if(!draft)return h('section',{style:shell,'aria-busy':opening},h('h1',{ref:heading,tabIndex:-1,style:headingStyle},'打开研发工作台'),hint('打开已有项目，或选择一个目录开始首次配置。成功打开后，目录将加入 DSH 历史工作区。'),notice,restoring?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>{restoreGeneration.current++;setOpening(false);setRestoring(false);status('已取消恢复，请选择项目。')}},'取消恢复，选择其他项目'):null,
  h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:12}},
   h('section',{style:card},h('h2',{style:{...headingStyle,fontSize:17}},'打开历史工作区'),hint('从 DSH 已登记的工作区中选择。'),label('工作区',h('select',{value:workspace,disabled:opening||!ws.items.length,style:field,onChange:e=>setWorkspace(e.target.value)},h('option',{value:''},ws.items.length?'请选择工作区':ws.state==='error'?'工作区列表加载失败':ws.phase==='ready'?'暂无历史工作区':'正在加载工作区…'),...ws.items.map(w=>h('option',{key:w.workspaceId,value:w.path},w.title+' — '+w.path)))),btn('打开工作区',{disabled:!workspace||!ws.items.some(w=>w.path===workspace),onClick:()=>open('workspace',workspace)})),
   h('section',{style:card},h('h2',{style:{...headingStyle,fontSize:17}},'选择目录'),hint(allowPick?'从文件夹选择器中浏览本地目录。':'当前环境不可使用文件夹选择器，请改用打开路径。'),btn('选择目录…',{disabled:!allowPick,onClick:()=>open('picker')})),
   h('form',{style:card,onSubmit:e=>{e.preventDefault();if(path.trim())open('path',path)}},h('h2',{style:{...headingStyle,fontSize:17}},'打开路径'),hint('输入项目目录的绝对路径。'),label('项目绝对路径',h('input',{value:path,disabled:opening,style:field,onChange:e=>setPath(e.target.value),placeholder:'例如 D:\\Workspace\\my-project'})),btn('打开路径',{type:'submit',disabled:!path.trim()}))));
 const names=['方案分析','代码实现','代码验收','代码提交'];
 const change=(key,field,value)=>setDraft(old=>({...old,stages:{...old.stages,[key]:{...old.stages[key],[field]:value}}}));
 return h('form',{style:shell,onSubmit:save,'aria-busy':opening},h('div',{style:{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}},h('h1',{ref:heading,tabIndex:-1,style:{...headingStyle,flex:'1 1 260px'}},'首次配置研发工作台'),btn('放弃配置并返回',{onClick:()=>{setDraft(null);fail('');status('')}})),h('div',{style:{overflowWrap:'anywhere',userSelect:'text'}},draft.dir),hint('未找到 .dsh/work-follow。四个阶段已填入默认值，可按需修改；只有保存后才创建配置目录并进入工作台。'),catalogState==='loading'?hint('正在加载模型列表；也可先使用本地模式。'):catalogState==='error'?hint('模型列表加载失败，可先使用本地模式，之后再更改。'):null,
  h('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,320px),1fr))',gap:12}},...names.map((name,i)=>{
   const key='stage-'+(i+1),s=draft.stages[key];const models=[{id:'local:template',label:'本地模式 · 不调用 AI'},...catalog];if(!models.some(m=>m.id===s.model))models.push({id:s.model,label:s.model});
   return h('section',{key,style:card},h('h2',{style:{...headingStyle,fontSize:17}},(i+1)+' · '+name),label('阶段描述（仅展示）',h('input',{required:true,value:s.description,disabled:opening,style:field,onChange:e=>change(key,'description',e.target.value)})),label('阶段模型',h('select',{value:s.model,disabled:opening,style:field,onChange:e=>change(key,'model',e.target.value)},...models.map(m=>h('option',{key:m.id,value:m.id},m.label)))),label('产物目录（相对项目根目录，留空不落盘）',h('input',{value:s.artifactDir??'',disabled:opening,style:field,onChange:e=>change(key,'artifactDir',e.target.value.trim()?e.target.value:null)})),h('details',null,h('summary',{},'查看工作台内置阶段约束'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},draft.rules[i])));
  })),notice,btn(opening?'正在保存…':'保存配置并进入工作台',{type:'submit'}));
}
