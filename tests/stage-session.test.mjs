import test from 'node:test';
import assert from 'node:assert/strict';
import {stageSessionKey,buildStageSessionPrompt} from '../src/shared/stage-session.js';

test('each workflow stage has an independent stable mapping',()=>{assert.equal(new Set([0,1,2,3].map(i=>stageSessionKey('workflow',i))).size,4);assert.notEqual(stageSessionKey('other',0),stageSessionKey('workflow',0));assert.throws(()=>stageSessionKey('x',4));});
test('handoff requires each approved prior artifact and preserves complete text',()=>{const args={stage:2,requirement:'完整需求',rules:'验收规则',documents:[{approved:true,content:'第一阶段方案'},{approved:true,content:'第二阶段结果'}]};const text=buildStageSessionPrompt(args);for(const s of ['完整需求','验收规则','第一阶段方案','第二阶段结果'])assert(text.includes(s));assert.throws(()=>buildStageSessionPrompt({...args,documents:[args.documents[0],{...args.documents[1],approved:false}]}),/已批准/);});
test('revision includes the current plan and feedback, omitted when absent',()=>{const base={stage:0,requirement:'需求',rules:'规则',documents:[]};const withCur=buildStageSessionPrompt({...base,currentDocument:'旧方案正文',feedback:'请缩小范围'});assert(withCur.includes('旧方案正文'));assert(withCur.includes('请缩小范围'));assert(withCur.indexOf('旧方案正文')<withCur.indexOf('请缩小范围'));const without=buildStageSessionPrompt(base);assert(!without.includes('当前待审方案'));assert(!without.includes('修改意见'));});
