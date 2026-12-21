// Assemble a dependency-free DSH client artifact.
import { readFile, writeFile } from 'node:fs/promises';
const path = name => new URL(name, import.meta.url);
const view = await readFile(path('./src/client/view.part.js'), 'utf8');
const client = `window.__ModuleLoader__.load({id:'@local/dev-workbench',factory(require){
const React=require('react'), h=React.createElement;
${(await readFile(path('./src/shared/plan-revision.js'),'utf8')).replace('export function revisePlan','function revisePlan')}
${(await readFile(path('./src/shared/history-policy.js'),'utf8')).replaceAll('export function ','function ')}
${(await readFile(path('./src/shared/session-output.js'),'utf8')).replaceAll('export function ','function ')}
 ${(await readFile(path('./src/shared/stage-settings.js'),'utf8')).replaceAll('export const ','const ').replaceAll('export function ','function ')}
 ${(await readFile(path('./src/shared/merge-request.js'),'utf8')).replaceAll('export function ','function ')}
 ${(await readFile(path('./src/shared/workbench-preview-reader.js'),'utf8')).replaceAll('export async function ','async function ')}
${await readFile(path('./src/client/confirm.part.js'),'utf8')}
${await readFile(path('./src/client/history.part.js'),'utf8')}
${await readFile(path('./src/client/sidebar-navigation.part.js'),'utf8')}
${await readFile(path('./src/client/project.part.js'),'utf8')}


 ${await readFile(path('./src/client/embedded-session.part.js'),'utf8')}
 ${await readFile(path('./src/client/remote-branches.part.js'),'utf8')}
${await readFile(path('./src/client/dynamic-workflow.part.js'),'utf8')}
${view}
return {inject:['slots','layout','locale','uiWorkspace','workspaces','connection','remote','remote.desktopFiles','remote.workspaceFiles','sessions'],apply(ctx){
const ns='local-dev-workbench', panel='local-dev-workbench';
ctx.effect(()=>ctx.locale.register(ns,'en',{entry:'Development workbench',back:'Back to conversation'}));
ctx.effect(()=>ctx.locale.register(ns,'zh',{entry:'研发工作台',back:'返回会话'}));
const t=ctx.locale.bind(ns);
const control={display:'inline-flex',gap:6,alignItems:'center',background:'transparent',color:'var(--dsw-alias-label-secondary)',border:'none',cursor:'pointer',padding:'6px 8px',font:'inherit',fontSize:12,borderRadius:6};
const Icon=({size=16}={})=>h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},h('path',{d:'M7 5h9a4 4 0 0 1 0 8H9a3 3 0 0 0 0 6h7'}),h('rect',{x:3,y:2,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}),h('rect',{x:15,y:16,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}));
let target=null;const listeners=new Set();
const navigationTarget=()=>target,consumeNavigation=()=>{target=null},subscribeNavigation=fn=>{listeners.add(fn);return()=>listeners.delete(fn)};
function navigate(dir,id){target={dir,id,nonce:Date.now()};for(const fn of listeners)fn();ctx.layout.selectPanel(panel);return true}
function Entry({size}){return h(WorkbenchEntry,{size,Icon})}
function Page({useWorkspaces,useRemoteAccess,renderFactorySlot,SessionProvider,renderSlot}){const [navigationLocked,setNavigationLocked]=React.useState(false);const ws=useWorkspaces(s=>s);const allowPick=useRemoteAccess('directoryPicker/pick');const allowRegister=useRemoteAccess('workspace/create');const allowOpenPath=useRemoteAccess('desktopFiles/open');return h('div',{className:'workbench-ui',style:{display:'flex',flexDirection:'column',height:'100%',width:'100%',minWidth:0,minHeight:0,background:'var(--dsw-alias-bg-base)'}},h('style',null,'.workbench-ui button:not([role="switch"]):not(.workbench-native-chat *){font:inherit;font-size:13px;font-weight:600;border-radius:8px;border:1px solid var(--dsw-alias-state-business-primary)!important;background:var(--dsw-alias-state-business-primary)!important;color:var(--dsw-alias-bg-base)!important;transition:filter .12s,opacity .12s;cursor:pointer}.workbench-ui button:not([role="switch"]):not(.workbench-native-chat *):hover:not(:disabled){filter:brightness(.9)}.workbench-ui button:not([role="switch"]):not(.workbench-native-chat *):active:not(:disabled){filter:brightness(.78)}.workbench-ui button:not(.workbench-native-chat *):disabled{opacity:.5;cursor:not-allowed}.workbench-ui button.wb-rail[aria-current="step"]{background:var(--dsw-alias-bg-layer-2)!important;color:var(--dsw-alias-label-primary)!important;border:2px solid var(--dsw-alias-state-business-primary)!important;box-shadow:inset 4px 0 0 var(--dsw-alias-state-business-primary)}.workbench-ui button.wb-rail[aria-current="step"] span{color:var(--dsw-alias-label-primary)!important}.workbench-ui button.wb-rail:not([aria-current]) span{color:var(--dsw-alias-bg-base)!important}'),h('div',{style:{flex:'none',padding:'4px 12px',borderBottom:'1px solid var(--dsw-alias-border-l1)'}},h('button',{type:'button',style:control,disabled:navigationLocked,title:navigationLocked?'请先保存并返回工作流列表':'返回会话',onClick:()=>ctx.layout.selectPanel(null)},'‹ ',t('back'))),h('div',{style:{flex:1,minHeight:0,overflow:'auto'}},h(ProjectPanel,{ctx,ws,allowPick,allowRegister,allowOpenPath,renderFactorySlot,SessionProvider,renderSlot,navigationTarget,consumeNavigation,subscribeNavigation,navigate,onNavigationLock:setNavigationLocked})))}
ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panel,children:{'workbench.stage.conversation':{kind:'single',scope:'session',inject:{openWorkspace:(workspaceId,adopt)=>ctx.uiWorkspace.openWorkspace(workspaceId,adopt)}}}},Page));
ctx.slots.inject('workbench.stage.conversation',()=>ctx.slots.register({name:'workbench.stage.conversation'},StageConversationPanel));
ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:panel,order:2,label:()=>t('entry')},Entry));


}};}});`;
await writeFile(path('./client.js'), client);
