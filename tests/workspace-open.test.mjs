import test from 'node:test';import assert from 'node:assert/strict';import * as fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {apply,endpoint} from '../index.js';
test('shared-carrier exact POST inspects without writing and initializes only when requested',async t=>{
 const base=await fs.realpath(os.tmpdir()),p=await fs.mkdtemp(path.join(base,'wb-rpc-test-'));
 t.after(async()=>{assert.equal(path.dirname(p),base);assert(path.basename(p).startsWith('wb-rpc-test-'));await fs.rm(p,{recursive:true,force:true})});
 let route;apply({llm:null,effect:fn=>fn(),connection:{fetch:{register:r=>{route=r}}}});assert.equal(route.path,'/api/'+endpoint);assert.deepEqual(route.methods,['POST']);
 async function invoke(op,dir,input){const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({type:'client-request',method:endpoint,rpcId:'test-1',payload:{op,dir,input}})});const body=await(await route.fetch(req)).json();assert.equal(body.rpcId,'test-1');return body.result}
 const fresh=await invoke('inspect',p);assert(fresh.ok);assert.equal(fresh.value.dir,p);assert.equal(fresh.value.initialized,false);assert.deepEqual(await fs.readdir(p),[]);
 const failure=await invoke('open',p);assert.equal(failure.ok,false);assert.match(failure.error.message,/尚未初始化/);assert.deepEqual(failure.error.details,{});
 const initialized=await invoke('initialize',p,fresh.value);assert(initialized.ok);assert.equal(initialized.value.initialized,true);
 await fs.access(path.join(p,'.dsh','work-follow','workfollow.json'));
 assert.deepEqual((await invoke('inspect',p)).value,initialized.value);
 assert.equal((await invoke('initialize',p,fresh.value)).ok,false);
 assert.equal((await invoke('inspect',path.join(p,'missing'))).ok,false);
  assert.equal((await invoke('run',p,{stage:0})).ok,false);
});
