import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { buildStageSessionPrompt, buildStageContext } from '../shared/stage-session.js';

// Terminal turn/end reasons that mean the request produced no stage result.
const FAILED_TURN_KINDS=new Set(['aborted','error','blocked','interrupted','forked','max-tokens']);

/** 识别代码块以外的一、二级 Markdown 标题，避免将示例当作方案。 */
function isStructuredPlan(text){
 let fence='',title=false,sections=0;
 for(const line of text.split(/\r?\n/)){
  const marker=/^ {0,3}(`{3,}|~{3,})/.exec(line);
  if(marker){if(!fence)fence=marker[1];else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence='';continue}
  if(fence)continue;
  if(/^[\t ]*#[\t ]+[^\s#]/.test(line))title=true;
  if(/^[\t ]*##[\t ]+[^\s#]/.test(line))sections++;
 }
 return title&&sections>=2;
}

// Durable start intents live in stage-attempt-store; this controller never keeps
// session/request ids only in memory. An in-flight (intent/started) attempt is
// never re-dispatched automatically; reconciliation is left to the caller.
export function createStageSessionController({ sessionController, agents, attemptOp, defaultModel, workspaceRegistry, workspaceChanges }) {
  if (!sessionController || !agents || typeof attemptOp !== 'function') throw Error('缺少会话依赖。');

  async function loadAttempt(cwd, workflowId, stage) {
    const pending = attemptOp(cwd, 'load', { workflowId, stage });
    pending.catch(() => {});
    try { return await pending; }
    catch (error) { if(error?.code==='ATTEMPT_NOT_FOUND')return null; throw error; }
  }

  const SAFETY_NOTICE='\n\n【安全约束】未经用户明确授权，不得执行 Git 提交或推送；遵守宿主权限和审批，不得绕过。';
  // The digest covers exactly what the stage session needs to know: stage rules,
  // current workflow artifacts and archive location. Inline UUID/timestamps are excluded.
  function injectedContextText(context,artifactDir,documentPath){
    return context
      + (typeof artifactDir==='string'&&artifactDir?'\n\n【本阶段产物归档根目录（相对项目根目录）】'+artifactDir:'')
      + (typeof documentPath==='string'&&documentPath?'\n\n【本阶段原始方案文件】\n原始方案文件：'+documentPath+'\n修改、补充或同步方案时，必须直接更新这个原文件并保持同一路径，把完整最新方案写回原文件；不要新建、改名或另存副本，也不要只在对话中给出修改而不写回。完成后回读确认。':'');
  }
  function contextDigest(context,artifactDir,documentPath){
    return createHash('sha256').update(injectedContextText(context,artifactDir,documentPath)).digest('hex');
  }

  return {
    async start({ workflowId, stage, cwd, requirement, rules, documents, feedback = '', currentDocument = '', model, approved, signal }) {
      if (approved !== true) throw Error('发送素材并运行 Agent 前必须明确批准。');
      if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw Error('工作目录必须是绝对路径。');
      if (!model || typeof model.provider !== 'string' || !model.provider.trim() || typeof model.model !== 'string' || !model.model.trim()) throw Error('必须明确选择模型。');
      const text = buildStageSessionPrompt({ stage, requirement, rules, documents, feedback, currentDocument }) + '\n\n【安全约束】未经用户明确授权，不得执行 Git 提交或推送；遵守宿主权限和审批，不得绕过。';
      signal ??= new AbortController().signal;
      signal.throwIfAborted();

      const samePath=(a,b)=>process.platform==='win32'?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b);
      const workspace=(workspaceRegistry?.list?.()??[]).find(w=>typeof w.path==='string'&&samePath(w.path,cwd));
      if(!workspace)throw Error('项目尚未登记为 DSH 工作区，无法创建分组会话。请先在 DSH 中登记并重新打开项目。');
      const prior = await loadAttempt(cwd, workflowId, stage);
      let intent;
      if (prior) {
        if (prior.status === 'intent' || prior.status === 'started') throw Error('该阶段已有进行中的会话请求，请先核对状态，勿重复启动。');
        intent = await attemptOp(cwd, 'restart', { workflowId, stage, revision: prior.revision, requestId: randomUUID(), sessionId: prior.sessionId, phase: prior.phase });
      } else {
        intent = await attemptOp(cwd, 'create', { workflowId, stage, phase: '阶段' + (stage + 1), sessionId: randomUUID(), requestId: randomUUID() });
      }

      // Dispatch only after the intent is durable. Any later failure leaves the
      // attempt in-flight so a retry cannot silently duplicate the Agent call.
      const sessionId = intent.sessionId;
      let transitioning = false;
      try {
        if (!prior) {
          const created = await sessionController.create({ workspaceId:workspace.id, sessionId });
          if (created?.sessionId !== sessionId) {
            const e = new Error('会话创建返回的 ID 与预分配不一致，请核对后恢复。');
            e.sessionId = created?.sessionId; e.expected = sessionId; throw e;
          }
        }
        if(prior){
          await workspace.attachSession(sessionId);
        }
        let agent = agents.get(sessionId);
        if (agent?.model && typeof agent.model.select === 'function') {
          await agent.model.select({ provider: model.provider, model: model.model });
        } else if (prior && typeof sessionController.selectModel === 'function') {
          // Cold session (e.g. after a DSH restart): selectModel resumes the
          // persisted session under the SAME id and installs model selection.
          // It also persists the chosen model as the global default; restore the
          // prior default best-effort so stage execution does not silently retune it.
          const priorDefault = defaultModel?.currentSelection?.();
          await sessionController.selectModel({ sessionId, provider: model.provider, model: model.model });
          if (priorDefault && typeof defaultModel?.saveSelection === 'function') {
            try { await defaultModel.saveSelection({ ...priorDefault }); } catch { /* best-effort */ }
          }
          agent = agents.get(sessionId);
          if (!agent) throw Error('会话恢复后仍不可用。');
        } else {
          throw Error('会话模型选择不可用。');
        }
        signal?.throwIfAborted();
        const baselineState=await sessionController.state({sessionId}, signal);
        if(!Number.isSafeInteger(baselineState?.cursor)||baselineState.cursor<0||baselineState.running||baselineState.pendingInput?.length||baselineState.queue?.length)throw Error('会话不是可安全启动的空闲状态。');
        transitioning = true;
        await attemptOp(cwd, 'transition', { workflowId, stage, revision: intent.revision, status: 'started', baseline:baselineState.cursor });
        const accepted = await sessionController.prompt({ sessionId, requestId: intent.requestId, mode: 'queue', content: [{ type: 'text', text }] }, signal);
        if (accepted?.accepted !== true) throw Error('宿主未确认接收。');
        return { sessionId, requestId: intent.requestId, revision: intent.revision + 1 };
      } catch (error) {
        // Before the started transition no prompt can have been sent. Preserve
        // uncertainty if even the durable failure transition cannot be confirmed.
        if (!transitioning) {
          try {
            await attemptOp(cwd, 'transition', { workflowId, stage, revision: intent.revision, status: 'failed' });
            const failure = new Error('会话未发送；请检查会话和模型后重试。', { cause: error });
            failure.sessionId = sessionId; failure.requestId = intent.requestId;
            throw failure;
          } catch (failure) {
            if (failure.cause === error) throw failure;
          }
        }
        const wrapped = new Error('会话启动结果不确定；请核对会话状态，勿自动重试。', { cause: error });
        wrapped.sessionId = sessionId; wrapped.requestId = intent.requestId;
        throw wrapped;
      }
    },
    async state({ workflowId, stage, cwd, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      return sessionController.state({ sessionId: attempt.sessionId }, signal ?? new AbortController().signal);
    },
    // Reconcile a reserved quick request only from its exact committed user
    // message and the terminal event of the same turn; absence stays unknown.
    async reconcileQuick({ workflowId, stage, cwd, signal }) {
      const attempt=await loadAttempt(cwd,workflowId,stage);
      if(!attempt?.quick)throw Error('没有可核对的快速执行请求。');
      if(['finished','failed'].includes(attempt.quick.state))return attempt.quick;
      if(typeof sessionController.events!=='function')throw Error('当前 DSH 不支持读取会话记录。');
      signal??=new AbortController().signal;
      const events=[];let beforeSeq,hasMore=true,covered=false;
      for(let count=0;count<20&&hasMore;count++){
        const page=await sessionController.events({address:{kind:'session',sessionId:attempt.sessionId},maxMessages:200,...(beforeSeq!==undefined?{beforeSeq}:{})},signal);
        if(!page||!Array.isArray(page.records)||typeof page.hasMore!=='boolean')return {...attempt.quick,state:'unknown'};
        const rows=page.records.map(row=>row?.event).filter(event=>event&&Number.isSafeInteger(event.seq));
        if(rows.length!==page.records.length||rows.some(event=>typeof event.type!=='string'||!event.type))return {...attempt.quick,state:'unknown'};
        events.push(...rows);hasMore=page.hasMore;
        if(!hasMore)covered=true;
        if(!rows.length)break;
        const earliest=Math.min(...rows.map(event=>event.seq));
        if(beforeSeq!==undefined&&earliest>=beforeSeq)return {...attempt.quick,state:'unknown'};
        beforeSeq=earliest;
        if(beforeSeq<=attempt.quick.baseline){covered=true;break}
      }
      if(!covered)return {...attempt.quick,state:'unknown'};
      events.sort((a,b)=>a.seq-b.seq);
      if(events.some((event,index)=>event.seq<0||(index>0&&event.seq===events[index-1].seq)))return {...attempt.quick,state:'unknown'};
      const requests=events.filter(event=>event.seq>attempt.quick.baseline&&event.type==='user/message'&&event.data?.source?.rpcId===attempt.quick.requestId);
      if(requests.length!==1)return {...attempt.quick,state:'unknown'};
      const request=requests[0];
      // One turn/start may belong to this request; a second start or another
      // user message makes any later end ambiguous.
      const later=events.filter(event=>event.seq>request.seq);
      const nextUser=later.find(event=>event.type==='user/message');
      const starts=later.filter(event=>event.type==='turn/start'&&(!nextUser||event.seq<nextUser.seq));
      const boundary=[nextUser?.seq,starts[1]?.seq].filter(Number.isSafeInteger).reduce((a,b)=>Math.min(a,b),Infinity);
      const ends=later.filter(event=>event.seq<boundary&&event.type==='turn/end');
      const end=ends[0];
      if(starts.length&&end&&starts[0].seq>end.seq)return {...attempt.quick,state:'unknown'};
      if(end&&ends.length!==1)return {...attempt.quick,state:'unknown'};
      const kind=end?.data?.reason?.kind;
      const state=kind==='completed'?'finished':FAILED_TURN_KINDS.has(kind)?'failed':null;
      if(!state)return {...attempt.quick,state:'unknown'};
      signal.throwIfAborted();
      const result=await attemptOp(cwd,'settleQuick',{workflowId,stage,revision:attempt.revision,requestId:attempt.quick.requestId,state});
      return result.quick;
    },
    async wait({ workflowId, stage, cwd, afterSeq, timeoutMs, maxMessages, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      signal ??= new AbortController().signal;
      const result = await sessionController.wait({ sessionId: attempt.sessionId, afterSeq, timeoutMs, maxMessages }, signal);
      // Dynamic `started` means the persistent conversation was prepared, not
      // that a one-shot request is running. Its quick requests have their own journal.
      if(typeof stage!=='string' && result.reason==='idle' && attempt.status==='started' && Number.isSafeInteger(attempt.baseline) && typeof sessionController.events==='function') {
        const address={kind:'session',sessionId:attempt.sessionId};
        const collected=[];let beforeSeq,hasMore=true;
        for(let guard=0;guard<10&&hasMore;guard++){
          const page=await sessionController.events({address,maxMessages:500,...(beforeSeq!==undefined?{beforeSeq}:{})},signal);
          const evs=(page.records??[]).map(r=>r.event).filter(Boolean);
          collected.push(...evs);
          hasMore=page.hasMore===true;
          const req=collected.find(e=>e.type==='user/message'&&e.data?.source?.rpcId===attempt.requestId&&e.seq>attempt.baseline);
          if(req&&collected.some(e=>e.seq>req.seq&&e.type==='turn/end'))break;
          if(!evs.length)break;
          beforeSeq=Math.min(...evs.map(e=>e.seq));
        }
        const events=collected.filter(e=>e.seq>attempt.baseline).sort((a,b)=>a.seq-b.seq);
        const request=events.find(e=>e.type==='user/message'&&e.data?.source?.rpcId===attempt.requestId);
        const end=request&&events.find(e=>e.seq>request.seq&&e.type==='turn/end');
        if(request&&end&&end.data?.reason?.kind==='completed'&&!result.output?.truncated){
          await attemptOp(cwd,'transition',{workflowId,stage,revision:attempt.revision,status:'finished'});
          return {...result,attemptStatus:'finished',baseline:attempt.baseline};
        }
        // A turn that ended abnormally produced no stage result; reconcile to
        // failed (terminal) so the stage can re-run instead of staying
        // started/uncertain forever. Unknown reasons stay fail-closed.
        if(request&&end&&FAILED_TURN_KINDS.has(end.data?.reason?.kind)){
          await attemptOp(cwd,'transition',{workflowId,stage,revision:attempt.revision,status:'failed'});
          return {...result,attemptStatus:'failed',baseline:attempt.baseline};
        }
      }
      return {...result,attemptStatus:attempt.status,baseline:attempt.baseline};
    },
    async cancel({ workflowId, stage, cwd }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      return sessionController.cancel({ sessionId: attempt.sessionId });
    },
    async attempt({ workflowId, stage, cwd }) {
      return loadAttempt(cwd, workflowId, stage);
    },
    async transcript({ workflowId, stage, cwd, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      if (typeof sessionController.events !== 'function') throw Error('当前 DSH 不支持读取会话记录。');
      // sessionController.events requires an AbortSignal; the core calls signal.throwIfAborted().
      signal ??= new AbortController().signal;
      const sessionId = attempt.sessionId;
      const collected = [];
      let beforeSeq, hasMore = true;
      for (let guard = 0; guard < 20 && hasMore; guard++) {
        const page = await sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 200, ...(beforeSeq !== undefined ? { beforeSeq } : {}) }, signal);
        if(!page||!Array.isArray(page.records)||typeof page.hasMore!=='boolean')throw Error('无法确认会话消息分页完整性。');
        const evs = page.records.map(r => r.event).filter(Boolean);
        collected.push(...evs);
        hasMore = page.hasMore === true;
        if (!evs.length) break;
        beforeSeq = Math.min(...evs.map(e => e.seq));
      }
      const textOf = content => Array.isArray(content) ? content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
      const clip = (s, n) => s.length > n ? s.slice(0, n) + '\n…（已截断）' : s;
      const messages = collected
        .filter(e => e.type === 'user/message' || e.type === 'assistant/message')
        .sort((a, b) => a.seq - b.seq)
        .map(e => e.type === 'user/message'
          ? { role: 'user', text: clip(textOf(e.data?.content), 800) }
          : { role: 'assistant', text: textOf(e.data?.message?.content) })
        .filter(m => m.text.trim());
      return { sessionId, messages };
    },
    // Auto-prepare a stage session with zero model turn: create (idempotent via
    // the durable attempt), select the model, and agent.inject the stage context
    // (constraints + prior approved artifacts). inject does not wake the driver,
    // so the user's first chat message is the first turn. Fail-closed: a failed
    // prepare marks the attempt failed and never fabricates a result.
    async prepare({ workflowId, stage, definition, cwd, rules, documents, model, artifactDir, documentPath, signal }) {
      if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw Error('工作目录必须是绝对路径。');
      if (!model || typeof model.provider !== 'string' || !model.provider.trim() || typeof model.model !== 'string' || !model.model.trim()) throw Error('必须明确选择模型。');
      signal ??= new AbortController().signal;
      signal.throwIfAborted();
      const samePath=(a,b)=>process.platform==='win32'?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b);
      const workspace=(workspaceRegistry?.list?.()??[]).find(w=>typeof w.path==='string'&&samePath(w.path,cwd));
      if(!workspace)throw Error('项目尚未登记为 DSH 工作区，无法创建分组会话。请先在 DSH 中登记并重新打开项目。');
      // Build and validate context before creating any durable intent or Session.
      const context = buildStageContext({ stage, definition, rules, documents });
      const contextHash = contextDigest(context, artifactDir, documentPath);
      const text = injectedContextText(context, artifactDir, documentPath) + SAFETY_NOTICE;
      signal.throwIfAborted();
      const prior = await loadAttempt(cwd, workflowId, stage);
      signal.throwIfAborted();
      if (prior) {
        if(typeof stage==='string'&&prior.status!=='started')throw Error('阶段会话准备状态未确认，请先核对会话，不会自动重试。');
        try { await workspace.attachSession(prior.sessionId); } catch { /* best-effort grouping */ }
        if(typeof stage!=='string')return { sessionId: prior.sessionId, reused: true, status: prior.status, contextRefreshed:false, context:undefined };
        if(prior.contextHash===contextHash)return { sessionId: prior.sessionId, reused: true, status: prior.status, contextRefreshed:false, contextCurrent:true, context };
        // Never interleave a refresh with an unresolved quick request. The client
        // warns only when the context is known not to be current.
        if(prior.quick&&['reserved','sent'].includes(prior.quick.state))return { sessionId: prior.sessionId, reused: true, status: prior.status, contextRefreshed:false, contextCurrent:false, context };
        const reusableAgent=agents.get(prior.sessionId);
        if(reusableAgent&&typeof reusableAgent.inject==='function'){
          try{
            signal.throwIfAborted();
            await reusableAgent.inject({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: '【工作流阶段上下文已更新】工作流中的前序产物或阶段配置已有更新，请以下列最新上下文为准。\n\n' + text }], source: { kind: 'workbench-stage' } });
            // Remember what was delivered. If revision bookkeeping races another
            // writer, a later prepare may inject the same current context again.
            try { await attemptOp(cwd, 'setContext', { workflowId, stage, revision: prior.revision, contextHash }); } catch { /* best-effort */ }
            return { sessionId: prior.sessionId, reused: true, status: prior.status, contextRefreshed:true, contextCurrent:true, context };
          }catch(error){
            if(signal.aborted)throw error;
            // The native conversation may still be reconnecting; do not fail the
            // whole workbench, but report that the context could not be refreshed.
            return { sessionId: prior.sessionId, reused: true, status: prior.status, contextRefreshed:false, contextCurrent:false, context };
          }
        }
        return { sessionId: prior.sessionId, reused: true, status: prior.status, contextRefreshed:false, contextCurrent:false, context };
      }
      let intent;
      signal.throwIfAborted();
      try {
        intent = await attemptOp(cwd, 'create', { workflowId, stage, phase: typeof stage === 'string' ? definition.name : '阶段' + (stage + 1), sessionId: randomUUID(), requestId: randomUUID() });
      } catch (error) {
        // Another client may have created the durable reservation. Do not create
        // a second Session or call an uncertain reservation successful.
        if(error?.code!=='EEXIST')throw error;
        const existing=await loadAttempt(cwd,workflowId,stage);
        if(!existing||existing.status!=='started')throw Error('阶段会话正在准备或状态未确认，请稍后核对。');
        return {sessionId:existing.sessionId,reused:true,status:existing.status,contextRefreshed:false,contextCurrent:existing.contextHash===contextHash,context:typeof stage==='string'?context:undefined};
      }
      const sessionId = intent.sessionId;
      try {
        const created = await sessionController.create({ workspaceId: workspace.id, sessionId });
        if (created?.sessionId !== sessionId) throw Error('会话创建返回的 ID 与预分配不一致，请核对后恢复。');
        signal.throwIfAborted();
        let agent = agents.get(sessionId);
        if (agent?.model && typeof agent.model.select === 'function') {
          await agent.model.select({ provider: model.provider, model: model.model });
        } else if (typeof sessionController.selectModel === 'function') {
          const priorDefault = defaultModel?.currentSelection?.();
          const selected=await sessionController.selectModel({ sessionId, provider: model.provider, model: model.model });
          if (priorDefault && typeof defaultModel?.saveSelection === 'function') { try { await defaultModel.saveSelection({ ...priorDefault }); } catch { /* best-effort */ } }
          if(typeof stage==='string'&&(!selected?.selected||selected.selected.provider!==model.provider||selected.selected.model!==model.model))throw Error('宿主未确认所选模型与请求一致。');
          agent = agents.get(sessionId);
        }
        if (!agent || typeof agent.inject !== 'function') throw Error('会话 Agent 不可用，无法注入阶段约束。');
        signal.throwIfAborted();
        await agent.inject({ id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'workbench-stage' } });
        const st = await sessionController.state({ sessionId }, signal);
        if(typeof stage==='string'&&(!Number.isSafeInteger(st?.cursor)||st.cursor<0))throw Error('无法确认阶段会话的初始游标。');
        const started=await attemptOp(cwd, 'transition', { workflowId, stage, revision: intent.revision, status: 'started', baseline: Number.isSafeInteger(st?.cursor) && st.cursor >= 0 ? st.cursor : 0 });
        if(typeof stage==='string'){try { await attemptOp(cwd, 'setContext', { workflowId, stage, revision: started.revision, contextHash }); } catch { /* context is already injected; hash is bookkeeping */ }}
        return { sessionId, reused: false, status: 'started', contextRefreshed:true, contextCurrent:true, context:typeof stage==='string'?context:undefined };
      } catch (error) {
        try { await attemptOp(cwd, 'transition', { workflowId, stage, revision: intent.revision, status: 'failed' }); } catch { /* preserve uncertainty */ }
        const e = new Error('会话准备失败：' + (error.message || '未知错误') + '。未伪造结果，请先核对已创建的会话和阶段记录。', { cause: error });
        e.sessionId = sessionId; throw e;
      }
    },
    // Quick-execute stages 2-4: refresh the prior-artifact context, then send a
    // kickoff instruction to the stage's existing session.
    async execute({ workflowId, stage, definition, cwd, rules, documents, artifactDir, signal }) {
      const capability = typeof stage === 'string' && definition?.instanceId === stage ? definition.capability : ({1:'implementation',2:'acceptance',3:'commit'})[stage];
      if (!['implementation','acceptance','commit'].includes(capability)) throw Error('当前阶段不支持快速执行。');
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('请先进入本阶段创建会话，再快速执行。');
      if(typeof stage==='string'&&attempt.status!=='started')throw Error('阶段会话状态未确认，不能快速执行。');
      if(typeof stage==='string'&&attempt.quick&&['reserved','sent'].includes(attempt.quick.state))throw Error('已有未确认的快速执行请求，请先核对会话。');
      if(typeof stage==='string'&&(!Array.isArray(documents)||!documents.length))throw Error('缺少执行所需的上游产物。');
      const sessionId = attempt.sessionId;
      signal ??= new AbortController().signal;
      const executionContext=typeof stage==='string'?buildStageContext({ stage, definition, rules, documents }):'';
      const executionText=injectedContextText(executionContext,artifactDir)+SAFETY_NOTICE;
      const executionHash=typeof stage==='string'?contextDigest(executionContext,artifactDir):undefined;
      let reservation;
      if(typeof stage==='string'){
        const state=await sessionController.state({sessionId},signal);
        if(!Number.isSafeInteger(state.cursor)||state.cursor<0||state.running!==false||!Array.isArray(state.pendingInput)||state.pendingInput.length||!Array.isArray(state.queue)||state.queue.length)throw Error('无法确认会话空闲，未发送执行指令。');
        reservation=await attemptOp(cwd,'reserveQuick',{workflowId,stage,revision:attempt.revision,requestId:randomUUID(),baseline:state.cursor});
      }
      // An injection failure occurs before prompt dispatch. Record that known
      // failure, but never clear a reservation after prompt has been attempted.
      try {
        const agent = agents.get(sessionId);
        if (agent && typeof agent.inject === 'function') {
          try { await agent.inject({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: executionText }], source: { kind: 'workbench-stage' } }); }
          catch (error) { if(typeof stage==='string')throw new Error('无法更新阶段上下文，未发送执行指令。',{cause:error}); }
        } else if(typeof stage==='string') throw Error('阶段会话未激活，无法更新上下文；未发送执行指令。');
      } catch(error) {
        if(reservation)try { await attemptOp(cwd,'settleQuick',{workflowId,stage,revision:reservation.revision,requestId:reservation.quick.requestId,state:'failed'}); }
        catch { /* Preserve the reservation if its durable transition is uncertain. */ }
        throw error;
      }
      const kickoff = {
        implementation: '请基于已提供的方案产物开始实际编码实现：逐项落实方案、真实修改相应文件（不要只给示例或占位）。只做编码实现，不要执行方案中的验收或测试验证。改动内容提炼按工作台统一规范归档到注入上下文给出的本阶段产物目录；完成后明确列出实际改动的文件清单。',
        acceptance: '请对照已批准方案和代码实现产物，对本次实际改动进行验收：核对是否正确、完整，有无遗漏或越界，检查关键边界与回归风险，并给出明确的验收结论。注入的变更文件清单完整时可用它定位；如果清单缺失或不完整，请直接使用只读 Git 检查（如 git status、git diff，不修改文件）核对本次范围内的实际改动，不得把无关的既有改动归入本次验收。',
        commit: '我已知晓并授权本次本地提交。请先根据工作区实际改动核对授权范围：注入的变更文件清单完整时以其为基础；如果清单缺失或不完整，请直接检查 git status、git diff，并结合已批准方案和实现产物辨别本次改动，绝不能把无关的既有改动一并提交。核对后生成提交说明并仅提交本次授权范围；未经另行明确要求不要推送，不要跳过 hooks 或修改无关配置。',
      }[capability];
      const requestId = reservation?.quick.requestId??randomUUID();
      const accepted = await sessionController.prompt({ sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: kickoff }] }, signal);
      if (accepted?.accepted !== true) throw Error('宿主未确认接收执行指令。');
      if(reservation){const settled=await attemptOp(cwd,'settleQuick',{workflowId,stage,revision:reservation.revision,requestId,state:'sent'});try{await attemptOp(cwd,'setContext',{workflowId,stage,revision:settled.revision,contextHash:executionHash})}catch{/* context was already injected; hash is bookkeeping */}}
      return { sessionId, requestId };
    },
    // Send user-provided content (e.g. the stage-1 requirement) to the stage session.
    async send({ workflowId, stage, cwd, text, signal }) {
      if (typeof text !== 'string' || !text.trim()) throw Error('请输入需求内容。');
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('请先进入本阶段创建会话。');
      if(typeof stage==='string'&&attempt.status!=='started')throw Error('阶段会话状态未确认，不能发送消息。');
      const sessionId = attempt.sessionId;
      signal ??= new AbortController().signal;
      const requestId = randomUUID();
      const accepted = await sessionController.prompt({ sessionId, requestId, mode: 'queue', content: [{ type: 'text', text }] }, signal);
      if (accepted?.accepted !== true) throw Error('宿主未确认接收。');
      return { sessionId, requestId };
    },
    // Sync a stage session's model when the workbench stage model changes. A
    // session picks its model at prepare; an existing session must be re-selected.
    async setModel({ workflowId, stage, cwd, provider, model }) {
      if (typeof provider !== 'string' || !provider.trim() || typeof model !== 'string' || !model.trim()) throw Error('模型配置无效。');
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) return { sessionId: null, synced: false };
      if(typeof stage==='string'&&attempt.status!=='started')throw Error('阶段会话状态未确认，不能切换模型。');
      const sessionId = attempt.sessionId;
      const agent = agents.get(sessionId);
      if (agent?.model && typeof agent.model.select === 'function') {
        await agent.model.select({ provider, model });
        return { sessionId, synced: true };
      }
      if (typeof sessionController.selectModel === 'function') {
        const priorDefault = defaultModel?.currentSelection?.();
        const selected=await sessionController.selectModel({ sessionId, provider, model });
        if (priorDefault && typeof defaultModel?.saveSelection === 'function') { try { await defaultModel.saveSelection({ ...priorDefault }); } catch { /* best-effort */ } }
        if(typeof stage==='string'&&(!selected?.selected||selected.selected.provider!==provider||selected.selected.model!==model))throw Error('宿主未确认所选模型与请求一致。');
        return { sessionId, synced: true };
      }
      return { sessionId, synced: false };
    },
    // Latest assistant reply text for manual result capture (no auto polling).
    async latest({ workflowId, stage, definition, cwd, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      if(typeof stage==='string'&&attempt.status!=='started')throw Error('阶段会话状态未确认，不能读取结果。');
      if(typeof stage==='string'&&(!Number.isSafeInteger(attempt.baseline)||attempt.baseline<0))throw Error('阶段会话基线未确认，不能读取结果。');
      if (typeof sessionController.events !== 'function') throw Error('当前 DSH 不支持读取会话记录。');
      signal ??= new AbortController().signal;
      const sessionId = attempt.sessionId;
      const textOf = content => Array.isArray(content) ? content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
      let beforeSeq,complete=false;
      const messages=[];
      for (let guard = 0; guard < 20; guard++) {
        const page = await sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 200, ...(beforeSeq !== undefined ? { beforeSeq } : {}) }, signal);
        if(!page||!Array.isArray(page.records)||typeof page.hasMore!=='boolean')throw Error('无法确认会话消息分页完整性。');
        const evs = page.records.map(r => r?.event).filter(Boolean);
        if(typeof stage==='string'){
          if(evs.length!==page.records.length||evs.some(e=>!Number.isSafeInteger(e.seq)||e.seq<0||typeof e.type!=='string'||!e.type))throw Error('会话消息记录无效，无法确认结果。');
          messages.push(...evs);
          if(!page.hasMore){complete=true;break}
          if(!evs.length)break;
          const earliest=Math.min(...evs.map(e=>e.seq));
          if(!Number.isSafeInteger(earliest)||(beforeSeq!==undefined&&earliest>=beforeSeq))throw Error('会话消息分页未前进。');
          beforeSeq=earliest;
          if(earliest<=(attempt.baseline??-1)){complete=true;break}
          continue;
        }
        const assistants = evs.filter(e => e.type === 'assistant/message').sort((a, b) => b.seq - a.seq);
        for (const e of assistants) {
          const text = textOf(e.data?.message?.content);
          // A stage-1 artifact must be a full Markdown plan, not a later short
          // confirmation or link. Preserve the previous artifact otherwise.
          const plan = isStructuredPlan(text);
          const isPlan = typeof stage === 'string' ? definition?.instanceId === stage && definition.capability === 'plan' : stage === 0;
          if (text.trim() && (!isPlan || plan) && Number.isSafeInteger(e.seq) && e.seq>(attempt.baseline??-1)) return { sessionId, text, seq: e.seq };
        }
        if (page.hasMore !== true || !evs.length) break;
        const earliest=Math.min(...evs.map(e => e.seq));
        if(!Number.isSafeInteger(earliest)||(beforeSeq!==undefined&&earliest>=beforeSeq))throw Error('会话消息分页未前进。');
        beforeSeq = earliest;
      }
      if(typeof stage==='string'){
        if(!complete)throw Error('会话消息记录不完整，无法确认结果。');
        signal.throwIfAborted();
        const ordered=messages.filter(e=>Number.isSafeInteger(e.seq)&&e.seq>(attempt.baseline??-1)).sort((a,b)=>a.seq-b.seq);
        if(ordered.some((event,index)=>index>0&&event.seq===ordered[index-1].seq))throw Error('会话消息序号重复，无法确认结果。');
        for(let index=ordered.length-1;index>=0;index--){
          const e=ordered[index];if(e.type!=='assistant/message')continue;
          const text=textOf(e.data?.message?.content);
          const plan=isStructuredPlan(text);
          if(!text.trim()||(definition?.capability==='plan'&&!plan))continue;
          const nextBoundary=ordered.slice(index+1).find(item=>item.type==='user/message'||item.type==='turn/start');
          const ends=ordered.slice(index+1).filter(item=>item.type==='turn/end'&&(!nextBoundary||item.seq<nextBoundary.seq));
          if(ends.length===1&&ends[0].data?.reason?.kind==='completed')return {sessionId,text,seq:e.seq};
        }
      }
      return { sessionId, text: '', seq: null };
    },
    // Changed files of a stage session, from DSH's own per-turn `workspace/changes`
    // events (git-backed, relative to the session cwd). De-duplicated across turns.
    async changes({ workflowId, stage, cwd, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      if (!workspaceChanges || typeof workspaceChanges.summary !== 'function') throw Error('当前 DSH 未提供工作区变更记录。');
      if(typeof stage==='string'&&attempt.status!=='started')throw Error('阶段会话状态未确认，不能读取变更。');
      if(typeof stage==='string'&&(!Number.isSafeInteger(attempt.baseline)||attempt.baseline<0))throw Error('阶段会话基线未确认，不能读取变更。');
      if (typeof sessionController.events !== 'function') throw Error('当前 DSH 不支持读取会话记录。');
      signal ??= new AbortController().signal;
      const sessionId = attempt.sessionId;
      const seqs = [];
      let beforeSeq, complete=false;
      for (let guard = 0; guard < 20; guard++) {
        const page = await sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 200, ...(beforeSeq !== undefined ? { beforeSeq } : {}) }, signal);
        if(!page||!Array.isArray(page.records)||typeof page.hasMore!=='boolean')throw Error('无法确认变更事件是否完整。');
        const evs = page.records.map(r => r?.event).filter(Boolean);
        if(evs.length!==page.records.length||evs.some(event=>!Number.isSafeInteger(event.seq)||event.seq<0||typeof event.type!=='string'||!event.type))throw Error('变更事件记录无效，无法确认完整性。');
        for (const e of evs) if (e.type === 'workspace/changes'&&(!Number.isSafeInteger(attempt.baseline)||e.seq>attempt.baseline)) seqs.push(e.seq);
        if (!page.hasMore){complete=true;break}
        if(Number.isSafeInteger(attempt.baseline)&&evs.some(e=>e.seq<=attempt.baseline)){complete=true;break}
        if(!evs.length)break;
        const earliest=Math.min(...evs.map(e => e.seq));
        if(!Number.isSafeInteger(earliest)||(beforeSeq!==undefined&&earliest>=beforeSeq))break;
        beforeSeq = earliest;
      }
      const files = new Map();
      signal.throwIfAborted();
      let added = 0, deleted = 0, truncated = !complete;
      if(new Set(seqs).size!==seqs.length)throw Error('变更事件序号重复，无法确认完整性。');
      for (const seq of seqs) {
        signal.throwIfAborted();
        const summary = workspaceChanges.summary(sessionId, seq);
        if (!summary||!Array.isArray(summary.files)||!Number.isSafeInteger(summary.total)||summary.total<summary.files.length||!Number.isSafeInteger(summary.added)||summary.added<0||!Number.isSafeInteger(summary.deleted)||summary.deleted<0) {truncated=true;continue}
        added += summary.added; deleted += summary.deleted;
        if(!Number.isSafeInteger(added)||!Number.isSafeInteger(deleted))throw Error('变更统计超出安全范围。');
        if (summary.total > summary.files.length) truncated = true;
        const seenPaths=new Set();
        for (const f of summary.files) {
          if(!f||typeof f.path!=='string'||!f.path.trim()||f.path.includes('\0')||(f.display!==undefined&&(typeof f.display!=='string'||!f.display.trim()||f.display.includes('\0')))||!Number.isSafeInteger(f.added)||f.added<0||!Number.isSafeInteger(f.deleted)||f.deleted<0){truncated=true;continue}
          if(seenPaths.has(f.path)){truncated=true;continue}seenPaths.add(f.path);
          const key = f.path;
          const prev = files.get(key);
          if(!Number.isSafeInteger((prev?.added??0)+f.added)||!Number.isSafeInteger((prev?.deleted??0)+f.deleted))throw Error('文件变更统计超出安全范围。');
          files.set(key, { path: f.path, display: f.display ?? f.path, added: (prev?.added ?? 0) + f.added, deleted: (prev?.deleted ?? 0) + f.deleted, ...(f.binary ? { binary: true } : {}), ...(f.oversized ? { oversized: true } : {}) });
        }
      }
      return { sessionId, files: [...files.values()], added, deleted, truncated };
    },
    // Session ids bound to a workflow's four stages (for cleanup on workflow delete).
    async sessions({ workflowId, cwd }) {
      const out = [];
      for (let stage = 0; stage < 4; stage++) {
        const attempt = await loadAttempt(cwd, workflowId, stage);
        if (attempt?.sessionId) out.push({ stage, sessionId: attempt.sessionId });
      }
      return out;
    },
  };
}
