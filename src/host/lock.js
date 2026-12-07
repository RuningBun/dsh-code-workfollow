import * as fs from 'node:fs/promises';

// Tunable defaults; tests lower timeoutMs to avoid waiting out a held lock.
export const LOCK_DEFAULTS = { timeoutMs: 8000, intervalMs: 40 };

// Directory lock shared by workflow history and stage-attempt stores. Auto-save,
// session prepare and artifact capture all contend for it, so acquisition waits
// briefly for transient contention instead of failing immediately.
export async function acquireLock(lock, { timeoutMs = LOCK_DEFAULTS.timeoutMs, intervalMs = LOCK_DEFAULTS.intervalMs } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { await fs.mkdir(lock, { mode: 0o700 }); return; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (Date.now() >= deadline) {
        const err = new Error('Workflow lock held; inspect it manually');
        err.code = 'WORKFLOW_LOCK_TIMEOUT';
        throw err;
      }
      await new Promise(r => setTimeout(r, intervalMs));
    }
  }
}

// Release the lock; never throw from cleanup (a failed release must not mask the
// operation's own result). The lock directory is one we created and keep empty.
export async function releaseLock(lock) {
  try { await fs.rmdir(lock); } catch { /* already gone or unsafe; leave for inspection */ }
}
