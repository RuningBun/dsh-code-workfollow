import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { buildStageSessionPrompt } from '../shared/stage-session.js';

// Durable start intents live in stage-attempt-store; this controller never keeps
// session/request ids only in memory. An in-flight (intent/started) attempt is
// never re-dispatched automatically; reconciliation is left to the caller.
export function createStageSessionController({ sessionController, agents, attemptOp, defaultModel, workspaceRegistry }) {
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
    async transcript({ workflowId, stage, cwd }) {
      const attempt = await loadAttempt(cwd, workflowId, stage);
      if (!attempt) throw Error('阶段会话不存在。');
      if (typeof sessionController.events !== 'function') throw Error('当前 DSH 不支持读取会话记录。');
      const sessionId = attempt.sessionId;
      const collected = [];
      let beforeSeq, hasMore = true;
      for (let guard = 0; guard < 20 && hasMore; guard++) {
        const page = await sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 200, ...(beforeSeq !== undefined ? { beforeSeq } : {}) });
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
  };
}
