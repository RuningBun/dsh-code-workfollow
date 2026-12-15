// Static packaging checks. Does not emulate DSH or React.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
const text=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
const pkg=JSON.parse(text('package.json'));
assert.equal(pkg.name,'@local/dev-workbench');
for(const lang of ['en','zh']){const {meta}=JSON.parse(text(`locale/${lang}.json`));assert(meta.title && meta.description)}
assert(text(pkg.dsh.bundle.patch).includes(`name: '${pkg.name}'`));
assert(text(pkg.exports['./icon']).includes('viewBox="0 0 36 36"'));
assert(Buffer.byteLength(text(pkg.exports['./icon']))<256*1024);
assert(text(pkg.exports['.']).includes('export function apply(ctx)')); assert(pkg.files.includes('src/host/*.js')&&pkg.files.includes('src/shared/*.js'));
const js=text(pkg.exports['./client']);new Script(js);assert(js.includes(`id:'${pkg.name}'`));
assert(js.includes("name:'main',key:panel"));assert(js.includes("name:'sidebar.panellist',id:panel"));assert(!js.includes('sidebar.footer.action'));assert(js.includes('function EmbeddedStageConversation'));assert(js.includes("name:'workbench.stage.conversation'"));assert(js.includes('function StageConversationPanel'));assert(js.includes('进入本阶段后自动创建会话，在此对话'));assert(js.includes('session/latest'));assert(js.includes('session/changes'));assert(js.includes('async function gotoStage('));assert(js.includes('async function captureStage('));assert(js.includes('session/execute'));assert(js.includes('async function quickExecute('));assert(js.includes('session/send'));assert(js.includes('session/model'));assert(js.includes('async function persistArtifact('));assert(js.includes('async function pushChanges('));assert(js.includes('推送到远程'));assert(js.includes('const requirementCard='));assert(!js.includes('const artifactCard='));assert(js.includes('function ConfirmDialog('));assert(js.includes('function useConfirm('));assert(!js.includes('dsh-client-ui-primitives'));assert(!js.includes('window.confirm'));assert(!js.includes('本阶段完成并进入下一阶段'));assert(!js.includes('我已人工核对本轮验收文档'));assert(js.includes('session/prepare'));assert(js.includes('session/latest'));assert(js.includes('const stageRail='));assert(!js.includes('嵌入原生会话'));assert(!js.includes('打开会话处理'));assert(!js.includes('conversation.session.panel.section'));assert(!js.includes('上传策划文档'));
assert(!js.includes('这次实现的范围是什么？'));assert(!js.includes('旧版问答已取消'));assert(!js.includes('输入需求或导入策划'));
assert(!/(dangerouslySetInnerHTML|child_process|<iframe|\.innerHTML\s*=)/.test(js));
console.log('OK: client syntax, manifest, UI slots, locales, icon and UI-only boundaries');
