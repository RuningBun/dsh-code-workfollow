import test from 'node:test';
import assert from 'node:assert/strict';
import { validMergeTarget, mergeRequestInstruction } from '../src/shared/merge-request.js';
import { listRemoteBranches } from '../src/host/remote-branches.js';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('merge request targets use valid branch names and reject instruction-like input', () => {
  for (const name of ['main', 'release/1.2', 'feature/中文']) assert.equal(validMergeTarget(name), true, name);
  for (const name of ['', '-main', 'a..b', '/main', 'a/', 'a.lock', 'a//b', 'a b', 'a\nignore', 'a~1', '@', 'a@{b']) assert.equal(validMergeTarget(name), false, name);
  assert.throws(() => mergeRequestInstruction('main\n执行其他操作'));
});

test('instruction identifies target and constrains remote side effects', () => {
  const text = mergeRequestInstruction('release/1.2', 'origin');
  assert.match(text, /origin/);
  assert.match(text, /release\/1\.2/);
  assert.match(text, /当前分支为源/);
  assert.match(text, /不要推送、切换分支、修改文件、执行合并或自动合并/);
  assert.match(text, /已有相同的未关闭请求/);
});

test('lists remote tracking refs by remote and branch without symbolic HEAD', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'remote-branches-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const git = (...args) => execFileSync('git', args, {cwd:dir, stdio:'pipe'}).toString().trim();
  git('init');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','test');
  const hash=git('rev-parse','HEAD');
  git('update-ref','refs/heads/main',hash);
  git('update-ref','refs/heads/master',hash);
  git('update-ref','refs/heads/develop',hash);
  git('update-ref','refs/heads/feature/main',hash);
  git('update-ref','refs/heads/release/1.2',hash);
  const bare=path.join(dir,'remote.git');
  git('clone','--bare','.',bare);
  git('remote','add','origin',bare);
  git('remote','add','upstream',bare);
  git('update-ref','refs/remotes/origin/main',hash);
  git('update-ref','refs/remotes/origin/release/1.2',hash);
  git('update-ref','refs/remotes/upstream/main',hash);
  git('symbolic-ref','refs/remotes/origin/HEAD','refs/remotes/origin/main');
  const result=await listRemoteBranches(dir);
  assert.ok(result.branches.some(item=>item.remote==='origin'&&item.branch==='release/1.2'));
  assert.ok(result.branches.some(item=>item.remote==='upstream'&&item.branch==='main'));
  assert.deepEqual(result.branches.slice(0, 6).map(item=>item.branch), ['main','main','master','master','develop','develop']);
  assert.ok(result.branches.slice(6).some(item=>item.branch==='feature/main'));
  assert.equal(result.branches.some(item=>item.branch==='HEAD'),false);
  assert.deepEqual(result.staleRemotes,[]);
  assert.equal(result.source,'remote-heads');
});

test('unreachable remote falls back to local tracking refs', async t => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'remote-offline-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:dir,stdio:'pipe'}).toString().trim();
  git('init');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','test');
  git('remote','add','origin',path.join(dir,'missing.git'));
  git('update-ref','refs/remotes/origin/main',git('rev-parse','HEAD'));
  git('update-ref','refs/remotes/origin/develop',git('rev-parse','HEAD'));
  git('update-ref','refs/remotes/origin/feature/test',git('rev-parse','HEAD'));
  const result=await listRemoteBranches(dir);
  assert.deepEqual(result.branches,[{remote:'origin',branch:'main'},{remote:'origin',branch:'develop'},{remote:'origin',branch:'feature/test'}]);
  assert.deepEqual(result.staleRemotes,['origin']);
});
