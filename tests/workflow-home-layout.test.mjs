import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('workflow creation and history render in responsive side-by-side columns', async () => {
  const source = await readFile(new URL('../src/client/history.part.js', import.meta.url), 'utf8');
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  for (const text of [source, client]) {
    assert.match(text, /aria-label':'历史工作流'/);
    assert.match(text, /wb-workflow-home-columns/);
    assert.match(text, /gridTemplateColumns:'minmax\(0,1fr\) minmax\(0,1fr\)'/);
    assert.match(text, /createForm,historyPanel/);
    assert.match(text, /maxHeight:'70vh',overflowY:'auto'/);
    assert.match(text, /history\/load/);
    assert.match(text, /history\/delete/);
  }
});
