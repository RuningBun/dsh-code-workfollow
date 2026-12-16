import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply, endpoint } from '../index.js';
import { initializeDynamicProject, inspectDynamicProject, saveDynamicStageDefaults } from '../src/host/project-store.js';
import { historyOp } from '../src/host/history-store.js';
import { effectiveStageSettings, withStageOverrides, stageDefaultsFor } from '../src/shared/stage-settings.js';

const defaults = {
  'dev-plan': { model: 'provider:plan', artifactDir: 'AIPlan' },
  'dev-implementation': { model: 'provider:impl', artifactDir: 'AIWork' },
  'dev-acceptance': { model: 'provider:accept', artifactDir: null },
  'dev-commit': { model: 'local:template', artifactDir: null },
};

test('stage settings resolve workflow override -> project default -> built-in local mode', () => {
  const blank = { status: 'ready', document: null, sessionId: null };
  const inherited = effectiveStageSettings(blank, 'dev-plan', defaults);
  assert.equal(inherited.model, 'provider:plan');
  assert.equal(inherited.artifactDir, 'AIPlan');
  assert.equal(inherited.modelInherited, true);
  assert.equal(inherited.artifactDirInherited, true);

  assert.deepEqual(effectiveStageSettings(blank, 'dev-acceptance', defaults), {
    model: 'provider:accept', artifactDir: null, modelInherited: true, artifactDirInherited: true,
    defaultModel: 'provider:accept', defaultArtifactDir: null,
  });
  assert.deepEqual(stageDefaultsFor(undefined, 'dev-plan'), { model: 'local:template', artifactDir: null });
  assert.equal(effectiveStageSettings(blank, 'dev-commit', defaults).model, 'local:template');

  // Saving the default value itself does not create an override; the stage keeps following defaults.
  assert.deepEqual(withStageOverrides(blank, 'dev-plan', { model: 'provider:plan', artifactDir: 'AIPlan' }, defaults), blank);
  // Explicit local mode and explicit "do not archive" stay as overrides when they differ from defaults.
  const optedOut = withStageOverrides(blank, 'dev-plan', { model: 'local:template', artifactDir: null }, defaults);
  assert.deepEqual(optedOut, { ...blank, model: 'local:template', artifactDir: null });
  const effective = effectiveStageSettings(optedOut, 'dev-plan', defaults);
  assert.equal(effective.model, 'local:template');
  assert.equal(effective.artifactDir, null);
  assert.equal(effective.modelInherited, false);
  assert.equal(effective.artifactDirInherited, false);

  // Only fields that differ from defaults are stored; returning to a default clears the override.
  const partial = withStageOverrides(blank, 'dev-implementation', { model: 'provider:plan', artifactDir: 'AIWork' }, defaults);
  assert.deepEqual(partial, { ...blank, model: 'provider:plan' });
  assert.deepEqual(withStageOverrides(partial, 'dev-implementation', { model: 'provider:impl', artifactDir: 'AIWork' }, defaults), blank);
});

async function project(t) {
  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'stage-defaults-'));
  t.after(async () => { assert.equal(path.dirname(dir), base); await fs.rm(dir, { recursive: true, force: true }); });
  await initializeDynamicProject(dir);
  return dir;
}
const marker = dir => path.join(dir, '.dsh', 'work-follow', 'workfollow.json');

test('project config stores validated stage defaults and removes built-in values', async t => {
  const dir = await project(t);
  assert.deepEqual((await inspectDynamicProject(dir)).stageDefaults, {});
  let snapshot = await saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: { model: 'provider:plan', artifactDir: 'AIPlan' } });
  assert.deepEqual(snapshot.stageDefaults, { 'dev-plan': { model: 'provider:plan', artifactDir: 'AIPlan' } });
  snapshot = await saveDynamicStageDefaults(dir, { stageId: 'dev-commit', settings: { model: 'provider:commit', artifactDir: null } });
  assert.deepEqual(JSON.parse(await fs.readFile(marker(dir), 'utf8')), {
    version: 3,
    stageDefaults: { 'dev-plan': { model: 'provider:plan', artifactDir: 'AIPlan' }, 'dev-commit': { model: 'provider:commit' } },
  });
  assert.deepEqual((await inspectDynamicProject(dir)).stageDefaults, {
    'dev-plan': { model: 'provider:plan', artifactDir: 'AIPlan' }, 'dev-commit': { model: 'provider:commit' },
  });

  // Built-in local mode / no archive are represented by absence, not stored noise.
  snapshot = await saveDynamicStageDefaults(dir, { stageId: 'dev-commit', settings: { model: 'local:template', artifactDir: null } });
  assert.deepEqual(snapshot.stageDefaults, { 'dev-plan': { model: 'provider:plan', artifactDir: 'AIPlan' } });
  const before = await fs.readFile(marker(dir), 'utf8');
  for (const bad of [
    { stageId: '../dev-plan', settings: {} },
    { stageId: 'dev-plan', settings: { model: 'missing-provider' } },
    { stageId: 'dev-plan', settings: { model: 'has space:model' } },
    { stageId: 'dev-plan', settings: { artifactDir: '../outside' } },
    { stageId: 'dev-plan', settings: { rules: 'forged' } },
  ]) await assert.rejects(saveDynamicStageDefaults(dir, bad));
  assert.equal(await fs.readFile(marker(dir), 'utf8'), before);
  assert.deepEqual((await fs.readdir(path.dirname(marker(dir)))).filter(name => name.includes('.tmp') || name.includes('.workflows.lock')), []);
  snapshot = await saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: {} });
  assert.deepEqual(snapshot.stageDefaults, {});
  assert.deepEqual(JSON.parse(await fs.readFile(marker(dir), 'utf8')), { version: 3 });

  // Old markers and malformed project files are rejected without being overwritten.
  await fs.writeFile(marker(dir), '{"version":2,"stages":{}}');
  await assert.rejects(inspectDynamicProject(dir), /旧版或不支持/);
  await assert.rejects(saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: { model: 'provider:x' } }), /旧版或不支持/);
  assert.equal(await fs.readFile(marker(dir), 'utf8'), '{"version":2,"stages":{}}');
  await fs.writeFile(marker(dir), '{broken');
  await assert.rejects(saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: {} }), /JSON/);
  assert.equal(await fs.readFile(marker(dir), 'utf8'), '{broken');
});

function installHost(dir) {
  let route;
  const calls = { created: [], injected: [], selected: [] }, agents = new Map();
  const sessionController = {
    async create(x) {
      calls.created.push(x.sessionId);
      agents.set(x.sessionId, {
        model: { async select(selection) { calls.selected.push([x.sessionId, selection.provider, selection.model]); } },
        async inject(message) { calls.injected.push(message.content.map(block => block.text).join('\n')); },
      });
      return { sessionId: x.sessionId };
    },
    async state(x) { return { sessionId: x.sessionId, cursor: 5, active: false, running: false, pendingInput: [], queue: [] }; },
  };
  const values = { sessionController, agents: { get: id => agents.get(id) }, workspaceRegistry: { list: () => [{ id: 'workspace-1', path: dir, attachSession: async () => {} }] } };
  apply({ llm: null, effect: fn => fn(), get: name => values[name], connection: { fetch: { register: value => { route = value; } } } });
  async function invoke(op, input) {
    const request = new Request('http://localhost' + route.path, { method: 'POST', body: JSON.stringify({ type: 'client-request', method: endpoint, rpcId: 't', payload: { op, dir, input } }) });
    return (await (await route.fetch(request)).json()).result;
  }
  return { invoke, calls };
}

test('new workflows inherit project defaults by stage definition, including custom flows', async t => {
  const dir = await project(t);
  const { invoke } = installHost(dir);
  for (const [stageId, settings] of Object.entries(defaults)) {
    assert.equal((await invoke('project/stage-default-save', { stageId, settings })).ok, true);
  }
  const projectSnapshot = await invoke('project/inspect-configured', {});
  assert.equal(projectSnapshot.ok, true);
  assert.deepEqual(projectSnapshot.value.stageDefaults, {
    'dev-plan': defaults['dev-plan'], 'dev-implementation': defaults['dev-implementation'], 'dev-acceptance': { model: 'provider:accept' },
  });
  assert.deepEqual(JSON.parse(await fs.readFile(marker(dir), 'utf8')).stageDefaults['dev-acceptance'], { model: 'provider:accept' });
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(marker(dir), 'utf8')).stageDefaults, 'dev-commit'), false);

  const created = await invoke('history/create-configured', { name: '继承默认', flowId: 'development' });
  assert.equal(created.ok, true);
  const state = created.value.state;
  assert.deepEqual(Object.values(state.entries).map(entry => Object.keys(entry).sort()), Array(4).fill(['document', 'sessionId', 'status']));
  for (const stage of state.flow.stages) {
    const effective = effectiveStageSettings(state.entries[stage.instanceId], stage.stageId, projectSnapshot.value.stageDefaults);
    assert.equal(effective.model, defaults[stage.stageId].model);
    assert.equal(effective.artifactDir, defaults[stage.stageId].artifactDir);
    assert.equal(effective.modelInherited, true);
    assert.equal(effective.artifactDirInherited, true);
  }
  const custom = await invoke('history/create-configured', { name: '自定义默认', flowId: 'custom', stageIds: ['dev-commit', 'dev-plan'] });
  assert.equal(custom.ok, true);
  assert.deepEqual(custom.value.state.flow.stages.map(stage => stage.stageId), ['dev-commit', 'dev-plan']);
  assert.deepEqual(custom.value.state.entries['dev-commit'], { status: 'ready', document: null, sessionId: null });
  assert.equal(effectiveStageSettings(custom.value.state.entries['dev-commit'], 'dev-commit', projectSnapshot.value.stageDefaults).model, 'local:template');
  assert.equal(effectiveStageSettings(custom.value.state.entries['dev-plan'], 'dev-plan', projectSnapshot.value.stageDefaults).artifactDir, 'AIPlan');
});

test('workflow overrides survive project default changes; inherited stages follow new defaults', async t => {
  const dir = await project(t);
  const { invoke } = installHost(dir);
  for (const [stageId, settings] of Object.entries(defaults)) await invoke('project/stage-default-save', { stageId, settings });
  let snapshot = (await invoke('project/inspect-configured', {})).value;
  const created = (await invoke('history/create-configured', { name: '覆盖与回退', flowId: 'development' })).value;
  let state = structuredClone(created.state);
  const plan = state.flow.stages.find(stage => stage.stageId === 'dev-plan');
  state.entries[plan.instanceId] = withStageOverrides(state.entries[plan.instanceId], plan.stageId, { model: 'provider:explicit', artifactDir: 'plans/custom' }, snapshot.stageDefaults);
  let saved = await invoke('history/save', { id: created.id, revision: created.revision, state });
  assert.equal(saved.ok, true);
  assert.equal(saved.value.state.entries[plan.instanceId].model, 'provider:explicit');
  assert.equal(saved.value.state.entries[plan.instanceId].artifactDir, 'plans/custom');
  const inheritedId = state.flow.stages.find(stage => stage.stageId === 'dev-implementation').instanceId;
  assert.equal(Object.hasOwn(saved.value.state.entries[inheritedId], 'model'), false);

  assert.equal((await invoke('project/stage-default-save', { stageId: 'dev-plan', settings: { model: 'provider:plan-v2', artifactDir: 'plans/v2' } })).ok, true);
  assert.equal((await invoke('project/stage-default-save', { stageId: 'dev-implementation', settings: { model: 'provider:impl-v2', artifactDir: 'impl/v2' } })).ok, true);
  snapshot = (await invoke('project/inspect-configured', {})).value;
  const loaded = (await invoke('history/load', { id: created.id })).value;
  assert.equal(effectiveStageSettings(loaded.state.entries[plan.instanceId], 'dev-plan', snapshot.stageDefaults).model, 'provider:explicit');
  assert.equal(effectiveStageSettings(loaded.state.entries[plan.instanceId], 'dev-plan', snapshot.stageDefaults).artifactDir, 'plans/custom');
  assert.equal(effectiveStageSettings(loaded.state.entries[inheritedId], 'dev-implementation', snapshot.stageDefaults).model, 'provider:impl-v2');
  assert.equal(effectiveStageSettings(loaded.state.entries[inheritedId], 'dev-implementation', snapshot.stageDefaults).artifactDir, 'impl/v2');

  // Explicitly choosing local mode or no archive stores opt-outs that do not follow later default changes.
  state = structuredClone(loaded.state);
  state.entries[plan.instanceId] = withStageOverrides(state.entries[plan.instanceId], 'dev-plan', { model: 'local:template', artifactDir: null }, snapshot.stageDefaults);
  saved = await invoke('history/save', { id: created.id, revision: loaded.revision, state });
  assert.equal(saved.ok, true);
  assert.equal(saved.value.state.entries[plan.instanceId].model, 'local:template');
  assert.equal(saved.value.state.entries[plan.instanceId].artifactDir, null);
  assert.equal((await invoke('project/stage-default-save', { stageId: 'dev-plan', settings: { model: 'provider:plan-v3', artifactDir: 'plans/v3' } })).ok, true);
  const final = await historyOp(dir, 'load', { id: created.id });
  const effective = effectiveStageSettings(final.state.entries[plan.instanceId], 'dev-plan', (await inspectDynamicProject(dir)).stageDefaults);
  assert.equal(effective.model, 'local:template');
  assert.equal(effective.artifactDir, null);
});

test('session prepare, model checks, and plan archiving use effective defaults and overrides', async t => {
  const dir = await project(t);
  await saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: { model: 'apiproxy:plan-default', artifactDir: 'AIPlan' } });
  const { invoke, calls } = installHost(dir);
  let snapshot = (await invoke('project/inspect-configured', {})).value;
  const created = (await invoke('history/create-configured', { name: '默认模型', flowId: 'development' })).value;
  const plan = created.state.flow.stages.find(stage => stage.stageId === 'dev-plan');

  const prepared = await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId });
  assert.equal(prepared.ok, true);
  assert.deepEqual(calls.selected[0].slice(1), ['apiproxy', 'plan-default']);
  assert.match(calls.injected[0], /AIPlan/);
  assert.equal(calls.created.length, 1);

  // Changing the project default applies to an unoverridden stage on the next session operation.
  await saveDynamicStageDefaults(dir, { stageId: 'dev-plan', settings: { model: 'apiproxy:plan-next', artifactDir: 'plans/next' } });
  assert.equal((await invoke('session/model', { workflowId: created.id, stage: plan.instanceId, provider: 'apiproxy', model: 'plan-next' })).ok, true);
  assert.equal((await invoke('session/model', { workflowId: created.id, stage: plan.instanceId, provider: 'apiproxy', model: 'plan-default' })).ok, false);

  // A workflow override wins until it is reset to inherit.
  snapshot = (await invoke('project/inspect-configured', {})).value;
  let record = await historyOp(dir, 'load', { id: created.id });
  let state = structuredClone(record.state);
  state.entries[plan.instanceId] = withStageOverrides(state.entries[plan.instanceId], 'dev-plan', { model: 'apiproxy:explicit', artifactDir: 'AIPlan' }, snapshot.stageDefaults);
  record = await historyOp(dir, 'save', { id: created.id, revision: record.revision, state });
  assert.equal((await invoke('session/model', { workflowId: created.id, stage: plan.instanceId, provider: 'apiproxy', model: 'plan-next' })).ok, false);
  assert.equal((await invoke('session/model', { workflowId: created.id, stage: plan.instanceId, provider: 'apiproxy', model: 'explicit' })).ok, true);
  state = structuredClone(record.state);
  state.entries[plan.instanceId] = withStageOverrides(state.entries[plan.instanceId], 'dev-plan', { model: 'local:template', artifactDir: 'AIPlan' }, snapshot.stageDefaults);
  await historyOp(dir, 'save', { id: created.id, revision: record.revision, state });
  assert.equal((await invoke('session/prepare', { workflowId: created.id, stage: plan.instanceId })).ok, false);

  // Plan archiving resolves the effective artifactDir at write time.
  const inherited = (await invoke('history/create-configured', { name: '默认归档', flowId: 'development' })).value;
  const imported = await invoke('plan/import', { workflowId: inherited.id, stage: plan.instanceId, revision: inherited.revision, text: '# 默认归档方案\n\n## 内容\n正文' });
  assert.equal(imported.ok, true);
  assert.equal(path.dirname(imported.value.state.entries[plan.instanceId].document.path), path.join(dir, 'plans', 'next'));

  const overridden = (await invoke('history/create-configured', { name: '关闭归档', flowId: 'development' })).value;
  const currentDefaults = (await inspectDynamicProject(dir)).stageDefaults;
  const nextState = structuredClone(overridden.state);
  nextState.entries[plan.instanceId] = withStageOverrides(nextState.entries[plan.instanceId], 'dev-plan', { model: currentDefaults['dev-plan'].model, artifactDir: null }, currentDefaults);
  assert.deepEqual(nextState.entries[plan.instanceId].artifactDir, null);
  const saved = await historyOp(dir, 'save', { id: overridden.id, revision: overridden.revision, state: nextState });
  assert.equal(Object.hasOwn(saved.state.entries[plan.instanceId], 'model'), false);
  const dry = await invoke('plan/import', { workflowId: overridden.id, stage: plan.instanceId, revision: saved.revision, text: '# 仅记录方案\n\n## 内容\n正文' });
  assert.equal(dry.ok, true);
  assert.equal(dry.value.state.entries[plan.instanceId].document.path, null);
});
