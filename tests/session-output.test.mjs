import test from 'node:test';
import assert from 'node:assert/strict';
import {assistantTextFromRecords,accumulateSessionOutput} from '../src/shared/session-output.js';

const msg=(seq,text,extra=[])=>({type:'event',event:{type:'assistant/message',seq,data:{message:{content:[{type:'text',text},...extra]}}}});

test('extracts only visible assistant text, excluding reasoning and other events',()=>{
  const records=[
    msg(2,'第二段',[{type:'reasoning',text:'内部推理不应出现'}]),
    {type:'event',event:{type:'tool/result',seq:1,data:{}}},
    msg(0,'第一段'),
  ];
  assert.equal(assistantTextFromRecords(records),'第二段第一段');
});

test('accumulates newest-first pages into chronological text and advances cursor',()=>{
  let state={text:'',afterSeq:-1};
  state=accumulateSessionOutput(state,[msg(1,'B'),msg(0,'A')]);
  assert.equal(state.text,'AB');assert.equal(state.afterSeq,1);
  state=accumulateSessionOutput(state,[msg(3,'D'),msg(2,'C')]);
  assert.equal(state.text,'ABCD');assert.equal(state.afterSeq,3);
});

test('does not re-add already-seen sequences and tolerates empty pages',()=>{
  let state=accumulateSessionOutput({text:'',afterSeq:-1},[msg(1,'B'),msg(0,'A')]);
  const again=accumulateSessionOutput(state,[msg(1,'B'),msg(0,'A')]);
  assert.equal(again.text,'AB');assert.equal(again.afterSeq,1);
  const empty=accumulateSessionOutput(state,[]);
  assert.deepEqual(empty,state);
  const none=accumulateSessionOutput(state,undefined);
  assert.deepEqual(none,state);
});

test('resume from scratch rebuilds the full visible output',()=>{
  const all=[msg(2,'C'),msg(1,'B'),msg(0,'A')];
  const state=accumulateSessionOutput({text:'',afterSeq:-1},all);
  assert.equal(state.text,'ABC');assert.equal(state.afterSeq,2);
});
