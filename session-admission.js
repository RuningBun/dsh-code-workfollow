// Experimental coordination only. Not installed in DSH, and not a sandbox.
// Callers must supply independent, synchronous, trusted attestations; names and
// arguments supplied by the model are not proof of tool identity or confinement.
import {policy,mayEnterStep} from './stage-policy.js';
const str=v=>typeof v==='string'&&v.length>0&&!v.includes('\0');
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const truth=(fn,...args)=>{try{return typeof fn==='function'&&fn(...args)===true}catch{return false}};

/**
 * One exact Agent binding for one coordinator lifetime. Proofs are callbacks,
 * not declarative promises: attestBinding must independently verify the current
 * session id, real current directory, stage, durable phase and exact pinned
 * composition digest; verifyTool and authorizePath satisfy stage-policy's
 * implementation identity and enforced filesystem contracts. All must be sync.
 *
 * begin/guard and shutdown ordering is meaningful only if the adapter acquires
 * before dispatch and releases after the underlying operation actually settles.
 */
export function createAdmission(binding,proofs){
 if(!obj(binding)||!str(binding.sessionId)||!str(binding.dir)||!Number.isInteger(binding.stage)||binding.stage<0||binding.stage>3||!hash(binding.compositionDigest))throw Error('无效阶段绑定。');
 const bound=Object.freeze({sessionId:binding.sessionId,dir:binding.dir,stage:binding.stage,compositionDigest:binding.compositionDigest});
 let mode='initializing',active=0,drain=null,resolveDrain;
 const valid=()=>truth(proofs?.attestBinding,bound);
 function ready(){if(mode!=='initializing')throw Error('协调器不能重复就绪。');if(!valid())throw Error('阶段绑定未通过可信校验。');mode='ready'}
 function enterStep(sessionId){return mode==='ready'&&valid()&&mayEnterStep(bound.stage,{phase:'running',sessionId:bound.sessionId},sessionId)}
 function guard(execution){if(mode!=='ready')return '阶段服务未就绪或正在关闭。';if(!valid())return '阶段绑定或运行环境已改变。';return policy(execution,bound.stage,{phase:'running',sessionId:bound.sessionId,enforcement:proofs})}
 function begin(execution){const denial=guard(execution);if(denial!==undefined)throw Error(denial);active++;let released=false;return ()=>{if(released)return;released=true;active--;if(mode==='closing'&&active===0){mode='closed';resolveDrain?.()}}}
 function shutdown(){if(drain)return drain;mode='closing';drain=new Promise(resolve=>{resolveDrain=resolve;if(active===0){mode='closed';resolve()}});return drain}
 return Object.freeze({binding:bound,ready,enterStep,guard,begin,shutdown,get state(){return mode},get active(){return active}});
}
