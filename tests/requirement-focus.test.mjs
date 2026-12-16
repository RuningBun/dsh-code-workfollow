import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';

// Saving changed stages in the background (on stage switch / close) must not
// disable editable draft fields, otherwise the browser blurs them mid-typing.
test('background saving does not disable the requirement textarea or other draft inputs', async () => {
  const source = await fs.readFile(new URL('../src/client/dynamic-workflow.part.js', import.meta.url), 'utf8');
  const requirement = source.match(/h\('textarea',\{[^}]*'aria-label':'需求内容'[^}]*\}\)/);
  assert.ok(requirement, 'requirement textarea must exist');
  assert.equal(requirement[0].includes('disabled'), false, 'requirement textarea must stay enabled during background saves');
  assert.match(requirement[0], /onChange:e=>setRequirement\(e\.target\.value\)/);

  const artifact = source.match(/h\('input',\{style:field,value:artifactDraft,[^}]*\}\)/);
  assert.ok(artifact);
  assert.equal(artifact[0].includes('disabled:busy'), false);
  assert.match(artifact[0], /disabled:defaultsSaving/);

  assert.ok(source.includes("h('input',{style:field,value:planPath,onChange:e=>{setPlanPath(e.target.value);setPlanPreview(null)},placeholder:'例如 AIPlan/方案.md'})"));

  assert.ok(source.includes("h('select',{style:field,value:modelDraft,disabled:defaultsSaving,onChange:e=>setModelDraft(e.target.value)}"));

  const client = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.ok(client.includes("'aria-label':'需求内容',placeholder:'在此粘贴需求文档，或手动输入需求内容…',style:field,onChange:e=>setRequirement(e.target.value)"));
  assert.equal(client.includes("'aria-label':'需求内容',placeholder:'在此粘贴需求文档，或手动输入需求内容…',style:field,disabled:busy"), false);
});

test('stage information no longer renders a duplicate saved-artifact card', async () => {
  const source = await fs.readFile(new URL('../src/client/dynamic-workflow.part.js', import.meta.url), 'utf8');
  const client = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes("head('阶段产物')"), false);
  assert.equal(source.includes('尚无已保存的阶段结果。'), false);
  assert.equal(source.includes('notices,settings,result,requirementCard,footer'), false);
  assert.equal(client.includes("head('阶段产物')"), false);
  assert.match(client, /notices,settings,requirementCard,footer/);
});

test('stage settings no longer renders the project default configuration editor', async () => {
  const source = await fs.readFile(new URL('../src/client/dynamic-workflow.part.js', import.meta.url), 'utf8');
  const client = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8');
  for (const removed of ['项目默认配置（workfollow.json）', '保存为项目默认', '清除项目默认', '默认产物目录（留空表示不落盘）']) {
    assert.equal(source.includes(removed), false);
    assert.equal(client.includes(removed), false);
  }
  // Inherited/override state and resetting this workflow to project defaults remain available.
  assert.match(source, /恢复使用项目默认模型/);
  assert.match(source, /恢复使用项目默认目录/);
});
