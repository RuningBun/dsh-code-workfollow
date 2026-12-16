// New-format workbench is kept separate until its full Host lifecycle is ready.
function DynamicWorkbench({ctx,project,workflow,catalog,SessionProvider,renderSlot,onCloseWorkflow,leaveRef,flushRef,onProject}){
 const [state,setState]=React.useState(workflow.state),[revision,setRevision]=React.useState(workflow.revision),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[sessionId,setSessionId]=React.useState(null),[sessionError,setSessionError]=React.useState(''),[retrySession,setRetrySession]=React.useState(0),[quickPending,setQuickPending]=React.useState(false),[contextNotice,setContextNotice]=React.useState(''),[stageContext,setStageContext]=React.useState(''),[modelDraft,setModelDraft]=React.useState(''),[artifactDraft,setArtifactDraft]=React.useState(''),[candidate,setCandidate]=React.useState(null),[defaultModelDraft,setDefaultModelDraft]=React.useState('local:template'),[defaultArtifactDraft,setDefaultArtifactDraft]=React.useState(''),[defaultsSaving,setDefaultsSaving]=React.useState(false),[defaultsNotice,setDefaultsNotice]=React.useState('');
 const active=state.flow.stages.find(item=>item.instanceId===state.currentStageId);
 const entry=active?state.entries[active.instanceId]:null;
 const resolved=effectiveStageSettings(entry,active?.stageId,project.stageDefaults??{});
 const dirty=modelDraft!==resolved.model||artifactDraft!==(resolved.artifactDir??'');
 const originalPlanPath=active?.capability==='plan'&&typeof entry?.document?.path==='string'?entry.document.path:null;
 const saving=React.useRef(false);
 const uncertain=React.useRef(false);
 const preparing=React.useRef(new Map());
 const actionGate=React.useRef(false);
 const stateRef=React.useRef(workflow.state),revisionRef=React.useRef(workflow.revision),savedStateRef=React.useRef(workflow.state);
 const pendingSaveRef=React.useRef(null),saveWaitersRef=React.useRef([]),saveLoopRef=React.useRef(null);
 const [backgroundSaving,setBackgroundSaving]=React.useState(false);
 const [confirm,confirmDialog]=useConfirm();
 const [requirement,setRequirement]=React.useState(''),[planPath,setPlanPath]=React.useState(''),[planPreview,setPlanPreview]=React.useState(null),[sendUncertain,setSendUncertain]=React.useState(false),[planNotice,setPlanNotice]=React.useState('');
 const requirementDirty=active?.capability==='plan'&&requirement!==(entry?.requirement??'');
 function adoptServerRecord(record){
  savedStateRef.current=record.state;revisionRef.current=record.revision;
  const local=stateRef.current,keepStage=local&&record.state.entries?.[local.currentStageId]?local.currentStageId:null;
  const displayed=keepStage&&keepStage!==record.state.currentStageId?{...record.state,currentStageId:keepStage}:record.state;
  stateRef.current=displayed;setState(displayed);setRevision(record.revision);
 }
 function applyLocalState(next){stateRef.current=next;setState(next)}
 function sameEntries(a,b){return !!a&&!!b&&JSON.stringify(a.entries)===JSON.stringify(b.entries)}
 function pumpSaves(){
  if(saveLoopRef.current)return saveLoopRef.current;
  const loop=(async()=>{
   setBackgroundSaving(true);
   try{
    while(pendingSaveRef.current){
     const snapshot=pendingSaveRef.current,waiters=saveWaitersRef.current;
     pendingSaveRef.current=null;saveWaitersRef.current=[];
     if(sameEntries(snapshot,savedStateRef.current)){for(const waiter of waiters)waiter.resolve(true);continue}
     try{
      const before=revisionRef.current;
      const result=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision:before,state:snapshot});
      if(!result||result.id!==workflow.id||!Number.isSafeInteger(result.revision)||result.revision<=before||!result.state)throw Error('宿主未确认保存版本。');
      savedStateRef.current=result.state;revisionRef.current=result.revision;setRevision(result.revision);
      if(!pendingSaveRef.current){const local=stateRef.current,keepStage=local&&result.state.entries?.[local.currentStageId]?local.currentStageId:null;const displayed=keepStage&&keepStage!==result.state.currentStageId?{...result.state,currentStageId:keepStage}:result.state;stateRef.current=displayed;setState(displayed)}
      for(const waiter of waiters)waiter.resolve(true);
     }catch(e){
      uncertain.current=true;setError('保存失败：'+(e.message||'未知错误')+'。保存结果可能未知，请重新读取工作流核对。');
      const pending=saveWaitersRef.current;saveWaitersRef.current=[];pendingSaveRef.current=null;
      for(const waiter of [...waiters,...pending])waiter.resolve(false);
      break;
     }
    }
   }finally{setBackgroundSaving(false)}
  })();
  saveLoopRef.current=loop;
  loop.finally(()=>{if(saveLoopRef.current===loop)saveLoopRef.current=null;if(pendingSaveRef.current&&!uncertain.current)pumpSaves()});
  return loop;
 }
 function enqueueSave(nextState){pendingSaveRef.current=nextState;return new Promise(resolve=>{saveWaitersRef.current.push({resolve});pumpSaves()})}
 async function waitForPendingSaves(){while(saveLoopRef.current)await saveLoopRef.current.catch(()=>{})}
 // The outer project navigation cannot discard a pending configuration edit:
 // closing/navigating first flushes every stage's edited configuration in the background queue.
 React.useEffect(()=>{
  const check=async()=>{await flushAllStages()};
  const leave=async()=>{try{await check();onCloseWorkflow()}catch(e){setError(e.message)}};
  if(leaveRef)leaveRef.current=leave;
  if(flushRef)flushRef.current=check;
  return()=>{if(leaveRef)leaveRef.current=null;if(flushRef)flushRef.current=null};
 });
 React.useEffect(()=>{
  if(!active||!entry)return;
  const current=effectiveStageSettings(entry,active.stageId,project.stageDefaults??{});
  const defaults=stageDefaultsFor(project.stageDefaults,active.stageId);
  setModelDraft(current.model);setArtifactDraft(current.artifactDir??'');setCandidate(null);
  setDefaultModelDraft(defaults.model);setDefaultArtifactDraft(defaults.artifactDir??'');setDefaultsNotice('');
 },[active?.instanceId]);
 // Project defaults changed (for example saved below): inherited drafts follow them;
 // explicit workflow overrides keep their own value.
 React.useEffect(()=>{
  if(!active||!entry)return;
  const current=effectiveStageSettings(entry,active.stageId,project.stageDefaults??{});
  const defaults=stageDefaultsFor(project.stageDefaults,active.stageId);
  setDefaultModelDraft(defaults.model);setDefaultArtifactDraft(defaults.artifactDir??'');
  if(entry.model===undefined)setModelDraft(current.model);
  if(entry.artifactDir===undefined)setArtifactDraft(current.artifactDir??'');
 },[project.stageDefaults]);
 React.useEffect(()=>{setRequirement(entry?.requirement??'');setPlanPath('');setPlanPreview(null);setSendUncertain(false);setPlanNotice('')},[active?.instanceId]);
 React.useEffect(()=>{
  let alive=true;setSessionId(null);setSessionError('');setQuickPending(false);setError('');setContextNotice('');setStageContext('');
  if(!active||resolved.model==='local:template')return;
  const stageId=active.instanceId;
  projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:stageId}).then(async attempt=>{
   if(!alive)return;
   if(attempt&&attempt.status!=='started')throw Error('阶段会话准备状态未确认，请先核对会话。');
   let pending=preparing.current.get(stageId);
   if(!pending){pending=projectAPI(ctx,'session/prepare',project.dir,{workflowId:workflow.id,stage:stageId}).finally(()=>preparing.current.delete(stageId));preparing.current.set(stageId,pending)}
   const result=await pending;
   if(!alive)return;
   if(!result||typeof result.sessionId!=='string'||!result.sessionId)throw Error('宿主未确认阶段会话身份。');
   const latestAttempt=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:stageId});
   if(!latestAttempt||latestAttempt.status!=='started'||latestAttempt.sessionId!==result.sessionId)throw Error('阶段会话绑定已变化，请重新打开并核对。');
   if(!alive)return;
   if(result.reused){const split=resolved.model.indexOf(':');const selected=await projectAPI(ctx,'session/model',project.dir,{workflowId:workflow.id,stage:stageId,provider:resolved.model.slice(0,split),model:resolved.model.slice(split+1)});if(selected?.synced!==true||selected.sessionId!==result.sessionId)throw Error('无法确认会话模型，请核对后重试。')}
   if(!alive)return;
   setSessionId(result.sessionId);setStageContext(result.context??'');if(result.reused&&result.contextCurrent===false)setContextNotice('未能自动刷新当前会话上下文；请在对话中明确提供最新版本，或重新进入本阶段重试。');if(latestAttempt.quick&&['reserved','sent'].includes(latestAttempt.quick.state)){setQuickPending(true);setError('此阶段存在尚未确认的快捷请求，请先核对原生会话，勿重复执行。')}
  }).catch(e=>{if(alive)setSessionError(e.message||'会话准备失败。')});
  return()=>{alive=false};
 },[ctx,project.dir,workflow.id,active?.instanceId,resolved.model,resolved.artifactDir,originalPlanPath,retrySession]);
 // Persist state before navigating: a failed save must not discard edits.
 async function reloadState(){
  if(saving.current)return;
  if(requirementDirty){const ok=await confirm({title:'重新读取工作流',message:'当前需求草稿尚未保存。重新读取会丢弃该草稿，请先复制备份。确认丢弃并重新读取？',confirmLabel:'丢弃并读取'});if(!ok)return}
  saving.current=true;setBusy(true);setError('');
  try{
   const result=await projectAPI(ctx,'history/load',project.dir,{id:workflow.id});
   if(!result||result.version!==2||result.id!==workflow.id||!Number.isSafeInteger(result.revision)||result.revision<1||!result.state?.entries?.[result.state.currentStageId])throw Error('工作流身份或版本不匹配。');
   const loadedEntry=result.state.entries[result.state.currentStageId],loadedStage=result.state.flow.stages.find(stage=>stage.instanceId===result.state.currentStageId),loaded=effectiveStageSettings(loadedEntry,loadedStage?.stageId,project.stageDefaults??{});
   adoptServerRecord(result);setRequirement(loadedEntry.requirement??'');setModelDraft(loaded.model);setArtifactDraft(loaded.artifactDir??'');setCandidate(null);uncertain.current=false;
  }catch(e){uncertain.current=true;setError('重新读取失败：'+(e.message||'未知错误')+'。请重试并核对磁盘状态。')}
  finally{saving.current=false;setBusy(false)}
 }
 // Query durable events instead of treating a network timeout as a failed turn.
 async function reconcileQuick(){
  if(!active||busy||saving.current||!quickPending)return;
  saving.current=true;setBusy(true);setError('');
  try{
   const result=await projectAPI(ctx,'session/reconcile-quick',project.dir,{workflowId:workflow.id,stage:active.instanceId});
   const terminal=result?.state==='finished'||result?.state==='failed';setQuickPending(!terminal);
   setError(!terminal?'尚无法确认快捷请求结果，请继续核对原生会话，勿重复执行。':'快捷请求已核对：'+(result.state==='finished'?'已完成':'已失败')+'。');
  }catch(e){setQuickPending(true);setError('核对失败：'+(e.message||'未知错误')+'。请求结果仍未确认，请继续核对。')}
  finally{saving.current=false;setBusy(false)}
 }
 // Re-read the server workflow before dispatching to a prepared stage. A newer
 // revision can come from history/load syncing an archived plan or a background
 // save; adopt it. Stage navigation alone is local, so do not require the
 // persisted currentStageId to equal the stage selected in this window.
 async function verifiedActionTarget(message){
  const current=await projectAPI(ctx,'history/load',project.dir,{id:workflow.id});
  if(!current||current.id!==workflow.id||!Number.isSafeInteger(current.revision)||!current.state)throw Error(message);
  if(current.revision!==revisionRef.current){
   if(current.revision<revisionRef.current||saveLoopRef.current||pendingSaveRef.current)throw Error(message);
   adoptServerRecord(current);setError('');
  }
  const binding=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:active.instanceId});
  if(binding?.status!=='started'||binding.sessionId!==sessionId)throw Error(message);
  return current;
 }
 // 执行阶段操作前刷新前置上下文；提交动作需要明确授权。
 async function quickExecute(){
  if(!active||busy||actionGate.current||!sessionId||quickPending||uncertain.current)return;
  try{if(dirty||requirementDirty)await flushAllStages();else await waitForPendingSaves();if(uncertain.current)throw Error('保存结果不确定，请先重新读取工作流核对。')}catch(e){setError(e.message);return}
  actionGate.current=true;setBusy(true);
  if(active.capability==='commit'){
   const ok=await confirm({title:'提交改动文件',message:'将授权本阶段会话执行本地提交。请先核对变更范围；不会自动推送。继续吗？',confirmLabel:'授权提交'});
   if(!ok){actionGate.current=false;setBusy(false);return}
  }
  setError('');setQuickPending(true);
  try{await verifiedActionTarget('工作流或会话已变化，未发送执行指令。');await projectAPI(ctx,'session/execute',project.dir,{workflowId:workflow.id,stage:active.instanceId,confirmed:active.capability==='commit'});setError('执行指令已发送，请在右侧会话查看进度；完成后核对请求状态。')}
  catch(e){try{const attempt=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:active.instanceId});setQuickPending(!!attempt?.quick&&['reserved','sent'].includes(attempt.quick.state));setError((attempt?.quick&&['reserved','sent'].includes(attempt.quick.state)?'执行状态未确认，请先核对请求与会话：':'执行失败：')+(e.message||'未知错误'))}catch{setError('执行状态可能未确认，请先核对请求与会话，勿重复执行：'+(e.message||'未知错误'))}}
  finally{actionGate.current=false;setBusy(false)}
 }
 // 推送必须另行取得用户授权，不把提交授权扩展为远程推送。
 async function pushChanges(){
  if(!active||active.capability!=='commit'||busy||actionGate.current||!sessionId||sendUncertain||quickPending||uncertain.current)return;
  actionGate.current=true;setBusy(true);
  const ok=await confirm({title:'推送到远程',message:'将授权本阶段会话推送已提交改动。请确认分支和远程仓库正确；不会授权强制推送。继续吗？',confirmLabel:'授权推送'});
  if(!ok){actionGate.current=false;setBusy(false);return}
  setError('');
  try{await verifiedActionTarget('工作流或会话已变化，未发送推送指令。');await projectAPI(ctx,'session/send',project.dir,{workflowId:workflow.id,stage:active.instanceId,text:'我已知晓并授权本次推送。请把已提交的改动推送到远程仓库（git push）：推送前确认当前分支与远程跟踪分支，推送后报告实际结果；不要强制推送，除非我另行明确要求。'});setError('已发送推送指令，请在右侧会话查看结果。')}
  catch(e){setSendUncertain(true);setError('推送指令状态未确认，请核对会话，勿重复发送：'+(e.message||'未知错误'))}
  finally{actionGate.current=false;setBusy(false)}
 }
 function validateDrafts(){
  if(new TextEncoder().encode(requirement).length>524288)throw Error('需求不能超过 512 KiB。');
  if(!validStageModel(modelDraft))throw Error('模型配置格式无效。');
 }
 function activeEntryWithDrafts(baseState){
  const baseEntry=baseState.entries[active.instanceId];
  return {...withStageOverrides(baseEntry,active.stageId,{model:modelDraft,artifactDir:artifactDraft.trim()||null},project.stageDefaults??{}),...(active.capability==='plan'?{requirement}:{})};
 }
 async function persist(next){
  if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return false}
  saving.current=true;setBusy(true);setError('');
  try{return await enqueueSave(next)}
  catch(e){uncertain.current=true;setError((e.message||'保存失败。')+' 保存结果可能未知，请重新读取工作流核对。');return false}
  finally{saving.current=false;setBusy(false)}
 }
 // Switching stages updates the UI immediately; only a changed stage is saved in the background.
 function switchStage(id){
  if(id===state.currentStageId||busy)return;
  if(sendUncertain){setError('请先核对需求是否已发送。');return}
  if(uncertain.current){setError('上次保存结果不确定，请先重新读取工作流。');return}
  try{validateDrafts()}catch(e){setError(e.message);return}
  const base=stateRef.current;
  if(!active||!entry){applyLocalState({...base,currentStageId:id});return}
  const baseEntry=base.entries[active.instanceId];
  const updated={...withStageOverrides(baseEntry,active.stageId,{model:modelDraft,artifactDir:artifactDraft.trim()||null},project.stageDefaults??{}),...(active.capability==='plan'?{requirement}:{})};
  if(JSON.stringify(updated)===JSON.stringify(baseEntry)){applyLocalState({...base,currentStageId:id});return}
  const next={...base,currentStageId:id,entries:{...base.entries,[active.instanceId]:updated}};
  applyLocalState(next);
  void enqueueSave(next);
 }
 // Closing or navigating away persists every stage's changed configuration and waits for pending saves.
 async function flushAllStages(){
  if(uncertain.current)throw Error('上次保存结果不确定，请先重新读取工作流核对磁盘状态。');
  if(sendUncertain)throw Error('请先核对需求是否已发送。');
  if(busy||saving.current||defaultsSaving||actionGate.current)throw Error('当前操作进行中，请等待完成后再保存或关闭工作流。');
  saving.current=true;setError('');
  try{
   let next=stateRef.current;
   if(active&&entry){
    validateDrafts();
    const baseEntry=next.entries[active.instanceId];
    const updated={...withStageOverrides(baseEntry,active.stageId,{model:modelDraft,artifactDir:artifactDraft.trim()||null},project.stageDefaults??{}),...(active.capability==='plan'?{requirement}:{})};
    if(JSON.stringify(updated)!==JSON.stringify(baseEntry)){
     next={...next,entries:{...next.entries,[active.instanceId]:updated}};
     applyLocalState(next);
    }
   }
   let ok=await enqueueSave(next);
   if(!ok||uncertain.current)throw Error('阶段配置保存失败，保存结果可能未知，请重新读取工作流核对。');
   // Check every stage again after pending background saves settle; queue only the changed ones.
   let unsaved=stateRef.current.flow.stages.filter(stage=>JSON.stringify(stateRef.current.entries[stage.instanceId])!==JSON.stringify(savedStateRef.current.entries[stage.instanceId]));
   if(unsaved.length){
    ok=await enqueueSave(stateRef.current);
    if(!ok||uncertain.current)throw Error('阶段配置保存失败，保存结果可能未知，请重新读取工作流核对。');
    unsaved=stateRef.current.flow.stages.filter(stage=>JSON.stringify(stateRef.current.entries[stage.instanceId])!==JSON.stringify(savedStateRef.current.entries[stage.instanceId]));
   }
   if(unsaved.length)throw Error('仍有阶段配置未保存，请重试。');
   return true;
  }finally{saving.current=false}
 }
 // 保存输入以便切换阶段和重新打开工作流后恢复。
 async function saveRequirement(){if(!active||busy||!requirementDirty)return;if(new TextEncoder().encode(requirement).length>524288){setError('需求不能超过 512 KiB。');return}await persist({...state,entries:{...state.entries,[active.instanceId]:{...entry,requirement}}})}
 async function resetStageField(field){
  if(!active||busy||saving.current||defaultsSaving)return;
  if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}
  const base=stateRef.current,nextEntry=activeEntryWithDrafts(base);delete nextEntry[field];
  if(await persist({...base,entries:{...base.entries,[active.instanceId]:nextEntry}})){
   if(field==='model')setModelDraft(resolved.defaultModel);else setArtifactDraft(resolved.defaultArtifactDir??'');
  }
 }
 async function saveProjectStageDefaults(clear=false){
  if(!active||busy||saving.current||defaultsSaving||dirty)return;
  if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}
  const model=clear?'local:template':defaultModelDraft.trim();
  const artifactDir=clear?null:(defaultArtifactDraft.trim()||null);
  if(!validStageModel(model)){setError('项目默认模型格式应为 provider:model，且不包含空白。');return}
  setDefaultsSaving(true);setDefaultsNotice('');
  try{
   const snapshot=await projectAPI(ctx,'project/stage-default-save',project.dir,{stageId:active.stageId,settings:clear?{}:{model,artifactDir}});
   if(!snapshot||snapshot.version!==3||snapshot.initialized!==true||!snapshot.stageDefaults)throw Error('宿主未确认项目默认配置保存。');
   if(onProject)onProject(snapshot);
   const nextDefaults=stageDefaultsFor(snapshot.stageDefaults,active.stageId);
   setDefaultModelDraft(nextDefaults.model);setDefaultArtifactDraft(nextDefaults.artifactDir??'');
   if(entry.model===undefined)setModelDraft(nextDefaults.model);
   if(entry.artifactDir===undefined)setArtifactDraft(nextDefaults.artifactDir??'');
   setDefaultsNotice(clear?'已清除本阶段项目默认，未覆盖的工作流使用内置本地模式。':'项目默认配置已保存到 workfollow.json。');
  }catch(e){setError('项目默认配置保存失败：'+(e.message||'未知错误'));}
  finally{setDefaultsSaving(false);}
 }
 // 自动读取已结束会话的阶段结果；与配置保存互斥，失败不覆盖用户数据。
 React.useEffect(()=>{
  if(!active||!sessionId||busy||dirty||requirementDirty||uncertain.current)return;
  let alive=true,timer;
  const tick=async()=>{
   if(!alive||uncertain.current)return;
   if(saving.current||saveLoopRef.current||pendingSaveRef.current){timer=setTimeout(tick,800);return}
   saving.current=true;
   try{const result=await projectAPI(ctx,'session/capture-result',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision:revisionRef.current});if(!alive)return;if(!result||!result.record||result.record.id!==workflow.id||!Number.isSafeInteger(result.record.revision))throw Error('宿主未确认阶段结果。');if(result.record.revision!==revisionRef.current){adoptServerRecord(result.record);if(result.status==='refreshed-from-file')setPlanNotice('已从本地方案文件同步最新内容到工作流。')}}
   catch(e){if(alive){uncertain.current=true;setError('自动捕获未确认：'+(e.message||'未知错误')+'。请重新读取工作流核对。')}}
   finally{saving.current=false;if(alive&&!uncertain.current)timer=setTimeout(tick,3000)}
  };
  timer=setTimeout(tick,3000);return()=>{alive=false;clearTimeout(timer)};
 },[ctx,project.dir,workflow.id,active?.instanceId,sessionId,revision,busy,dirty,requirementDirty]);
 // Read a candidate separately so the user sees exactly what will be saved.
 async function inspectResult(){if(!active||busy||saving.current||!sessionId)return;if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}if(dirty){setError('请先保存阶段配置。');return}saving.current=true;setBusy(true);setError('');setCandidate(null);try{const result=await projectAPI(ctx,'session/latest',project.dir,{workflowId:workflow.id,stage:active.instanceId});if(!result||result.sessionId!==sessionId)throw Error('阶段会话已变化或无法确认，请重新打开阶段。');if(typeof result.text!=='string'||!result.text.trim()||!Number.isSafeInteger(result.seq)||result.seq<0)throw Error('该会话没有可保存的助手正文。');setCandidate(result)}catch(e){setError(e.message||'读取结果失败。')}finally{saving.current=false;setBusy(false)}}
 // Saving requires the same committed message still to be the latest on the Host.
 async function saveResult(){if(!active||!candidate||busy||saving.current)return;if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}if(dirty){setError('请先保存阶段配置，再重新查看结果。');return}saving.current=true;setBusy(true);setError('');let artifact;try{artifact=await projectAPI(ctx,'artifact/create-configured',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision,seq:candidate.seq,text:candidate.text});if(!artifact||!(artifact.path===null||typeof artifact.path==='string'))throw Error('宿主未确认产物路径。');const next={...state,entries:{...state.entries,[active.instanceId]:{...entry,status:'review',document:{path:artifact.path,rendered:candidate.text}}}};const saved=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision,state:next});if(!saved||saved.id!==workflow.id||!Number.isSafeInteger(saved.revision)||saved.revision<=revision||!saved.state)throw Error('宿主未确认保存版本。');adoptServerRecord(saved);setCandidate(null)}catch(e){uncertain.current=true;setCandidate(null);setError('保存结果未完全确认：'+(e.message||'未知错误')+(artifact?.path?'。已创建文件：'+artifact.path:'')+'。请先核对工作流和产物，再重新读取工作流。')}finally{saving.current=false;setBusy(false)}}
 // Approval is explicit and never inferred merely from an assistant reply.
 async function approveResult(){if(!entry||entry.status!=='review'||!entry.document||busy||dirty)return;if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}await persist({...state,entries:{...state.entries,[active.instanceId]:{...entry,status:'approved'}}})}
 // 从实现阶段的已绑定会话采集变更清单并持久化。
 async function captureChanges(){
  if(!active||active.capability!=='implementation'||!sessionId||busy||dirty||uncertain.current)return;
  setBusy(true);setError('');
  try{const saved=await projectAPI(ctx,'implementation/save-changes',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision});if(saved?.id!==workflow.id||!saved.state||!Number.isSafeInteger(saved.revision)||saved.revision<=revision)throw Error('宿主未确认变更清单保存。');adoptServerRecord(saved);setError(saved.state.entries[active.instanceId].changes?.truncated?'清单不完整，不能用于快捷验收或提交；请核对。':'已保存变更清单。')}
  catch(e){uncertain.current=true;setError('清单保存未确认：'+(e.message||'未知错误')+'。请重新读取工作流。')}
  finally{setBusy(false)}
 }
 // 需求保存到工作流后，明确发送才进入阶段会话。
 async function sendRequirement(){
  if(!active||active.capability!=='plan'||busy||!sessionId||!requirement.trim()||sendUncertain)return;
  try{if(dirty||requirementDirty)await flushAllStages();else await waitForPendingSaves();if(uncertain.current)throw Error('保存结果不确定，请先重新读取工作流核对。')}catch(e){setError(e.message);return}
  setBusy(true);setPlanNotice('');
  try{await projectAPI(ctx,'session/send',project.dir,{workflowId:workflow.id,stage:active.instanceId,text:requirement});setPlanNotice('需求已发送，请在右侧会话查看。')}
  catch(e){setSendUncertain(true);setPlanNotice('发送结果未确认，请先检查右侧会话是否收到，避免重复发送：'+(e.message||'未知错误'))}
  finally{setBusy(false)}
 }
 // 导入本地需求文本，仅写入浏览器草稿，不修改项目文件。
 async function importRequirement(file){
  if(!file||busy||actionGate.current)return;
  if(!/\.(md|markdown|txt)$/i.test(file.name)||file.size>524288){setPlanNotice('请选择不超过 512 KiB 的 Markdown 或文本文件。');return}
  actionGate.current=true;setBusy(true);
  try{const text=await file.text();if(!text.trim())throw Error('文件内容为空。');setRequirement(text);setPlanNotice('已导入需求，请确认内容后发送。')}catch(e){setPlanNotice('导入失败：'+(e.message||'读取失败'))}finally{actionGate.current=false;setBusy(false)}
 }
 // 导入稳定版支持的已有方案，直接保存为本阶段产物。
 async function importPlan(file){
  if(!file||busy||actionGate.current||saving.current||!active||active.capability!=='plan'||dirty||requirementDirty||uncertain.current)return;
  if(!/\.(md|markdown|txt)$/i.test(file.name)||file.size>524288){setPlanNotice('请选择不超过 512 KiB 的 Markdown 或文本方案。');return}
  if(entry.document){setPlanNotice('本阶段已有结果，未覆盖。');return}
  actionGate.current=true;setBusy(true);setPlanNotice('');let sent=false;
  try{const text=await file.text();if(!text.trim())throw Error('方案文件内容为空。');sent=true;const saved=await projectAPI(ctx,'plan/import',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision,text});if(saved?.id!==workflow.id||!saved.state||!Number.isSafeInteger(saved.revision)||saved.revision<=revision)throw Error('宿主未确认保存。');adoptServerRecord(saved);setPlanNotice('方案已导入。')}
  catch(e){if(sent){uncertain.current=true;setError('方案导入未确认：'+(e.message||'未知错误')+'。请重新读取工作流核对。')}else setPlanNotice('方案导入失败：'+(e.message||'未知错误'))}
  finally{actionGate.current=false;setBusy(false)}
 }
 // 在采纳前展示 Host 读取的项目方案快照。
 async function inspectPlan(){
  if(!active||busy||dirty||!planPath.trim())return;
  setBusy(true);setPlanPreview(null);setPlanNotice('');
  try{const doc=await projectAPI(ctx,'plan/inspect',project.dir,{workflowId:workflow.id,stage:active.instanceId,path:planPath.trim()});setPlanPreview(doc)}catch(e){setPlanNotice('读取方案失败：'+(e.message||'未知错误'))}finally{setBusy(false)}
 }
 // 采纳时由 Host 重读文件并校验哈希与版本，不覆盖已有结果。
 async function selectPlan(){
  if(!active||busy||dirty||!planPreview)return;
  setBusy(true);setPlanNotice('');
  try{const saved=await projectAPI(ctx,'plan/select',project.dir,{workflowId:workflow.id,stage:active.instanceId,path:planPreview.path,sha256:planPreview.sha256,revision:planPreview.revision});if(saved?.id!==workflow.id||!saved.state||!Number.isSafeInteger(saved.revision))throw Error('宿主未确认保存结果。');adoptServerRecord(saved);setPlanPreview(null);setPlanNotice('方案已保存为待审阅结果，请检查并批准。')}catch(e){uncertain.current=true;setError('采纳结果未确认：'+(e.message||'未知错误')+'。请重新读取并核对工作流。');setPlanPreview(null)}finally{setBusy(false)}
 }
 const [showPlan,setShowPlan]=React.useState(false);
 if(!active)return h('div',{role:'alert'},'工作流阶段不存在，未修改原记录。');
 const color=n=>'var(--dsw-alias-'+n+')',fg=color('label-primary'),soft=color('label-secondary'),ac=color('brand-primary'),edge='1px solid '+color('border-l1'),card={background:color('bg-layer-1'),padding:16,border:edge,borderRadius:12,display:'grid',gap:12,alignContent:'start',minWidth:0},flow={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'},field={color:fg,background:color('bg-base'),border:edge,padding:'8px 12px',borderRadius:8,font:'inherit',fontSize:13,lineHeight:1.5,width:'100%',boxSizing:'border-box'},el=(tag,style,...kids)=>h(tag,{style},...kids),small=x=>el('small',{color:soft,fontSize:12,lineHeight:1.5},x),head=x=>el('h3',{margin:0,fontSize:14,fontWeight:600,lineHeight:1.4,color:fg},x),pre=x=>el('pre',{whiteSpace:'pre-wrap',overflowWrap:'anywhere',font:'inherit',margin:0,fontSize:12,lineHeight:1.6},x),actions=(...kids)=>el('div',flow,...kids),btn=(label,fn,disabled=false)=>h('button',{type:'button',className:'wb-btn',disabled:busy||disabled,onClick:fn,style:{...field,width:'auto',cursor:'pointer',background:color('bg-layer-1'),color:soft}},label);
 const css='.wb-btn{transition:background .12s,border-color .12s}.wb-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}.wb-btn:disabled{opacity:.5;cursor:default}.wb-rail{transition:background .12s,border-color .12s}.wb-rail:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}';
 const planStage=state.flow.stages.find(stage=>stage.capability==='plan'&&state.entries[stage.instanceId]?.document?.rendered),planDoc=planStage?state.entries[planStage.instanceId].document:null;
 const title=el('div',{...flow,gap:12,justifyContent:'space-between'},el('h1',{margin:0,fontSize:18,fontWeight:600,lineHeight:1.3,color:fg},'【'+workflow.name+'】'),planDoc?h('button',{type:'button',onClick:()=>setShowPlan(true),title:planDoc.path||'方案仅保存在工作流中',style:{font:'inherit',fontSize:13,padding:'6px 10px',borderRadius:8,cursor:'pointer'}},'执行方案：'+(planDoc.path?.split(/[\\/]/).pop()||'查看方案')):small('暂无执行方案'));
 const rail=el('nav',{display:'flex',flexDirection:'column',gap:8,width:148,flex:'none',minHeight:0,overflow:'auto',padding:'0 0 8px'},...state.flow.stages.map((stage,index)=>h('button',{key:stage.instanceId,type:'button',className:'wb-rail',disabled:busy,'aria-current':stage.instanceId===active.instanceId?'step':undefined,onClick:()=>switchStage(stage.instanceId),style:{display:'grid',gap:2,textAlign:'left',cursor:'pointer',padding:'8px 10px',borderRadius:8,border:'1px solid '+color(stage.instanceId===active.instanceId?'border-l2':'border-l1'),borderLeft:stage.instanceId===active.instanceId?'3px solid '+ac:edge,background:color(stage.instanceId===active.instanceId?'bg-layer-2':'bg-layer-1'),color:stage.instanceId===active.instanceId?ac:fg}},el('span',{fontSize:11,letterSpacing:.5,color:stage.instanceId===active.instanceId?ac:soft},(index+1).toString().padStart(2,'0')+' / '+state.flow.stages.length.toString().padStart(2,'0')),el('span',{fontSize:13,fontWeight:600},stage.name))));
 const notices=h(React.Fragment,null,error?h('div',{role:'alert'},error,uncertain.current?btn('重新读取工作流',reloadState):null):null,quickPending?h('div',{role:'status'},'快捷请求尚待核对。',btn('核对快捷请求',reconcileQuick)):null,contextNotice?h('div',{role:'status'},contextNotice):null,contextNotice&&stageContext?h('details',null,h('summary',null,'查看当前可用阶段上下文'),pre(stageContext)):null);
 const options=[{id:'local:template',label:'本地模式 · 不创建会话'},...(catalog??[])];if(modelDraft&&!options.some(item=>item.id===modelDraft))options.push({id:modelDraft,label:modelDraft});
 const settings=el('section',card,
  head('阶段设置 · '+active.name),
  h('div',{style:{display:'grid',gap:4}},
   small('阶段模型（本工作流）'),
   h('select',{style:field,value:modelDraft,disabled:defaultsSaving,onChange:e=>setModelDraft(e.target.value)},...options.map(option=>h('option',{key:option.id,value:option.id},option.label))),
   small(resolved.modelInherited?'当前跟随项目默认；修改后自动保存为本工作流覆盖。':'当前为本工作流覆盖（项目默认：'+resolved.defaultModel+'）。'),
   !resolved.modelInherited?btn('恢复使用项目默认模型',()=>resetStageField('model'),defaultsSaving):null),
  h('div',{style:{display:'grid',gap:4}},
   small('产物目录（本工作流，相对项目根目录）'),
   h('input',{style:field,value:artifactDraft,disabled:defaultsSaving,onChange:e=>setArtifactDraft(e.target.value)}),
   small(resolved.artifactDirInherited?'当前跟随项目默认：'+(resolved.defaultArtifactDir??'不落盘')+'；留空表示不落盘。':'当前为本工作流覆盖（项目默认：'+(resolved.defaultArtifactDir??'不落盘')+'）；留空表示不落盘。'),
   !resolved.artifactDirInherited?btn('恢复使用项目默认目录',()=>resetStageField('artifactDir'),defaultsSaving):null),
  small('本工作流设置的修改会在切换阶段（后台）或关闭工作流时检查保存；未覆盖的字段跟随项目默认，恢复默认后也会跟随之后的默认变更。'),
  h('details',null,h('summary',{style:{cursor:'pointer',fontSize:12,color:soft}},'查看本阶段规则'),pre(active.rules)));
 // Draft fields stay enabled while background saves are pending, so typing never loses focus.
 const requirementCard=active.capability==='plan'?el('aside',{...card,flex:'1 1 320px'},head('需求输入 · '+active.name),small('粘贴策划需求文档或手动输入需求内容，推送到右侧对话生成方案。'),h('textarea',{value:requirement,rows:10,'aria-label':'需求内容',placeholder:'在此粘贴需求文档，或手动输入需求内容…',style:field,onChange:e=>setRequirement(e.target.value)}),actions(h('label',{style:{...field,width:'auto',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}},'导入文档',h('input',{type:'file',accept:'.md,.markdown,.txt',style:{display:'none'},disabled:busy,onChange:e=>{importRequirement(e.target.files?.[0]);e.target.value=''}}))),small('当前需求约 '+Math.ceil(new TextEncoder().encode(requirement).length/1024)+' KiB · 上限 512 KiB'),head('选择项目中已有方案'),h('label',{style:{display:'grid',gap:4}},small('项目内 Markdown 文件路径'),h('input',{style:field,value:planPath,onChange:e=>{setPlanPath(e.target.value);setPlanPreview(null)},placeholder:'例如 AIPlan/方案.md'})),actions(btn('查看方案',inspectPlan,dirty||!planPath.trim()||!!entry.document)),entry.document?small('本阶段已有结果，不能覆盖。'):null,planPreview?el('div',card,small(planPreview.path),pre(planPreview.text),actions(btn('确认采纳此方案',selectPlan))):null,planNotice?h('p',{role:'status'},planNotice):null):null;
 const labels={implementation:'快速执行 · 按方案实现',acceptance:'快速执行 · 验收改动',commit:'快速执行 · 提交改动'},execute=active.capability==='plan'?sendRequirement:quickExecute,execLabel=active.capability==='plan'?'快速执行 · 生成方案':labels[active.capability];
 const footer=el('div',{display:'grid',gap:12,position:'sticky',bottom:0,background:color('bg-base'),borderTop:edge,padding:'12px 0 4px'},actions(execLabel&&resolved.model!=='local:template'?h('button',{type:'button',disabled:busy||!sessionId||quickPending||sendUncertain||(active.capability==='plan'&&!requirement.trim()),onClick:execute,style:{font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid var(--dsw-alias-state-business-primary)',background:'var(--dsw-alias-state-business-primary)',color:'var(--dsw-alias-bg-base)'}},execLabel):null,active.capability==='commit'&&resolved.model!=='local:template'?btn('推送到远程',pushChanges,!sessionId||sendUncertain||quickPending):null,active.capability==='plan'?h('label',{style:{...field,width:'auto',cursor:busy?'default':'pointer'}},'导入已有方案',h('input',{type:'file',accept:'.md,.markdown,.txt',style:{display:'none'},disabled:busy||dirty||requirementDirty||!!entry.document,onChange:e=>{importPlan(e.target.files?.[0]);e.target.value=''}})):null,sendUncertain?btn('已核对会话',()=>{setSendUncertain(false);setPlanNotice('请仅在确认会话未收到后重新发送。');setError('请仅在确认会话未收到指令后重新发送。')}):null),small((backgroundSaving?'后台保存中… ':'')+'阶段配置和需求草稿只在发生修改时保存：切换阶段时后台保存，执行操作前或关闭工作流时检查并保存所有阶段；未修改不会写入。阶段设置只保存本工作流的覆盖值，未覆盖时跟随项目默认。保存未确认时请重新读取并核对。'));
 const preview=showPlan&&planDoc?h('div',{style:{position:'fixed',inset:0,zIndex:1001,background:'rgba(0,0,0,.5)',display:'flex',alignItems:'center',justifyContent:'center',padding:24},onClick:()=>setShowPlan(false)},h('section',{role:'dialog','aria-modal':'true','aria-label':'执行方案',onClick:e=>e.stopPropagation(),style:{width:'min(900px,100%)',maxHeight:'85vh',background:color('bg-base'),color:fg,border:edge,borderRadius:12,padding:20,display:'flex',flexDirection:'column',gap:12}},el('div',{...flow,justifyContent:'space-between'},h('strong',null,'执行方案'),h('button',{type:'button',onClick:()=>setShowPlan(false)},'关闭')),planDoc.path?small('文件：'+planDoc.path):small('方案仅保存在工作流中，尚未归档文件。'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',overflow:'auto',margin:0,font:'inherit',fontSize:13}},planDoc.rendered))):null;
 return el('section',{color:fg,padding:'16px clamp(16px,3vw,40px)',display:'flex',flexDirection:'column',gap:16,flex:1,minHeight:0},h('style',null,css),title,el('div',{display:'flex',gap:16,flex:1,minHeight:0},rail,el('div',{flex:1,minWidth:0,minHeight:0,overflow:'auto',display:'grid',gap:16,alignContent:'start'},notices,settings,requirementCard,footer),el('div',{flex:3,minWidth:0,minHeight:0,display:'flex',flexDirection:'column'},sessionId?h(EmbeddedStageConversation,{ctx,sessionId,SessionProvider,renderSlot}):h('div',{role:sessionError?'alert':'status',style:{flex:1,minHeight:0,display:'flex',alignItems:'center',justifyContent:'center',border:'1px dashed '+color('border-l1'),borderRadius:12,color:soft,padding:16,textAlign:'center'}},sessionError?h(React.Fragment,null,'阶段会话准备失败：'+sessionError,' ',btn('重试连接',()=>setRetrySession(value=>value+1))):resolved.model==='local:template'?'本地模式不创建会话：请在左侧选择并保存 DSH 模型':'正在准备阶段会话…'))),confirmDialog,preview);
}
