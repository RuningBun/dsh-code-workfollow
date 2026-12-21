import { readFileSync } from 'node:fs';
import { projectOp, initializeDynamicProject, inspectDynamicProject, saveDynamicStageDefaults } from './src/host/project-store.js';
import { executeProject } from './src/host/bridge.js';
import { createTaskManager } from './src/host/task-manager.js';
import { historyOp } from './src/host/history-store.js';
import { stageAttemptOp } from './src/host/stage-attempt-store.js';
import { createStageSessionController } from './src/host/stage-session-controller.js';
import { listWorkflowConfigs, listWorkflowStages } from './src/host/workflow-config.js';
import { syncArchivedPlanDocuments } from './src/host/plan-document-sync.js';
import { createWorkflowOperations } from './src/host/workflow-operations.js';
import { createSessionOperations } from './src/host/session-operations.js';
import { createWorkflowDeletion } from './src/host/workflow-deletion.js';
import { listRemoteBranches } from './src/host/remote-branches.js';

const sessionOverlay = '\n\n【真实 DSH 会话执行模式】以下会话约束优先于文档模式中“仅生成文档”的限制。\n'
  + readFileSync(new URL('./docs/stages/session-execution.md', import.meta.url), 'utf8');

export const inject = ['connection', 'llm'];
export const endpoint = 'localDevWorkbench/project';

export function apply(ctx) {
  const manager = createTaskManager(projectOp, ctx.llm);
  const deletion = createWorkflowDeletion({ ctx, manager });
  ctx.effect(() => () => manager.dispose());

  function sessionController() {
    const sc = ctx.get('sessionController');
    const agents = ctx.get('agents');
    if (!sc || !agents) throw Error('当前 DSH 未提供会话服务，无法启动独立会话。');
    return createStageSessionController({
      sessionController: sc,
      agents,
      attemptOp: stageAttemptOp,
      defaultModel: ctx.get('agentDefaultModel'),
      workspaceRegistry: ctx.get('workspaceRegistry'),
      workspaceChanges: ctx.get('workspaceChanges'),
    });
  }

  const workflows = createWorkflowOperations({ sessionController, isDeleting: deletion.isDeleting });
  const sessions = createSessionOperations({
    sessionController,
    sessionOverlay,
    effectiveSettings: workflows.effectiveSettings,
    captureResult: workflows.captureResult,
    isDeleting: deletion.isDeleting,
  });

  async function dispatch(op, dir, input) {
    if (op === 'run') throw Error('阶段任务必须通过可停止的任务入口启动。');
    if (op === 'history/create') throw Error('请使用服务端流程配置创建工作流。');
    if (op === 'start' && deletion.isDeleting()) throw Error('工作流正在删除，请稍后重试。');
    if (op?.startsWith('session/')) return sessions.sessionOp(op, dir, input);
    if (['start', 'active', 'status', 'cancel'].includes(op)) return manager.invoke(op, dir, input);

    switch (op) {
      case 'git/remote-branches': await historyOp(dir, 'load', { id: input.workflowId }); return listRemoteBranches(dir);
      case 'history/delete': return deletion.remove(dir, input);
      case 'artifact': return projectOp(dir, 'artifact', input);
      case 'project/inspect-configured': return inspectDynamicProject(dir);
      case 'project/initialize-configured': return initializeDynamicProject(dir);
      case 'project/stage-default-save': return saveDynamicStageDefaults(dir, input);
      case 'artifact/create-configured': return workflows.createConfiguredArtifact(dir, input);
      case 'implementation/save-changes': return workflows.saveImplementationChanges(dir, input);
      case 'plan/inspect': return workflows.inspectProjectPlan(dir, input);
      case 'plan/select': return workflows.selectProjectPlan(dir, input);
      case 'plan/import': return workflows.importProjectPlan(dir, input);
      case 'flow/list': return listWorkflowConfigs();
      case 'stage/list': return listWorkflowStages();
      case 'history/create-configured': return workflows.createConfiguredWorkflow(dir, input);
      case 'history/save': return workflows.saveWorkflow(dir, input);
      case 'history/load': return syncArchivedPlanDocuments(dir, await historyOp(dir, 'load', input));
      default:
        if (op?.startsWith('history/')) return historyOp(dir, op.slice(8), input);
        return executeProject(projectOp, ctx.llm, dir, op, input);
    }
  }

  // Connection dispatches exact routes for authenticated owner peers only, before gateway fallback.
  ctx.connection.fetch.register({
    path: '/api/' + endpoint,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      let rpcId = 'invalid-request';
      let result;
      try {
        const message = JSON.parse(await request.text());
        if (message.type !== 'client-request' || message.method !== endpoint || typeof message.rpcId !== 'string' || !message.payload) {
          throw Error('无效工作台请求。');
        }
        rpcId = message.rpcId;
        const { op, dir, input } = message.payload;
        result = { ok: true, value: await dispatch(op, dir, input) };
      } catch (error) {
        result = { ok: false, error: { code: 'dev-workbench/failed', message: error.message || '项目操作失败。', details: {} } };
      }
      return Response.json({ type: 'server-response', rpcId, result }, { headers: { 'Cache-Control': 'no-store' } });
    },
  });
}
