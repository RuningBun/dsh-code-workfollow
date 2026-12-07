// Self-contained confirmation dialog built only on React + DSH theme tokens.
// No external component packages, so it cannot fail to resolve at runtime.
// Promise-based: resolves true when confirmed, false when dismissed/cancelled.
function ConfirmDialog({open,title,message,confirmLabel='确认',cancelLabel='取消',danger=false,onClose}){
 const [busy,setBusy]=React.useState(false);
 React.useEffect(()=>{if(!open)setBusy(false)},[open]);
 React.useEffect(()=>{if(!open)return;const onKey=e=>{if(e.key==='Escape')onClose(false)};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[open,onClose]);
 if(!open)return null;
 const close=value=>{if(busy)return;onClose(value)};
 const overlay={position:'fixed',inset:0,zIndex:1000,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,.45)',padding:16};
 const box={width:'min(92vw,440px)',background:'var(--dsw-alias-bg-base)',color:'var(--dsw-alias-label-primary)',border:'1px solid var(--dsw-alias-border-l1)',borderRadius:12,padding:20,display:'grid',gap:14,boxShadow:'0 12px 32px rgba(0,0,0,.28)'};
 // Solid button uses state-business-primary, the theme's brand blue
 // (deepseek-400 in dark mode, deepseek-500 in light). brand-primary is NOT
 // usable as a background: in dark mode it is neutral-bluish-50, i.e. near-white,
 // which renders a white block. Text pairs with bg-base for contrast in both themes.
 const btnStyle=primary=>({font:'inherit',fontSize:13,fontWeight:600,padding:'8px 16px',borderRadius:8,cursor:'pointer',border:'1px solid '+(primary?'var(--dsw-alias-state-business-primary)':'var(--dsw-alias-border-l2)'),background:primary?'var(--dsw-alias-state-business-primary)':'transparent',color:primary?'var(--dsw-alias-bg-base)':'var(--dsw-alias-label-primary)'});
 return h('div',{style:overlay,onClick:()=>close(false)},
  h('div',{role:'dialog','aria-modal':'true','aria-label':title,style:box,onClick:e=>e.stopPropagation()},
   h('h2',{style:{margin:0,fontSize:16,fontWeight:600,lineHeight:1.4}},title),
   h('p',{style:{margin:0,fontSize:13,lineHeight:1.6,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},message),
   h('div',{style:{display:'flex',gap:8,justifyContent:'flex-end'}},
    h('button',{type:'button',style:btnStyle(false),disabled:busy,onClick:()=>close(false)},cancelLabel),
    h('button',{type:'button',style:btnStyle(true),disabled:busy,onClick:()=>close(true)},confirmLabel))));
}
// Hook: imperative confirm(). Returns [confirmFn, dialogElement].
function useConfirm(){
 const [state,setState]=React.useState(null);
 const confirm=React.useCallback((opts)=>new Promise(resolve=>{setState({...opts,resolve})}),[]);
 const close=React.useCallback(value=>{const r=state?.resolve;setState(null);r?.(value)},[state]);
 const dialog=h(ConfirmDialog,{open:!!state,title:state?.title??'',message:state?.message??'',confirmLabel:state?.confirmLabel,cancelLabel:state?.cancelLabel,danger:state?.danger,onClose:close});
 return [confirm,dialog];
}
