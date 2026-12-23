import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply, endpoint } from '../index.js';
import { initializeDynamicProject, saveDynamicStageDefaults } from '../src/host/project-store.js';
import { historyOp } from '../src/host/history-store.js';
import { stageAttemptOp } from '../src/host/stage-attempt-store.js';

async function project(t) {
  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'context-refresh-'));
  t.after(async () => { assert.equal(path.dirname(dir), base); await fs.rm(dir, { recursive: true, force: true }); });
  await initializeDynamicProject(dir);
  await saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: { model: 'provider:plan', artifactDir: 'AIPlan' } });
  await saveDynamicStageDefaults(dir, { stageId: 'dev-implementation', settings: { model: 'provider:impl', artifactDir: 'AIWork' } });
  return dir;
}

function installHost(dir) {
  let route;
  const calls = { created: [], injected: [], selected: [] }, agents = new Map();
  function setAgent(sessionId, { failInject = false } = {}) {
    agents.set(sessionId, {
      model: { async select(selection) { calls.selected.push([sessionId, selection.provider, selection.model]); } },
      async inject(message) {
        if (failInject) throw Error('agent unavailable');
        const text = message.content.map(block => block.text).join('\n');
        calls.injected.push({ sessionId, text });
      },
    });
  }
  const sessionController = {
    async create(input) {
      calls.created.push(input.sessionId);
      if (!agents.has(input.sessionId)) setAgent(input.sessionId);
      return { sessionId: input.sessionId };
    },
    async state(input) { return { sessionId: input.sessionId, cursor: 5, active: false, running: false, pendingInput: [], queue: [] }; },
  };
  const values = {
    sessionController,
    agents: { get: id => agents.get(id) },
    workspaceRegistry: { list: () => [{ id: 'workspace-1', path: dir, attachSession: async () => {} }] },
  };
  apply({ llm: null, effect: fn => fn(), get: name => values[name], connection: { fetch: { register: value => { route = value; } } } });
  async function invoke(op, input) {
    const request = new Request('http://localhost' + route.path, { method: 'POST', body: JSON.stringify({ type: 'client-request', method: endpoint, rpcId: 't', payload: { op, dir, input } }) });
    return (await (await route.fetch(request)).json()).result;
  }
  return { invoke, calls, agents, setAgent };
}

async function writePlan(dir, workflowId, stage, planStage, rendered, status = 'approved') {
  const record = await historyOp(dir, 'load', { id: workflowId });
  const state = structuredClone(record.state);
  state.entries[stage.instanceId] = { ...state.entries[stage.instanceId], status, document: status === 'review' ? null : { path: null, rendered } };
  if (status === 'review') state.entries[stage.instanceId].document = { path: null, rendered };
  return historyOp(dir, 'save', { id: workflowId, revision: record.revision, state });
}

test('reused stage sessions receive the latest workflow plan automatically and skip unchanged context', async t => {
  const dir = await project(t);
  const { invoke, calls } = installHost(dir);
  const created = (await invoke('history/create-configured', { name: '上下文刷新', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.stageId === 'dev-plan');
  const impl = created.state.flow.stages.find(stage => stage.stageId === 'dev-implementation');

  const firstPlan = await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId });
  assert.equal(firstPlan.ok, true);
  assert.equal(firstPlan.value.reused, false);
  assert.equal(firstPlan.value.contextRefreshed, true);
  assert.equal(firstPlan.value.contextCurrent, true);
  assert.equal(calls.created.length, 1);
  assert.equal(calls.injected.length, 1);

  // Re-entering dev-plan reuses its session and injects nothing new. It has no
  // stale upstream artifacts, so the host reports the context as current.
  const reopenedPlan = await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId });
  assert.equal(reopenedPlan.ok, true);
  assert.equal(reopenedPlan.value.sessionId, firstPlan.value.sessionId);
  assert.equal(reopenedPlan.value.reused, true);
  assert.equal(reopenedPlan.value.contextRefreshed, false);
  assert.equal(reopenedPlan.value.contextCurrent, true);
  assert.equal(calls.created.length, 1);
  assert.equal(calls.injected.length, 1);
  const planAttempt = await stageAttemptOp(dir, 'load', { workflowId: created.id, stage: plan.instanceId });
  assert.match(planAttempt.contextHash, /^[0-9a-f]{64}$/);

  await writePlan(dir, created.id, plan, plan, '# PLAN_V1_MARKER\n\n## 目标\n第一版方案');
  const firstImpl = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(firstImpl.ok, true);
  assert.equal(firstImpl.value.reused, false);
  assert.equal(calls.created.length, 2);
  assert.equal(calls.injected.length, 2);
  assert.match(calls.injected.at(-1).text, /PLAN_V1_MARKER/);
  const implSessionId = firstImpl.value.sessionId;
  let implAttempt = await stageAttemptOp(dir, 'load', { workflowId: created.id, stage: impl.instanceId });
  const hashV1 = implAttempt.contextHash;
  assert.match(hashV1, /^[0-9a-f]{64}$/);

  const unchanged = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(unchanged.value.reused, true);
  assert.equal(unchanged.value.contextRefreshed, false);
  assert.equal(unchanged.value.contextCurrent, true);
  assert.equal(calls.injected.length, 2);

  // Updating the workflow-held plan is enough: reopening the reused downstream
  // stage injects the new approved text without a new session or manual paste.
  await writePlan(dir, created.id, plan, plan, '# PLAN_V2_MARKER\n\n## 目标\n第二版方案');
  const refreshed = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.value.sessionId, implSessionId);
  assert.equal(refreshed.value.reused, true);
  assert.equal(refreshed.value.contextRefreshed, true);
  assert.equal(refreshed.value.contextCurrent, true);
  assert.equal(calls.created.length, 2);
  assert.equal(calls.injected.length, 3);
  assert.match(calls.injected.at(-1).text, /工作流阶段上下文已更新/);
  assert.match(calls.injected.at(-1).text, /PLAN_V2_MARKER/);
  assert.doesNotMatch(calls.injected.at(-1).text, /PLAN_V1_MARKER/);
  implAttempt = await stageAttemptOp(dir, 'load', { workflowId: created.id, stage: impl.instanceId });
  assert.notEqual(implAttempt.contextHash, hashV1);

  const deduped = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(deduped.value.reused, true);
  assert.equal(deduped.value.contextRefreshed, false);
  assert.equal(deduped.value.contextCurrent, true);
  assert.equal(calls.injected.length, 3);

  // Archive-directory changes are also part of the injected stage context.
  await saveDynamicStageDefaults(dir, { stageId: 'dev-implementation', settings: { model: 'provider:impl', artifactDir: 'impl/new-home' } });
  const relocated = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(relocated.ok, true);
  assert.equal(relocated.value.sessionId, implSessionId);
  assert.equal(relocated.value.contextRefreshed, true);
  assert.equal(relocated.value.contextCurrent, true);
  assert.equal(calls.injected.length, 4);
  assert.match(calls.injected.at(-1).text, /impl\/new-home/);
});

test('a failed automatic refresh reports stale context without losing the session, then retries cleanly', async t => {
  const dir = await project(t);
  const { invoke, calls, agents, setAgent } = installHost(dir);
  const created = (await invoke('history/create-configured', { name: '刷新失败重试', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.stageId === 'dev-plan');
  const impl = created.state.flow.stages.find(stage => stage.stageId === 'dev-implementation');
  await writePlan(dir, created.id, plan, plan, '# PLAN_OLD_MARKER\n\n## 目标\n旧版方案');

  const first = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(first.ok, true);
  assert.equal(calls.injected.length, 1);
  const sessionId = first.value.sessionId;
  const oldAttempt = await stageAttemptOp(dir, 'load', { workflowId: created.id, stage: impl.instanceId });

  // Simulate the native agent not being available while the conversation reconnects.
  agents.delete(sessionId);
  await writePlan(dir, created.id, plan, plan, '# PLAN_NEW_MARKER\n\n## 目标\n新版方案');
  const stale = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(stale.ok, true);
  assert.equal(stale.value.sessionId, sessionId);
  assert.equal(stale.value.reused, true);
  assert.equal(stale.value.contextRefreshed, false);
  assert.equal(stale.value.contextCurrent, false);
  assert.equal(calls.injected.length, 1);
  const afterFailure = await stageAttemptOp(dir, 'load', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(afterFailure.contextHash, oldAttempt.contextHash, 'a failed injection must not be recorded as delivered');

  // Once the agent is available again the next prepare retries and succeeds.
  setAgent(sessionId);
  const retried = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(retried.ok, true);
  assert.equal(retried.value.sessionId, sessionId);
  assert.equal(retried.value.contextRefreshed, true);
  assert.equal(retried.value.contextCurrent, true);
  assert.equal(calls.injected.length, 2);
  assert.match(calls.injected.at(-1).text, /PLAN_NEW_MARKER/);
  const afterRetry = await stageAttemptOp(dir, 'load', { workflowId: created.id, stage: impl.instanceId });
  assert.notEqual(afterRetry.contextHash, oldAttempt.contextHash);

  const clean = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(clean.value.contextRefreshed, false);
  assert.equal(clean.value.contextCurrent, true);
  assert.equal(calls.injected.length, 2);
});

test('a thrown inject is treated as a failed refresh and can be retried', async t => {
  const dir = await project(t);
  const { invoke, calls, setAgent } = installHost(dir);
  const created = (await invoke('history/create-configured', { name: '刷新抛错重试', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.stageId === 'dev-plan');
  const impl = created.state.flow.stages.find(stage => stage.stageId === 'dev-implementation');
  await writePlan(dir, created.id, plan, plan, '# BEFORE_MARKER\n\n## 目标\n初始');
  const first = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(first.ok, true);
  const sessionId = first.value.sessionId;
  setAgent(sessionId, { failInject: true });
  await writePlan(dir, created.id, plan, plan, '# AFTER_MARKER\n\n## 目标\n更新');
  const stale = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(stale.ok, true);
  assert.equal(stale.value.reused, true);
  assert.equal(stale.value.contextRefreshed, false);
  assert.equal(stale.value.contextCurrent, false);
  assert.equal(calls.injected.length, 1);
  setAgent(sessionId);
  const retry = await invoke('session/prepare', { workflowId: created.id, stage: impl.instanceId });
  assert.equal(retry.ok, true);
  assert.equal(retry.value.contextRefreshed, true);
  assert.match(calls.injected.at(-1).text, /AFTER_MARKER/);
});

test('the archived original plan path is injected so revisions update the original file', async t => {
  const dir = await project(t);
  const { invoke, calls } = installHost(dir);
  const created = (await invoke('history/create-configured', { name: '原方案路径', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.stageId === 'dev-plan');
  const first = await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId });
  assert.equal(first.ok, true);
  assert.equal(calls.injected.length, 1);
  assert.equal(calls.injected[0].text.includes('【本阶段原始方案文件】'), false, 'no original file exists before archival');
  assert.match(calls.injected[0].text, /目标与业务规则 → 当前实现与改动范围 → 实施步骤 → 验收标准/);
  assert.match(calls.injected[0].text, /位置｜当前行为｜本次处理/);

  const folder = path.join(dir, 'AIPlan');
  await fs.mkdir(folder, { recursive: true });
  const originalFile = path.join(folder, '原始方案.md');
  await fs.writeFile(originalFile, '# 原始方案\n\n## 内容\n第一版', 'utf8');
  const record = await historyOp(dir, 'load', { id: created.id });
  const state = structuredClone(record.state);
  state.entries[plan.instanceId] = { ...state.entries[plan.instanceId], status: 'review', document: { path: originalFile, rendered: '# 原始方案\n\n## 内容\n第一版' } };
  await historyOp(dir, 'save', { id: created.id, revision: record.revision, state });

  // Once archived, reopening/preparing the existing session injects the original
  // path and explicitly requires in-place modification of that same file.
  const second = await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId });
  assert.equal(second.ok, true);
  assert.equal(second.value.sessionId, first.value.sessionId);
  assert.equal(second.value.reused, true);
  assert.equal(second.value.contextRefreshed, true);
  assert.equal(calls.created.length, 1);
  assert.equal(calls.injected.length, 2);
  const injected = calls.injected.at(-1).text;
  assert.match(injected, /【本阶段原始方案文件】/);
  assert.ok(injected.includes(originalFile));
  assert.match(injected, /必须直接更新这个原文件/);
  assert.match(injected, /不要新建、改名或另存副本/);

  // The same path/content does not inject again on every stage visit.
  const third = await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId });
  assert.equal(third.value.reused, true);
  assert.equal(third.value.contextRefreshed, false);
  assert.equal(calls.injected.length, 2);
});

test('client warns about stale context only when the host reports a failed refresh', async () => {
  const client = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(client.includes('当前会话沿用创建时的上下文；前序产物后续修改不会自动注入'), false);
  assert.equal(client.includes("result.reused&&result.contextCurrent===false"), true);
  assert.equal(client.includes('未能自动刷新当前会话上下文'), true);
});
