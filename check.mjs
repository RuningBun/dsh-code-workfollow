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
assert(text(pkg.exports['.']).includes('export function apply(ctx)')); assert(pkg.files.includes('bridge.js')&&pkg.files.includes('project-store.js')&&pkg.files.includes('history-store.js')&&pkg.files.includes('history-policy.js'));
const js=text(pkg.exports['./client']);new Script(js);assert(js.includes(`id:'${pkg.name}'`));
assert(js.includes("name:'main',key:panel"));assert(js.includes("name:'sidebar.footer.action',id:panel"));
assert(!/(dangerouslySetInnerHTML|child_process|<iframe|\.innerHTML\s*=)/.test(js));
console.log('OK: client syntax, manifest, UI slots, locales, icon and UI-only boundaries');
