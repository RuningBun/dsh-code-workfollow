import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCustomWorkflowRules, listWorkflowStages } from '../src/host/workflow-config.js';
import { createWorkflowState } from '../src/shared/workflow-state.js';

test('custom flow snapshots server-owned rules in chosen order', async () => {
  const choices=await listWorkflowStages();
  assert(choices.items.some(item=>item.id==='dev-plan'));
  const flow=await loadCustomWorkflowRules(['dev-commit','dev-plan']);
  const state=createWorkflowState(flow);
  assert.deepEqual(state.flow.stages.map(stage=>stage.stageId),['dev-commit','dev-plan']);
  assert(state.flow.stages.every(stage=>stage.rules.trim()));
});

test('custom flow rejects empty, duplicate, invalid and missing stages', async () => {
  for(const selection of [[],['dev-plan','dev-plan'],['../dev-plan'],['missing-stage']]) await assert.rejects(loadCustomWorkflowRules(selection));
});
