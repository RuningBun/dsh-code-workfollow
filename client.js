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
 // Stage-2 artifact: the changed-file list captured from the session (optional, backward compatible).
 if(state.changes!==undefined){const c=state.changes;if(!c||typeof c!=='object'||!Array.isArray(c.files))throw Error('工作流变更文件无效。');for(const f of c.files){if(!f||typeof f.path!=='string'||typeof f.display!=='string'||!Number.isSafeInteger(f.added)||!Number.isSafeInteger(f.deleted))throw Error('工作流变更文件无效。');}}
 if(typeof state.name!=='string'||typeof state.source!=='string'||typeof state.desc!=='string'||typeof state.returnNote!=='string'||typeof state.checked!=='boolean'||!Number.isInteger(state.file)||state.file<0||state.file>2)throw Error('工作流内容字段无效。');
 if(state.revisionHistory!==undefined&&(!Array.isArray(state.revisionHistory)||state.revisionHistory.some(x=>!x||typeof x.reason!=='string'||!x.plan||typeof x.plan.rendered!=='string'||!Array.isArray(x.superseded))))throw Error('工作流返工内容无效。');
 return state;
}
function canSwitchWorkflow({dirty,saving,activeJob}){return !dirty&&!saving&&!activeJob}

// Pure extraction/accumulation of DSH assistant output for the workbench session view.
// Records are SessionEventEntry rows newest-first; only visible text blocks are kept.
function assistantTextFromRecords(records){let out='';for(const r of records){const ev=r?.event;if(ev?.type!=='assistant/message')continue;const content=ev.data?.message?.content;if(Array.isArray(content))for(const b of content)if(b?.type==='text'&&typeof b.text==='string')out+=b.text;}return out;}
function accumulateSessionOutput(prev,records){const list=Array.isArray(records)?records:[];const fresh=list.filter(r=>(r?.event?.seq??-1)>prev.afterSeq);const text=prev.text+assistantTextFromRecords(fresh.slice().reverse());const afterSeq=list.length?Math.max(prev.afterSeq,...list.map(r=>r?.event?.seq??prev.afterSeq)):prev.afterSeq;return {text,afterSeq};}

// Self-contained confirmation dialog built only on React + DSH theme tokens.
// No external component packages, so it cannot fail to resolve at runtime.
// Promise-based: resolves true when confirmed, false when dismissed/cancelled.
function ConfirmDialog({open,title,message,confirmLabel='确认',cancelLabel='取消',danger=false,onClose}){
 const [busy,setBusy]=React.useState(false);
 React.useEffect(()=>{if(!open)setBusy(false)},[open]);
 React.useEffect(()=>{if(!open)return;const onKey=e=>{if(e.key==='Escape')onClose(false)};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[open,onClose]);
 if(!open)return null;
 const close=value=>{if(busy)return;onClose(value)};
 const overlay={position:'fixed',inset:0,zIndex:1000,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,.45)',padding:16};
 const box={width:'min(92vw,440px)',background:'var(--dsw-alias-bg-base)',color:'var(--dsw-alias-label-primary)',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:12,padding:20,display:'grid',gap:14,boxShadow:'0 12px 32px rgba(0,0,0,.28)'};
 // Solid button uses state-business-primary, the theme's brand blue
 // (deepseek-400 in dark mode, deepseek-500 in light). brand-primary is NOT
 // usable as a background: in dark mode it is neutral-bluish-50, i.e. near-white,
 // which renders a white block. Text pairs with bg-base for contrast in both themes.
 const btnStyle=primary=>({font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid '+(primary?'var(--dsw-alias-state-business-primary)':'var(--dsw-alias-border-l2)'),background:primary?'var(--dsw-alias-state-business-primary)':'transparent',color:primary?'var(--dsw-alias-bg-base)':'var(--dsw-alias-label-primary)'});
 return h('div',{style:overlay,onClick:()=>close(false)},
  h('div',{role:'dialog','aria-modal':'true','aria-label':title,style:box,onClick:e=>e.stopPropagation()},
   h('h2',{style:{margin:0,fontSize:16,fontWeight:600,lineHeight:1.4}},title),
   h('p',{style:{margin:0,fontSize:13,lineHeight:1.6,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},message),
   h('div',{style:{display:'flex',gap:8,justifyContent:'flex-end'}},
    h('button',{type:'button',style:btnStyle(false),disabled:busy,onClick:()=>close(false)},cancelLabel),
    h('button',{type:'button',style:btnStyle(true),disabled:busy,onClick:()=>close(true)},confirmLabel))));
}
// Hook: imperative confirm(). Returns [confirmFn, dialogElement].
function useConfirm(){
 const [state,setState]=React.useState(null);
 const confirm=React.useCallback((opts)=>new Promise(resolve=>{setState({...opts,resolve})}),[]);
 const close=React.useCallback(value=>{const r=state?.resolve;setState(null);r?.(value)},[state]);
 const dialog=h(ConfirmDialog,{open:!!state,title:state?.title??'',message:state?.message??'',confirmLabel:state?.confirmLabel,cancelLabel:state?.cancelLabel,danger:state?.danger,onClose:close});
 return [confirm,dialog];
}

function WorkflowHome({ctx,project,onOpen}){
 const [items,setItems]=React.useState([]),[name,setName]=React.useState(''),[busy,setBusy]=React.useState(true),[error,setError]=React.useState(''),[legacy,setLegacy]=React.useState(null);const lock=React.useRef(false),alive=React.useRef(true);
 const [confirm,confirmDialog]=useConfirm();
 const v=n=>'var(--dsw-alias-'+n+')',edge='1px solid '+v('border-l1'),field={font:'inherit',color:v('label-primary'),background:v('bg-layer-1'),border:edge,borderRadius:8,padding:'8px 12px'};
 async function load(){setBusy(true);try{const list=await projectAPI(ctx,'history/list',project.dir,{});if(alive.current){setItems(list.items);if(list.errors?.length)setError('部分工作流无法读取，原文件未修改：'+list.errors.map(x=>x.id+'（'+x.message+'）').join('；'))}}catch(e){if(alive.current)setError(e.message)}finally{if(alive.current)setBusy(false)}}
 React.useEffect(()=>{alive.current=true;try{const raw=localStorage.getItem('dev-workbench.project.v3:'+project.dir);if(raw){const parsed=JSON.parse(raw);validateWorkflowState(parsed);setLegacy(parsed)}}catch{setError('旧版浏览器进度无法读取；未覆盖任何数据。')};load();return()=>{alive.current=false}},[project.dir]);
 async function run(fn){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await fn()}catch(e){if(alive.current)setError(e.message)}finally{lock.current=false;if(alive.current)setBusy(false)}}
 const blank=()=>({stage:0,status:['ready','locked','locked','locked'],name:'',source:'',answers:['',''],q:0,docs:[null,null,null,null],checked:false,desc:'',returnNote:'',file:0});
 const btn=(text,onClick,disabled=false)=>h('button',{type:'button',style:field,disabled:busy||disabled,onClick},text);
 return h('section',{style:{padding:'clamp(16px,3vw,36px)',display:'grid',gap:14,maxWidth:1000,margin:'0 auto',color:v('label-primary'),flexShrink:0}},h('h1',{},'工作流列表'),h('p',{},'每个工作流独立保存一份当前进度；调整旧工作流不会自动修改其他工作流。'),error?h('div',{role:'alert',style:{color:v('state-error-primary')}},error):null,confirmDialog,
 h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{const r=await projectAPI(ctx,'history/create',project.dir,{name,state:blank()});(window.dispatchEvent(new Event('workbench-workflows-changed')),onOpen(r))})},style:{display:'flex',gap:8,flexWrap:'wrap'}},h('input',{style:{...field,flex:'1 1 260px'},required:true,value:name,disabled:busy,placeholder:'新工作流名称',onChange:e=>setName(e.target.value)}),h('button',{type:'submit',style:field,disabled:busy||!name.trim()},'新建工作流')),
 legacy?h('div',{style:{border:edge,padding:14,borderRadius:10}},h('strong',{},'发现旧版浏览器进度'),h('p',{},'可以复制成一个独立工作流；旧进度不会删除；再次点击会产生独立副本，请勿重复导入。若旧版任务仍在运行，请先等待结束。'),btn('导入旧进度',async()=>{const ok=await confirm({title:'导入旧进度',message:'将复制旧进度为新的独立工作流；再次导入会产生副本。继续吗？',confirmLabel:'导入'});if(!ok)return;run(async()=>{const pending=localStorage.getItem('dev-workbench.project.v3:'+project.dir+':active-task-v1');if(pending)throw Error('旧版任务状态尚未确认，请先回到旧版本处理。');const active=await projectAPI(ctx,'active',project.dir,{});if(active.state!=='none')throw Error('该项目仍有运行中的任务，请先停止或等待完成。');const r=await projectAPI(ctx,'history/create',project.dir,{name:legacy.name||'导入的工作流',state:legacy});(window.dispatchEvent(new Event('workbench-workflows-changed')),onOpen(r))})})):null,
 h('div',{style:{display:'grid',gap:10}},busy?h('div',{role:'status'},'正在读取工作流…'):items.length===0?h('p',{},'暂无工作流，请输入名称新建。'):items.map(w=>h('article',{key:w.id,style:{border:edge,borderRadius:10,padding:14,display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}},h('div',{style:{flex:'1 1 260px',minWidth:0}},h('strong',{},w.name),h('div',{style:{color:v('label-secondary'),fontSize:12}},'阶段：'+(['方案分析','代码实现','代码验收','代码提交'][w.stage]??'未知')+' · 状态：'+({'ready':'可执行','review':'待审阅','approved':'已批准','locked':'未解锁'}[w.status]??'未知')+' · 保存：'+new Date(w.updatedAt).toLocaleString())),btn('打开',()=>run(async()=>{const r=await projectAPI(ctx,'history/load',project.dir,{id:w.id});validateWorkflowState(r.state);(window.dispatchEvent(new Event('workbench-workflows-changed')),onOpen(r))})),btn('删除',async()=>{const ok=await confirm({title:'删除工作流',message:'确定删除工作流“'+w.name+'”？\n\n此操作不可撤销。正在运行的会话会先被停止，然后删除该工作流创建的全部 DSH 会话；已归档的文档不受影响。',confirmLabel:'删除'});if(!ok)return;run(async()=>{const r=await projectAPI(ctx,'history/delete',project.dir,{id:w.id,revision:w.revision});try{const k='dev-workbench.last-workflow.v1:'+project.dir;if(localStorage.getItem(k)===w.id)localStorage.removeItem(k)}catch{}setItems(items=>items.filter(item=>item.id!==w.id));window.dispatchEvent(new Event('workbench-workflows-changed'));const warnings=[];if(r?.sessionArchiveFailed?.length)warnings.push('有 '+r.sessionArchiveFailed.length+' 个会话未能归档');if(r?.attemptCleanupFailed?.length)warnings.push('有 '+r.attemptCleanupFailed.length+' 条阶段绑定未能清理');if(warnings.length)setError('工作流已删除，但'+warnings.join('，')+'。请检查后手动处理。')})})))));
}

// Floating tree toggled ONLY by the workbench entry; it never auto-closes on
// outside clicks or on navigation, so it stays put until the entry is clicked again.
function WorkbenchEntry({wide,ctx,panel,Icon,control,t,navigate,useWorkspaces}){
 const [open,setOpen]=React.useState(false),[expanded,setExpanded]=React.useState(null),[rows,setRows]=React.useState({});
 const data=useWorkspaces(s=>s);
 const items=data?.items??[];
 async function load(w){
  setRows(r=>({...r,[w.path]:{loading:true}}));
  try{const info=await projectAPI(ctx,'inspect',w.path);if(!info.initialized){setRows(r=>({...r,[w.path]:{uninitialized:true}}));return}const list=await projectAPI(ctx,'history/list',info.dir,{});setRows(r=>({...r,[w.path]:{items:list.items??[],errors:list.errors??[]}}))}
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
const EMPTY_SESSION_LIST={byId:{}};
function EmbeddedStageConversation({ctx,sessionId,SessionProvider,renderSlot}){
 const sessions=ctx.get('sessions');
 // Subscribe to the session list so a session that syncs in slightly after
 // prepare still triggers a re-render (otherwise it sticks at "正在同步").
 const subscribe=React.useCallback(cb=>sessions?sessions.list.subscribe(cb):()=>{},[sessions]);
 const getSnap=React.useCallback(()=>sessions?sessions.list.getSnapshot():EMPTY_SESSION_LIST,[sessions]);
 const list=React.useSyncExternalStore(subscribe,getSnap);
 const summary=sessionId?list.byId[sessionId]:undefined;
 // A freshly prepared stage session is blank (constraints injected, no user turn
 // yet). It must still embed so the composer is reachable. Ready = present in list.
 const ready=!!summary;
 // Cache retained references per session: switching back to a visited stage reuses
 // the live connection instantly instead of re-retaining (the "正在连接" flash that
 // looked like re-creation). All are released together when the view unmounts.
 const cache=React.useRef(new Map());
 const [,force]=React.useState(0);
 React.useEffect(()=>{
  if(!sessionId||!ready||!sessions)return;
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
 },[sessionId,ready,sessions]);
 React.useEffect(()=>{const c=cache.current;return()=>{for(const e of c.values()){e.controller.abort();e.ref?.release()}c.clear()}},[]);
 const entry=sessionId?cache.current.get(sessionId):undefined;
 if(!sessions)return h('div',{role:'alert'},'当前 DSH 未提供会话服务，无法嵌入；会话仍可从 DSH 侧栏打开。');
 if(!ready)return h('div',{role:'status'},'阶段会话尚未开始或正在同步…');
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

function Workbench({ctx,project,onProject,catalog,workflow,renderFactorySlot,SessionProvider,renderSlot,onCloseWorkflow,leaveRef,flushRef}){
 const names=['方案分析','代码实现','代码验收','代码提交'], key='dev-workbench.project.v3:'+project.dir+':workflow:'+workflow.id;
 const blank=()=>({stage:0,status:['ready','locked','locked','locked'],name:'',source:'',answers:['',''],q:0,docs:[null,null,null,null],checked:false,desc:'',returnNote:'',file:0});
 const [staleCache,setStaleCache]=React.useState(()=>{try{const cached=JSON.parse(localStorage.getItem(key));return cached&&cached.revision!==workflow.revision?cached:null}catch{return null}}),[d,sd]=React.useState(()=>{validateWorkflowState(workflow.state);try{const cached=JSON.parse(localStorage.getItem(key));if(cached?.revision===workflow.revision)return validateWorkflowState(cached.state)}catch{}return workflow.state}),[savedState,setSavedState]=React.useState(()=>JSON.stringify(workflow.state)),[recordRevision,setRecordRevision]=React.useState(workflow.revision),[saveError,setSaveError]=React.useState(''),saveGate=React.useRef(false),recordRevisionRef=React.useRef(workflow.revision),savedStateRef=React.useRef(JSON.stringify(workflow.state)),workflowSaveFailed=React.useRef(false),[retrySave,setRetrySave]=React.useState(0);
 const pendingKey=key+':active-task-v1';
 const draftKey='dev-workbench.project.v3:'+project.dir+':config-v3';const [restored]=React.useState(()=>{try{const v=JSON.parse(localStorage.getItem(draftKey));if(v?.dir===project.dir&&typeof v.revision==='string'&&['stage-1','stage-2','stage-3','stage-4'].every(k=>v.stages?.[k]&&typeof v.stages[k].model==='string')&&v.rules?.length===4)return v}catch{}return null});const [cfg,sc]=React.useState(restored?{...restored,rules:project.rules}:project),[dirty,unsaved]=React.useState(!!restored),[busy,working]=React.useState(''),[msg,note]=React.useState(''),[storable,storage]=React.useState(true),[activeJob,setActiveJob]=React.useState({state:'checking'}),[stopBusy,setStopBusy]=React.useState(false),gate=React.useRef(false),jobGate=React.useRef(true),mounted=React.useRef(true);const i=d.stage,s=d.status[i],stageKey=j=>'stage-'+(j+1),selected=cfg.stages[stageKey(i)],patch=p=>sd(v=>({...v,...p}));
 React.useEffect(()=>{try{if(!staleCache)localStorage.setItem(key,JSON.stringify({revision:recordRevision,state:d}));storage(true)}catch{storage(false)}},[key,d,recordRevision]);const configRef=React.useRef(cfg),dirtyRef=React.useRef(dirty),configSaving=React.useRef(false),configFailed=React.useRef(false),editVersion=React.useRef(0),[configStatus,setConfigStatus]=React.useState(restored?'pending':'saved'),[configError,setConfigError]=React.useState(''),[retryConfig,setRetryConfig]=React.useState(0);
 function cacheConfig(value){try{localStorage.setItem(draftKey,JSON.stringify(value))}catch{note('配置草稿未能缓存，请勿关闭页面。')}}
 function updateConfig(next){configRef.current=next;dirtyRef.current=true;editVersion.current++;sc(next);unsaved(true);cacheConfig(next);if(!configFailed.current)setConfigStatus('pending')}
  // Picking a model also applies it to every other stage still on local mode, so
  // all four stages open sessions without repeating the choice per stage.
 function changeStage(k,v){const p=configRef.current;const next={...p,stages:{...p.stages,[stageKey(i)]:{...p.stages[stageKey(i)],[k]:v}}};if(k==='model'&&v!=='local:template'){const affected=[i];['stage-1','stage-2','stage-3','stage-4'].forEach((key,idx)=>{if(idx!==i&&next.stages[key].model==='local:template'){next.stages[key]={...next.stages[key],model:v};affected.push(idx)}});const split=v.indexOf(':');if(split>0){const provider=v.slice(0,split),model=v.slice(split+1);for(const idx of affected){projectAPI(ctx,'session/model',project.dir,{workflowId:workflow.id,stage:idx,provider,model}).catch(()=>{})}}}updateConfig(next)}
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
   sd(next);note((r.path?'任务已完成，文档已写入：'+r.path:'任务已完成，结果仅在工作台保留。')+(r.cleanupWarning?' '+r.cleanupWarning:''));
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
 const [stageSessionId,setStageSessionId]=React.useState(null);
 const prepareInflight=React.useRef(new Map());
 const stageSessionCache=React.useRef(new Map());
 const [confirm,confirmDialog]=useConfirm();
 const [execBusy,setExecBusy]=React.useState(false);
 const [pushBusy,setPushBusy]=React.useState(false);
 const [planPreview,setPlanPreview]=React.useState(false);
 const planImportInput=React.useRef(null);
 const [gitPushBusy,setGitPushBusy]=React.useState(false);
 const dRef=React.useRef(d);dRef.current=d;
 const artifactPaths=React.useRef({});
 // Write a stage artifact to its configured artifactDir (overwrites the same file
 // on later captures so a stage keeps one up-to-date artifact, not many copies).
 async function persistArtifact(j,content){
  const known=artifactPaths.current[j]??dRef.current.docs[j]?.path??null;
  const r=await projectAPI(ctx,'artifact',project.dir,{stage:j,title:workflow.name||('阶段'+(j+1)+'产物'),content,path:known});const p=r?.path||null;if(p)artifactPaths.current[j]=p;return p;
 }

 React.useEffect(()=>{let alive=true;if(selected.model==='local:template'){setStageSessionId(null);return;}setStageSessionId(stageSessionCache.current.get(i)??null);(async()=>{try{const a=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:i});if(!alive)return;if(a?.sessionId){stageSessionCache.current.set(i,a.sessionId);setStageSessionId(a.sessionId);return;}let p=prepareInflight.current.get(i);if(!p){p=projectAPI(ctx,'session/prepare',project.dir,{workflowId:workflow.id,stage:i}).finally(()=>{prepareInflight.current.delete(i)});prepareInflight.current.set(i,p)}const r=await p;if(alive){stageSessionCache.current.set(i,r.sessionId);setStageSessionId(r.sessionId)}}catch(e){if(alive)note('自动准备会话失败（阶段'+(i+1)+'）：'+(e?.message||'未知错误')+'。')}})();return()=>{alive=false}},[ctx,project.dir,workflow.id,i,selected.model]);
 // Stage artifacts, captured automatically per stage kind:
 //  stage 0 (方案分析)  -> the plan text (latest assistant reply)
 //  stage 1 (代码实现)  -> the changed-file list from the session's workspace/changes
 //  stages 2/3          -> their latest assistant reply
 // Returns null when the stage has produced nothing yet.
 async function captureStage(j){
  try{
   if(j===0&&dRef.current.docs[0]?.manualImport)return null;
   const r=await projectAPI(ctx,'session/latest',project.dir,{workflowId:workflow.id,stage:j});
   const text=(r?.text||'').trim();
   if(j===1){
    let changes=null;
    try{const c=await projectAPI(ctx,'session/changes',project.dir,{workflowId:workflow.id,stage:j});if(c?.files?.length)changes={files:c.files,added:c.added,deleted:c.deleted,truncated:!!c.truncated}}catch{}
    if(!text&&!changes)return null;
    return{doc:text?{path:null,rendered:text,model:cfg.stages[stageKey(j)].model,stageRules:cfg.rules[j],draft:false}:null,changes};
   }
   if(text){const p=await persistArtifact(j,text);return{doc:{path:p,rendered:text,model:cfg.stages[stageKey(j)].model,stageRules:cfg.rules[j],draft:false},changes:undefined};}
  }catch(e){note('阶段产物捕捉失败：'+(e?.message||'未知错误')+'，请检查会话和归档目录。')}
  return null;
 }
 // Free stage navigation: switch immediately (responsive), then record the leaving
 // stage's artifact in the background; the auto-save effect persists the change.
 async function gotoStage(j){
  if(j===i)return;
  const leaving=i;
  sd(v=>({...v,stage:j}));note('');
  const captured=await captureStage(leaving);
  if(!captured)return;
  sd(v=>{let next=v;if(captured.doc){const docs=v.docs.slice();docs[leaving]=captured.doc;next={...next,docs}}if(captured.changes)next={...next,changes:captured.changes};return next});
 }
 // Quick-execute stages 2-4: send a kickoff instruction to this stage's session,
 // which acts on the prior stage's artifact already supplied as context.
 const execLabels={1:'快速执行 · 按方案实现',2:'快速执行 · 验收改动',3:'快速执行 · 提交改动'};
 async function quickExecute(){
  if(execBusy||i<1||selected.model==='local:template')return;
  if(i===3){const ok=await confirm({title:'提交改动文件',message:'将授权本阶段会话提交第二阶段变更清单中的文件（仅本地提交，不推送）。继续吗？',confirmLabel:'授权提交'});if(!ok)return;}
  setExecBusy(true);
  try{await projectAPI(ctx,'session/execute',project.dir,{workflowId:workflow.id,stage:i});note('已发送执行指令，请在右侧会话查看进度。')}
  catch(e){note('快速执行失败：'+(e?.message||'未知错误'))}
  finally{setExecBusy(false)}
 }
 // Stage-1 requirement input: paste/upload the planning doc, then push it to the
 // session to generate the plan.
 async function importRequirement(file){
  if(!file)return;
  if(!/\.(md|markdown|txt)$/i.test(file.name))return note('仅支持 .md / .markdown / .txt 需求文档。');
  if(file.size>524288)return note('需求文档不能超过 512 KiB。');
  try{const text=await file.text();if(!text.trim())return note('文档内容为空。');patch({source:text,name:file.name});note('已导入需求文档，可推送生成方案。')}catch(e){note('读取文档失败：'+(e?.message||'未知错误'))}
 }
 async function importPlan(file){
  if(!file)return;
  if(!/\.(md|markdown|txt)$/i.test(file.name))return note('仅支持导入 Markdown 或文本方案。');
  try{const text=await file.text();if(!text.trim())return note('方案文件内容为空。');const p=await persistArtifact(0,text);sd(v=>{const docs=v.docs.slice();docs[0]={path:p,rendered:text,model:cfg.stages[stageKey(0)].model,stageRules:cfg.rules[0],draft:false,manualImport:true};return{...v,docs}});note('方案已导入，请核对内容并等待工作流自动保存。')}
  catch(e){note('方案导入失败：'+(e?.message||'未知错误'))}
 }
 async function pushRequirement(){
  if(pushBusy||i!==0)return;
  const text=(d.source||'').trim();
  if(!text)return note('请先输入或导入需求内容。');
  if(selected.model==='local:template')return note('本地模式不生成方案，请先选择 DSH 模型。');
  setPushBusy(true);
  try{await projectAPI(ctx,'session/send',project.dir,{workflowId:workflow.id,stage:0,text:d.source});note('已推送需求到右侧会话，正在生成方案。')}
  catch(e){note('推送失败：'+(e?.message||'未知错误'))}
  finally{setPushBusy(false)}
 }
 // Stage-4 git push: explicit authorization, then instruct the session to push.
 async function pushChanges(){
  if(gitPushBusy||i!==3||selected.model==='local:template')return;
  const ok=await confirm({title:'推送到远程',message:'将授权本阶段会话把已提交的改动推送到远程仓库（git push）。请确认改动已提交、分支正确。继续吗？',confirmLabel:'授权推送'});
  if(!ok)return;
  setGitPushBusy(true);
  try{await projectAPI(ctx,'session/send',project.dir,{workflowId:workflow.id,stage:3,text:'我已知晓并授权本次推送。请把已提交的改动推送到远程仓库（git push）：推送前确认当前分支与远程跟踪分支，推送后报告实际结果；不要强制推送，除非我另行明确要求。'});note('已发送推送指令，请在右侧会话查看结果。')}
  catch(e){note('推送指令发送失败：'+(e?.message||'未知错误'))}
  finally{setGitPushBusy(false)}
 }
 // Keep the active stage's artifact in sync with its session.
 React.useEffect(()=>{
  if(!stageSessionId)return;
  let alive=true;
  const tick=async()=>{
   if(!alive)return;
   try{
    if(i===0&&dRef.current.docs[0]?.manualImport)return;
    const r=await projectAPI(ctx,'session/latest',project.dir,{workflowId:workflow.id,stage:i});
    if(!alive)return;
    const text=(r?.text||'').trim();
    if(i===1){
     let changes=null;
     try{const c=await projectAPI(ctx,'session/changes',project.dir,{workflowId:workflow.id,stage:i});if(c?.files?.length)changes={files:c.files,added:c.added,deleted:c.deleted,truncated:!!c.truncated}}catch{}
     if(!text&&!changes)return;
     sd(v=>{let next=v;if(text&&(v.docs[i]?.rendered||'')!==text){const docs=v.docs.slice();docs[i]={path:null,rendered:text,model:cfg.stages[stageKey(i)].model,stageRules:cfg.rules[i],draft:false};next={...next,docs}}if(changes&&JSON.stringify(v.changes)!==JSON.stringify(changes))next={...next,changes};return next});
     return;
    }
    if(!text)return;
    if((dRef.current.docs[i]?.rendered||'')===text)return;
    const p=await persistArtifact(i,text);if(!alive)return;
    sd(v=>{const docs=v.docs.slice();docs[i]={path:p,rendered:text,model:cfg.stages[stageKey(i)].model,stageRules:cfg.rules[i],draft:false};return{...v,docs}});
   }catch(e){if(alive)note('阶段产物捕捉失败：'+(e?.message||'未知错误')+'，请检查会话和归档目录。')}
  };
  tick();const timer=setInterval(tick,3000);
  return()=>{alive=false;clearInterval(timer)};
 },[stageSessionId,i,ctx,project.dir,workflow.id]);
 const workflowDirty=JSON.stringify(d)!==savedState;
 const progressLabels={preparing:'正在读取项目配置和阶段约束',waiting_model:'请求已发送，等待模型响应',streaming:'正在接收模型输出',writing:'正在保存阶段结果',local:'正在整理本地素材'};
 async function persistWorkflow(stateArg){if(saveGate.current)throw Error('工作流正在保存，请稍后重试。');saveGate.current=true;setSaveError('');try{const result=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision:recordRevisionRef.current,state:stateArg??d});const ss=JSON.stringify(result.state);setSavedState(ss);savedStateRef.current=ss;recordRevisionRef.current=result.revision;setRecordRevision(result.revision);workflowSaveFailed.current=false;return result}catch(e){setSaveError(e.message||'保存失败，请保留页面并重试。');throw e}finally{saveGate.current=false}}
 // Workflow auto-save to the project (debounced), mirroring config auto-save.
 React.useEffect(()=>{if(!workflowDirty||workflowSaveFailed.current||saveGate.current||staleCache)return;const timer=setTimeout(async()=>{if(workflowSaveFailed.current||saveGate.current)return;try{await persistWorkflow()}catch{workflowSaveFailed.current=true}},600);return()=>clearTimeout(timer)},[d,workflowDirty,retrySave,staleCache,ctx,project.dir,workflow.id]);
 async function leaveWorkflow(){if(activeJob){note('请先等待当前任务结束，再切换工作流。');return}if(staleCache){note('存在其他版本的浏览器草稿，请先处理后再切换工作流。');return}try{let n=0;while(saveGate.current&&n++<200)await new Promise(r=>setTimeout(r,25));if(JSON.stringify(d)!==savedStateRef.current)await persistWorkflow()}catch(e){note('自动保存失败：'+(e.message||'未知错误')+'。请处理后再离开。');return}onCloseWorkflow()}
 // Lift the guarded leave action to ProjectPanel's header button via a ref; guard stays here.
 React.useEffect(()=>{if(leaveRef)leaveRef.current=leaveWorkflow;if(flushRef)flushRef.current=async()=>{if(staleCache)throw Error('请先处理旧草稿冲突。');if(dirtyRef.current||configSaving.current||configFailed.current)throw Error('项目配置尚未保存，请先等待或处理保存错误。');let n=0;while(saveGate.current&&n++<200)await new Promise(r=>setTimeout(r,25));if(JSON.stringify(d)!==savedStateRef.current)await persistWorkflow()};return()=>{if(leaveRef)leaveRef.current=null;if(flushRef)flushRef.current=null}});

 const color=n=>'var(--dsw-alias-'+n+')', fg=color('label-primary'),soft=color('label-secondary'),ac=color('brand-primary'),edge='1px solid '+color('border-l1'),edge2='1px solid '+color('border-l2'),card={background:color('bg-layer-1'),padding:16,border:edge,borderRadius:12,display:'grid',gap:12,alignContent:'start',minWidth:0},flow={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'},field={color:fg,background:color('bg-base'),border:edge,padding:'8px 12px',borderRadius:8,font:'inherit',fontSize:13,lineHeight:1.5,width:'100%',boxSizing:'border-box'}, el=(tag,style,...kids)=>h(tag,{style},...kids),small=x=>el('small',{color:soft,fontSize:12,lineHeight:1.5},x),btn=(label,fn,disabled=false)=>h('button',{type:'button',className:'wb-btn',disabled:!!busy||!!activeJob||jobGate.current||disabled,onClick:fn,style:{...field,width:'auto',cursor:'pointer',background:color('bg-layer-1'),color:soft}},label),head=x=>el('h3',{margin:0,fontSize:14,fontWeight:600,lineHeight:1.4,color:fg},x),txt=(val,fn,aria,rows=3)=>h('textarea',{value:val,rows,'aria-label':aria,style:field,disabled:!!busy||!!activeJob,onChange:e=>fn(e.target.value)}),inp=(val,fn,aria)=>h('input',{value:val,'aria-label':aria,style:field,disabled:!!busy||!!activeJob,onChange:e=>fn(e.target.value)}),lbl=(n,control)=>el('label',{display:'grid',gap:4},small(n),control),pre=x=>el('pre',{whiteSpace:'pre-wrap',overflowWrap:'anywhere',font:'inherit',margin:0,fontSize:12,lineHeight:1.6},x),detail=(n,...kids)=>h('details',null,h('summary',{style:{cursor:'pointer',fontSize:12,color:soft}},n),...kids),actions=(...kids)=>el('div',flow,...kids);
 // Hover/transition polish scoped to workbench classes; token-only, light/dark safe.
 const WB_CSS='.wb-btn{transition:background .12s,border-color .12s}.wb-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}.wb-btn:disabled{opacity:.5;cursor:default}.wb-btn-primary:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary)}.wb-rail{transition:background .12s,border-color .12s}.wb-rail:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}';
 const options=[{id:'local:template',label:'本地模式 · 不调用 AI，仅记录素材'},...catalog];if(!options.some(x=>x.id===selected.model))options.push({id:selected.model,label:selected.model+'（磁盘配置）'});
 const titleRow=el('div',{...flow,gap:12,justifyContent:'space-between'},el('h1',{margin:0,fontSize:18,fontWeight:600,lineHeight:1.3,color:fg},'【'+workflow.name+'】'),d.docs[0]?.rendered?h('button',{type:'button',onClick:()=>setPlanPreview(true),title:d.docs[0].path||'方案仅保存在工作流中',style:{font:'inherit',fontSize:13,padding:'6px 10px',borderRadius:8,cursor:'pointer'}},'执行方案：'+(d.docs[0].path?.split(/[\\/]/).pop()||'查看方案')):small('暂无执行方案'));const notices=h(React.Fragment,null,small((workflowDirty?'工作流自动保存中…':'工作流已自动保存。')+' 当前大小约 '+Math.ceil(new TextEncoder().encode(JSON.stringify(d)).length/1024)+' KiB。'),saveError?h('div',{role:'alert',style:{color:color('state-error-primary')}},saveError,' ',h('button',{type:'button',style:{...field,width:'auto',marginLeft:8},onClick:()=>{workflowSaveFailed.current=false;setSaveError('');setRetrySave(v=>v+1)}},'重试保存')):null,staleCache?h('div',{role:'status',style:card},'存在其他版本的浏览器草稿，未自动覆盖。你可以先复制或导出该草稿，再处理冲突。',detail('查看旧草稿',pre(JSON.stringify(staleCache,null,2))),h('button',{type:'button',style:{...field,width:'auto'},onClick:async()=>{const ok=await confirm({title:'清除旧草稿',message:'确认已备份或不再需要旧草稿？此操作会删除浏览器中的旧草稿，不修改已保存的项目文件。',confirmLabel:'清除'});if(!ok)return;try{localStorage.removeItem(key);setStaleCache(null)}catch{note('无法清除旧草稿。')}}},'已备份，清除旧草稿')):null);const stageRail=el('nav',{display:'flex',flexDirection:'column',gap:8,width:148,flex:'none',minHeight:0,overflow:'auto',padding:'0 0 8px'},...names.map((n,j)=>h('button',{key:n,type:'button',className:'wb-rail','aria-current':j===i?'step':undefined,onClick:()=>gotoStage(j),style:{display:'grid',gap:2,textAlign:'left',cursor:'pointer',padding:'8px 10px',borderRadius:8,border:'1px solid '+color(j===i?'border-l2':'border-l1'),borderLeft:j===i?'3px solid '+ac:'1px solid '+color('border-l1'),background:color(j===i?'bg-layer-2':'bg-layer-1'),color:j===i?ac:fg}},el('span',{style:{fontSize:11,letterSpacing:0.5,color:j===i?ac:soft}},'0'+(j+1)+' / 04'),el('span',{style:{fontSize:13,fontWeight:600,lineHeight:1.3}},n),el('span',{style:{fontSize:11,color:soft}},(j===1?(d.changes?.files?.length||d.docs[1]?.rendered):d.docs[j]?.rendered)?'已有产物':(j===i?'进行中':'未开始')))));const jobCard=activeJob?h('div',{style:card},h('div',{role:'status'},'阶段任务：'+(names[activeJob.stage]??'检查中')+' · '+({starting:'正在启动',running:'执行中',cancelling:'正在停止',uncertain:'状态待确认','storage-error':'结果待保存',checking:'正在检查',unknown:'状态未知',unreachable:'无法连接',foreign:'其他工作流正在执行'}[activeJob.state]??activeJob.state)),activeJob.state==='running'&&activeJob.phase?small(progressLabels[activeJob.phase]??'正在执行阶段任务'):null,activeJob.state==='running'&&activeJob.outputChars>0?small('已接收模型正文约 '+activeJob.outputChars+' 字符；最终结果以任务完成为准。'):null,activeJob.state==='running'&&activeJob.preview?h('details',null,h('summary',{},'查看模型输出预览（最近内容）'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:240,overflow:'auto'}},activeJob.preview)):null,msg?small(msg):null,activeJob.taskId&&['running','uncertain'].includes(activeJob.state)?h('button',{type:'button',disabled:stopBusy,style:{...field,width:'auto',justifySelf:'start'},onClick:stopJob},stopBusy?'正在请求停止…':'停止当前步骤'):null,activeJob.state==='foreign'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>{if(staleCache){note('存在旧草稿，请先处理。');return}(async()=>{try{let n=0;while(saveGate.current&&n++<200)await new Promise(r=>setTimeout(r,25));if(JSON.stringify(d)!==savedStateRef.current)await persistWorkflow();onCloseWorkflow()}catch(e){note('自动保存失败：'+(e.message||'未知错误'))}})()}},'返回工作流列表'):null,activeJob.state==='storage-error'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>finishJob({...activeJob,state:'completed'})},'重试保存结果'):null,activeJob.state==='unknown'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:async()=>{const ok=await confirm({title:'解除任务阻塞',message:'宿主已无法确认任务结果。请先检查项目中的产物；确认后才解除阻塞。继续吗？',confirmLabel:'解除阻塞'});if(!ok)return;try{localStorage.removeItem(pendingKey)}catch{}jobGate.current=false;setActiveJob(null);note('已解除未知任务阻塞，请核对产物后再决定是否重试。')}},'已检查，解除阻塞'):null,activeJob.state==='unreachable'?h('button',{type:'button',style:{...field,width:'auto',justifySelf:'start'},onClick:()=>{projectAPI(ctx,'active',project.dir,{}).then(job=>{if(job.state==='none'){jobGate.current=false;setActiveJob(null);note('当前没有运行中的任务。')}else {setActiveJob(job);if(Number.isInteger(job.stage))sd(prev=>({...prev,stage:job.stage}))}}).catch(e=>note('仍无法连接：'+(e.message||'未知错误')))}},'重试连接'):null):msg||busy?h('div',{role:'status',style:card},busy?'正在'+busy+'…':msg):null;const stageCols=el('div',{display:'flex',flexWrap:'wrap',gap:14,alignItems:'flex-start'},el('aside',{...card,flex:'2 1 270px'},head('项目配置'+(dirty?' · 未保存':'')),lbl('阶段描述（仅展示）',txt(selected.description??project.stages[stageKey(i)].description??'',v=>changeStage('description',v),'阶段描述',2)),lbl('阶段模型',h('select',{value:selected.model,disabled:!!busy||!!activeJob,onChange:e=>changeStage('model',e.target.value),style:field},...options.map(v=>h('option',{key:v.id,value:v.id},v.label)))),detail('查看工作台内置阶段约束',pre(project.rules[i])), lbl('本阶段产物目录（相对项目根目录）',inp(selected.artifactDir??'',v=>changeStage('artifactDir',v.trim()?v:null),'本阶段产物目录')),small('留空则只在工作台保留结果，不写入产物文件。'),i===2?small('本阶段同时验收方案落实情况与第二阶段的开发参考文档。'):null,small(({saved:'项目配置已保存',pending:'项目配置等待自动保存…',saving:'项目配置正在保存…',error:'项目配置自动保存失败：'+configError+'。草稿已保留；请检查原因后重试，若发生冲突请先备份草稿并处理磁盘版本。'})[configStatus]),configStatus==='error'?btn('重试自动保存',()=>{configFailed.current=false;setConfigError('');setConfigStatus('pending');setRetryConfig(v=>v+1)}):null));
 // Artifact card: what this stage produced, by stage kind.
 // Bottom: passive hint only. Artifacts are captured automatically; stages switch freely via the rail.
 const requirementCard=i===0?el('aside',{...card,flex:'1 1 320px'},head('需求输入 · 方案分析'),small('粘贴策划需求文档或手动输入需求内容，推送到右侧对话生成方案。'),h('textarea',{value:d.source,rows:10,'aria-label':'需求内容',placeholder:'在此粘贴策划需求文档，或手动输入需求内容…',style:field,onChange:e=>patch({source:e.target.value})}),actions(h('label',{style:{...field,width:'auto',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}},'导入文档',h('input',{type:'file',accept:'.md,.markdown,.txt',style:{display:'none'},onChange:e=>{importRequirement(e.target.files?.[0]);e.target.value=''}}))),small('当前需求约 '+Math.ceil(new TextEncoder().encode(d.source||'').length/1024)+' KiB · 上限 512 KiB')):null;
 const primaryActionStyle={font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid var(--dsw-alias-state-business-primary)',background:'var(--dsw-alias-state-business-primary)',color:'var(--dsw-alias-bg-base)'};
 const execBtn=(selected.model!=='local:template')?h('button',{type:'button',disabled:(i===0?pushBusy:execBusy)||!!busy||!stageSessionId||(i===0&&!(d.source||'').trim()),onClick:i===0?pushRequirement:quickExecute,style:primaryActionStyle},(i===0?pushBusy:execBusy)?'正在发送…':(i===0?'快速执行 · 生成方案':execLabels[i])):null;
 const gitPushBtn=(i===3&&selected.model!=='local:template')?h('button',{type:'button',disabled:gitPushBusy||!!busy||!stageSessionId,onClick:pushChanges,style:{font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid var(--dsw-alias-border-l2)',background:'transparent',color:'var(--dsw-alias-label-primary)'}},gitPushBusy?'正在推送…':'推送到远程'):null;
  const footer=el('div',{display:'grid',gap:12,position:'sticky',bottom:0,background:color('bg-base'),borderTop:edge,padding:'12px 0 4px'},el('div',{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'},execBtn,gitPushBtn,i===0?h(React.Fragment,null,h('button',{type:'button',style:primaryActionStyle,onClick:()=>planImportInput.current?.click()},'导入已有方案'),h('input',{ref:planImportInput,type:'file',accept:'.md,.markdown,.txt',style:{display:'none'},onChange:e=>{importPlan(e.target.files?.[0]);e.target.value=''}})):null),small(storable?'第一阶段自动识别结构化方案；也可手动导入已有方案。产物供后续阶段使用，保存失败会提示。':'浏览器无法缓存编辑，保存失败时请留意提示。'));
 const preview=planPreview&&d.docs[0]?h('div',{style:{position:'fixed',inset:0,zIndex:1001,background:'rgba(0,0,0,.5)',display:'flex',alignItems:'center',justifyContent:'center',padding:24},onClick:()=>setPlanPreview(false)},h('section',{role:'dialog','aria-modal':'true','aria-label':'执行方案',onClick:e=>e.stopPropagation(),style:{width:'min(900px,100%)',maxHeight:'85vh',background:color('bg-base'),color:fg,border:edge,borderRadius:12,padding:20,display:'flex',flexDirection:'column',gap:12}},h('div',{style:{...flow,justifyContent:'space-between'}},h('strong',null,'执行方案'),h('button',{type:'button',onClick:()=>setPlanPreview(false)},'关闭')),d.docs[0].path?small('文件：'+d.docs[0].path):small('方案仅保存在工作流中，尚未归档文件。'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',overflow:'auto',margin:0,font:'inherit',fontSize:13}},d.docs[0].rendered))):null;
  // Always split: left workflow management scrolls independently; right native chat fills height (placeholder before the stage starts).
 return el('section',{color:fg,padding:'16px clamp(16px,3vw,40px)',display:'flex',flexDirection:'column',gap:16,flex:1,minHeight:0},h('style',null,WB_CSS),titleRow,el('div',{display:'flex',gap:16,flex:1,minHeight:0},stageRail,el('div',{flex:1,minWidth:0,minHeight:0,overflow:'auto',display:'grid',gap:16,alignContent:'start'},notices,stageCols,requirementCard,jobCard,footer),el('div',{flex:3,minWidth:0,minHeight:0,display:'flex',flexDirection:'column'},stageSessionId?h(EmbeddedStageConversation,{ctx,sessionId:stageSessionId,SessionProvider,renderSlot}):h('div',{style:{flex:1,minHeight:0,display:'flex',alignItems:'center',justifyContent:'center',border:'1px dashed '+color('border-l1'),borderRadius:12,color:soft,padding:16,textAlign:'center'}},selected.model==='local:template'?'本地模式不创建会话：请在左侧选择一个 DSH 模型，会自动应用到所有阶段':'进入本阶段后自动创建会话，在此对话'))),confirmDialog,preview);
}

return {inject:['slots','layout','locale','uiWorkspace','workspaces','connection','remote','remote.session','sessions'],apply(ctx){
const ns='local-dev-workbench', panel='local-dev-workbench';
ctx.effect(()=>ctx.locale.register(ns,'en',{entry:'Development workbench',back:'Back to conversation'}));
ctx.effect(()=>ctx.locale.register(ns,'zh',{entry:'研发工作台',back:'返回会话'}));
const t=ctx.locale.bind(ns);
const control={display:'inline-flex',gap:6,alignItems:'center',background:'transparent',color:'var(--dsw-alias-label-secondary)',border:'none',cursor:'pointer',padding:'6px 8px',font:'inherit',fontSize:12,borderRadius:6};
const Icon=()=>h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},h('path',{d:'M7 5h9a4 4 0 0 1 0 8H9a3 3 0 0 0 0 6h7'}),h('rect',{x:3,y:2,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}),h('rect',{x:15,y:16,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}));
let target=null;const listeners=new Set();
const navigationTarget=()=>target,consumeNavigation=()=>{target=null},subscribeNavigation=fn=>{listeners.add(fn);return()=>listeners.delete(fn)};
function navigate(dir,id){target={dir,id,nonce:Date.now()};for(const fn of listeners)fn();ctx.layout.selectPanel(panel);return true}
function Entry({wide,useWorkspaces}){return h(WorkbenchEntry,{wide,ctx,panel,Icon,control,t,navigate,useWorkspaces})}
function Page({useWorkspaces,useRemoteAccess,renderFactorySlot,SessionProvider,renderSlot}){const [navigationLocked,setNavigationLocked]=React.useState(false);const ws=useWorkspaces(s=>s);const allowPick=useRemoteAccess('directoryPicker/pick');const allowRegister=useRemoteAccess('workspace/create');const allowOpenPath=useRemoteAccess('session/openWorkspacePath');return h('div',{className:'workbench-ui',style:{display:'flex',flexDirection:'column',height:'100%',width:'100%',minWidth:0,minHeight:0,background:'var(--dsw-alias-bg-base)'}},h('style',null,'.workbench-ui button:not([role="switch"]):not(.workbench-native-chat *){font:inherit;font-size:13px;font-weight:600;border-radius:8px;border:1px solid var(--dsw-alias-state-business-primary)!important;background:var(--dsw-alias-state-business-primary)!important;color:var(--dsw-alias-bg-base)!important;transition:filter .12s,opacity .12s;cursor:pointer}.workbench-ui button:not([role="switch"]):not(.workbench-native-chat *):hover:not(:disabled){filter:brightness(.9)}.workbench-ui button:not([role="switch"]):not(.workbench-native-chat *):active:not(:disabled){filter:brightness(.78)}.workbench-ui button:not(.workbench-native-chat *):disabled{opacity:.5;cursor:not-allowed}.workbench-ui button.wb-rail[aria-current="step"]{background:var(--dsw-alias-bg-layer-2)!important;color:var(--dsw-alias-label-primary)!important;border:2px solid var(--dsw-alias-state-business-primary)!important;box-shadow:inset 4px 0 0 var(--dsw-alias-state-business-primary)}.workbench-ui button.wb-rail[aria-current="step"] span{color:var(--dsw-alias-label-primary)!important}.workbench-ui button.wb-rail:not([aria-current]) span{color:var(--dsw-alias-bg-base)!important}'),h('div',{style:{flex:'none',padding:'4px 12px',borderBottom:'1px solid var(--dsw-alias-border-l1)'}},h('button',{type:'button',style:control,disabled:navigationLocked,title:navigationLocked?'请先保存并返回工作流列表':'返回会话',onClick:()=>ctx.layout.selectPanel(null)},'‹ ',t('back'))),h('div',{style:{flex:1,minHeight:0,overflow:'auto'}},h(ProjectPanel,{ctx,ws,allowPick,allowRegister,allowOpenPath,renderFactorySlot,SessionProvider,renderSlot,navigationTarget,consumeNavigation,subscribeNavigation,navigate,onNavigationLock:setNavigationLocked})))}
ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panel,children:{'workbench.stage.conversation':{kind:'single',scope:'session',inject:{openWorkspace:(workspaceId,adopt)=>ctx.uiWorkspace.openWorkspace(workspaceId,adopt)}}}},Page));
ctx.slots.inject('workbench.stage.conversation',()=>ctx.slots.register({name:'workbench.stage.conversation'},StageConversationPanel));
ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({name:'sidebar.footer.action',id:panel,order:12,label:()=>t('entry')},Entry));


}};}});