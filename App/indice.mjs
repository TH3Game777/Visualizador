import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, lstatSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as yieldIO } from 'node:timers/promises';
import { directory, failure } from './privado.mjs';

const version = 'h264-aac-2';
const fingerprint = s => [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
async function snapshot(file) {
  const s = await fs.lstat(file,{bigint:true});
  if (!s.isFile() || s.size === 0n) throw failure('ARCHIVO_INVALIDO');
  return { stamp:fingerprint(s), size:Number(s.size) };
}

export async function digest(file, expected) {
  const start = expected || (await snapshot(file)).stamp;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file,{highWaterMark:512*1024})) {
    hash.update(chunk);
    await yieldIO();
  }
  if ((await snapshot(file)).stamp !== start) throw failure('ARCHIVO_CAMBIANTE');
  return hash.digest('hex');
}

export function openIndex(space) {
  const copies = directory(space.data,'Videos optimizados');
  const filename = path.join(space.data,'indice.sqlite');
  if (existsSync(filename) && !lstatSync(filename).isFile()) throw failure('INDICE_INVALIDO');
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  db.exec([
    'CREATE TABLE IF NOT EXISTS secret(k INTEGER PRIMARY KEY, salt TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, stamp TEXT, digest TEXT, bytes INTEGER)',
    'CREATE TABLE IF NOT EXISTS copies(digest TEXT PRIMARY KEY, length INTEGER, file TEXT, checksum TEXT, status TEXT, reason TEXT, updated TEXT)',
    'CREATE INDEX IF NOT EXISTS by_size ON copies(length,status)'
  ].join(';'));
  db.prepare('INSERT OR IGNORE INTO secret VALUES(1,?)').run(randomBytes(32).toString('hex'));
  const salt = db.prepare('SELECT salt FROM secret WHERE k=1').get().salt;
  const token = v=>createHmac('sha256',salt).update(v).digest('hex').slice(0,32);
  const find = db.prepare('SELECT * FROM files WHERE id=?');
  const put = db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?,?)');
  const get = db.prepare('SELECT * FROM copies WHERE digest=?');
  const has = db.prepare("SELECT 1 FROM copies WHERE length=? AND status='ok' LIMIT 1");
  const set = db.prepare('INSERT OR REPLACE INTO copies VALUES(?,?,?,?,?,?,?)');
  const memo = new Map();
  const inflight = new Map();
  function once(key, factory) {
    if (!inflight.has(key)) inflight.set(key,factory().finally(()=>inflight.delete(key)));
    return inflight.get(key);
  }
  async function identify(file, lookup=false) {
    const stat = await snapshot(file);
    const id = token(file);
    const cached = find.get(id);
    let sum = cached?.stamp===stat.stamp ? cached.digest : null;
    if (!sum) {
      // Una consulta de galería solo calcula la huella si existe una copia candidata.
      if (lookup && !has.get(stat.size)) return null;
      sum = await once(id+stat.stamp,()=>digest(file,stat.stamp));
      put.run(id,stat.stamp,sum,stat.size);
    }
    const resource=token(version+sum);
    return { sum, stamp:stat.stamp, size:stat.size, id:resource, name:resource+'.mp4' };
  }
  async function unchanged(file, src) {
    if ((await snapshot(file)).stamp!==src.stamp) throw failure('ORIGINAL_CAMBIANTE');
  }
  function record(src, status, checksum=null, reason=null) {
    memo.delete(src.name);
    set.run(src.sum,src.size,src.name,checksum,status,reason,new Date().toISOString());
  }
  function pending(src,reason) {
    const old=get.get(src.sum);
    record(src,'pendiente',old?.checksum||null,reason);
  }
  async function verified(src, full=false) {
    const row = get.get(src.sum);
    if (!row || row.status!=='ok' || row.file!==src.name || !row.checksum) return null;
    const target = path.join(copies,src.name);
    const start=Date.now();
    try {
      const {stamp}=await snapshot(target);
      const key=stamp+row.checksum;
      if (full || memo.get(src.name)!==key) {
        const sum=await once('copy:'+key,()=>digest(target,stamp));
        if (sum!==row.checksum) throw failure('HUELLA_DIFERENTE');
        if (memo.size>512) memo.clear();
        memo.set(src.name,key);
      }
      return {target,stat:await fs.lstat(target)};
    } catch (error) {
      pending(src,'COPIA_INVALIDA');
      space.log('Integridad','verificar_copia','pendiente',start,{error,media:src.id});
      return null;
    }
  }
  async function available(file, name) {
    const src=await identify(file,true);
    if (!src || (name && name!==src.name)) return null;
    const copy=await verified(src);
    if (!copy) return null;
    await unchanged(file,src);
    return {...copy,name:src.name};
  }
  return { copies, identify, unchanged, token, verified, available, record, pending, close:()=>db.close() };
}
