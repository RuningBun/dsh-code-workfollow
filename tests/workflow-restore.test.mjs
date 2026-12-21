import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('project restoration loads the last workflow with safe fallback and cancellation checks', async () => {
  const source = await readFile(new URL('../src/client/project.part.js', import.meta.url), 'utf8');
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  for (const text of [source, client]) {
    assert.match(text, /localStorage\.getItem\(lastWorkflowKey\(snapshot\.dir\)\)/);
    assert.match(text, /projectAPI\(ctx,'history\/load',snapshot\.dir,\{id\}\)/);
    assert.match(text, /record\.id!==id\|\|record\.version!==2/);
    assert.match(text, /项目已恢复，但无法打开上次工作流，请从列表选择/);
    assert.match(text, /if\(restoreGeneration\.current!==generation\)return/);
    assert.match(text, /setWorkflow\(record\)/);
  }
});
