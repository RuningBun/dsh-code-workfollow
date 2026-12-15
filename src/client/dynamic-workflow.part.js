// New-format workbench is kept separate until its full Host lifecycle is ready.
function DynamicWorkbench({ctx,project,workflow,catalog,SessionProvider,renderSlot,onCloseWorkflow,leaveRef,flushRef}){
 const [state,setState]=React.useState(workflow.state),[revision,setRevision]=React.useState(workflow.revision),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[sessionId,setSessionId]=React.useState(null),[sessionError,setSessionError]=React.useState(''),[retrySession,setRetrySession]=React.useState(0),[quickPending,setQuickPending]=React.useState(false),[contextNotice,setContextNotice]=React.useState(''),[stageContext,setStageContext]=React.useState(''),[modelDraft,setModelDraft]=React.useState(''),[artifactDraft,setArtifactDraft]=React.useState(''),[candidate,setCandidate]=React.useState(null);
 const active=state.flow.stages.find(item=>item.instanceId===state.currentStageId);
 const entry=active?state.entries[active.instanceId]:null;
 const dirty=modelDraft!==(entry?.model??'')||artifactDraft!==(entry?.artifactDir??'');
 const saving=React.useRef(false);
 const uncertain=React.useRef(false);
 const preparing=React.useRef(new Map());
 const actionGate=React.useRef(false);
 const [confirm,confirmDialog]=useConfirm();
 const [requirement,setRequirement]=React.useState(''),[planPath,setPlanPath]=React.useState(''),[planPreview,setPlanPreview]=React.useState(null),[sendUncertain,setSendUncertain]=React.useState(false),[planNotice,setPlanNotice]=React.useState('');
 const requirementDirty=active?.capability==='plan'&&requirement!==(entry?.requirement??'');
 // The outer project navigation cannot discard a pending configuration edit.
 React.useEffect(()=>{
  const check=async()=>{if(uncertain.current)throw Error('上次保存结果不确定，请先重新读取工作流核对磁盘状态。');if(sendUncertain)throw Error('请先核对需求是否已发送。');if(saving.current||busy||dirty||requirementDirty)throw Error('请先保存阶段配置和需求，或等待当前操作完成。')};
  const leave=async()=>{try{await check();onCloseWorkflow()}catch(e){setError(e.message)}};
  if(leaveRef)leaveRef.current=leave;
  if(flushRef)flushRef.current=check;
  return()=>{if(leaveRef)leaveRef.current=null;if(flushRef)flushRef.current=null};
 });
 React.useEffect(()=>{setModelDraft(entry?.model??'');setArtifactDraft(entry?.artifactDir??'');setCandidate(null)},[active?.instanceId]);
 React.useEffect(()=>{setRequirement(entry?.requirement??'');setPlanPath('');setPlanPreview(null);setSendUncertain(false);setPlanNotice('')},[active?.instanceId]);
 React.useEffect(()=>{
  let alive=true;setSessionId(null);setSessionError('');setQuickPending(false);setError('');setContextNotice('');setStageContext('');
  if(!active||entry.model==='local:template')return;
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
   if(result.reused){const split=entry.model.indexOf(':');const selected=await projectAPI(ctx,'session/model',project.dir,{workflowId:workflow.id,stage:stageId,provider:entry.model.slice(0,split),model:entry.model.slice(split+1)});if(selected?.synced!==true||selected.sessionId!==result.sessionId)throw Error('无法确认会话模型，请核对后重试。')}
   if(!alive)return;
   setSessionId(result.sessionId);setStageContext(result.context??'');if(result.reused)setContextNotice('当前会话沿用创建时的上下文；前序产物后续修改不会自动注入，请在对话中明确提供最新版本。');if(latestAttempt.quick&&['reserved','sent'].includes(latestAttempt.quick.state)){setQuickPending(true);setError('此阶段存在尚未确认的快捷请求，请先核对原生会话，勿重复执行。')}
  }).catch(e=>{if(alive)setSessionError(e.message||'会话准备失败。')});
  return()=>{alive=false};
 },[ctx,project.dir,workflow.id,active?.instanceId,entry?.model,retrySession]);
 // Persist state before navigating: a failed save must not discard edits.
 async function reloadState(){
  if(saving.current)return;
  if(requirementDirty){const ok=await confirm({title:'重新读取工作流',message:'当前需求草稿尚未保存。重新读取会丢弃该草稿，请先复制备份。确认丢弃并重新读取？',confirmLabel:'丢弃并读取'});if(!ok)return}
  saving.current=true;setBusy(true);setError('');
  try{
   const result=await projectAPI(ctx,'history/load',project.dir,{id:workflow.id});
   if(!result||result.version!==2||result.id!==workflow.id||!Number.isSafeInteger(result.revision)||result.revision<1||!result.state?.entries?.[result.state.currentStageId])throw Error('工作流身份或版本不匹配。');
   setState(result.state);setRevision(result.revision);setRequirement(result.state.entries[result.state.currentStageId].requirement??'');setModelDraft(result.state.entries[result.state.currentStageId].model);setArtifactDraft(result.state.entries[result.state.currentStageId].artifactDir??'');setCandidate(null);uncertain.current=false;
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
 // 执行阶段操作前刷新前置上下文；提交动作需要明确授权。
 async function quickExecute(){
  if(!active||busy||actionGate.current||!sessionId||quickPending||dirty||requirementDirty||uncertain.current)return;
  actionGate.current=true;setBusy(true);
  if(active.capability==='commit'){
   const ok=await confirm({title:'提交改动文件',message:'将授权本阶段会话执行本地提交。请先核对变更范围；不会自动推送。继续吗？',confirmLabel:'授权提交'});
   if(!ok){actionGate.current=false;setBusy(false);return}
  }
  setError('');setQuickPending(true);
  try{const current=await projectAPI(ctx,'history/load',project.dir,{id:workflow.id});const binding=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:active.instanceId});if(current.revision!==revision||current.state.currentStageId!==active.instanceId||binding?.status!=='started'||binding.sessionId!==sessionId)throw Error('工作流或会话已变化，未发送执行指令。');await projectAPI(ctx,'session/execute',project.dir,{workflowId:workflow.id,stage:active.instanceId,confirmed:active.capability==='commit'});setError('执行指令已发送，请在右侧会话查看进度；完成后核对请求状态。')}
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
  try{const current=await projectAPI(ctx,'history/load',project.dir,{id:workflow.id});const binding=await projectAPI(ctx,'session/attempt',project.dir,{workflowId:workflow.id,stage:active.instanceId});if(current.revision!==revision||current.state.currentStageId!==active.instanceId||binding?.status!=='started'||binding.sessionId!==sessionId)throw Error('工作流或会话已变化，未发送推送指令。');await projectAPI(ctx,'session/send',project.dir,{workflowId:workflow.id,stage:active.instanceId,text:'我已知晓并授权本次推送。请把已提交的改动推送到远程仓库（git push）：推送前确认当前分支与远程跟踪分支，推送后报告实际结果；不要强制推送，除非我另行明确要求。'});setError('已发送推送指令，请在右侧会话查看结果。')}
  catch(e){setSendUncertain(true);setError('推送指令状态未确认，请核对会话，勿重复发送：'+(e.message||'未知错误'))}
  finally{actionGate.current=false;setBusy(false)}
 }
 async function persist(next){
  if(saving.current)return false;
  if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return false}
  saving.current=true;setBusy(true);setError('');
  try{const result=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision,state:next});if(!result||result.id!==workflow.id||!Number.isSafeInteger(result.revision)||result.revision<=revision||!result.state)throw Error('宿主未确认保存版本。');setState(result.state);setRevision(result.revision);return true}
   catch(e){uncertain.current=true;setError((e.message||'保存失败。')+' 保存结果可能未知，请重新读取工作流核对。');return false}
  finally{saving.current=false;setBusy(false)}
 }
 // 将当前编辑与阶段切换合并为一次版本化保存。
 async function switchStage(id){if(id===state.currentStageId||busy)return;if(sendUncertain){setError('请先核对需求是否已发送。');return}if(uncertain.current){setError('上次保存结果不确定，请先重新读取工作流。');return}if(modelDraft.length>256||(modelDraft!=='local:template'&&!/^[^:\s\0]+:[^\s\0]+$/u.test(modelDraft))||new TextEncoder().encode(requirement).length>524288){setError('阶段配置或需求无效，无法切换。');return}const entries={...state.entries,[active.instanceId]:{...entry,model:modelDraft,artifactDir:artifactDraft.trim()||null,...(active.capability==='plan'?{requirement}:{})}};if(entry.model==='local:template'&&modelDraft!=='local:template')for(const stage of state.flow.stages){if(stage.instanceId!==active.instanceId&&entries[stage.instanceId].model==='local:template')entries[stage.instanceId]={...entries[stage.instanceId],model:modelDraft}}await persist({...state,currentStageId:id,entries})}
 // 保存输入以便切换阶段和重新打开工作流后恢复。
 async function saveRequirement(){if(!active||busy||!requirementDirty)return;if(new TextEncoder().encode(requirement).length>524288){setError('需求不能超过 512 KiB。');return}await persist({...state,entries:{...state.entries,[active.instanceId]:{...entry,requirement}}})}
 async function changeSettings(){
   if(!active||busy||saving.current)return;
   if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}
   if(modelDraft.length>256||(modelDraft!=='local:template'&&!/^[^:\s\0]+:[^\s\0]+$/u.test(modelDraft))){setError('模型配置格式应为 provider:model，且不包含空白。');return}
   // Match the previous workbench: choosing the first real model fills only
   // other unconfigured stages, without overwriting their explicit selections.
   const entries={...state.entries,[active.instanceId]:{...entry,model:modelDraft,artifactDir:artifactDraft.trim()||null}};
   if(entry.model==='local:template'&&modelDraft!=='local:template')for(const stage of state.flow.stages){const current=entries[stage.instanceId];if(stage.instanceId!==active.instanceId&&current.model==='local:template')entries[stage.instanceId]={...current,model:modelDraft}}
   const next={...state,entries};
  saving.current=true;setBusy(true);setError('');
  try{
   const saved=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision,state:next});
   if(!saved||saved.id!==workflow.id||!Number.isSafeInteger(saved.revision)||saved.revision<=revision||!saved.state)throw Error('宿主未确认保存版本。');
   setState(saved.state);setRevision(saved.revision);
   if(sessionId&&modelDraft!==entry.model&&modelDraft!=='local:template'){
    const split=modelDraft.indexOf(':');
    try{const result=await projectAPI(ctx,'session/model',project.dir,{workflowId:workflow.id,stage:active.instanceId,provider:modelDraft.slice(0,split),model:modelDraft.slice(split+1)});if(result?.synced!==true)throw Error('宿主未确认会话模型已切换。')}
    catch(e){setSessionId(null);setError('模型配置已保存，但会话模型同步失败；已停止嵌入会话，请核对模型后重新进入阶段：'+(e.message||'未知错误'))}
   }
  }catch(e){uncertain.current=true;setError((e.message||'保存失败。')+' 保存结果可能未知，请重新读取工作流核对。')}
  finally{saving.current=false;setBusy(false)}
 }
 // 自动保存配置和需求；版本冲突保留草稿并停止自动重试。
 React.useEffect(()=>{if(!active||busy||saving.current||uncertain.current||(!dirty&&!requirementDirty))return;const timer=setTimeout(async()=>{if(saving.current||uncertain.current)return;if(new TextEncoder().encode(requirement).length>524288){setError('需求不能超过 512 KiB。');return}if(modelDraft.length>256||(modelDraft!=='local:template'&&!/^[^:\s\0]+:[^\s\0]+$/u.test(modelDraft))){setError('模型配置格式无效。');return}const entries={...state.entries,[active.instanceId]:{...entry,model:modelDraft,artifactDir:artifactDraft.trim()||null,...(active.capability==='plan'?{requirement}:{})}};if(entry.model==='local:template'&&modelDraft!=='local:template')for(const stage of state.flow.stages){if(stage.instanceId!==active.instanceId&&entries[stage.instanceId].model==='local:template')entries[stage.instanceId]={...entries[stage.instanceId],model:modelDraft}}await persist({...state,entries})},600);return()=>clearTimeout(timer)},[state,revision,active?.instanceId,modelDraft,artifactDraft,requirement,dirty,requirementDirty,busy]);
 // 自动读取已结束会话的阶段结果；与配置保存互斥，失败不覆盖用户数据。
 React.useEffect(()=>{
  if(!active||!sessionId||busy||dirty||requirementDirty||uncertain.current)return;
  let alive=true,timer;
  const tick=async()=>{
   if(!alive||uncertain.current)return;
   if(saving.current){timer=setTimeout(tick,3000);return}
   saving.current=true;
   try{const result=await projectAPI(ctx,'session/capture-result',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision});if(!alive)return;if(!result||!result.record||result.record.id!==workflow.id||!Number.isSafeInteger(result.record.revision))throw Error('宿主未确认阶段结果。');if(result.record.revision!==revision){setState(result.record.state);setRevision(result.record.revision)}}
   catch(e){if(alive){uncertain.current=true;setError('自动捕获未确认：'+(e.message||'未知错误')+'。请重新读取工作流核对。')}}
   finally{saving.current=false;if(alive&&!uncertain.current)timer=setTimeout(tick,3000)}
  };
  timer=setTimeout(tick,3000);return()=>{alive=false;clearTimeout(timer)};
 },[ctx,project.dir,workflow.id,active?.instanceId,sessionId,revision,busy,dirty,requirementDirty]);
 // Read a candidate separately so the user sees exactly what will be saved.
 async function inspectResult(){if(!active||busy||saving.current||!sessionId)return;if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}if(dirty){setError('请先保存阶段配置。');return}saving.current=true;setBusy(true);setError('');setCandidate(null);try{const result=await projectAPI(ctx,'session/latest',project.dir,{workflowId:workflow.id,stage:active.instanceId});if(!result||result.sessionId!==sessionId)throw Error('阶段会话已变化或无法确认，请重新打开阶段。');if(typeof result.text!=='string'||!result.text.trim()||!Number.isSafeInteger(result.seq)||result.seq<0)throw Error('该会话没有可保存的助手正文。');setCandidate(result)}catch(e){setError(e.message||'读取结果失败。')}finally{saving.current=false;setBusy(false)}}
 // Saving requires the same committed message still to be the latest on the Host.
 async function saveResult(){if(!active||!candidate||busy||saving.current)return;if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}if(dirty){setError('请先保存阶段配置，再重新查看结果。');return}saving.current=true;setBusy(true);setError('');let artifact;try{artifact=await projectAPI(ctx,'artifact/create-configured',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision,seq:candidate.seq,text:candidate.text});if(!artifact||!(artifact.path===null||typeof artifact.path==='string'))throw Error('宿主未确认产物路径。');const next={...state,entries:{...state.entries,[active.instanceId]:{...entry,status:'review',document:{path:artifact.path,rendered:candidate.text}}}};const saved=await projectAPI(ctx,'history/save',project.dir,{id:workflow.id,revision,state:next});if(!saved||saved.id!==workflow.id||!Number.isSafeInteger(saved.revision)||saved.revision<=revision||!saved.state)throw Error('宿主未确认保存版本。');setState(saved.state);setRevision(saved.revision);setCandidate(null)}catch(e){uncertain.current=true;setCandidate(null);setError('保存结果未完全确认：'+(e.message||'未知错误')+(artifact?.path?'。已创建文件：'+artifact.path:'')+'。请先核对工作流和产物，再重新读取工作流。')}finally{saving.current=false;setBusy(false)}}
 // Approval is explicit and never inferred merely from an assistant reply.
 async function approveResult(){if(!entry||entry.status!=='review'||!entry.document||busy||dirty)return;if(uncertain.current){setError('保存状态不确定，请先重新读取工作流。');return}await persist({...state,entries:{...state.entries,[active.instanceId]:{...entry,status:'approved'}}})}
 // 从实现阶段的已绑定会话采集变更清单并持久化。
 async function captureChanges(){
  if(!active||active.capability!=='implementation'||!sessionId||busy||dirty||uncertain.current)return;
  setBusy(true);setError('');
  try{const saved=await projectAPI(ctx,'implementation/save-changes',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision});if(saved?.id!==workflow.id||!saved.state||!Number.isSafeInteger(saved.revision)||saved.revision<=revision)throw Error('宿主未确认变更清单保存。');setState(saved.state);setRevision(saved.revision);setError(saved.state.entries[active.instanceId].changes?.truncated?'清单不完整，不能用于快捷验收或提交；请核对。':'已保存变更清单。')}
  catch(e){uncertain.current=true;setError('清单保存未确认：'+(e.message||'未知错误')+'。请重新读取工作流。')}
  finally{setBusy(false)}
 }
 // 需求保存到工作流后，明确发送才进入阶段会话。
 async function sendRequirement(){
  if(!active||active.capability!=='plan'||busy||!sessionId||!requirement.trim()||sendUncertain)return;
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
  try{const text=await file.text();if(!text.trim())throw Error('方案文件内容为空。');sent=true;const saved=await projectAPI(ctx,'plan/import',project.dir,{workflowId:workflow.id,stage:active.instanceId,revision,text});if(saved?.id!==workflow.id||!saved.state||!Number.isSafeInteger(saved.revision)||saved.revision<=revision)throw Error('宿主未确认保存。');setState(saved.state);setRevision(saved.revision);setPlanNotice('方案已导入。')}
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
  try{const saved=await projectAPI(ctx,'plan/select',project.dir,{workflowId:workflow.id,stage:active.instanceId,path:planPreview.path,sha256:planPreview.sha256,revision:planPreview.revision});if(saved?.id!==workflow.id||!saved.state||!Number.isSafeInteger(saved.revision))throw Error('宿主未确认保存结果。');setState(saved.state);setRevision(saved.revision);setPlanPreview(null);setPlanNotice('方案已保存为待审阅结果，请检查并批准。')}catch(e){uncertain.current=true;setError('采纳结果未确认：'+(e.message||'未知错误')+'。请重新读取并核对工作流。');setPlanPreview(null)}finally{setBusy(false)}
 }
 const [showPlan,setShowPlan]=React.useState(false);
 if(!active)return h('div',{role:'alert'},'工作流阶段不存在，未修改原记录。');
 const color=n=>'var(--dsw-alias-'+n+')',fg=color('label-primary'),soft=color('label-secondary'),ac=color('brand-primary'),edge='1px solid '+color('border-l1'),card={background:color('bg-layer-1'),padding:16,border:edge,borderRadius:12,display:'grid',gap:12,alignContent:'start',minWidth:0},flow={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'},field={color:fg,background:color('bg-base'),border:edge,padding:'8px 12px',borderRadius:8,font:'inherit',fontSize:13,lineHeight:1.5,width:'100%',boxSizing:'border-box'},el=(tag,style,...kids)=>h(tag,{style},...kids),small=x=>el('small',{color:soft,fontSize:12,lineHeight:1.5},x),head=x=>el('h3',{margin:0,fontSize:14,fontWeight:600,lineHeight:1.4,color:fg},x),pre=x=>el('pre',{whiteSpace:'pre-wrap',overflowWrap:'anywhere',font:'inherit',margin:0,fontSize:12,lineHeight:1.6},x),actions=(...kids)=>el('div',flow,...kids),btn=(label,fn,disabled=false)=>h('button',{type:'button',className:'wb-btn',disabled:busy||disabled,onClick:fn,style:{...field,width:'auto',cursor:'pointer',background:color('bg-layer-1'),color:soft}},label);
 const css='.wb-btn{transition:background .12s,border-color .12s}.wb-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}.wb-btn:disabled{opacity:.5;cursor:default}.wb-rail{transition:background .12s,border-color .12s}.wb-rail:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}';
 const planStage=state.flow.stages.find(stage=>stage.capability==='plan'&&state.entries[stage.instanceId]?.document?.rendered),planDoc=planStage?state.entries[planStage.instanceId].document:null;
 const title=el('div',{...flow,gap:12,justifyContent:'space-between'},el('h1',{margin:0,fontSize:18,fontWeight:600,lineHeight:1.3,color:fg},'【'+workflow.name+'】'),planDoc?h('button',{type:'button',onClick:()=>setShowPlan(true),title:planDoc.path||'方案仅保存在工作流中',style:{font:'inherit',fontSize:13,padding:'6px 10px',borderRadius:8,cursor:'pointer'}},'执行方案：'+(planDoc.path?.split(/[\\/]/).pop()||'查看方案')):small('暂无执行方案'));
 const rail=el('nav',{display:'flex',flexDirection:'column',gap:8,width:148,flex:'none',minHeight:0,overflow:'auto',padding:'0 0 8px'},...state.flow.stages.map((stage,index)=>h('button',{key:stage.instanceId,type:'button',className:'wb-rail',disabled:busy,'aria-current':stage.instanceId===active.instanceId?'step':undefined,onClick:()=>switchStage(stage.instanceId),style:{display:'grid',gap:2,textAlign:'left',cursor:'pointer',padding:'8px 10px',borderRadius:8,border:'1px solid '+color(stage.instanceId===active.instanceId?'border-l2':'border-l1'),borderLeft:stage.instanceId===active.instanceId?'3px solid '+ac:edge,background:color(stage.instanceId===active.instanceId?'bg-layer-2':'bg-layer-1'),color:stage.instanceId===active.instanceId?ac:fg}},el('span',{fontSize:11,letterSpacing:.5,color:stage.instanceId===active.instanceId?ac:soft},(index+1).toString().padStart(2,'0')+' / '+state.flow.stages.length.toString().padStart(2,'0')),el('span',{fontSize:13,fontWeight:600},stage.name))));
 const notices=h(React.Fragment,null,error?h('div',{role:'alert'},error,uncertain.current?btn('重新读取工作流',reloadState):null):null,quickPending?h('div',{role:'status'},'快捷请求尚待核对。',btn('核对快捷请求',reconcileQuick)):null,contextNotice?h('div',{role:'status'},contextNotice):null,contextNotice&&stageContext?h('details',null,h('summary',null,'查看当前可用阶段上下文'),pre(stageContext)):null);
 const options=[{id:'local:template',label:'本地模式 · 不创建会话'},...(catalog??[])];if(!options.some(item=>item.id===modelDraft))options.push({id:modelDraft,label:modelDraft});
 const settings=el('section',card,head('阶段设置 · '+active.name),h('label',{style:{display:'grid',gap:4}},small('阶段模型'),h('select',{style:field,value:modelDraft,disabled:busy,onChange:e=>setModelDraft(e.target.value)},...options.map(option=>h('option',{key:option.id,value:option.id},option.label)))),h('label',{style:{display:'grid',gap:4}},small('产物目录（相对项目根目录）'),h('input',{style:field,value:artifactDraft,disabled:busy,onChange:e=>setArtifactDraft(e.target.value)})),small('配置自动保存；首次选择模型时应用到其他仍为本地模式的阶段。'),h('details',null,h('summary',{style:{cursor:'pointer',fontSize:12,color:soft}},'查看本阶段规则'),pre(active.rules)));
 const result=el('section',card,head('阶段产物'),entry.document?pre(entry.document.rendered):small('尚无已保存的阶段结果。'),entry.document?.path?small('文件：'+entry.document.path):null,active.capability==='implementation'&&entry.changes?h('div',null,small(entry.changes.truncated?'变更清单不完整，请核对。':'已采集变更文件清单'),h('ul',null,...entry.changes.files.map(file=>h('li',{key:file.path},file.display+'（+'+file.added+' / −'+file.deleted+'）')))):null);
 const requirementCard=active.capability==='plan'?el('aside',{...card,flex:'1 1 320px'},head('需求输入 · '+active.name),small('粘贴策划需求文档或手动输入需求内容，推送到右侧对话生成方案。'),h('textarea',{value:requirement,rows:10,'aria-label':'需求内容',placeholder:'在此粘贴需求文档，或手动输入需求内容…',style:field,disabled:busy,onChange:e=>setRequirement(e.target.value)}),actions(h('label',{style:{...field,width:'auto',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}},'导入文档',h('input',{type:'file',accept:'.md,.markdown,.txt',style:{display:'none'},disabled:busy,onChange:e=>{importRequirement(e.target.files?.[0]);e.target.value=''}}))),small('当前需求约 '+Math.ceil(new TextEncoder().encode(requirement).length/1024)+' KiB · 上限 512 KiB'),head('选择项目中已有方案'),h('label',{style:{display:'grid',gap:4}},small('项目内 Markdown 文件路径'),h('input',{style:field,value:planPath,disabled:busy,onChange:e=>{setPlanPath(e.target.value);setPlanPreview(null)},placeholder:'例如 AIPlan/方案.md'})),actions(btn('查看方案',inspectPlan,dirty||!planPath.trim()||!!entry.document)),entry.document?small('本阶段已有结果，不能覆盖。'):null,planPreview?el('div',card,small(planPreview.path),pre(planPreview.text),actions(btn('确认采纳此方案',selectPlan))):null,planNotice?h('p',{role:'status'},planNotice):null):null;
 const labels={implementation:'快速执行 · 按方案实现',acceptance:'快速执行 · 验收改动',commit:'快速执行 · 提交改动'},execute=active.capability==='plan'?sendRequirement:quickExecute,execLabel=active.capability==='plan'?'快速执行 · 生成方案':labels[active.capability];
 const footer=el('div',{display:'grid',gap:12,position:'sticky',bottom:0,background:color('bg-base'),borderTop:edge,padding:'12px 0 4px'},actions(execLabel&&entry.model!=='local:template'?h('button',{type:'button',disabled:busy||!sessionId||dirty||requirementDirty||quickPending||sendUncertain||(active.capability==='plan'&&!requirement.trim()),onClick:execute,style:{font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid var(--dsw-alias-state-business-primary)',background:'var(--dsw-alias-state-business-primary)',color:'var(--dsw-alias-bg-base)'}},execLabel):null,active.capability==='commit'&&entry.model!=='local:template'?btn('推送到远程',pushChanges,!sessionId||sendUncertain||quickPending):null,active.capability==='plan'?h('label',{style:{...field,width:'auto',cursor:busy?'default':'pointer'}},'导入已有方案',h('input',{type:'file',accept:'.md,.markdown,.txt',style:{display:'none'},disabled:busy||dirty||requirementDirty||!!entry.document,onChange:e=>{importPlan(e.target.files?.[0]);e.target.value=''}})):null,sendUncertain?btn('已核对会话',()=>{setSendUncertain(false);setPlanNotice('请仅在确认会话未收到后重新发送。');setError('请仅在确认会话未收到指令后重新发送。')}):null),small('阶段配置、需求和已完成的会话结果自动保存；保存未确认时请重新读取并核对。'));
 const preview=showPlan&&planDoc?h('div',{style:{position:'fixed',inset:0,zIndex:1001,background:'rgba(0,0,0,.5)',display:'flex',alignItems:'center',justifyContent:'center',padding:24},onClick:()=>setShowPlan(false)},h('section',{role:'dialog','aria-modal':'true','aria-label':'执行方案',onClick:e=>e.stopPropagation(),style:{width:'min(900px,100%)',maxHeight:'85vh',background:color('bg-base'),color:fg,border:edge,borderRadius:12,padding:20,display:'flex',flexDirection:'column',gap:12}},el('div',{...flow,justifyContent:'space-between'},h('strong',null,'执行方案'),h('button',{type:'button',onClick:()=>setShowPlan(false)},'关闭')),planDoc.path?small('文件：'+planDoc.path):small('方案仅保存在工作流中，尚未归档文件。'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',overflow:'auto',margin:0,font:'inherit',fontSize:13}},planDoc.rendered))):null;
 return el('section',{color:fg,padding:'16px clamp(16px,3vw,40px)',display:'flex',flexDirection:'column',gap:16,flex:1,minHeight:0},h('style',null,css),title,el('div',{display:'flex',gap:16,flex:1,minHeight:0},rail,el('div',{flex:1,minWidth:0,minHeight:0,overflow:'auto',display:'grid',gap:16,alignContent:'start'},notices,settings,result,requirementCard,footer),el('div',{flex:3,minWidth:0,minHeight:0,display:'flex',flexDirection:'column'},sessionId?h(EmbeddedStageConversation,{ctx,sessionId,SessionProvider,renderSlot}):h('div',{role:sessionError?'alert':'status',style:{flex:1,minHeight:0,display:'flex',alignItems:'center',justifyContent:'center',border:'1px dashed '+color('border-l1'),borderRadius:12,color:soft,padding:16,textAlign:'center'}},sessionError?h(React.Fragment,null,'阶段会话准备失败：'+sessionError,' ',btn('重试连接',()=>setRetrySession(value=>value+1))):entry.model==='local:template'?'本地模式不创建会话：请在左侧选择并保存 DSH 模型':'正在准备阶段会话…'))),confirmDialog,preview);
}
