// Assemble a dependency-free DSH client artifact.
import { readFile, writeFile } from 'node:fs/promises';
const path = name => new URL(name, import.meta.url);
const view = await readFile(path('./src/client/view.part.js'), 'utf8');
const client = `window.__ModuleLoader__.load({id:'@local/dev-workbench',factory(require){
const React=require('react'), h=React.createElement;
${(await readFile(path('./src/shared/plan-revision.js'),'utf8')).replace('export function revisePlan','function revisePlan')}
${(await readFile(path('./src/shared/history-policy.js'),'utf8')).replaceAll('export function ','function ')}
${(await readFile(path('./src/shared/session-output.js'),'utf8')).replaceAll('export function ','function ')}
${await readFile(path('./src/client/confirm.part.js'),'utf8')}
${await readFile(path('./src/client/history.part.js'),'utf8')}
${await readFile(path('./src/client/project.part.js'),'utf8')}


${await readFile(path('./src/client/embedded-session.part.js'),'utf8')}
${view}
return {inject:['slots','layout','locale','uiWorkspace','workspaces','connection','remote','remote.session','sessions'],apply(ctx){
const ns='local-dev-workbench', panel='local-dev-workbench';
ctx.effect(()=>ctx.locale.register(ns,'en',{entry:'Development workbench',back:'Back to conversation'}));
ctx.effect(()=>ctx.locale.register(ns,'zh',{entry:'研发工作台',back:'返回会话'}));
const t=ctx.locale.bind(ns);
const control={display:'inline-flex',gap:6,alignItems:'center',background:'transparent',color:'var(--dsw-alias-label-secondary)',border:'none',cursor:'pointer',padding:'6px 8px',font:'inherit',fontSize:12,borderRadius:6};
const Icon=()=>h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},h('path',{d:'M7 5h9a4 4 0 0 1 0 8H9a3 3 0 0 0 0 6h7'}),h('rect',{x:3,y:2,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}),h('rect',{x:15,y:16,width:6,height:6,rx:1.5,fill:'var(--dsw-alias-bg-base)'}));
function Entry({wide}){return h('button',{type:'button',style:control,title:t('entry'),'aria-label':t('entry'),onClick:()=>ctx.layout.selectPanel(panel)},h(Icon),wide?h('span',{},t('entry')):null)}
function Page({useWorkspaces,useRemoteAccess,renderFactorySlot,SessionProvider,renderSlot}){const [navigationLocked,setNavigationLocked]=React.useState(false);const ws=useWorkspaces(s=>s);const allowPick=useRemoteAccess('directoryPicker/pick');const allowRegister=useRemoteAccess('workspace/create');const allowOpenPath=useRemoteAccess('session/openWorkspacePath');return h('div',{style:{display:'flex',flexDirection:'column',height:'100%',width:'100%',minWidth:0,minHeight:0,background:'var(--dsw-alias-bg-base)'}},h('div',{style:{flex:'none',padding:'4px 12px',borderBottom:'1px solid var(--dsw-alias-border-l1)'}},h('button',{type:'button',style:control,disabled:navigationLocked,title:navigationLocked?'请先保存并返回工作流列表':'返回会话',onClick:()=>ctx.layout.selectPanel(null)},'‹ ',t('back'))),h('div',{style:{flex:1,minHeight:0,overflow:'auto'}},h(ProjectPanel,{ctx,ws,allowPick,allowRegister,allowOpenPath,renderFactorySlot,SessionProvider,renderSlot,onNavigationLock:setNavigationLocked})))}
ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panel,children:{'workbench.stage.conversation':{kind:'single',scope:'session',inject:{openWorkspace:(workspaceId,adopt)=>ctx.uiWorkspace.openWorkspace(workspaceId,adopt)}}}},Page));
ctx.slots.inject('workbench.stage.conversation',()=>ctx.slots.register({name:'workbench.stage.conversation'},StageConversationPanel));
ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({name:'sidebar.footer.action',id:panel,order:12,label:()=>t('entry')},Entry));


}};}});`;
await writeFile(path('./client.js'), client);
