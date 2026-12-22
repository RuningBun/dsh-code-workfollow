import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { apply, endpoint } from '../index.js';
import { initializeDynamicProject } from '../src/host/project-store.js';
import { historyOp } from '../src/host/history-store.js';
import { stageAttemptOp } from '../src/host/stage-attempt-store.js';

test('acceptance and commit can start from implementation evidence even when the captured change list is incomplete', async t => {
  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'commit-without-list-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await initializeDynamicProject(dir);

  let route;
  const prompts = [], injected = [], agents = new Map();
  const sessionController = {
    async state({ sessionId }) { return { sessionId, cursor: 0, active: false, running: false, pendingInput: [], queue: [] }; },
    async prompt({ sessionId, requestId, content }) { prompts.push({ sessionId, requestId, text: content.map(block => block.text).join('\n') }); return { accepted: true }; },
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

  const created = (await invoke('history/create-configured', { name: '缺少变更清单', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.capability === 'plan');
  const implementation = created.state.flow.stages.find(stage => stage.capability === 'implementation');
  const acceptance = created.state.flow.stages.find(stage => stage.capability === 'acceptance');
  const commit = created.state.flow.stages.find(stage => stage.capability === 'commit');
  let record = await historyOp(dir, 'load', { id: created.id });
  const state = structuredClone(record.state);
  state.entries[plan.instanceId] = { ...state.entries[plan.instanceId], status: 'approved', document: { path: null, rendered: 'PLAN_MARKER 已批准方案正文' } };
  // This is the exact shape that used to block quick execution: a list was
  // captured, but it is marked truncated and contains no files.
  state.entries[implementation.instanceId] = {
    ...state.entries[implementation.instanceId], status: 'review', document: { path: null, rendered: 'IMPLEMENTATION_MARKER 代码实现与参考文档已经完成' },
    changes: { sessionId: randomUUID(), files: [], added: 0, deleted: 0, truncated: true },
  };
  record = await historyOp(dir, 'save', { id: created.id, revision: record.revision, state });

  async function startAttempt(stage, sessionId) {
    const intent = await stageAttemptOp(dir, 'create', { workflowId: created.id, stage: stage.instanceId, phase: stage.name, sessionId, requestId: randomUUID() });
    await stageAttemptOp(dir, 'transition', { workflowId: created.id, stage: stage.instanceId, revision: intent.revision, status: 'started', baseline: 0 });
    agents.set(sessionId, { async inject(message) { injected.push({ stage: stage.instanceId, text: message.content.map(block => block.text).join('\n') }); } });
  }

  const implementationSession = randomUUID();
  await startAttempt(implementation, implementationSession);
  const implementationRun = await invoke('session/execute', { workflowId: created.id, stage: implementation.instanceId });
  assert.equal(implementationRun.ok, true);
  assert.match(prompts.at(-1).text, /修改前先自行阅读完整方案/);
  assert.match(prompts.at(-1).text, /调用链、上下游依赖、数据流、状态变化、接口契约和关键边界/);
  assert.match(prompts.at(-1).text, /停止受影响的实现/);
  assert.match(injected.at(-1).text, /动手修改前必须先自行梳理实际代码流程/);

  const acceptanceSession = randomUUID();
  await startAttempt(acceptance, acceptanceSession);
  const acceptanceRun = await invoke('session/execute', { workflowId: created.id, stage: acceptance.instanceId });
  assert.equal(acceptanceRun.ok, true);
  assert.match(prompts.at(-1).text, /git status/);
  assert.match(prompts.at(-1).text, /不得把无关的既有改动归入本次验收/);
  assert.match(prompts.at(-1).text, /主动执行权限允许、环境具备且安全可行的必要测试/);
  assert.match(prompts.at(-1).text, /等待完成、核对退出码与结果/);
  assert.match(prompts.at(-1).text, /未经授权不执行有破坏性/);
  assert.match(prompts.at(-1).text, /识别当前项目的目标平台和运行环境/);
  assert.match(prompts.at(-1).text, /确认命令与项目配置、依赖及实际工具链兼容/);
  assert.match(prompts.at(-1).text, /不要假定通用工具可替代项目实际使用的验证流程/);
  assert.doesNotMatch(prompts.at(-1).text, /Cocos|\btsc\b/i);
  assert.match(injected.at(-1).text, /IMPLEMENTATION_MARKER/);
  assert.match(injected.at(-1).text, /验收是主动执行验证/);
  assert.match(injected.at(-1).text, /先确认验证环境与命令适用性/);
  assert.match(injected.at(-1).text, /识别目标平台和运行环境/);
  assert.doesNotMatch(injected.at(-1).text, /Cocos|\btsc\b/i);
  assert.match(injected.at(-1).text, /不要未经证据把所有错误归因为环境/);
  assert.match(injected.at(-1).text, /实际运行、构建或特定场景确实因权限、环境、设备/);

  const commitSession = randomUUID();
  await startAttempt(commit, commitSession);
  // Existing projects may still have an old unresolved quick field. It must
  // not block execution after the reconciliation mechanism was removed.
  const attemptFile = path.join(dir, '.dsh', 'work-follow', 'stage-attempts', `${created.id}-${commit.instanceId}.json`);
  const oldAttempt = JSON.parse(await fs.readFile(attemptFile, 'utf8'));
  oldAttempt.quick = { requestId: randomUUID(), state: 'sent', baseline: 0 };
  await fs.writeFile(attemptFile, JSON.stringify(oldAttempt));
  assert.equal((await invoke('session/execute', { workflowId: created.id, stage: commit.instanceId })).ok, false, 'commit still requires explicit authorization');
  const commitRun = await invoke('session/execute', { workflowId: created.id, stage: commit.instanceId, confirmed: true });
  assert.equal(commitRun.ok, true);
  assert.match(prompts.at(-1).text, /git status/);
  assert.match(prompts.at(-1).text, /绝不能把无关的既有改动一并提交/);

  assert.equal(prompts.length, 3, 'all execution requests were dispatched');
});
