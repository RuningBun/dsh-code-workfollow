import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { buildStageSessionPrompt, buildStageContext } from '../shared/stage-session.js';

// Terminal turn/end reasons that mean the request produced no stage result.
const FAILED_TURN_KINDS=new Set(['aborted','error','blocked','interrupted','forked','max-tokens']);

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
    async wait({ workflowId, stage, cwd, afterSeq, timeoutMs, maxMessages, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      signal ??= new AbortController().signal;
      const result = await sessionController.wait({ sessionId: attempt.sessionId, afterSeq, timeoutMs, maxMessages }, signal);
      if(result.reason==='idle' && attempt.status==='started' && Number.isSafeInteger(attempt.baseline) && typeof sessionController.events==='function') {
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
        const evs = (page.records ?? []).map(r => r.event).filter(Boolean);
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
    async prepare({ workflowId, stage, cwd, rules, documents, model, signal }) {
      if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw Error('工作目录必须是绝对路径。');
      if (!model || typeof model.provider !== 'string' || !model.provider.trim() || typeof model.model !== 'string' || !model.model.trim()) throw Error('必须明确选择模型。');
      signal ??= new AbortController().signal;
      const samePath=(a,b)=>process.platform==='win32'?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b);
      const workspace=(workspaceRegistry?.list?.()??[]).find(w=>typeof w.path==='string'&&samePath(w.path,cwd));
      if(!workspace)throw Error('项目尚未登记为 DSH 工作区，无法创建分组会话。请先在 DSH 中登记并重新打开项目。');
      const prior = await loadAttempt(cwd, workflowId, stage);
      if (prior) {
        try { await workspace.attachSession(prior.sessionId); } catch { /* best-effort grouping */ }
        return { sessionId: prior.sessionId, reused: true, status: prior.status };
      }
      const intent = await attemptOp(cwd, 'create', { workflowId, stage, phase: '阶段' + (stage + 1), sessionId: randomUUID(), requestId: randomUUID() });
      const sessionId = intent.sessionId;
      try {
        const created = await sessionController.create({ workspaceId: workspace.id, sessionId });
        if (created?.sessionId !== sessionId) throw Error('会话创建返回的 ID 与预分配不一致，请核对后恢复。');
        let agent = agents.get(sessionId);
        if (agent?.model && typeof agent.model.select === 'function') {
          await agent.model.select({ provider: model.provider, model: model.model });
        } else if (typeof sessionController.selectModel === 'function') {
          const priorDefault = defaultModel?.currentSelection?.();
          await sessionController.selectModel({ sessionId, provider: model.provider, model: model.model });
          if (priorDefault && typeof defaultModel?.saveSelection === 'function') { try { await defaultModel.saveSelection({ ...priorDefault }); } catch { /* best-effort */ } }
          agent = agents.get(sessionId);
        }
        if (!agent || typeof agent.inject !== 'function') throw Error('会话 Agent 不可用，无法注入阶段约束。');
        const text = buildStageContext({ stage, rules, documents }) + '\n\n【安全约束】未经用户明确授权，不得执行 Git 提交或推送；遵守宿主权限和审批，不得绕过。';
        await agent.inject({ content: [{ type: 'text', text }], source: { kind: 'workbench-stage' } });
        const st = await sessionController.state({ sessionId }, signal);
        await attemptOp(cwd, 'transition', { workflowId, stage, revision: intent.revision, status: 'started', baseline: Number.isSafeInteger(st?.cursor) && st.cursor >= 0 ? st.cursor : 0 });
        return { sessionId, reused: false, status: 'started' };
      } catch (error) {
        try { await attemptOp(cwd, 'transition', { workflowId, stage, revision: intent.revision, status: 'failed' }); } catch { /* preserve uncertainty */ }
        const e = new Error('会话准备失败：' + (error.message || '未知错误') + '。未伪造结果，可核对后重试。', { cause: error });
        e.sessionId = sessionId; throw e;
      }
    },
    // Latest assistant reply text for manual result capture (no auto polling).
    async latest({ workflowId, stage, cwd, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      if (typeof sessionController.events !== 'function') throw Error('当前 DSH 不支持读取会话记录。');
      signal ??= new AbortController().signal;
      const sessionId = attempt.sessionId;
      const textOf = content => Array.isArray(content) ? content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
      let beforeSeq;
      for (let guard = 0; guard < 20; guard++) {
        const page = await sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 200, ...(beforeSeq !== undefined ? { beforeSeq } : {}) }, signal);
        const evs = (page.records ?? []).map(r => r.event).filter(Boolean);
        const assistants = evs.filter(e => e.type === 'assistant/message').sort((a, b) => b.seq - a.seq);
        for (const e of assistants) { const text = textOf(e.data?.message?.content); if (text.trim()) return { sessionId, text, seq: e.seq }; }
        if (page.hasMore !== true || !evs.length) break;
        beforeSeq = Math.min(...evs.map(e => e.seq));
      }
      return { sessionId, text: '', seq: null };
    },
    // Changed files of a stage session, from DSH's own per-turn `workspace/changes`
    // events (git-backed, relative to the session cwd). De-duplicated across turns.
    async changes({ workflowId, stage, cwd, signal }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      if (!workspaceChanges || typeof workspaceChanges.summary !== 'function') throw Error('当前 DSH 未提供工作区变更记录。');
      if (typeof sessionController.events !== 'function') throw Error('当前 DSH 不支持读取会话记录。');
      signal ??= new AbortController().signal;
      const sessionId = attempt.sessionId;
      const seqs = [];
      let beforeSeq;
      for (let guard = 0; guard < 20; guard++) {
        const page = await sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 200, ...(beforeSeq !== undefined ? { beforeSeq } : {}) }, signal);
        const evs = (page.records ?? []).map(r => r.event).filter(Boolean);
        for (const e of evs) if (e.type === 'workspace/changes') seqs.push(e.seq);
        if (page.hasMore !== true || !evs.length) break;
        beforeSeq = Math.min(...evs.map(e => e.seq));
      }
      const files = new Map();
      let added = 0, deleted = 0, truncated = false;
      for (const seq of seqs) {
        const summary = workspaceChanges.summary(sessionId, seq);
        if (!summary) continue;
        added += summary.added; deleted += summary.deleted;
        if (summary.total > summary.files.length) truncated = true;
        for (const f of summary.files) {
          const key = f.display ?? f.path;
          const prev = files.get(key);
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
    // Stop any session of this workflow that is ACTUALLY running right now.
    // The durable attempt status is only a start intent marker and stays
    // 'started' for the session's whole lifetime, so it cannot answer this.
    // Returns the stopped sessions; a session that fails to stop is reported
    // so the caller can decide instead of silently deleting a live session.
    async stopRunning({ workflowId, cwd, signal }) {
      const stopped = [], unstoppable = [];
      for (let stage = 0; stage < 4; stage++) {
        const attempt = await loadAttempt(cwd, workflowId, stage);
        if (!attempt) continue;
        const sessionId = attempt.sessionId;
        const live = async () => {
          try { return await sessionController.state({ sessionId }, signal ?? new AbortController().signal); }
          catch { return null; }
        };
        let state = await live();
        if (!(state?.running || state?.pendingInput?.length || state?.queue?.length)) continue;
        try { await sessionController.cancel({ sessionId }); }
        catch (error) { unstoppable.push({ stage, sessionId, message: error.message || '停止失败' }); continue; }
        // Give the driver time to settle so the archive never races a live turn.
        let settled = false;
        for (let n = 0; n < 40; n++) {
          await new Promise(r => setTimeout(r, 100));
          state = await live();
          if (!state || !(state.running || state.pendingInput?.length || state.queue?.length)) { settled = true; break; }
        }
        if (settled) stopped.push({ stage, sessionId });
        else unstoppable.push({ stage, sessionId, message: '会话未能及时停止' });
      }
      return { stopped, unstoppable };
    },
  };
}
