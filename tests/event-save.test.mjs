import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';

const source = await fs.readFile(new URL('../src/client/dynamic-workflow.part.js', import.meta.url), 'utf8');
const client = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8');

test('typing no longer triggers a debounced auto-save timer', () => {
  assert.equal(source.includes('自动保存配置和需求；版本冲突保留草稿并停止自动重试。'), false);
  assert.equal(source.includes('},600);return()=>clearTimeout(timer)},[state,revision,active?.instanceId'), false);
  assert.equal(source.includes(',600);return()=>clearTimeout(timer)'), false);
  assert.match(source, /function switchStage\(id\)\{/);
  const switchBody = source.slice(source.indexOf(' function switchStage(id){'), source.indexOf(' // Closing or navigating away'));
  assert.equal(switchBody.includes('await persist('), false, 'stage switch must not wait for persistence');
  assert.equal(switchBody.includes('void enqueueSave(next)'), true);
  assert.match(switchBody, /JSON\.stringify\(updated\)===JSON\.stringify\(baseEntry\)[\s\S]*return/);
  assert.match(switchBody, /applyLocalState\(next\);\s*void enqueueSave\(next\);/);
});

test('closing or navigating flushes all edited stages and skips unchanged entries', () => {
  assert.match(source, /const check=async\(\)=>\{await flushAllStages\(\)\}/);
  assert.match(source, /const leave=async\(\)=>\{try\{await check\(\);onCloseWorkflow\(\)\}catch\(e\)\{setError\(e\.message\)\}\}/);
  const flushBody = source.slice(source.indexOf(' async function flushAllStages(){'), source.indexOf(' // 保存输入以便切换阶段'));
  assert.match(flushBody, /async function flushAllStages\(\)/);
  assert.match(flushBody, /stateRef\.current\.flow\.stages\.filter\(stage=>JSON\.stringify\(stateRef\.current\.entries\[stage\.instanceId\]\)!==JSON\.stringify\(savedStateRef\.current\.entries\[stage\.instanceId\]\)\)/);
  assert.match(flushBody, /if\(unsaved\.length\)[\s\S]*enqueueSave\(stateRef\.current\)/);
  assert.match(source, /function sameEntries\(a,b\)\{return !!a&&!!b&&JSON\.stringify\(a\.entries\)===JSON\.stringify\(b\.entries\)\}/);
  assert.match(source, /if\(sameEntries\(snapshot,savedStateRef\.current\)\)\{for\(const waiter of waiters\)waiter\.resolve\(true\);continue\}/);
});

test('background saves are serialized and do not set the foreground busy block flag', () => {
  const queue = source.slice(source.indexOf(' function pumpSaves(){'), source.indexOf(' function enqueueSave(nextState){'));
  assert.match(queue, /if\(saveLoopRef\.current\)return saveLoopRef\.current;/);
  assert.match(queue, /const result=await projectAPI\(ctx,'history\/save',project\.dir,\{id:workflow\.id,revision:before,state:snapshot\}\)/);
  assert.equal(queue.includes('setBusy(true)'), false);
  assert.match(queue, /setBackgroundSaving\(true\)/);
  assert.match(queue, /setBackgroundSaving\(false\)/);
});

test('execution checks tolerate local-only stage navigation and adopt a newer server revision', () => {
  const helper = source.slice(source.indexOf(' async function verifiedActionTarget(message){'), source.indexOf(' // 执行阶段操作前刷新前置上下文'));
  assert.match(helper, /if\(current\.revision!==revisionRef\.current\)/);
  assert.match(helper, /adoptServerRecord\(current\)/);
  assert.equal(helper.includes('current.state.currentStageId!==active.instanceId'), false);
  assert.equal(source.includes('current.state.currentStageId!==active.instanceId'), false);
  assert.match(source, /await verifiedActionTarget\('工作流或会话已变化，未发送执行指令。'\)/);
  assert.match(source, /await verifiedActionTarget\('工作流或会话已变化，未发送推送指令。'\)/);
  assert.equal(client.includes('current.state.currentStageId!==active.instanceId'), false);
});
