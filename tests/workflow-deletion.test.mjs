import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { initializeDynamicProject } from '../src/host/project-store.js';
import { loadWorkflowRules } from '../src/host/workflow-config.js';
import { createWorkflowState } from '../src/shared/workflow-state.js';
import { historyOp } from '../src/host/history-store.js';
import { stageAttemptOp } from '../src/host/stage-attempt-store.js';
import { createWorkflowDeletion } from '../src/host/workflow-deletion.js';

async function fixture(t) {
  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'workflow-deletion-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await initializeDynamicProject(dir);
  const state = createWorkflowState(await loadWorkflowRules('development'));
  const record = await historyOp(dir, 'create', { name: '测试删除', state });
  const sessionId = randomUUID();
  const intent = await stageAttemptOp(dir, 'create', {
    workflowId: record.id, stage: 'analysis', phase: '方案分析', sessionId, requestId: randomUUID(),
  });
  await stageAttemptOp(dir, 'transition', { workflowId: record.id, stage: 'analysis', revision: intent.revision, status: 'started', baseline: 0 });
  return { dir, record, sessionId };
}

test('deletion archives bound sessions before removing workflow and attempts', async t => {
  const { dir, record, sessionId } = await fixture(t);
  const archived = [];
  const deletion = createWorkflowDeletion({
    ctx: { get: () => ({ async archiveSession(id, options) { archived.push({ id, options }); } }) },
    manager: { invoke: () => ({ state: 'none' }) },
  });
  assert.deepEqual(await deletion.remove(dir, { id: record.id }), { id: record.id, deleted: true });
  assert.deepEqual(archived, [{ id: sessionId, options: { stopActivity: true } }]);
  await assert.rejects(historyOp(dir, 'load', { id: record.id }));
  await assert.rejects(stageAttemptOp(dir, 'load', { workflowId: record.id, stage: 'analysis' }), { code: 'ATTEMPT_NOT_FOUND' });
  assert.equal(deletion.isDeleting(), false);
});

test('archive failure preserves the workflow and rejects concurrent deletion', async t => {
  const { dir, record } = await fixture(t);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const deletion = createWorkflowDeletion({
    ctx: { get: () => ({ async archiveSession() { entered(); await gate; throw Error('归档失败'); } }) },
    manager: { invoke: () => ({ state: 'none' }) },
  });
  const first = deletion.remove(dir, { id: record.id });
  await started;
  assert.equal(deletion.isDeleting(), true);
  await assert.rejects(deletion.remove(dir, { id: record.id }), /工作流正在删除/);
  release();
  await assert.rejects(first, /工作流记录已保留/);
  assert.equal((await historyOp(dir, 'load', { id: record.id })).id, record.id);
  assert.equal(deletion.isDeleting(), false);
});
