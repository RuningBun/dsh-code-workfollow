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
for(const value of ["name:'main',key:panel", "name:'sidebar.panellist',id:panel", 'function EmbeddedStageConversation', "name:'workbench.stage.conversation'", 'function StageConversationPanel', 'function DynamicWorkbench', 'function switchStage(', 'async function quickExecute(', 'async function pushChanges(', 'session/prepare', 'session/latest', 'session/execute', 'session/send', 'session/model', 'const requirementCard=']) assert(js.includes(value),value);
for(const value of ['function Workbench(', 'sidebar.footer.action', 'window.confirm', 'conversation.session.panel.section']) assert(!js.includes(value),value);
assert(!js.includes('这次实现的范围是什么？'));assert(!js.includes('旧版问答已取消'));assert(!js.includes('输入需求或导入策划'));
assert(!/(dangerouslySetInnerHTML|child_process|<iframe|\.innerHTML\s*=)/.test(js));
console.log('OK: client syntax, manifest, UI slots, locales, icon and UI-only boundaries');
