// Read-only artifact snapshots for explicit human review.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const MAX_BYTES=256*1024;
const bad = message => {throw new Error(message)};
async function directory(p){const st=await fs.lstat(p);if(!st.isDirectory()||st.isSymbolicLink()||path.relative(p,await fs.realpath(p))!=='')bad('目录不存在或经过符号链接：'+p)}
async function projectRoot(dir){
 if(typeof dir!=='string'||!path.isAbsolute(dir)||dir.includes('\0')||dir.split(/[\\/]/).includes('..')||/^\\\\/.test(dir))bad('项目目录必须是本地绝对路径。');
 const root=path.resolve(dir),base=path.parse(root).root;if(root===base)bad('不能选择磁盘根目录。');let p=base;
 for(const part of path.relative(base,root).split(path.sep)){p=path.join(p,part);await directory(p)}return root;
}
function resolveFile(root,file){
 if(typeof file!=='string'||!file.trim()||file.includes('\0')||/^\\\\/.test(file))bad('产物路径无效。');
 const full=path.resolve(root,file),rel=path.relative(root,full);
 if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))bad('产物必须位于项目目录内。');
 return {full,parts:rel.split(path.sep)};
}
export async function snapshotArtifact(dir,file){
 const root=await projectRoot(dir),{full,parts}=resolveFile(root,file);let parent=root;
 for(const part of parts.slice(0,-1)){parent=path.join(parent,part);await directory(parent)}
 const initial=await fs.lstat(full);if(!initial.isFile()||initial.isSymbolicLink()||initial.nlink!==1||initial.size>MAX_BYTES)bad('产物须为不超过 256 KiB 的独占普通文件。');
 const handle=await fs.open(full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{
  const before=await handle.stat();if(!before.isFile()||before.nlink!==1||before.dev!==initial.dev||before.ino!==initial.ino||before.size>MAX_BYTES)bad('打开产物时文件发生变化。');
  const bytes=Buffer.alloc(MAX_BYTES+1);let n=0;while(n<bytes.length){const r=await handle.read(bytes,n,bytes.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead}if(n>MAX_BYTES)bad('产物超过 256 KiB。');
  const after=await handle.stat(),current=await fs.lstat(full);
  if(!after.isFile()||after.nlink!==1||after.size!==n||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||!current.isFile()||current.isSymbolicLink()||current.nlink!==1||current.dev!==before.dev||current.ino!==before.ino||current.size!==after.size||current.mtimeMs!==after.mtimeMs||current.ctimeMs!==after.ctimeMs)bad('读取期间产物发生变化，请重新审阅。');
  await directory(parent);
  const data=bytes.subarray(0,n);let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data)}catch{bad('产物必须是有效的 UTF-8 文本。')}
  return {path:full,text,sha256:createHash('sha256').update(data).digest('hex')};
 }finally{await handle.close()}
}
export async function validateArtifact(dir,file,sha256){
 if(typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256))bad('审阅摘要无效。');
 const snapshot=await snapshotArtifact(dir,file);return {valid:snapshot.sha256===sha256,...snapshot};
}
