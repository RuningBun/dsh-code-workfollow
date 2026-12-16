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

  const acceptanceSession = randomUUID();
  await startAttempt(acceptance, acceptanceSession);
  const acceptanceRun = await invoke('session/execute', { workflowId: created.id, stage: acceptance.instanceId });
  assert.equal(acceptanceRun.ok, true);
  assert.match(prompts.at(-1).text, /git status/);
  assert.match(prompts.at(-1).text, /不得把无关的既有改动归入本次验收/);
  assert.match(injected.at(-1).text, /IMPLEMENTATION_MARKER/);

  const commitSession = randomUUID();
  await startAttempt(commit, commitSession);
  assert.equal((await invoke('session/execute', { workflowId: created.id, stage: commit.instanceId })).ok, false, 'commit still requires explicit authorization');
  const commitRun = await invoke('session/execute', { workflowId: created.id, stage: commit.instanceId, confirmed: true });
  assert.equal(commitRun.ok, true);
  assert.match(prompts.at(-1).text, /git status/);
  assert.match(prompts.at(-1).text, /绝不能把无关的既有改动一并提交/);

  const attempts = await Promise.all([acceptance, commit].map(stage => stageAttemptOp(dir, 'load', { workflowId: created.id, stage: stage.instanceId })));
  assert.ok(attempts.every(attempt => attempt.quick?.state === 'sent'), 'both quick requests were actually dispatched');
});
