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
  const [gitPushBusy,setGitPushBusy]=React.useState(false);
  const [mergeBusy,setMergeBusy]=React.useState(false),[mergeUncertain,setMergeUncertain]=React.useState(false);
  const remoteBranches=useRemoteBranches(ctx,project.dir,workflow.id,i===3);
 const dRef=React.useRef(d);dRef.current=d;
 const artifactPaths=React.useRef({});
 // Write a stage artifact to its configured artifactDir (overwrites the same file
 // on later captures so a stage keeps one up-to-date artifact, not many copies).
 async function persistArtifact(j,content){
  const known=artifactPaths.current[j]??dRef.current.docs[j]?.path??null;
  try{const r=await projectAPI(ctx,'artifact',project.dir,{stage:j,title:workflow.name||('阶段'+(j+1)+'产物'),content,path:known});const p=r?.path||null;if(p)artifactPaths.current[j]=p;return p}
  catch(e){return known}
 }

 React.useEffect(()=>{let alive=true;if(selected.model==='local:template'){setStageSessionId(null);return;}setStageSessionId(stageSessionCache.current.get(i)??null);(async()=>{try{const a=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:i});if(!alive)return;if(a?.sessionId){stageSessionCache.current.set(i,a.sessionId);setStageSessionId(a.sessionId);return;}let p=prepareInflight.current.get(i);if(!p){p=projectAPI(ctx,'session/prepare',project.dir,{workflowId:workflow.id,stage:i}).finally(()=>{prepareInflight.current.delete(i)});prepareInflight.current.set(i,p)}const r=await p;if(alive){stageSessionCache.current.set(i,r.sessionId);setStageSessionId(r.sessionId)}}catch(e){if(alive)note('自动准备会话失败（阶段'+(i+1)+'）：'+(e?.message||'未知错误')+'。')}})();return()=>{alive=false}},[ctx,project.dir,workflow.id,i,selected.model]);
 // Stage artifacts, captured automatically per stage kind:
 //  stage 0 (方案分析)  -> the plan text (latest assistant reply)
 //  stage 1 (代码实现)  -> the changed-file list from the session's workspace/changes
 //  stages 2/3          -> their latest assistant reply
 // Returns null when the stage has produced nothing yet.
 async function captureStage(j){
  try{
   const r=await projectAPI(ctx,'session/latest',project.dir,{workflowId:workflow.id,stage:j});
   const text=(r?.text||'').trim();
   if(j===1){
    let changes=null;
    try{const c=await projectAPI(ctx,'session/changes',project.dir,{workflowId:workflow.id,stage:j});if(c?.files?.length)changes={files:c.files,added:c.added,deleted:c.deleted,truncated:!!c.truncated}}catch{}
    if(!text&&!changes)return null;
    return{doc:text?{path:null,rendered:text,model:cfg.stages[stageKey(j)].model,stageRules:cfg.rules[j],draft:false}:null,changes};
   }
   if(text){const p=await persistArtifact(j,text);return{doc:{path:p,rendered:text,model:cfg.stages[stageKey(j)].model,stageRules:cfg.rules[j],draft:false},changes:undefined};}
  }catch{}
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
  async function createMergeRequest(){
   if(mergeBusy||mergeUncertain||i!==3||selected.model==='local:template'||!stageSessionId)return;
   const selectedBranch=remoteBranches.selected;if(!selectedBranch){note('请选择远端目标分支。');return}const {branch:target,remote}=selectedBranch;
   setMergeBusy(true);
   try{const ok=await confirm({title:'发起远端合并请求',message:'授权本阶段会话以当前分支为源，向「'+remote+' / '+target+'」发起远端合并请求。不会推送或执行合并。继续吗？',confirmLabel:'授权发起'});if(!ok)return;
    await projectAPI(ctx,'session/send',project.dir,{workflowId:workflow.id,stage:3,text:mergeRequestInstruction(target,remote)});note('已发送合并请求指令，请在右侧会话查看实际结果。');
   }catch(e){setMergeUncertain(true);note('合并请求指令状态未确认，请核对会话及远端请求，勿重复发送：'+(e.message||'未知错误'))}finally{setMergeBusy(false)}
  }
 // Keep the active stage's artifact in sync with its session.
 React.useEffect(()=>{
  if(!stageSessionId)return;
  let alive=true;
  const tick=async()=>{
   if(!alive)return;
   try{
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
   }catch{}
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
 const execBtn=(selected.model!=='local:template')?h('button',{type:'button',disabled:(i===0?pushBusy:execBusy)||!!busy||!stageSessionId||(i===0&&!(d.source||'').trim()),onClick:i===0?pushRequirement:quickExecute,style:{font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid var(--dsw-alias-state-business-primary)',background:'var(--dsw-alias-state-business-primary)',color:'var(--dsw-alias-bg-base)'}},(i===0?pushBusy:execBusy)?'正在发送…':(i===0?'快速执行 · 生成方案':execLabels[i])):null;
 const gitPushBtn=(i===3&&selected.model!=='local:template')?h('button',{type:'button',disabled:gitPushBusy||!!busy||!stageSessionId,onClick:pushChanges,style:{font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid var(--dsw-alias-border-l2)',background:'transparent',color:'var(--dsw-alias-label-primary)'}},gitPushBusy?'正在推送…':'快速执行 · 推送到远程'):null;
  const footer=el('div',{display:'grid',gap:12,position:'sticky',bottom:0,background:color('bg-base'),borderTop:edge,padding:'12px 0 4px'},el('div',{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'},execBtn,gitPushBtn),i===3&&selected.model!=='local:template'?el('div',{display:'grid',gap:8},h(RemoteBranchSelector,{data:remoteBranches,disabled:mergeBusy,field}),actions(btn('发起远端合并',createMergeRequest,mergeBusy||mergeUncertain||!stageSessionId||!remoteBranches.selected),mergeUncertain?btn('已核对会话及远端请求',()=>{setMergeUncertain(false);note('请仅在确认未发起请求后重新发送。')}):null)):null,small(storable?'每阶段的最新回复会自动记录为该阶段产物，供后续阶段作为上下文使用；全部自动保存，保存失败会提示重试。':'浏览器无法缓存编辑，保存失败时请留意提示。'));
 const preview=planPreview&&d.docs[0]?h('div',{style:{position:'fixed',inset:0,zIndex:1001,background:'rgba(0,0,0,.5)',display:'flex',alignItems:'center',justifyContent:'center',padding:24},onClick:()=>setPlanPreview(false)},h('section',{role:'dialog','aria-modal':'true','aria-label':'执行方案',onClick:e=>e.stopPropagation(),style:{width:'min(900px,100%)',maxHeight:'85vh',background:color('bg-base'),color:fg,border:edge,borderRadius:12,padding:20,display:'flex',flexDirection:'column',gap:12}},h('div',{style:{...flow,justifyContent:'space-between'}},h('strong',null,'执行方案'),h('button',{type:'button',onClick:()=>setPlanPreview(false)},'关闭')),d.docs[0].path?small('文件：'+d.docs[0].path):small('方案仅保存在工作流中，尚未归档文件。'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',overflow:'auto',margin:0,font:'inherit',fontSize:13}},d.docs[0].rendered))):null;
  // Always split: left workflow management scrolls independently; right native chat fills height (placeholder before the stage starts).
 return el('section',{color:fg,padding:'16px clamp(16px,3vw,40px)',display:'flex',flexDirection:'column',gap:16,flex:1,minHeight:0},h('style',null,WB_CSS),titleRow,el('div',{display:'flex',gap:16,flex:1,minHeight:0},stageRail,el('div',{flex:1,minWidth:0,minHeight:0,overflow:'auto',display:'grid',gap:16,alignContent:'start'},notices,stageCols,requirementCard,jobCard,footer),el('div',{flex:3,minWidth:0,minHeight:0,display:'flex',flexDirection:'column'},stageSessionId?h(EmbeddedStageConversation,{ctx,sessionId:stageSessionId,SessionProvider,renderSlot}):h('div',{style:{flex:1,minHeight:0,display:'flex',alignItems:'center',justifyContent:'center',border:'1px dashed '+color('border-l1'),borderRadius:12,color:soft,padding:16,textAlign:'center'}},selected.model==='local:template'?'本地模式不创建会话：请在左侧选择一个 DSH 模型，会自动应用到所有阶段':'进入本阶段后自动创建会话，在此对话'))),confirmDialog,preview);
}
