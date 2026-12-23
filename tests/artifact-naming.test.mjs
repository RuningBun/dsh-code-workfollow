import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initializeDynamicProject, createDynamicArtifact, extractMarkdownTitle } from '../src/host/project-store.js';

async function project(t) {
  const base = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(base, 'artifact-naming-'));
  t.after(async () => { assert.equal(path.dirname(dir), base); await fs.rm(dir, { recursive: true, force: true }); });
  await initializeDynamicProject(dir);
  return dir;
}

test('extractMarkdownTitle takes the first real level-one heading and cleans inline markdown', () => {
  assert.equal(extractMarkdownTitle('# 范围伤害逐段选择目标方案\n\n## 目标'), '范围伤害逐段选择目标方案');
  assert.equal(extractMarkdownTitle('# **属性页面** `优化` [方案](https://example.invalid) #'), '属性页面 优化 方案');
  assert.equal(extractMarkdownTitle('前言\n```md\n# 代码示例里的假标题\n```\n# 真正的标题\n'), '真正的标题');
  assert.equal(extractMarkdownTitle('## 只有二级标题\n正文'), '');
  assert.equal(extractMarkdownTitle('没有标题'), '');
  assert.equal(extractMarkdownTitle('# 方案标题.md\n正文'), '方案标题.md');
});

test('stage markdown files are named from the current heading without dates, workflow prefixes or UUIDs', async t => {
  const dir = await project(t);
  const first = await createDynamicArtifact(dir, 'AIPlan', '范围索敌 · 方案分析', '# 范围伤害逐段选择目标方案\n\n## 目标\n第一版');
  assert.equal(path.dirname(first.path), path.join(dir, 'AIPlan'));
  assert.equal(path.basename(first.path), '范围伤害逐段选择目标方案.md');
  assert.equal(await fs.readFile(first.path, 'utf8'), '# 范围伤害逐段选择目标方案\n\n## 目标\n第一版');
  assert.doesNotMatch(path.basename(first.path), /20\d\d-\d\d-\d\d|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
  assert.equal(path.basename(first.path).includes('范围索敌'), false, 'workflow name is not added as an extra description');

  // Reusing a title never overwrites the original file; collision uses only a minimal numeric suffix.
  const second = await createDynamicArtifact(dir, 'AIPlan', '另一个工作流 · 方案分析', '# 范围伤害逐段选择目标方案\n\n## 目标\n第二版');
  assert.equal(path.basename(second.path), '范围伤害逐段选择目标方案-2.md');
  assert.equal(await fs.readFile(first.path, 'utf8'), '# 范围伤害逐段选择目标方案\n\n## 目标\n第一版');
  assert.equal(await fs.readFile(second.path, 'utf8'), '# 范围伤害逐段选择目标方案\n\n## 目标\n第二版');
});

test('title naming sanitizes unsafe characters, strips a duplicate extension and falls back safely', async t => {
  const dir = await project(t);
  const sanitized = await createDynamicArtifact(dir, 'AIPlan', '工作流 · 方案分析', '# 带/斜杠与:冒号*星号? <标签>\n\n## 目标\n正文');
  assert.equal(path.basename(sanitized.path), '带 斜杠与 冒号星号.md');
  const mdTitle = await createDynamicArtifact(dir, 'AIPlan', '回退标题', '# 已经带扩展名的方案.md\n\n## 目标\n正文');
  assert.equal(path.basename(mdTitle.path), '已经带扩展名的方案.md');
  const reserved = await createDynamicArtifact(dir, 'AIPlan', '回退标题', '# CON\n\n## 目标\n正文');
  assert.equal(path.basename(reserved.path), '工作台产物.md');
  const fallback = await createDynamicArtifact(dir, 'AIWork', '范围索敌 · 代码实现', '## 实施结果\n\n没有一级标题的正文');
  assert.equal(path.basename(fallback.path), '范围索敌 · 代码实现.md');
  const disabled = await createDynamicArtifact(dir, null, '不归档', '# 任意标题\n\n正文');
  assert.equal(disabled.path, null);
});

test('artifact creation rejects linked directories and preserves existing files', async t => {
  const dir = await project(t), outside = await project(t);
  const existing = path.join(dir, 'keep.md');
  await fs.writeFile(existing, 'unchanged');
  await fs.symlink(outside, path.join(dir, 'linked'), 'junction');
  await assert.rejects(createDynamicArtifact(dir, 'linked/output', '标题', '# 标题'), /链接|普通目录/);
  await assert.rejects(createDynamicArtifact(dir, '../outside', '标题', '# 标题'));
  assert.equal(await fs.readFile(existing, 'utf8'), 'unchanged');
  assert.deepEqual(await fs.readdir(outside), ['.dsh']);
});
