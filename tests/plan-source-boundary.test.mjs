import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadWorkflowRules } from '../src/host/workflow-config.js';

test('plan rules distinguish design requirements from unverified implementation suggestions', async () => {
  const flow = await loadWorkflowRules('development');
  const plan = flow.stages.find(stage => stage.capability === 'plan');
  assert.ok(plan);
  assert.match(plan.rules, /代码示例、伪代码或技术章节中，也要保留其业务含义/);
  assert.match(plan.rules, /代码实现说明仅作参考/);
  assert.match(plan.rules, /结合本地项目实际代码、配置、调用链/);
  assert.match(plan.rules, /技术约束.*待确认/);
  const legacy = await readFile(new URL('../docs/stages/stage-1-plan-design.md', import.meta.url), 'utf8');
  assert.match(legacy, /代码实现说明仅作参考/);
  assert.match(legacy, /仅使用模型文档模式或本地代码无法访问时/);
  const overlay = await readFile(new URL('../docs/stages/session-execution.md', import.meta.url), 'utf8');
  assert.match(overlay, /结合本地代码、配置和调用链重新制定程序实现方案/);
});
