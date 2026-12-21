// Browser-only owner endpoint. No anonymous/agent filesystem access and no shell execution.
export const route='/local-dev-workbench/project-v2';
export async function modelList(llm){const providers=llm?.listProviders()??[];const sets=await Promise.allSettled(providers.map(async p=>(await llm.listModels(p.id)).map(m=>({id:p.id+':'+m.id,label:p.name+' / '+m.name}))));return sets.flatMap(r=>r.status==='fulfilled'?r.value:[])}
import {createHash} from 'node:crypto';
import path from 'node:path';
export async function executeProject(store,llm,dir,op,input={},control={}){
  if(op==='models')return await modelList(llm);
  if(['inspect','initialize','open','save'].includes(op))return store(dir,op,input);
  if(op!=='run')throw Error('不支持的项目操作：'+String(op)+'。请检查前后端版本是否一致。');
  if(!Number.isInteger(input.stage)||input.stage<0||input.stage>3||typeof input.content!=='string'||!input.content.trim()||typeof input.title!=='string'||input.title.length>160)throw Error('阶段或文档输入无效。');
  control.signal?.throwIfAborted();
  control.progress?.('preparing');
  const cfg=await store(dir,'open');control.signal?.throwIfAborted(); const stage=input.stage, model=cfg.stages['stage-'+(stage+1)].model;let content=input.content;
  const implementationEvidence=typeof input.implementationEvidence==='string'?input.implementationEvidence:'';
  const hasEvidence=stage===2&&model!=='local:template'&&!!implementationEvidence.trim();
  if(stage===2)content+='\n\n实际编码证据（由操作者提供，尚需核对）：\n'+(implementationEvidence||'无。只输出待补证草稿，不得把示例写成项目现状。');
  if(input.revision!==cfg.revision)throw Error('项目规则已更改。请重新载入并核对后再执行。');
  if(model!=='local:template'){
    if(input.allowModel!==model)throw Error('需要明确选用当前模型才能发送文档素材。');
    const split=model.indexOf(':');if(split<=0||!llm)throw Error('模型不可用，请选择当前 DSH 提供的模型。');
    const paths=Object.fromEntries(Object.entries(cfg.stages).map(([key,value])=>[key,value.artifactDir]));
    const request={provider:model.slice(0,split),model:model.slice(split+1),signal:control.signal?AbortSignal.any([control.signal,AbortSignal.timeout(150000)]):AbortSignal.timeout(150000),system:['你是研发文档撰写助手，只输出 Markdown 文档正文，不执行命令、不声称修改过文件或完成测试。以下是本阶段应遵守的项目规则：',cfg.rules[stage]].join('\n\n'),messages:[{role:'user',content:[{type:'text',text:'阶段：'+input.title+'\n以下是用户提供的文档素材，请基于这些事实写作，缺少证据的内容标明待验证：\n'+(stage===0?'请从策划中识别范围和验收标准；不明确或缺失的内容列为待确认，不要凭空补充。\n':'')+'当前项目配置的各阶段产物目录（相对项目根目录；null 表示不归档，不能视为项目其他用途目录）：\n'+JSON.stringify(paths)+'\n\n'+content}]}]};
    control.progress?.('waiting_model');
    let result='',finished=false;for await(const chunk of llm.stream(request)){control.signal?.throwIfAborted();if(chunk.type==='text-delta'&&typeof chunk.text==='string'){result+=chunk.text;control.modelDelta?.(chunk.text)}if(chunk.type==='finish'){if(chunk.reason.kind!=='stop')throw Error(chunk.reason.failure?.message||'模型未正常完成，未归档。');finished=true}}if(!finished||!result.trim())throw Error('模型未返回完整文档，未归档。');content=result;
  }
  control.signal?.throwIfAborted();
  const draft=stage===2&&!hasEvidence;
  if(draft)content='> 待补证草稿：不能作为已实现行为的依据。\n\n'+content;
  if(model==='local:template')control.progress?.('local');
  control.progress?.('writing');
  return store(dir,'run',{stage,title:draft?'待补证草稿 · '+input.title:input.title,content,revision:cfg.revision,draft},control);
}
export function makeRoute(store,llm){return {kind:'exact',path:route,auth:'required',async handler(req,res,peer){
 const reply=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body))};
 if(peer?.principal?.kind!=='owner')return reply(403,{error:'仅 DSH 所有者可使用。'});
 if(req.method!=='POST')return reply(405,{error:'需要 POST。'});
 try{const origin=new URL(req.headers.origin);if(!['http:','https:'].includes(origin.protocol)||origin.host!==req.headers.host||req.headers['x-workbench-request']!=='1'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Error()}catch{return reply(403,{error:'仅接受工作台同源请求。'})}
 try{let chunks=[];for await(const c of req)chunks.push(c);const {dir,op,input}=JSON.parse(Buffer.concat(chunks).toString('utf8'));reply(200,{value:await executeProject(store,llm,dir,op,input)})}catch(e){reply(400,{error:e.message||'项目操作失败。'})}
}}}
