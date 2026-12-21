import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validMergeTarget } from '../shared/merge-request.js';

const exec = promisify(execFile);
const primaryBranches = ['main', 'master', 'develop'];

function branchPriority(branch) {
  const index = primaryBranches.indexOf(branch);
  return index < 0 ? primaryBranches.length : index;
}

// Query remote heads without fetching objects or changing local tracking refs.
export async function listRemoteBranches(dir) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' };
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = 'ssh -oBatchMode=yes -oConnectTimeout=5';
  for (const key of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+)$/i.test(key)) delete env[key];
  const run = async args => (await exec('git', args, { cwd: dir, env, timeout: 10000, maxBuffer: 4 * 1024 * 1024, windowsHide: true })).stdout;
  try {
    const remotes = (await run(['remote'])).split(/\r?\n/).filter(Boolean).sort((a,b)=>b.length-a.length);
    const refs = await run(['for-each-ref', '--format=%(refname)%09%(symref)', 'refs/remotes/']);
    const local = [];
    for (const line of refs.split(/\r?\n/)) {
      const [ref, symbolic] = line.split('\t');
      if (!ref || symbolic) continue;
      const name = ref.slice('refs/remotes/'.length);
      const remote = remotes.find(item => name.startsWith(item + '/'));
      const branch = remote && name.slice(remote.length + 1);
      if (remote && validMergeTarget(branch)) local.push({ remote, branch });
    }
    const results = await Promise.all(remotes.map(async remote => {
      try {
        const output = await run(['ls-remote', '--heads', '--', remote]);
        const branches = output.split(/\r?\n/).flatMap(line => {
          const match = /^[0-9a-fA-F]+\trefs\/heads\/(.+)$/.exec(line);
          return match && validMergeTarget(match[1]) ? [{remote, branch:match[1]}] : [];
        });
        return {remote, branches, stale:false};
      } catch { return {remote, branches:local.filter(item => item.remote === remote), stale:true}; }
    }));
    const branches = results.flatMap(result => result.branches);
    branches.sort((a, b) => branchPriority(a.branch) - branchPriority(b.branch));
    return { branches, staleRemotes: results.filter(result => result.stale).map(result => result.remote), source: 'remote-heads' };
  } catch (error) {
    throw Error(error.code === 'ENOENT' ? '未找到 Git，无法读取远端分支。' : '无法读取远端跟踪分支，请确认项目是 Git 仓库。');
  }
}
