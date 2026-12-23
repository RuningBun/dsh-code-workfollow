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
  const overlay = await readFile(new URL('../docs/stages/session-execution.md', import.meta.url), 'utf8');
  assert.match(overlay, /结合本地代码、配置和调用链重新制定程序实现方案/);
});

test('configured planning rules specify an actionable plan and acceptance structure', async () => {
  const flow = await loadWorkflowRules('development');
  const plan = flow.stages.find(stage => stage.capability === 'plan');
  const structure = text => text.split('## 方案正文结构')[1]?.split('## 输出要求')[0];
  const body = structure(plan.rules);
  assert.ok(body);
  assert.match(body, /位置｜当前行为｜本次处理/);
  assert.match(body, /修改位置[\s\S]*处理逻辑[\s\S]*完成标准/);
  assert.match(body, /编号｜验收场景｜预期结果/);
  assert.match(body, /原有行为回归/);
});
