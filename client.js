window.__ModuleLoader__.load({id:'@local/dev-workbench',factory(require){
const React=require('react'), h=React.createElement;
// Pure state transition for returning to the plan; no file or Git operations.
function revisePlan(state, reason) {
  const note = typeof reason === 'string' ? reason.trim() : '';
  if (!note) throw new Error('请填写需要补充方案的原因。');
  if (!Array.isArray(state.status) || !Array.isArray(state.docs) || state.status[0] !== 'approved' || !state.docs[0]) throw new Error('需要已有已批准方案才能退回补充。');
  const history = Array.isArray(state.revisionHistory) ? state.revisionHistory : [];
  const entry = { reason: note, plan: state.docs[0], superseded: state.docs.slice(1), at: new Date().toISOString() };
  return {...state, stage:0, status:['review','locked','locked','locked'], docs:[state.docs[0],null,null,null], checked:false, implementationEvidence:'', returnNote:note, q:2, revisionHistory:[...history,entry]};
}

// Pure editor boundary checks for independent workflow records.
function validateWorkflowState(state){
 if(!state||typeof state!=='object'||Array.isArray(state))throw Error('工作流内容无效。');
 if(!Number.isInteger(state.stage)||state.stage<0||state.stage>3||!Array.isArray(state.status)||state.status.length!==4||!Array.isArray(state.docs)||state.docs.length!==4||!Array.isArray(state.answers)||state.answers.length!==2)throw Error('工作流进度结构无效。');
 const allowed=['locked','ready','review','approved'];if(!state.status.every(v=>allowed.includes(v)))throw Error('工作流阶段状态无效。');let incomplete=false;for(const value of state.status){if(incomplete&&value!=='locked')throw Error('工作流阶段顺序无效。');if(value!=='approved')incomplete=true}
 if(!Number.isInteger(state.q)||state.q<0||state.q>2||!state.answers.every(v=>typeof v==='string'))throw Error('工作流问答无效。');
 for(const x of state.docs)if(x!==null&&(!x||typeof x!=='object'||typeof x.rendered!=='string'||typeof x.stageRules!=='string'||typeof x.model!=='string'||!(x.path===null||typeof x.path==='string')))throw Error('工作流产物无效。');for(let i=0;i<4;i++)if(['review','approved'].includes(state.status[i])&&!state.docs[i])throw Error('待审阅或已批准阶段缺少产物。');
 if(typeof state.name!=='string'||typeof state.source!=='string'||typeof state.desc!=='string'||typeof state.returnNote!=='string'||typeof state.checked!=='boolean'||!Number.isInteger(state.file)||state.file<0||state.file>2)throw Error('工作流内容字段无效。');
 if(state.revisionHistory!==undefined&&(!Array.isArray(state.revisionHistory)||state.revisionHistory.some(x=>!x||typeof x.reason!=='string'||!x.plan||typeof x.plan.rendered!=='string'||!Array.isArray(x.superseded))))throw Error('工作流返工内容无效。');
 return state;
}
function canSwitchWorkflow({dirty,saving,activeJob}){return !dirty&&!saving&&!activeJob}

// Pure extraction/accumulation of DSH assistant output for the workbench session view.
// Records are SessionEventEntry rows newest-first; only visible text blocks are kept.
function assistantTextFromRecords(records){let out='';for(const r of records){const ev=r?.event;if(ev?.type!=='assistant/message')continue;const content=ev.data?.message?.content;if(Array.isArray(content))for(const b of content)if(b?.type==='text'&&typeof b.text==='string')out+=b.text;}return out;}
function accumulateSessionOutput(prev,records){const list=Array.isArray(records)?records:[];const fresh=list.filter(r=>(r?.event?.seq??-1)>prev.afterSeq);const text=prev.text+assistantTextFromRecords(fresh.slice().reverse());const afterSeq=list.length?Math.max(prev.afterSeq,...list.map(r=>r?.event?.seq??prev.afterSeq)):prev.afterSeq;return {text,afterSeq};}

function WorkflowHome({ctx,project,onOpen}){
 const [items,setItems]=React.useState([]),[name,setName]=React.useState(''),[busy,setBusy]=React.useState(true),[error,setError]=React.useState(''),[legacy,setLegacy]=React.useState(null);const lock=React.useRef(false),alive=React.useRef(true);
 const v=n=>'var(--dsw-alias-'+n+')',edge='1px solid '+v('border-l1'),field={font:'inherit',color:v('label-primary'),background:v('bg-layer-1'),border:edge,borderRadius:8,padding:'8px 12px'};
 async function load(){setBusy(true);try{const list=await projectAPI(ctx,'history/list',project.dir,{});if(alive.current){setItems(list.items);if(list.errors?.length)setError('部分工作流无法读取，原文件未修改：'+list.errors.map(x=>x.id+'（'+x.message+'）').join('；'))}}catch(e){if(alive.current)setError(e.message)}finally{if(alive.current)setBusy(false)}}
 React.useEffect(()=>{alive.current=true;try{const raw=localStorage.getItem('dev-workbench.project.v3:'+project.dir);if(raw){const parsed=JSON.parse(raw);validateWorkflowState(parsed);setLegacy(parsed)}}catch{setError('旧版浏览器进度无法读取；未覆盖任何数据。')};load();return()=>{alive.current=false}},[project.dir]);
 async function run(fn){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await fn()}catch(e){if(alive.current)setError(e.message)}finally{lock.current=false;if(alive.current)setBusy(false)}}
 const blank=()=>({stage:0,status:['ready','locked','locked','locked'],name:'',source:'',answers:['',''],q:0,docs:[null,null,null,null],checked:false,desc:'',returnNote:'',file:0});
 const btn=(text,onClick,disabled=false)=>h('button',{type:'button',style:field,disabled:busy||disabled,onClick},text);
 return h('section',{style:{padding:'clamp(16px,3vw,36px)',display:'grid',gap:14,maxWidth:1000,margin:'0 auto',color:v('label-primary')}},h('h1',{},'工作流列表'),h('p',{},'每个工作流独立保存一份当前进度；调整旧工作流不会自动修改其他工作流。'),error?h('div',{role:'alert',style:{color:v('state-error-primary')}},error):null,
 h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{const r=await projectAPI(ctx,'history/create',project.dir,{name,state:blank()});onOpen(r)})},style:{display:'flex',gap:8,flexWrap:'wrap'}},h('input',{style:{...field,flex:'1 1 260px'},required:true,value:name,disabled:busy,placeholder:'新工作流名称',onChange:e=>setName(e.target.value)}),h('button',{type:'submit',style:field,disabled:busy||!name.trim()},'新建工作流')),
 legacy?h('div',{style:{border:edge,padding:14,borderRadius:10}},h('strong',{},'发现旧版浏览器进度'),h('p',{},'可以复制成一个独立工作流；旧进度不会删除；再次点击会产生独立副本，请勿重复导入。若旧版任务仍在运行，请先等待结束。'),btn('导入旧进度',()=>run(async()=>{const pending=localStorage.getItem('dev-workbench.project.v3:'+project.dir+':active-task-v1');if(pending)throw Error('旧版任务状态尚未确认，请先回到旧版本处理。');const active=await projectAPI(ctx,'active',project.dir,{});if(active.state!=='none')throw Error('该项目仍有运行中的任务，请先停止或等待完成。');if(!window.confirm('将复制旧进度为新的独立工作流；再次导入会产生副本。继续吗？'))return;const r=await projectAPI(ctx,'history/create',project.dir,{name:legacy.name||'导入的工作流',state:legacy});onOpen(r)}))):null,
 h('div',{style:{display:'grid',gap:10}},busy?h('div',{role:'status'},'正在读取工作流…'):items.length===0?h('p',{},'暂无工作流，请输入名称新建。'):items.map(w=>h('article',{key:w.id,style:{border:edge,borderRadius:10,padding:14,display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}},h('div',{style:{flex:'1 1 260px',minWidth:0}},h('strong',{},w.name),h('div',{style:{color:v('label-secondary'),fontSize:12}},'阶段：'+(['方案分析','代码实现','代码验收','代码提交'][w.stage]??'未知')+' · 状态：'+({'ready':'可执行','review':'待审阅','approved':'已批准','locked':'未解锁'}[w.status]??'未知')+' · 保存：'+new Date(w.updatedAt).toLocaleString())),btn('打开',()=>run(async()=>{const r=await projectAPI(ctx,'history/load',project.dir,{id:w.id});validateWorkflowState(r.state);onOpen(r)})),btn('删除',()=>{if(!window.confirm('确定删除工作流“'+w.name+'”？此操作不可撤销。只删除已保存的工作流记录，不删除已归档的文档。'))return;run(async()=>{await projectAPI(ctx,'history/delete',project.dir,{id:w.id,revision:w.revision});setItems(items=>items.filter(item=>item.id!==w.id))})})))));
}

async function projectAPI(ctx,op,dir,input){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),op==='run'?180000:20000);try{const result=await ctx.connection.rpc.call('/api','localDevWorkbench/project',{op,dir,input},controller.signal);if(!result.ok)throw Error(result.error?.message||'DSH 工作台服务未就绪，请重新打开面板。');return result.value}catch(e){if(controller.signal.aborted)throw Error('等待 DSH 响应超时，请重试。');throw e}finally{clearTimeout(timer)}}

function ProjectPanel({ctx,ws,allowPick,allowRegister,allowOpenPath,renderFactorySlot,SessionProvider,onNavigationLock}){
 const [project,select]=React.useState(null),[workflow,setWorkflow]=React.useState(null),[restoring,setRestoring]=React.useState(false),[draft,setDraft]=React.useState(null),[path,setPath]=React.useState(''),[workspace,setWorkspace]=React.useState(''),[error,fail]=React.useState(''),[message,status]=React.useState(''),[opening,setOpening]=React.useState(false),[catalog,setCatalog]=React.useState([]),[catalogState,setCatalogState]=React.useState('loading'),[historyWarning,setHistoryWarning]=React.useState(''),[rememberWarning,setRememberWarning]=React.useState(''),[nativeOpening,setNativeOpening]=React.useState(false),[nativeMessage,setNativeMessage]=React.useState('');
 const gate=React.useRef(false),heading=React.useRef(null),restoreGeneration=React.useRef(0),nativeGate=React.useRef(false),nativeSeq=React.useRef(0);
 const lastKey='dev-workbench.last-project.v1';
 function saveLast(dir){try{localStorage.setItem(lastKey,dir);return true}catch{return false}}
 function loadLast(){try{return localStorage.getItem(lastKey)}catch{return null}}
 const page=project?'workbench':draft?'setup':'open';React.useEffect(()=>{onNavigationLock(!!workflow);return()=>onNavigationLock(false)},[!!workflow,onNavigationLock]);
 React.useEffect(()=>{let ok=true;projectAPI(ctx,'models').then(v=>{if(ok){setCatalog(v);setCatalogState('ready')}}).catch(()=>{if(ok)setCatalogState('error')});return()=>{ok=false}},[ctx]);
 React.useEffect(()=>{heading.current?.focus()},[page]);
 React.useEffect(()=>{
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
  if(!dir){workflowRestoreAttempted.current=null;return}
  if(workflowRestoreAttempted.current===dir)return;
  workflowRestoreAttempted.current=dir;
  let id=null;try{id=localStorage.getItem(lastWorkflowKey(dir))}catch{}
  if(!id)return;
  let alive=true;const seq=workflowPickSeq.current;
  (async()=>{try{const r=await projectAPI(ctx,'history/load',dir,{id});validateWorkflowState(r.state);if(alive&&workflowPickSeq.current===seq)setWorkflow(r)}catch(e){try{localStorage.removeItem(lastWorkflowKey(dir))}catch{}}})();
  return()=>{alive=false};
 },[project?.dir,ctx]);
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
 if(project)return h(React.Fragment,null,h('header',{style:{padding:'12px clamp(14px,3vw,42px)',borderBottom:edge,color:fg,display:'grid',gap:4}},h('div',{ref:heading,tabIndex:-1,style:{fontWeight:600}},'当前项目'),h('div',{style:{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',minWidth:0}},h('span',{style:{overflowWrap:'anywhere',userSelect:'text'}},project.dir),h('button',{type:'button',disabled:nativeOpening||!allowOpenPath,title:allowOpenPath?'在系统文件管理器中打开项目目录':'当前账户没有打开目录的权限',style:{...field,width:'auto',cursor:nativeOpening||!allowOpenPath?'default':'pointer'},onClick:openProjectDirectory},nativeOpening?'正在打开…':'打开项目')),nativeMessage?h('div',{role:'status',style:{color:muted,overflowWrap:'anywhere'}},nativeMessage):null,historyWarning?h('div',{role:'alert',style:{color:v('state-warn-primary'),overflowWrap:'anywhere'}},historyWarning):null,rememberWarning?h('div',{role:'alert',style:{color:v('state-warn-primary'),overflowWrap:'anywhere'}},rememberWarning):null,h('button',{type:'button',disabled:!!workflow,title:workflow?'请先保存并返回工作流列表':'返回项目选择页',style:{...field,width:'auto',justifySelf:'start',cursor:'pointer'},onClick:()=>{if(!workflow&&window.confirm('返回项目选择页？')){restoreGeneration.current++;nativeSeq.current++;setWorkflow(null);select(null);setHistoryWarning('');setRememberWarning('');fail('');status('')}}},'返回项目选择页')),workflow?h(Workbench,{key:workflow.id,ctx,project,onProject:select,catalog,workflow,renderFactorySlot,SessionProvider,onCloseWorkflow:()=>setWorkflow(null)}):h(WorkflowHome,{ctx,project,onOpen:openWorkflow}));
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

function Workbench({ctx,project,onProject,catalog,workflow,renderFactorySlot,SessionProvider,onCloseWorkflow}){
 const names=['方案分析','代码实现','代码验收','代码提交'], stateText={ready:'可执行',review:'待你审阅',approved:'已批准',locked:'未解锁'}, key='dev-workbench.project.v3:'+project.dir+':workflow:'+workflow.id;
 const blank=()=>({stage:0,status:['ready','locked','locked','locked'],name:'',source:'',answers:['',''],q:0,docs:[null,null,null,null],checked:false,desc:'',returnNote:'',file:0});
 const [staleCache,setStaleCache]=React.useState(()=>{try{const cached=JSON.parse(localStorage.getItem(key));return cached&&cached.revision!==workflow.revision?cached:null}catch{return null}}),[d,sd]=React.useState(()=>{validateWorkflowState(workflow.state);try{const cached=JSON.parse(localStorage.getItem(key));if(cached?.revision===workflow.revision)return validateWorkflowState(cached.state)}catch{}return workflow.state}),[savedState,setSavedState]=React.useState(()=>JSON.stringify(workflow.state)),[recordRevision,setRecordRevision]=React.useState(workflow.revision),[saveError,setSaveError]=React.useState(''),saveGate=React.useRef(false),recordRevisionRef=React.useRef(workflow.revision);
 const pendingKey=key+':active-task-v1';
 const draftKey='dev-workbench.project.v3:'+project.dir+':config-v3';const [restored]=React.useState(()=>{try{const v=JSON.parse(localStorage.getItem(draftKey));if(v?.dir===project.dir&&typeof v.revision==='string'&&['stage-1','stage-2','stage-3','stage-4'].every(k=>v.stages?.[k]&&typeof v.stages[k].model==='string')&&v.rules?.length===4)return v}catch{}return null});const [cfg,sc]=React.useState(restored?{...restored,rules:project.rules}:project),[dirty,unsaved]=React.useState(!!restored),[busy,working]=React.useState(''),[msg,note]=React.useState(''),[reason,reasonSet]=React.useState(null),[planReason,setPlanReason]=React.useState(null),[storable,storage]=React.useState(true),[activeJob,setActiveJob]=React.useState({state:'checking'}),[stopBusy,setStopBusy]=React.useState(false),gate=React.useRef(false),jobGate=React.useRef(true),mounted=React.useRef(true);const i=d.stage,s=d.status[i],stageKey=j=>'stage-'+(j+1),selected=cfg.stages[stageKey(i)],patch=p=>sd(v=>({...v,...p}));
 React.useEffect(()=>{try{if(!staleCache)localStorage.setItem(key,JSON.stringify({revision:recordRevision,state:d}));storage(true)}catch{storage(false)}},[key,d,recordRevision]);const configRef=React.useRef(cfg),dirtyRef=React.useRef(dirty),configSaving=React.useRef(false),configFailed=React.useRef(false),editVersion=React.useRef(0),[configStatus,setConfigStatus]=React.useState(restored?'pending':'saved'),[configError,setConfigError]=React.useState(''),[retryConfig,setRetryConfig]=React.useState(0);
 function cacheConfig(value){try{localStorage.setItem(draftKey,JSON.stringify(value))}catch{note('配置草稿未能缓存，请勿关闭页面。')}}
 function updateConfig(next){configRef.current=next;dirtyRef.current=true;editVersion.current++;sc(next);unsaved(true);cacheConfig(next);if(!configFailed.current)setConfigStatus('pending')}
 function changeStage(k,v){const p=configRef.current;updateConfig({...p,stages:{...p.stages,[stageKey(i)]:{...p.stages[stageKey(i)],[k]:v}}})}
 React.useEffect(()=>{if(!dirty||configFailed.current||configSaving.current)return;const timer=setTimeout(async()=>{if(configSaving.current||configFailed.current||!dirtyRef.current)return;configSaving.current=true;setConfigStatus('saving');const snapshot=configRef.current,version=editVersion.current;try{const result=await projectAPI(ctx,'save',project.dir,snapshot);const {dir,stages,rules,revision}=result,p={dir,stages,rules,revision};if(!mounted.current)return;onProject(p);if(editVersion.current===version){configRef.current=p;dirtyRef.current=false;sc(p);unsaved(false);setConfigStatus('saved');try{localStorage.removeItem(draftKey)}catch{}}else{const next={...configRef.current,revision};configRef.current=next;sc(next);cacheConfig(next);setConfigStatus('pending')}}catch(e){if(mounted.current){configFailed.current=true;setConfigError(e.message||'保存失败');setConfigStatus('error');cacheConfig(configRef.current)}}finally{configSaving.current=false}},600);return()=>clearTimeout(timer)},[cfg,dirty,retryConfig,ctx,project.dir,draftKey]);
 async function task(label,fn){if(gate.current||jobGate.current||activeJob)return;gate.current=true;working(label);note('');try{await fn()}catch(e){note(e.message||'操作失败，阶段未推进。')}finally{gate.current=false;working('');}}
 const files=['filter.ts','Inventory.tsx','filter.test.ts'],diffs=['− return items;\n+ return query ? items.filter(i => i.name.includes(query)) : items;','− <ItemList items={items} />\n+ <ItemList items={filter(items, query)} />','+ expect(filter(items, "")).toEqual(items);\n+ expect(filter(items, "不存在")).toEqual([]);'];
 function material(j){const latest=Array.isArray(d.revisionHistory)?d.revisionHistory.at(-1):null;const previous=j&&d.docs[j-1]?'【上一阶段已批准文档 · '+names[j-1]+'】\n'+d.docs[j-1].rendered:'';return ['需求来源：'+(d.name||'手动输入'),d.source,'范围：'+d.answers[0],'验收标准：'+d.answers[1],previous,j===0&&latest?'【上一版已批准方案，仅供修订参考】\n'+latest.plan.rendered:null,j===2&&d.docs[0]?'【第一阶段已批准 AIPlan】\n'+d.docs[0].rendered:null,j===1?'仅示例差异，未修改项目：\n'+files.map((f,n)=>f+'\n'+diffs[n]).join('\n'):null,j===2?'工作台未自行运行自动化测试；仅依据操作者提供的可核对结果，不得声称工作台已执行测试。':null,j===3?'提交说明草案（不运行 Git）：'+d.desc:null,d.returnNote&&(j===0||j===1)?'返工要求：'+d.returnNote:null].filter(Boolean).join('\n\n')}
 async function generate(j,revisionNote=''){
  if(dirtyRef.current||configSaving.current||configFailed.current)throw Error('请等待项目配置自动保存。');if(staleCache)throw Error('存在其他版本浏览器草稿，请先核对备份。');if(jobGate.current||activeJob)throw Error('已有阶段任务，请先等待结束。');
  const c=await projectAPI(ctx,'open',project.dir);if(dirtyRef.current||configSaving.current||configFailed.current)throw Error('项目配置尚未保存，未启动任务。');if(c.revision!==configRef.current.revision)throw Error('磁盘配置已变更，请重新加载并核对。');
  const content=material(j)+(revisionNote?'\n\n【当前待审方案】\n'+d.docs[0].rendered+'\n\n【本次修改意见】\n'+revisionNote+'\n请依据修改意见修订当前方案，保留仍然适用的内容。':'');
  const taskId=crypto.randomUUID(),pending={taskId,stage:j,dir:project.dir,...(revisionNote?{revisionNote}: {})};acceptedTask.current=null;
  try{localStorage.setItem(pendingKey,JSON.stringify(pending))}catch{throw Error('无法保存任务恢复信息；为避免失去停止控制，未启动任务。')}
  jobGate.current=true;setActiveJob({...pending,state:'starting'});note('正在启动阶段任务…');
  try{const started=await projectAPI(ctx,'start',project.dir,{taskId,workflowId:workflow.id,stage:j,title:names[j]+' · '+(workflow.name||d.name||'需求').slice(0,110),content,revision:c.revision,allowModel:c.stages[stageKey(j)].model,...(j===2?{implementationEvidence:d.implementationEvidence??''}:{})});if(started.taskId!==taskId)throw Error('宿主返回了不匹配的任务标识。');if(mounted.current){setActiveJob({...pending,...started});if(['completed','cancelled','failed'].includes(started.state))finishJob(started)}}
  catch(e){if(mounted.current){setActiveJob({...pending,state:'uncertain'});note('启动状态不确定：'+(e.message||'连接失败')+'。请查询任务，勿重复启动。')}}
 }
 const acceptedTask=React.useRef(null);
 function finishJob(job){
  if(!job||!['completed','cancelled','failed'].includes(job.state))return;if(job.workflowId!==workflow.id){setActiveJob({state:'foreign',stage:job.stage});note('任务不属于当前工作流，未导入结果。');return}
  if(acceptedTask.current===job.taskId)return;acceptedTask.current=job.taskId;
  if(job.state==='completed'){
   const r=job.value,j=job.stage;if(!r||!Number.isInteger(j)||j<0||j>3||typeof r.rendered!=='string'){acceptedTask.current=null;setActiveJob(v=>({...v,state:'uncertain'}));note('任务已完成，但结果无效，请勿重复启动。');return}
   const docs=d.docs.slice(),status=d.status.slice();docs[j]={path:r.path,rendered:r.rendered,model:r.model,stageRules:r.stageRules,draft:r.draft};status[j]='review';let revisionNote=activeJob?.revisionNote;try{const pending=JSON.parse(localStorage.getItem(pendingKey));if(pending?.taskId===job.taskId)revisionNote=pending.revisionNote}catch{}const history=j===0&&revisionNote&&d.docs[0]?[...(d.revisionHistory??[]),{reason:revisionNote,plan:d.docs[0],superseded:d.docs.slice(1),at:new Date().toISOString()}]:d.revisionHistory;const next={...d,docs,status,stage:j,checked:false,...(j===0?{q:2}:{}),...(history?{revisionHistory:history}:{})};
   try{if(staleCache)throw Error('存在旧草稿');localStorage.setItem(key,JSON.stringify({revision:recordRevisionRef.current,state:next}))}catch{acceptedTask.current=null;setActiveJob(v=>({...v,...job,state:'storage-error'}));note('无法缓存结果，请释放浏览器空间后重试。');return}
   sd(next);if(j===0&&revisionNote)reasonSet(null);note((r.path?'任务已完成，文档已写入：'+r.path:'任务已完成，结果仅在工作台保留。')+(r.cleanupWarning?' '+r.cleanupWarning:''));
  }else note(job.state==='cancelled'?'任务已停止，未生成新的阶段产物。':('任务失败：'+(job.error||'未知错误')+'；阶段未推进。'));
  try{localStorage.removeItem(pendingKey)}catch{}jobGate.current=false;setActiveJob(null);setStopBusy(false);
 }
 React.useEffect(()=>{mounted.current=true;let alive=true;let stored;try{stored=JSON.parse(localStorage.getItem(pendingKey))}catch{};jobGate.current=true;
  (async()=>{try{let job;if(stored?.dir===project.dir&&typeof stored.taskId==='string')job=await projectAPI(ctx,'status',project.dir,{taskId:stored.taskId});else job=await projectAPI(ctx,'active',project.dir,{});if(!alive)return;if(job.state==='none'){jobGate.current=false;setActiveJob(null);return}if(stored?.taskId&&job.taskId===stored.taskId&&job.stage!==undefined&&job.stage!==stored.stage){setActiveJob({...stored,state:'unknown'});note('任务阶段信息不匹配，请先核对产物。');return}if(job.taskId&&job.workflowId===workflow.id&&job.dir===project.dir&&(!stored||stored.taskId!==job.taskId)){try{localStorage.setItem(pendingKey,JSON.stringify({taskId:job.taskId,dir:job.dir,stage:job.stage}))}catch{note('无法保存任务恢复信息，关闭页面后可能无法恢复结果。')}}if(job.state!=='unknown'&&job.workflowId!==workflow.id){setActiveJob({state:'foreign',stage:job.stage});note('另一个工作流有运行中的任务，请打开该工作流处理后再继续。');return}if(job.state==='unknown'){setActiveJob({...stored,state:'unknown'});note('上次任务状态未知，宿主可能已重启；请检查产物后再手动解除。');return}if(job.dir!==project.dir){setActiveJob({...stored,state:'unknown'});note('任务所属项目不匹配，请检查后再解除。');return}jobGate.current=true;setActiveJob(job);if(Number.isInteger(job.stage))sd(prev=>({...prev,stage:job.stage}));if(['completed','cancelled','failed'].includes(job.state))finishJob(job)}catch(e){if(alive){setActiveJob(stored?{...stored,state:'uncertain'}:{dir:project.dir,state:'unreachable'});note('无法确认任务状态：'+(e.message||'连接失败')+'。请先恢复连接。')}}})();
  return()=>{alive=false;mounted.current=false};
 },[ctx,project.dir]);
 React.useEffect(()=>{if(!activeJob?.taskId||!['starting','running','cancelling','uncertain'].includes(activeJob.state))return;let alive=true,timer;const poll=async()=>{try{const job=await projectAPI(ctx,'status',project.dir,{taskId:activeJob.taskId});if(!alive)return;if(job.state==='unknown'){if(activeJob.state==='starting'||activeJob.state==='uncertain'){timer=setTimeout(poll,2500);note('启动或连接尚未确认，正在继续查询；请勿重复启动。');return}setActiveJob(v=>({...v,state:'unknown'}));note('宿主已无法查询该任务；请核对产物后再解除。');return}if(job.dir!==project.dir||job.workflowId!==workflow.id){setActiveJob(v=>({...v,state:'unknown'}));note('任务所属项目不匹配，请核对后解除。');return}if(['completed','cancelled','failed'].includes(job.state)){finishJob(job);return}if(job.state==='cancelling')note('停止请求已送达，等待任务清理。');setActiveJob(v=>({...v,...job}));timer=setTimeout(poll,800)}catch(e){if(alive){setActiveJob(v=>({...v,state:'uncertain'}));note('无法查询任务：'+(e.message||'连接失败')+'。连接恢复后重试。');timer=setTimeout(poll,2500)}}};timer=setTimeout(poll,400);return()=>{alive=false;clearTimeout(timer)}},[ctx,project.dir,activeJob?.taskId,activeJob?.state]);
 const stopGate=React.useRef(false);
 async function stopJob(){if(stopGate.current||!activeJob?.taskId)return;stopGate.current=true;setStopBusy(true);try{const job=await projectAPI(ctx,'cancel',project.dir,{taskId:activeJob.taskId});if(!mounted.current)return;if(job.state!=='unknown'&&(job.dir!==project.dir||job.workflowId!==workflow.id)){setActiveJob(v=>({...v,state:'unknown'}));note('任务所属项目不匹配，请核对后解除。')}else if(['completed','cancelled','failed'].includes(job.state))finishJob(job);else if(job.state==='unknown'){setActiveJob(v=>({...v,state:'unknown'}));note('无法确认任务状态；请检查产物。')}else{setActiveJob(v=>({...v,...job}));note('已发送停止请求，等待宿主确认。')}}catch(e){if(mounted.current){setActiveJob(v=>({...v,state:'uncertain'}));note('停止请求未确认：'+(e.message||'连接失败')+'；任务可能仍在运行。')}}finally{stopGate.current=false;if(mounted.current)setStopBusy(false)}}
 const [sessionJob,setSessionJob]=React.useState(null);
 const sessionGate=React.useRef(false),sessionGeneration=React.useRef(0);
 const [stageSessionId,setStageSessionId]=React.useState(null);
 React.useEffect(()=>{let alive=true;setStageSessionId(null);projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:i}).then(a=>{if(alive)setStageSessionId(a?.sessionId??null);if(alive&&a?.sessionId&&['intent','started'].includes(a.status)){setSessionJob({stage:i,state:'uncertain',sessionId:a.sessionId});note('检测到尚未核对的阶段会话，请查询其实际状态。')}}).catch(()=>{});return()=>{alive=false}},[ctx,project.dir,workflow.id,i]);
 async function collectSession(j,sessionId,revisionNote=''){
  let afterSeq=-1,text='';const generation=++sessionGeneration.current;
  const attempt=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:j});
  if(!Number.isSafeInteger(attempt?.baseline)){setSessionJob({stage:j,state:'uncertain',sessionId});sessionGate.current=false;note('缺少当前请求的输出基线，请在 DSH 会话中核对。');return;}
  afterSeq=attempt.baseline;
  setSessionJob({stage:j,state:'running',sessionId});
  for(let n=0;n<600&&mounted.current;n++){
   const w=await projectAPI(ctx,'session/wait',project.dir,{workflowId:workflow.id,stage:j,afterSeq,timeoutMs:2000,maxMessages:50});
   if(generation!==sessionGeneration.current||!mounted.current)return;
   if(w.output?.truncated){setSessionJob({stage:j,state:'incomplete',sessionId});sessionGate.current=false;note('会话输出超过读取窗口，无法确认完整性；请在 DSH 中核对，未进入审阅。');return;}
   const acc=accumulateSessionOutput({text,afterSeq},w.output?.records??[]);
   text=acc.text;afterSeq=acc.afterSeq;
   if(w.reason==='idle'){
    if(w.attemptStatus!=='finished'){setSessionJob({stage:j,state:'uncertain',sessionId});sessionGate.current=false;note('会话已空闲，但无法确认当前请求的完成状态；请核对 DSH 会话，未进入审阅。');return;}
    if(!text.trim()){setSessionJob({stage:j,state:'incomplete',sessionId});sessionGate.current=false;note('会话结束但没有可确认的正文，未进入审阅，请在 DSH 中核对。');return;}
    const docs=d.docs.slice(),status=d.status.slice();docs[j]={path:null,rendered:text,model:cfg.stages[stageKey(j)].model,stageRules:cfg.rules[j],draft:false};status[j]='review';
    const history=j===0&&revisionNote&&d.docs[0]?[...(d.revisionHistory??[]),{reason:revisionNote,plan:d.docs[0],superseded:d.docs.slice(1),at:new Date().toISOString()}]:d.revisionHistory;
    const next={...d,docs,status,stage:j,checked:false,...(history?{revisionHistory:history}:{})};
    try{if(!staleCache)localStorage.setItem(key,JSON.stringify({revision:recordRevisionRef.current,state:next}))}catch{}
    sd(next);if(j===0&&revisionNote)reasonSet(null);setSessionJob(null);sessionGate.current=false;note(text.trim()?'DSH 会话已完成，结果进入审阅。':'DSH 会话已结束，但没有可见文本输出，请核对会话内容。');return;
   }
   if(w.reason==='input-required'){setSessionJob({stage:j,state:'input-required',sessionId});sessionGate.current=false;note('会话等待审批或输入；请在工作台处理下方请求，或打开对应 DSH 会话。');return;}
   setSessionJob({stage:j,state:'running',sessionId,text});
  }
  setSessionJob({stage:j,state:'running',sessionId});sessionGate.current=false;note('会话仍在运行，可稍后继续等待或停止。');
 }
 async function startSession(j,feedback=''){
  if(sessionGate.current||sessionJob||jobGate.current||activeJob)return;
  if(!d.source.trim())return note('请先输入需求内容或导入策划文件。');
  if(cfg.stages[stageKey(j)].model==='local:template')return note('本地模式不启动 DSH 会话，请先选择模型。');
  if(staleCache)return note('存在其他版本浏览器草稿，请先核对备份。');
  if(dirtyRef.current||configSaving.current||configFailed.current)return note('请等待项目配置自动保存。');
  if(!window.confirm('即将启动当前阶段的 DSH Agent 会话，使用所选模型和项目目录。第二阶段可能根据 DSH 权限修改文件、运行命令；数据会发送给所选模型服务。继续吗？'))return;
  sessionGate.current=true;
  try{
   if(workflowDirty){await persistWorkflow();}
   setSessionJob({stage:j,state:'starting'});note('正在启动 DSH 会话…');
   const started=await projectAPI(ctx,'session/start',project.dir,{workflowId:workflow.id,stage:j,feedback,confirmed:true,configRevision:configRef.current.revision});
   setStageSessionId(started.sessionId);await collectSession(j,started.sessionId,j===0?feedback:'');
  }catch(e){sessionGate.current=false;try{const a=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:j});setSessionJob(a?.sessionId?{stage:j,state:'uncertain',sessionId:a.sessionId}:null)}catch{setSessionJob({stage:j,state:'uncertain'})}note('DSH 会话启动未确认：'+(e.message||'未知错误')+'。请核对会话状态，勿自动重试。');}
 }
 async function resumeSession(j){
  if(sessionGate.current||jobGate.current||activeJob)return;
  sessionGate.current=true;
  try{
   const a=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:j});
   if(!a?.sessionId){sessionGate.current=false;return note('没有可恢复的会话。');}
   note('正在继续等待 DSH 会话…');
   await collectSession(j,a.sessionId);
  }catch(e){setSessionJob(v=>v?{...v,state:'uncertain'}:{stage:j,state:'uncertain'});sessionGate.current=false;note('查询会话失败：'+(e.message||'未知错误'));}
 }
 async function cancelSession(){if(!sessionJob?.sessionId)return;const current=sessionJob;sessionGeneration.current++;sessionGate.current=true;setSessionJob({...current,state:'cancelling'});try{await projectAPI(ctx,'session/cancel',project.dir,{workflowId:workflow.id,stage:current.stage});setSessionJob({...current,state:'cancel-requested'});note('已请求停止；请核对会话实际状态，未将部分输出作为结果。');}catch(e){setSessionJob({...current,state:'uncertain'});note('停止请求结果不确定：'+(e.message||'未知错误'));}finally{sessionGate.current=false}}
 function start(){if(jobGate.current||activeJob||sessionGate.current||sessionJob)return;if(cfg.stages[stageKey(i)].model!=='local:template'){startSession(i);return;}task('执行'+names[i],async()=>{if(!d.source.trim())throw Error('请先输入需求内容或导入策划文件。');if(new TextEncoder().encode(d.source).length>524288)throw Error('需求内容不能超过 512 KiB。');if(staleCache)throw Error('存在其他版本浏览器草稿，请先核对备份。');if(dirtyRef.current||configSaving.current||configFailed.current)throw Error('请等待项目配置自动保存。');if(workflowDirty){working('保存工作流');await persistWorkflow();working('执行'+names[i])}await generate(i)})}
 const workflowDirty=JSON.stringify(d)!==savedState;
 const progressLabels={preparing:'正在读取项目配置和阶段约束',waiting_model:'请求已发送，等待模型响应',streaming:'正在接收模型输出',writing:'正在保存阶段结果',local:'正在整理本地素材'};
 async function reviseCurrentPlan(){if(!reason?.trim())return note('请填写方案修改意见。');if(cfg.stages['stage-1'].model==='local:template')return note('本地模式不会修订方案，请先选择 DSH 模型。');if(sessionGate.current||sessionJob||jobGate.current||activeJob)return;await startSession(0,reason.trim());}
 async function persistWorkflow(){if(saveGate.current)throw Error('工作流正在保存，请稍后重试。');saveGate.current=true;setSaveError('');try{const result=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision:recordRevision,state:d});setSavedState(JSON.stringify(result.state));recordRevisionRef.current=result.revision;setRecordRevision(result.revision);return result}catch(e){setSaveError(e.message||'保存失败，请保留页面并重试。');throw e}finally{saveGate.current=false}}
 async function saveWorkflow(){if((activeJob&&activeJob.state!=='foreign')||busy||saveGate.current)return;working('保存工作流');try{await persistWorkflow();note('工作流已保存到项目。')}catch{}finally{working('')}}
 function leaveWorkflow(){if(activeJob||busy){note('请先等待当前任务结束，再切换工作流。');return}if(workflowDirty||dirty||staleCache){note('请先保存工作流及项目配置，并处理旧草稿后再切换工作流。');return}onCloseWorkflow()}
 function approve(){if(s!=='review'||!d.docs[i]||i===2&&!d.checked)return;const status=d.status.slice();status[i]='approved';if(i<3)status[i+1]='ready';patch({status,stage:Math.min(i+1,3)});note(i===3?'流程已完成，未执行 Git。':'已批准，下一阶段等待手动执行。')}
 function returnToPlan(){try{const next=revisePlan(d,planReason);sd(next);reasonSet(next.returnNote);setPlanReason(null);note('已返回方案审阅，修改意见已填入；后续阶段已锁定，修订并批准后才能继续。已归档文件不会删除。')}catch(e){note(e.message)}}
 function back(){if(!reason?.trim())return note('请填写返工原因。');const j=i<=1?i:1,status=d.status.map((x,n)=>n<j?x:n===j?'ready':'locked');patch({stage:j,status,docs:d.docs.map((v,n)=>n<j?v:null),checked:false,implementationEvidence:'',returnNote:reason,q:j===0?0:d.q});reasonSet(null);note('已退回；已归档的文件不受影响，未归档的旧结果已清除。')}
 async function readMd(file){if(!file)return;if(!/\.(md|markdown|txt)$/i.test(file.name)||file.size>524288)throw Error('策划文档必须是 512 KiB 以内的 Markdown 或 TXT。');const str=await file.text();if(!str.trim())throw Error('文档内容为空。');if(d.source.trim()&&!window.confirm('导入文件会替换当前需求内容，继续吗？'))return;patch({name:file.name,source:str})}
 const color=n=>'var(--dsw-alias-'+n+')', fg=color('label-primary'),soft=color('label-secondary'),ac=color('brand-primary'),edge='1px solid '+color('border-l1'),card={background:color('bg-layer-1'),padding:18,border:edge,borderRadius:12,display:'grid',gap:12,alignContent:'start',minWidth:0},flow={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'},field={color:fg,background:color('bg-base'),border:edge,padding:8,borderRadius:6,font:'inherit',width:'100%',boxSizing:'border-box'}, el=(tag,style,...kids)=>h(tag,{style},...kids),small=x=>el('small',{color:soft},x),btn=(label,fn,disabled=false)=>h('button',{type:'button',disabled:!!busy||!!activeJob||jobGate.current||disabled,onClick:fn,style:{...field,width:'auto',cursor:'pointer'}},label),head=x=>el('h3',{margin:0},x),txt=(val,fn,aria,rows=3)=>h('textarea',{value:val,rows,'aria-label':aria,style:field,disabled:!!busy||!!activeJob,onChange:e=>fn(e.target.value)}),inp=(val,fn,aria)=>h('input',{value:val,'aria-label':aria,style:field,disabled:!!busy||!!activeJob,onChange:e=>fn(e.target.value)}),lbl=(n,control)=>el('label',{display:'grid',gap:4},small(n),control),pre=x=>el('pre',{whiteSpace:'pre-wrap',overflowWrap:'anywhere',font:'inherit',margin:0},x),detail=(n,...kids)=>h('details',null,h('summary',{style:{cursor:'pointer'}},n),...kids),actions=(...kids)=>el('div',flow,...kids),uploader=()=>h('input',{type:'file',accept:'.md,.markdown,.txt','aria-label':'上传策划文档',disabled:!!busy||!!activeJob,onChange:e=>{const f=e.target.files[0];e.target.value='';task('读取文件',()=>readMd(f))}});
 let main;if(s==='locked')main=small('请先完成并批准前一阶段。');else if(s==='ready')main=h(React.Fragment,null,i===0?h('div',{style:{...card,border:'1px dashed '+ac},onDragOver:e=>e.preventDefault(),onDrop:e=>{e.preventDefault();if(busy||activeJob||saveGate.current)return;const f=e.dataTransfer.files[0];task('读取策划',()=>readMd(f,false))}},head('输入需求或导入策划'),small('可直接输入需求，或导入 UTF-8 编码的 Markdown / TXT；内容最多 512 KiB。导入文件会替换当前输入。'),uploader(),btn('使用示例文档',()=>{if(d.source.trim()&&!window.confirm('使用示例会替换当前需求内容，继续吗？'))return;patch({name:'道具筛选.md',source:'按名称筛选背包中的道具，结果为空时显示提示。'})}),lbl('需求内容',txt(d.source,v=>{if(new TextEncoder().encode(v).length>524288){note('需求内容不能超过 512 KiB，修改未应用。');return}patch({name:'',source:v})},'需求内容',12)),d.name?small('已导入：'+d.name):null):null,i===2&&selected.artifactDir!==null&&selected.artifactDir!=='.dsh/work-follow/output'?lbl('实际编码证据（可贴实际 diff、关键实现和验证结果；不要贴密钥）',txt(d.implementationEvidence??'',v=>patch({implementationEvidence:v}),'实际编码证据',7)):null,i===2&&selected.artifactDir!==null&&selected.artifactDir!=='.dsh/work-follow/output'?small('使用本地模式或未提供实际编码证据时，待补证草稿保存到 .dsh/work-follow/output，不写入本阶段产物目录。'):null,i===3?lbl('提交说明草案',txt(d.desc,v=>patch({desc:v}),'提交说明草案')):null,d.returnNote?small('返工意见：'+d.returnNote):null,btn('开始'+names[i],start,dirty||i===3&&!d.desc.trim()));else{const doc=d.docs[i];main=h(React.Fragment,null,doc?h(React.Fragment,null,small((doc.draft?'待补证草稿 · ':'本次文档 · ')+doc.model),doc.path?pre(doc.path):small('未归档到磁盘'),detail('查看本次执行使用的约束',pre(doc.stageRules)),pre(doc.rendered)):small('无文档记录'),i===1?detail('查看示例差异',actions(...files.map((f,n)=>btn(f,()=>patch({file:n})))),pre(diffs[d.file])):null,s==='review'?h(React.Fragment,null,i===2?lbl('我已人工核对本轮验收文档',h('input',{type:'checkbox',disabled:!!busy||!!activeJob,checked:d.checked,onChange:e=>patch({checked:e.target.checked})})):null,actions(btn(i===3?'确认完成（不执行 Git）':'批准并解锁下一阶段',approve,dirty||i===0&&reason!==null||i===2&&!d.checked),btn(i===0?'修改方案':'退回修改',()=>reasonSet(''))),reason!==null?h(React.Fragment,null,txt(reason,reasonSet,i===0?'方案修改意见':'返工意见'),actions(btn(i===0?'根据意见修订方案':'确认退回',i===0?reviseCurrentPlan:back),btn('取消',()=>reasonSet(null)))):null):small('本阶段已批准。'))}
 const options=[{id:'local:template',label:'本地模式 · 不调用 AI，仅记录素材'},...catalog];if(!options.some(x=>x.id===selected.model))options.push({id:selected.model,label:selected.model+'（磁盘配置）'});
 return el('section',{color:fg,padding:'12px clamp(14px,3vw,42px) 32px',display:'grid',gap:14},el('div',{...flow,justifyContent:'space-between'},el('h1',{margin:0},workflow.name),actions(h('button',{type:'button',disabled:!!busy||!!(activeJob&&activeJob.state!=='foreign')||!workflowDirty,style:{...field,width:'auto'},onClick:saveWorkflow},'保存工作流'),btn('返回工作流列表',leaveWorkflow))),small((workflowDirty?'工作流有未保存内容。':'工作流已保存。')+' 当前大小约 '+Math.ceil(new TextEncoder().encode(JSON.stringify(d)).length/1024)+' KiB。'),saveError?h('div',{role:'alert',style:{color:color('state-error-primary')}},saveError):null,staleCache?h('div',{role:'status',style:card},'存在其他版本的浏览器草稿，未自动覆盖。你可以先复制或导出该草稿，再处理冲突。',detail('查看旧草稿',pre(JSON.stringify(staleCache,null,2))),h('button',{type:'button',style:{...field,width:'auto'},onClick:()=>{if(window.confirm('确认已备份或不再需要旧草稿？此操作会删除浏览器中的旧草稿，不修改已保存的项目文件。')){try{localStorage.removeItem(key);setStaleCache(null)}catch{note('无法清除旧草稿。')}}}},'已备份，清除旧草稿')):null,small('项目配置保存在磁盘；阶段结果按各阶段设置归档。选择真实模型后以独立 DSH 会话执行，可能在 DSH 权限允许下修改文件、运行命令；未经明确授权不执行 Git 提交或推送。'),el('nav',{display:'grid',gap:8,gridTemplateColumns:'repeat(auto-fit,minmax(135px,1fr))'},...names.map((n,j)=>h('button',{key:n,type:'button',disabled:!!busy||!!activeJob,onClick:()=>{patch({stage:j});reasonSet(null);setPlanReason(null);note('')},style:{...card,textAlign:'left',color:fg,border:j===i?'2px solid '+ac:edge,cursor:'pointer'}},small('0'+(j+1)+' / 04'),h('strong',null,n),small((d.status.findIndex(x=>x!=='approved')===j?'当前步骤 · ':'')+stateText[d.status[j]])))),stageSessionId?h(StageTranscript,{ctx,project,workflow,stage:i,sessionId:stageSessionId}):null,sessionJob?h('div',{style:card},h('div',{role:'status'},'DSH 会话 · '+names[sessionJob.stage]+'：'+({starting:'启动中',running:'运行中','input-required':'等待审批或输入'}[sessionJob.state]??sessionJob.state)),sessionJob.sessionId?small('会话标识：'+sessionJob.sessionId):null,sessionJob.state==='input-required'?small('请在对应 DSH 会话中处理审批或提问，然后返回工作台查询会话。'):null,['input-required','uncertain','cancel-requested','incomplete'].includes(sessionJob.state)?btn('查询会话',()=>resumeSession(sessionJob.stage)):null,sessionJob.state==='running'||sessionJob.state==='input-required'?btn('停止会话',cancelSession):null):null,activeJob?h('div',{style:card},h('div',{role:'status'},'阶段任务：'+(names[activeJob.stage]??'检查中')+' · '+({starting:'正在启动',running:'执行中',cancelling:'正在停止',uncertain:'状态待确认','storage-error':'结果待保存',checking:'正在检查',unknown:'状态未知',unreachable:'无法连接',foreign:'其他工作流正在执行'}[activeJob.state]??activeJob.state)),activeJob.state==='running'&&activeJob.phase?small(progressLabels[activeJob.phase]??'正在执行阶段任务'):null,activeJob.state==='running'&&activeJob.outputChars>0?small('已接收模型正文约 '+activeJob.outputChars+' 字符；最终结果以任务完成为准。'):null,activeJob.state==='running'&&activeJob.preview?h('details',null,h('summary',{},'查看模型输出预览（最近内容）'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:240,overflow:'auto'}},activeJob.preview)):null,msg?small(msg):null,activeJob.taskId&&['running','uncertain'].includes(activeJob.state)?h('button',{type:'button',disabled:stopBusy,style:{...field,width:'auto',justifySelf:'start'},onClick:stopJob},stopBusy?'正在请求停止…':'停止当前步骤'):null,activeJob.state==='foreign'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>{if(workflowDirty||staleCache){note('请先保存工作流，并处理旧草稿。');return}if(dirty&&!window.confirm('项目配置存在未保存修改；草稿会保留在本浏览器。仍要返回列表吗？'))return;onCloseWorkflow()}},'返回工作流列表'):null,activeJob.state==='storage-error'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>finishJob({...activeJob,state:'completed'})},'重试保存结果'):null,activeJob.state==='unknown'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>{if(window.confirm('宿主已无法确认任务结果。请先检查项目中的产物；确认后才解除阻塞。继续吗？')){try{localStorage.removeItem(pendingKey)}catch{}jobGate.current=false;setActiveJob(null);note('已解除未知任务阻塞，请核对产物后再决定是否重试。')}}},'已检查，解除阻塞'):null,activeJob.state==='unreachable'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>{projectAPI(ctx,'active',project.dir,{}).then(job=>{if(job.state==='none'){jobGate.current=false;setActiveJob(null);note('当前没有运行中的任务。')}else {setActiveJob(job);if(Number.isInteger(job.stage))sd(prev=>({...prev,stage:job.stage}))}}).catch(e=>note('仍无法连接：'+(e.message||'未知错误')))}},'重试连接'):null):msg||busy?h('div',{role:'status',style:card},busy?'正在'+busy+'…':msg):null,el('div',{display:'flex',flexWrap:'wrap',gap:14,alignItems:'flex-start'},el('section',{...card,flex:'3 1 400px'},head(names[i]+' · '+stateText[s]),i>0&&s!=='locked'&&d.status[0]==='approved'&&d.docs[0]?h(React.Fragment,null,btn('返回补充方案',()=>setPlanReason('')),planReason!==null?h('div',{style:card},head('返回方案分析'),small('填写发现的问题或补充要求。旧结果保存在浏览器返工历史中，存储空间不足时可能无法持久化；已归档文件不会删除。重新生成时会带入完整旧方案，请在原因中补充必要信息。'),txt(planReason,setPlanReason,'补充方案的原因'),actions(btn('确认返回方案',returnToPlan),btn('取消',()=>setPlanReason(null)))):null):null,i===0&&d.revisionHistory?.length?detail('查看上版方案及返工历史',...d.revisionHistory.map((r,n)=>h('div',{key:n,style:card},small('原因：'+r.reason),r.plan.path?pre('上版方案文件：'+r.plan.path):small('上版方案仅保存在浏览器'),detail('查看上版方案',pre(r.plan.rendered)),...r.superseded.map((doc,j)=>doc?detail('失效的'+names[j+1],doc.path?pre(doc.path):small('仅保存在浏览器'),pre(doc.rendered)):null)))):null,el('p',{margin:0,color:soft,overflowWrap:'anywhere',whiteSpace:'pre-wrap'},selected.description??project.stages[stageKey(i)].description),main),el('aside',{...card,flex:'2 1 270px'},head('项目配置'+(dirty?' · 未保存':'')),lbl('阶段描述（仅展示）',txt(selected.description??project.stages[stageKey(i)].description??'',v=>changeStage('description',v),'阶段描述',2)),lbl('阶段模型',h('select',{value:selected.model,disabled:!!busy||!!activeJob,onChange:e=>changeStage('model',e.target.value),style:field},...options.map(v=>h('option',{key:v.id,value:v.id},v.label)))),detail('查看工作台内置阶段约束',pre(project.rules[i])), lbl('本阶段产物目录（相对项目根目录）',inp(selected.artifactDir??'',v=>changeStage('artifactDir',v.trim()?v:null),'本阶段产物目录')),small('留空则只在工作台保留结果，不写入产物文件。'),i===2?small('本阶段同时验收方案落实情况与第二阶段的开发参考文档。'):null,small(({saved:'项目配置已保存',pending:'项目配置等待自动保存…',saving:'项目配置正在保存…',error:'项目配置自动保存失败：'+configError+'。草稿已保留；请检查原因后重试，若发生冲突请先备份草稿并处理磁盘版本。'})[configStatus]),configStatus==='error'?btn('重试自动保存',()=>{configFailed.current=false;setConfigError('');setConfigStatus('pending');setRetryConfig(v=>v+1)}):null)),actions(small(storable?'临时编辑缓存在本浏览器；请点击保存工作流写入项目。':'浏览器无法缓存编辑，请尽快保存工作流。'),btn('返回工作流列表',leaveWorkflow,workflowDirty||dirty)));
}

return {inject:['slots','layout','locale','uiWorkspace','workspaces','connection','remote','remote.session'],apply(ctx){
const ns='local-dev-workbench', panel='local-dev-workbench';
ctx.effect(()=>ctx.locale.register(ns,'en',{entry:'Development workbench',back:'Back to conversation'}));
ctx.effect(()=>ctx.locale.register(ns,'zh',{entry:'研发工作台',back:'返回会话'}));
const t=ctx.locale.bind(ns);
const control={display:'inline-flex',gap:6,alignItems:'center',background:'transparent',color:'var(--dsw-alias-label-secondary)',border:'none',cursor:'pointer',padding:'6px 8px',font:'inherit',fontSize:12,borderRadius:6};
const Icon=()=>h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},h('path',{d:'M7 5h9a4 4 0 0 1 0 8H9a3 3 0 0 0 0 6h7'}),h('rect',{x:3,y:2,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}),h('rect',{x:15,y:16,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}));
function Entry({wide}){return h('button',{type:'button',style:control,title:t('entry'),'aria-label':t('entry'),onClick:()=>ctx.layout.selectPanel(panel)},h(Icon),wide?h('span',{},t('entry')):null)}
function Page({useWorkspaces,useRemoteAccess,renderFactorySlot,SessionProvider}){const [navigationLocked,setNavigationLocked]=React.useState(false);const ws=useWorkspaces(s=>s);const allowPick=useRemoteAccess('directoryPicker/pick');const allowRegister=useRemoteAccess('workspace/create');const allowOpenPath=useRemoteAccess('session/openWorkspacePath');return h('div',{style:{display:'flex',flexDirection:'column',height:'100%',width:'100%',minWidth:0,minHeight:0,background:'var(--dsw-alias-bg-base)'}},h('div',{style:{flex:'none',padding:'4px 12px',borderBottom:'1px solid var(--dsw-alias-border-l1)'}},h('button',{type:'button',style:control,disabled:navigationLocked,title:navigationLocked?'请先保存并返回工作流列表':'返回会话',onClick:()=>ctx.layout.selectPanel(null)},'‹ ',t('back'))),h('div',{style:{flex:1,minHeight:0,overflow:'auto'}},h(ProjectPanel,{ctx,ws,allowPick,allowRegister,allowOpenPath,renderFactorySlot,SessionProvider,onNavigationLock:setNavigationLocked})))}
ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panel},Page));
ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({name:'sidebar.footer.action',id:panel,order:12,label:()=>t('entry')},Entry));
}};}});