import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readWorkbenchPreview } from '../src/shared/workbench-preview-reader.js';

test('embedded file preview uses session-scoped read and an in-page dialog', async () => {
  const source = await readFile(new URL('../src/client/embedded-session.part.js', import.meta.url), 'utf8');
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  for (const text of [source, client]) {
    assert.match(text, /onClickCapture:e=>/);
    assert.match(text, /fileLink.*fileMention/);
    assert.match(text, /activePanelId!=='local-dev-workbench'/);
    assert.match(text, /readWorkbenchPreview\(.*preview\.sessionId,preview\.path/);
    assert.match(text, /role:'dialog','aria-modal':true/);
    assert.match(text, /request\.current\?\.abort\(\)/);
    assert.doesNotMatch(text, /'上一页'|'下一页'/);
  }
});

test('reads successive pages as continuous text', async () => {
  const offsets = [], snapshots = [];
  const pages = [{offset:1,lines:2,text:'one\ntwo',eof:false,version:'v1'}, {offset:3,lines:1,text:'three',eof:true,version:'v1'}];
  await readWorkbenchPreview(async (_id, _path, range) => { offsets.push(range.offset); return {ok:true,value:pages.shift()}; }, 's', 'file', new AbortController().signal, value => snapshots.push(value));
  assert.deepEqual(offsets, [1, 3]);
  assert.equal(snapshots.at(-1).text, 'one\ntwo\nthree');
  assert.equal(snapshots.at(-1).done, true);
});

test('reports changed files and truncates oversized previews', async () => {
  let n = 0;
  await assert.rejects(readWorkbenchPreview(async () => ({ok:true,value:{offset:++n,lines:1,text:'x',eof:false,version:String(n)}}), 's', 'f', new AbortController().signal, () => {}), /文件已变化/);
  const pages = [];
  await readWorkbenchPreview(async () => ({ok:true,value:{offset:1,lines:1,text:'abcdef',eof:true,version:'v'}}), 's', 'f', new AbortController().signal, p => pages.push(p), 3);
  assert.equal(pages[0].text, 'abc');
  assert.match(pages[0].notice, /文件过大/);
});

test('stops loading when cancelled', async () => {
  const controller = new AbortController(); let calls = 0;
  await readWorkbenchPreview(async () => { calls++; controller.abort(); return {ok:true,value:{offset:1,lines:1,text:'x',eof:false,version:'v'}}; }, 's', 'f', controller.signal, () => assert.fail());
  assert.equal(calls, 1);
});
