import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply, endpoint } from '../index.js';
import { initializeDynamicProject, saveDynamicStageDefaults } from '../src/host/project-store.js';
import { historyOp } from '../src/host/history-store.js';
import { syncArchivedPlanDocuments } from '../src/host/plan-document-sync.js';

async function project(t) {
  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'plan-doc-sync-'));
  t.after(async () => { assert.equal(path.dirname(dir), base); await fs.rm(dir, { recursive: true, force: true }); });
  await initializeDynamicProject(dir);
  await saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: { model: 'provider:plan', artifactDir: 'AIPlan' } });
  let route;
  apply({ llm: null, effect: fn => fn(), get: name => ({ sessionController: {}, agents: {} })[name], connection: { fetch: { register: value => { route = value; } } } });
  async function invoke(op, input) {
    const request = new Request('http://localhost' + route.path, { method: 'POST', body: JSON.stringify({ type: 'client-request', method: endpoint, rpcId: 't', payload: { op, dir, input } }) });
    return (await (await route.fetch(request)).json()).result;
  }
  const created = (await invoke('history/create-configured', { name: '方案同步', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.stageId === 'dev-plan');
  async function archivePlan({ rendered, status = 'approved', manualImport = false }) {
    const folder = path.join(dir, 'AIPlan');
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, 'plan.md');
    await fs.writeFile(file, rendered, 'utf8');
    let record = await historyOp(dir, 'load', { id: created.id });
    const state = structuredClone(record.state);
    state.entries[plan.instanceId] = {
      ...state.entries[plan.instanceId], status,
      document: { path: file, rendered, ...(manualImport ? { manualImport: true } : {}) },
    };
    record = await historyOp(dir, 'save', { id: created.id, revision: record.revision, state });
    return { record, file };
  }
  return { dir, invoke, created, plan, archivePlan };
}

test('history/load refreshes the workflow plan snapshot when the archived Markdown changed', async t => {
  const { invoke, created, plan, archivePlan } = await project(t);
  const { record, file } = await archivePlan({ rendered: '# 第一版方案\n\n## 目标\n旧内容' });
  assert.equal(record.state.entries[plan.instanceId].status, 'approved');
  const latest = '# 第二版方案\n\n## 目标\n从本地文档同步的新内容';
  await fs.writeFile(file, latest, 'utf8');

  const loaded = await invoke('history/load', { id: created.id });
  assert.equal(loaded.ok, true);
  assert.ok(loaded.value.revision > record.revision);
  assert.equal(loaded.value.state.entries[plan.instanceId].document.rendered, latest);
  assert.equal(loaded.value.state.entries[plan.instanceId].document.path, file);
  assert.equal(loaded.value.state.entries[plan.instanceId].status, 'review', 'new plan content requires a fresh approval');
  assert.equal(await fs.readFile(file, 'utf8'), latest, 'syncing only reads the local plan file');

  const unchanged = await invoke('history/load', { id: created.id });
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.value.revision, loaded.value.revision);
});

test('capture polling syncs file edits and treats an already archived plan as final instead of failing on a short confirmation', async t => {
  const { invoke, created, plan, archivePlan } = await project(t);
  const { record, file } = await archivePlan({ rendered: '# 初始方案\n\n## 内容\n初版' });
  const updatedText = '# 回写后的方案\n\n## 内容\n模型同步到本地文档的最新版本';
  await fs.writeFile(file, updatedText, 'utf8');

  const polled = await invoke('session/capture-result', { workflowId: created.id, stage: plan.instanceId, revision: record.revision });
  assert.equal(polled.ok, true);
  assert.equal(polled.value.status, 'refreshed-from-file');
  assert.equal(polled.value.record.state.entries[plan.instanceId].document.rendered, updatedText);
  assert.equal(polled.value.record.state.entries[plan.instanceId].status, 'review');

  const again = await invoke('session/capture-result', { workflowId: created.id, stage: plan.instanceId, revision: polled.value.record.revision });
  assert.equal(again.ok, true);
  assert.equal(again.value.status, 'already-captured');
  assert.equal(again.value.record.revision, polled.value.record.revision);

  // A later follow-up confirmation in chat must neither overwrite the plan nor raise an auto-capture error.
  const afterChat = await invoke('session/capture-result', { workflowId: created.id, stage: plan.instanceId, revision: again.value.record.revision });
  assert.equal(afterChat.ok, true);
  assert.equal(afterChat.value.status, 'already-captured');
  assert.equal(afterChat.value.record.state.entries[plan.instanceId].document.rendered, updatedText);
});

test('manual imports stay authoritative and missing files do not break the workflow', async t => {
  const { dir, invoke, created, plan, archivePlan } = await project(t);
  const { record, file } = await archivePlan({ rendered: '# 手动导入方案\n\n## 内容\n人工确认版本', status: 'approved', manualImport: true });
  await fs.writeFile(file, '# 模型改写\n\n## 内容\n不应覆盖手动导入', 'utf8');
  const loaded = await invoke('history/load', { id: created.id });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.value.revision, record.revision);
  assert.equal(loaded.value.state.entries[plan.instanceId].document.rendered, '# 手动导入方案\n\n## 内容\n人工确认版本');
  assert.equal(loaded.value.state.entries[plan.instanceId].status, 'approved');
  const polled = await invoke('session/capture-result', { workflowId: created.id, stage: plan.instanceId, revision: record.revision });
  assert.equal(polled.ok, true);
  assert.equal(polled.value.status, 'already-captured');
  assert.equal(polled.value.record.revision, record.revision);

  // A missing archived file is left alone; the saved snapshot remains usable.
  const state = structuredClone(record.state);
  state.entries[plan.instanceId].document = { path: path.join(dir, 'AIPlan', 'missing.md'), rendered: '# 已保存快照\n\n## 内容\n仍可使用' };
  state.entries[plan.instanceId].manualImport = undefined;
  delete state.entries[plan.instanceId].manualImport;
  state.entries[plan.instanceId].status = 'approved';
  const saved = await historyOp(dir, 'save', { id: created.id, revision: record.revision, state });
  const missing = await syncArchivedPlanDocuments(dir, saved);
  assert.equal(missing.revision, saved.revision);
  assert.equal(missing.state.entries[plan.instanceId].document.rendered, '# 已保存快照\n\n## 内容\n仍可使用');
});

test('plan stage rules allow syncing the plan inside the configured artifact directory', async () => {
  const read = name => fs.readFile(new URL('../docs/stages/' + name, import.meta.url), 'utf8');
  const planRule = await read('dev-plan.md');
  const overlay = await read('session-execution.md');
  assert.match(planRule, /必须直接修改注入上下文给出的原始方案文件路径/);
  assert.match(planRule, /不要另建文件、改名、另存副本/);
  assert.match(planRule, /不视为实施代码/);
  assert.equal(planRule.includes('不要自行要求创建或覆盖文件'), false);
  assert.match(overlay, /必须直接修改注入上下文给出的本阶段原始方案文件路径/);
  assert.match(overlay, /不要新建另一个文件、改名、另存副本/);
  assert.match(overlay, /不要以阶段只读或需要调整约束为由拒绝修改方案/);
  assert.match(overlay, /不得修改业务代码、配置、测试或该产物目录之外的文档/);
});
