import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const issues=new Set(), seen=new Set(), limit=4*1024*1024;
const modes=new Set(['100644','100755']);
function git(...args) {
  const r=spawnSync('git',['-C',root,...args],{windowsHide:true,maxBuffer:16*1024*1024});
  if (r.status!==0) throw Error('GIT');
  return r.stdout;
}
function block(name,rule) {
  const ref=createHash('sha256').update(name).digest('hex').slice(0,12);
  issues.add(rule+' ('+ref+')');
}
function review(name,b) {
  const ok=/^(?:\.gitignore|\.githooks\/pre-(?:commit|push)|README\.md|Ejemplos\/(?:config|acceso)\.ejemplo\.json|(?:App|Documentación|Pruebas)\/[\p{L}0-9_ .\/-]+\.(?:mjs|js|html|css|bat|md))$/u;
  if (!ok.test(name) || /(?:^|\/)(?:privado|\.env|config\.json|acceso\.json|\.viewer-key)(?:\/|$)/i.test(name)) block(name,'Nombre fuera de la lista pública');
  if (b.length>limit||b.includes(0)) return block(name,'Tamaño o contenido binario');
  const s=b.toString('utf8');
  const patterns=[
    /\b[A-Za-z]:[\\/]|\bfile:\/\/|\/(?:home|Users)\/[^/\s]+\/|\b[A-Za-z0-9.-]+\.ts\.net\b/i,
    /https?:\/\/(?!127\.0\.0\.1(?=[:/])|localhost(?=[:/])|www\.w3\.org\/2000\/svg|[$]{)/i,
    /(?:^|[^\d.])(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[789]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}\b/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|sk-)[A-Za-z0-9_-]{16,}/,
    /(?:secret|password|token|api[_-]?key|contraseña)\s*["']?\s*[:=]\s*["'][^"']{5,}["']/i,
    /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i,
  ];
  if (patterns.some(p=>p.test(s))) block(name,'Posible dato privado');
  if (name.endsWith('.ejemplo.json')) {
    const c=JSON.parse(s);
    if (name.startsWith('Ejemplos/acceso') ? JSON.stringify(c)!=='{"intervalos":[]}' :
      c.host!=='127.0.0.1'||c.images_folder!=='../../../Biblioteca de ejemplo'||!Number.isInteger(c.port)||Object.keys(c).length!==3) block(name,'Ejemplo con datos no permitidos');
  }
}
let count=0, commits=0;
function walk(dir) {
  for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
    if (item.name==='.git'&&path.resolve(dir)===path.resolve(root)) continue;
    const f=path.join(dir,item.name), name=path.relative(root,f).split(path.sep).join('/');
    if (item.isSymbolicLink()) block(name,'Enlace');
    else if (item.isDirectory()) walk(f);
    else if (!item.isFile()||fs.statSync(f).size>limit) block(name,'Archivo inesperado');
    else {review(name,fs.readFileSync(f));count++;}
  }
}
function blobs(list) {
  for (const row of list.toString().split('\0').filter(Boolean)) {
    const tab=row.indexOf('\t'),name=row.slice(tab+1);
    const [mode,a,b]=row.slice(0,tab).split(' ');
    const hash=a==='blob'?b:a;
    if (!modes.has(mode) || !/^[a-f0-9]{40,64}$/.test(hash)) {block(name,'Entrada Git inesperada');continue;}
    if (seen.has(name+hash)) continue;
    seen.add(name+hash);
    review(name,git('cat-file','blob',hash));
  }
}
try {
  walk(root);
  if (fs.existsSync(path.join(root,'.git'))) {
    if (fs.realpathSync(git('rev-parse','--show-toplevel').toString().trim())!==fs.realpathSync(path.resolve(root))) throw Error('RAIZ');
    blobs(git('ls-files','-s','-z'));
    for (const id of git('rev-list','--all').toString().split(/\r?\n/).filter(Boolean)) {
      commits++; blobs(git('ls-tree','-rz',id));
    }
  }
  if (issues.size) {
    for (const reason of issues) console.error('Revisión necesaria · '+reason);
    process.exitCode=1;
  } else console.log('Revisión local completada. Archivos: '+count+'. Revisiones Git: '+commits+'. Revisar manualmente contenido y autoría antes de publicar.');
} catch {
  console.error('No se pudo completar la revisión. Publicación bloqueada.');
  process.exitCode=1;
}
