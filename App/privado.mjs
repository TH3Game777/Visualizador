import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

export const appDir = path.dirname(fileURLToPath(import.meta.url));
export const privateConfig = path.resolve(appDir, '../../Privado/Instalación/Configuración/config.json');
const groups = ['Funcionamiento','Errores','Migraciones','Optimización','Integridad'];

export function directory(parent, name) {
  const d = path.join(parent, name);
  try { fs.mkdirSync(d); } catch (err) { if (err.code !== 'EEXIST') throw err; }
  const stat = fs.lstatSync(d);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('RUTA_INVALIDA');
  return d;
}

export function failure(code) { return Object.assign(new Error(code), { code }); }
export function codeOf(error) {
  return /^[A-Z][A-Z_0-9]{1,47}$/.test(error?.code) ? error.code : 'ERROR_INTERNO';
}

export function privateSpace(file, actor) {
  const dir = path.dirname(file);
  const standard = path.basename(dir) === 'Configuración' && path.basename(path.dirname(dir)) === 'Instalación';
  const parent = standard ? path.resolve(dir, '../..') : dir;
  const base = fs.realpathSync(parent);
  const pub = path.resolve(appDir, '..');
  if (standard && (fs.lstatSync(dir).isSymbolicLink() || fs.lstatSync(path.dirname(dir)).isSymbolicLink())) throw failure('RUTA_INVALIDA');
  if (under(pub,base) || under(pub,fs.realpathSync(dir))) throw failure('CONFIGURACION_PUBLICA');
  const logs = directory(base, 'Auditoría');
  for (const group of groups) directory(logs,group);
  const data = standard ? directory(directory(base, 'Instalación'), 'Datos') : directory(base, 'Datos');
  const id = randomUUID();
  function log(group, operation, result, start, { status, error, media } = {}) {
    if (!groups.includes(group) || !/^[a-z_]{2,48}$/.test(operation) || !['ok','error','pendiente','omitido'].includes(result)) throw failure('EVENTO_INVALIDO');
    const now = new Date().toISOString();
    const line = { fecha:now, proceso:actor, ejecucion:id, operacion:operation, resultado:result,
      duracionMs:Math.max(0,Date.now()-start), http:Number.isInteger(status)?status:null,
      codigo:error?codeOf(error):null, recurso:/^[a-f0-9]{32}$/.test(media)?media:null };
    const filename = path.join(logs,group,now.slice(0,10)+'.jsonl');
    if (fs.existsSync(filename) && !fs.lstatSync(filename).isFile()) throw failure('REGISTRO_INVALIDO');
    fs.appendFileSync(filename,JSON.stringify(line)+'\n',{mode:0o600});
    if (error && group !== 'Errores') {
      const errfile = path.join(logs,'Errores',now.slice(0,10)+'.jsonl');
      if (fs.existsSync(errfile) && !fs.lstatSync(errfile).isFile()) throw failure('REGISTRO_INVALIDO');
      fs.appendFileSync(errfile,JSON.stringify(line)+'\n',{mode:0o600});
    }
  }
  return { id, base, data, logs, log };
}

export function under(parent, child) {
  const rel = path.relative(parent,child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel));
}
export function loadSettings(file, space, folder) {
  if (!fs.lstatSync(file).isFile()) throw failure('CONFIGURACION_INVALIDA');
  const config = JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const choice = folder || config.images_folder;
  if (typeof choice !== 'string' || !choice.trim()) throw failure('FALTA_BIBLIOTECA');
  const root = fs.realpathSync(path.resolve(path.dirname(file),choice));
  if (!fs.statSync(root).isDirectory() || [space.data,space.logs,path.resolve(appDir,'..'),path.dirname(file)].some(d=>under(root,d)||under(d,root))) throw failure('BIBLIOTECA_INVALIDA');
  return { config, root };
}
