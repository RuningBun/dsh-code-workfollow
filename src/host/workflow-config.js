import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { resolveWorkflowDefinition } from '../shared/workflow-definitions.js';

const CONFIG_ROOT = fileURLToPath(new URL('../../config/', import.meta.url));
const RULES_ROOT = fileURLToPath(new URL('../../docs/stages/', import.meta.url));
const ID = /^[a-z][a-z0-9-]{0,63}$/;

/** Read a bounded configuration file before parsing untrusted text. */
async function readBounded(file, limit) {
  const before=await fs.lstat(file);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>limit)throw Error('工作台配置文件不是独占普通文件或过大。');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink!==1 || info.size > limit || info.dev!==before.dev || info.ino!==before.ino) throw Error('工作台配置读取时发生变化。');
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = await handle.read(bytes, length, bytes.length - length, length);
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    const after=await handle.stat(),current=await fs.lstat(file);
    if(length>limit||length!==info.size||after.size!==info.size||after.mtimeMs!==info.mtimeMs||after.ctimeMs!==info.ctimeMs||current.isSymbolicLink()||current.nlink!==1||current.dev!==info.dev||current.ino!==info.ino)throw Error('工作台配置读取时发生变化或文件过大。');
    try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(0,length)).replace(/^\uFEFF/, ''); }
    catch { throw Error('工作台配置必须为 UTF-8。'); }
  } finally { await handle.close(); }
}

/** Load a named, validated flow and its stage definitions from the shared bundle. */
export async function loadWorkflowConfig(flowId, root = CONFIG_ROOT) {
  if (typeof flowId !== 'string' || !ID.test(flowId)) throw Error('流程标识无效。');
  const flow = JSON.parse(await readBounded(path.join(root, 'flows', `${flowId}.json`), 64 * 1024));
  if (flow.id !== flowId || !Array.isArray(flow.stages) || flow.stages.length === 0 || flow.stages.length > 100) throw Error('流程配置身份或阶段数量无效。');
  const ids = new Set();
  for (const entry of flow.stages) {
    if (!entry || typeof entry.stageId !== 'string' || !ID.test(entry.stageId)) throw Error('阶段标识无效。');
    ids.add(entry.stageId);
  }
  const definitions = await Promise.all([...ids].map(async id => {
    const stage = JSON.parse(await readBounded(path.join(root, 'stages', `${id}.json`), 16 * 1024));
    if (stage.id !== id) throw Error('阶段配置身份无效。');
    return stage;
  }));
  return resolveWorkflowDefinition(flow, definitions);
}

/** Load a flow and its matching named rule text for an immutable workbench snapshot. */
async function readWorkflowRules(flowId, root, rulesRoot) {
  const flow = await loadWorkflowConfig(flowId, root);
  const stages = await Promise.all(flow.stages.map(async stage => {
    const rules = await readBounded(path.join(rulesRoot, stage.rule), 64 * 1024 + 3);
    if (!rules.trim() || rules.includes('\0')) throw Error('工作台阶段规则无效。');
    return { ...stage, rules };
  }));
  // Hash the ordered definitions and rule text, independent of file timestamps.
  const revision=createHash('sha256').update(JSON.stringify({id:flow.id,name:flow.name,stages})).digest('hex');
  return { ...flow, revision, stages };
}

/** Compare consecutive reads to detect many concurrent edits; this is not an atomic multi-file snapshot. */
export async function loadWorkflowRules(flowId, root = CONFIG_ROOT, rulesRoot = RULES_ROOT) {
  const first=await readWorkflowRules(flowId,root,rulesRoot);
  const second=await readWorkflowRules(flowId,root,rulesRoot);
  if(first.revision!==second.revision)throw Error('流程配置读取期间发生变化，请稍后重试。');
  return second;
}

/** Load the ordered custom selection from server-owned stage definitions and rules. */
export async function loadCustomWorkflowRules(stageIds, root = CONFIG_ROOT, rulesRoot = RULES_ROOT) {
  if (!Array.isArray(stageIds) || !stageIds.length || stageIds.length > 100 || stageIds.some(id => typeof id !== 'string' || !ID.test(id)) || new Set(stageIds).size !== stageIds.length) throw Error('请选择不重复的有效阶段。');
  const read = async () => {
    const definitions = await Promise.all(stageIds.map(async id => JSON.parse(await readBounded(path.join(root, 'stages', `${id}.json`), 16 * 1024))));
    const flow = resolveWorkflowDefinition({id:'custom',name:'自定义工作流',stages:stageIds.map(id=>({id,stageId:id}))}, definitions);
    const stages = await Promise.all(flow.stages.map(async stage => {
      const rules = await readBounded(path.join(rulesRoot, stage.rule), 64 * 1024 + 3);
      if (!rules.trim() || rules.includes('\0')) throw Error('工作台阶段规则无效。');
      return {...stage,rules};
    }));
    return {...flow,revision:createHash('sha256').update(JSON.stringify({id:flow.id,name:flow.name,stages})).digest('hex'),stages};
  };
  const first=await read(),second=await read();
  if(first.revision!==second.revision)throw Error('阶段配置读取期间发生变化，请稍后重试。');
  return second;
}

/** List validated stage choices without exposing rule text to the client. */
export async function listWorkflowStages(root = CONFIG_ROOT, rulesRoot = RULES_ROOT) {
  const names=(await fs.readdir(path.join(root,'stages'))).filter(name=>name.endsWith('.json')).sort();
  if(names.length>1000)throw Error('阶段配置文件过多。');
  const items=[],errors=[];
  for(const name of names){
    const id=name.slice(0,-5);
    try{const flow=await loadCustomWorkflowRules([id],root,rulesRoot);items.push({id,name:flow.stages[0].name})}
    catch(error){errors.push({id,message:error.message||'阶段配置无效。'})}
  }
  return {items,errors};
}

/** List shared flow choices without allowing invalid configuration to overwrite data. */
export async function listWorkflowConfigs(root = CONFIG_ROOT, rulesRoot = RULES_ROOT) {
  const names = (await fs.readdir(path.join(root, 'flows'))).filter(name => /\.json$/i.test(name)).sort();
  if(names.length>1000)throw Error('流程配置文件超过 1000 个，请检查配置目录。');
  const items = [], errors = [];
  for (const name of names) {
    const id = name.slice(0, -5);
    if(!name.endsWith('.json')||!ID.test(id)){errors.push({id,message:'流程文件名无效。'});continue}
    try { const flow = await loadWorkflowRules(id, root, rulesRoot); items.push({ id:flow.id, name:flow.name, stages:flow.stages.map(stage=>({id:stage.id,name:stage.name})) }); }
    catch (error) { errors.push({ id, message:error.message || '流程配置无效。' }); }
  }
  return { items, errors };
}
