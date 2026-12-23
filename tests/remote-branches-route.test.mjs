import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply, endpoint } from '../index.js';

test('remote branch requests reach their own handler, not stage validation', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'workbench-route-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let route;
  apply({ llm: null, effect() {}, connection: { fetch: { register(value) { route = value; } } } });
  const response = await route.fetch(new Request('http://localhost/api/' + endpoint, {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', method: endpoint, rpcId: 'test', payload: { op: 'git/remote-branches', dir, input: { workflowId: 'invalid' } } }),
  }));
  const { result } = await response.json();
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.error.message, /阶段或文档输入无效|不支持的项目操作/);
});

test('unsupported operations report a version mismatch instead of stage validation', async () => {
  let route;
  apply({ llm: null, effect() {}, connection: { fetch: { register(value) { route = value; } } } });
  const response = await route.fetch(new Request('http://localhost/api/' + endpoint, {
    method: 'POST', body: JSON.stringify({ type:'client-request', method:endpoint, rpcId:'test', payload:{op:'unknown/op',dir:'p',input:{}} }),
  }));
  assert.match((await response.json()).result.error.message, /不支持的工作台操作.*版本是否一致/);
});
