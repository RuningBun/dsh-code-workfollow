import { historyOp } from './history-store.js';
import { stageAttemptOp } from './stage-attempt-store.js';

/** Serialize destructive workflow deletion and archive bound sessions first. */
export function createWorkflowDeletion({ ctx, manager }) {
  let deleting = false;

  async function archiveSessions(ids) {
    if (!ids.length) return [];
    const registry = ctx.get('workspaceRegistry');
    if (!registry || typeof registry.archiveSession !== 'function') {
      return ids.map(id => ({ id, message: '当前 DSH 未提供会话删除能力。' }));
    }
    const failed = [];
    for (const id of ids) {
      try { await registry.archiveSession(id, { stopActivity: true }); }
      catch (error) { failed.push({ id, message: error.message || '归档失败' }); }
    }
    return failed;
  }

  async function remove(dir, input) {
    if (deleting) throw Error('工作流正在删除，请稍后重试。');
    deleting = true;
    try {
      if (manager.invoke('active', dir).state !== 'none') throw Error('项目有运行中的任务，请等待任务结束后再删除。');
      const record = await historyOp(dir, 'load', { id: input.id });
      const stages = record.version === 2 ? record.state.flow.stages.map(stage => stage.instanceId) : [0, 1, 2, 3];
      const bound = [];
      for (const stage of stages) {
        let attempt = null;
        try { attempt = await stageAttemptOp(dir, 'load', { workflowId: input.id, stage }); }
        catch (error) { if (error?.code !== 'ATTEMPT_NOT_FOUND') throw error; }
        if (attempt?.quick && ['reserved', 'sent'].includes(attempt.quick.state)) throw Error('存在未确认的快捷请求，请先核对后再删除工作流。');
        if (attempt?.sessionId) bound.push(attempt.sessionId);
      }
      const failed = await archiveSessions(bound);
      if (failed.length) throw Error('部分会话归档失败，工作流记录已保留，请核对后重试：' + failed.map(item => item.id + '（' + item.message + '）').join('；'));
      const result = await historyOp(dir, 'delete', { ...input, expectedRevision: record.revision });
      const cleanup = [];
      for (const stage of stages) {
        try { await stageAttemptOp(dir, 'delete', { workflowId: input.id, stage }); }
        catch (error) { if (error?.code !== 'ATTEMPT_NOT_FOUND') cleanup.push({ stage, message: error.message || '清理失败' }); }
      }
      if (cleanup.length) result.attemptCleanupFailed = cleanup;
      return result;
    } finally {
      deleting = false;
    }
  }

  return { remove, isDeleting: () => deleting };
}
