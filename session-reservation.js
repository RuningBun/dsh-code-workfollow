// Crash-recovery decision table. This module never creates or resumes a Session.
const ID=/^workbench-session-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function reconcileReservation(reservation,observation){
 if(!reservation||!ID.test(reservation.sessionId)||!Number.isInteger(reservation.stage)||reservation.stage<0||reservation.stage>3||typeof reservation.cwd!=='string'||!reservation.cwd||typeof reservation.preset!=='string'||!reservation.preset)throw Error('会话预留信息无效。');
 if(observation===null)return {action:'create',sessionId:reservation.sessionId};
 if(!observation||observation.available!==true)return {action:'hold',reason:'会话状态不可用，不能重复创建。'};
 if(observation.id!==reservation.sessionId||observation.cwd!==reservation.cwd||observation.origin==='subagent'||observation.seeded!==false||observation.preset!==reservation.preset)return {action:'hold',reason:'已存在的会话身份或目录不匹配，不能接管。'};
 if(observation.started===true||observation.eventsValid!==true)return {action:'hold',reason:'会话已启动或事件未验证，需要人工对账。'};
 return {action:'attach',sessionId:reservation.sessionId};
}
