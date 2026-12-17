import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isInside, mediaExtensions, videoExtensions, walkMedia } from './media-files.mjs';
import { privateSpace, loadSettings, failure, codeOf } from './privado.mjs';
import { openIndex } from './indice.mjs';

let idx, space, intervals;
const started=Date.now();
const firstToken = (url) => idx.token('first:'+url);
const routes=new Map([['/','portada'],['/index.html','portada'],['/styles.css','estilos'],['/app.js','interfaz'],
  ['/api/access/tap','interaccion'],['/api/access/lock','bloqueo'],['/api/info','resumen'],
  ['/api/images','catalogo'],['/media','leer_medio']]);
function audit(group,operation,result,start,context={}) {
  try { space?.log(group,operation,result,start,context); }
  catch { console.error('Registro privado no disponible.'); }
}
function track(request,response,pathname) {
  const begin=Date.now();
  const operation=routes.get(pathname)||'desconocida';
  response.once('close',()=>{
    const status=response.writableFinished?response.statusCode:499;
    const error=status>=400?failure('HTTP_'+status):null;
    audit('Funcionamiento',operation,error?'error':'ok',begin,{status,error,media:response.mediaId});
  });
}

const baseDir = path.dirname(fileURLToPath(import.meta.url));
const mimeOverrides = new Map([
  ['.avif', 'image/avif'], ['.heic', 'image/heic'], ['.heif', 'image/heif'],
  ['.m4v', 'video/x-m4v'], ['.mov', 'video/quicktime'], ['.ogv', 'video/ogg'], ['.webm', 'video/webm'],
]);
const mimeTypes = new Map([
  ['.css', 'text/css; charset=utf-8'], ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'], ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.bmp', 'image/bmp'],
  ['.tif', 'image/tiff'], ['.tiff', 'image/tiff'], ['.mp4', 'video/mp4'],
]);
let catalogCache = null;
const catalogLifetimeMs = 30_000;
const viewerSessions = new Map();
const unlockLimits = new Map();
const sessionLifetimeMs = 6 * 60 * 60 * 1000;
// Los intervalos de acceso pertenecen a la configuración privada.

function getViewerSessionId(request) {
  const cookie = request.headers.cookie || '';
  for (const part of cookie.split(';')) {
    const separator = part.indexOf('=');
    if (separator >= 0 && part.slice(0, separator).trim() === 'visualizador_session') {
      return part.slice(separator + 1).trim();
    }
  }
  return '';
}

function createViewerSession(request, response) {
  const now = Date.now();
  const previousId = getViewerSessionId(request);
  const lastFirst = getViewerSession(request)?.lastFirst || '';
  if (previousId) viewerSessions.delete(previousId);
  for (const [id, session] of viewerSessions) {
    if (now - session.createdAt > sessionLifetimeMs) viewerSessions.delete(id);
  }
  const id = crypto.randomBytes(32).toString('base64url');
  viewerSessions.set(id, { lastFirst, createdAt: now, unlocked: false, tapStep: 0, lastTapTime: null });
  response.setHeader('Set-Cookie', 'visualizador_session=' + id + '; Path=/; HttpOnly; Secure; SameSite=Strict');
}

function getViewerSession(request) {
  const id = getViewerSessionId(request);
  const session = id ? viewerSessions.get(id) : null;
  if (!session) return null;
  if (Date.now() - session.createdAt > sessionLifetimeMs) {
    viewerSessions.delete(id);
    return null;
  }
  return session;
}

function resetTapProgress(session) {
  session.tapStep = 0;
  session.lastTapTime = null;
}

function acceptTap(session, tapTime) {
  if (session.unlocked) return { unlocked: true, failed: false };
  if (!Number.isFinite(tapTime) || tapTime < 0) {
    resetTapProgress(session);
    return { unlocked: false, failed: true };
  }
  if (session.tapStep === 0) {
    session.tapStep = 1;
    session.lastTapTime = tapTime;
    return { unlocked: false, failed: false };
  }

  const interval = tapTime - session.lastTapTime;
  const [min,max] = intervals[session.tapStep-1];
  if (interval < min || interval > max) {
    resetTapProgress(session);
    return { unlocked: false, failed: true };
  }

  session.lastTapTime = tapTime;
  if (session.tapStep === intervals.length) {
    session.unlocked = true;
    resetTapProgress(session);
    return { unlocked: true, failed: false };
  }
  session.tapStep += 1;
  return { unlocked: false, failed: false };
}

function getUnlockLimit(address, now) {
  let record = unlockLimits.get(address);
  if (!record || now - record.windowStarted >= 5 * 60 * 1000) {
    record = { windowStarted: now, failures: 0, blockedUntil: 0 };
    unlockLimits.set(address, record);
  }
  return record;
}

function recordFailedAttempt(address, now) {
  const record = getUnlockLimit(address, now);
  record.failures += 1;
  if (record.failures >= 8) {
    record.failures = 0;
    record.windowStarted = now;
    record.blockedUntil = now + 60 * 1000;
  }
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return null;
  }
}

function securityHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
}

function sendBytes(response, status, body, contentType) {
  securityHeaders(response);
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function sendJson(response, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  securityHeaders(response);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(body);
}

async function scanCatalog(root, copiesDir) {
  const rows = [];
  for await (const { relative, extension } of walkMedia(root, mediaExtensions, copiesDir)) {
    rows.push({
      path: relative,
      kind: videoExtensions.has(extension) ? 'video' : 'image',
      extension: extension.slice(1),
      url: '/media?path=' + encodeURIComponent(relative),
    });
  }
  rows.sort((left, right) => left.path.localeCompare(right.path, 'es', { sensitivity: 'base' }));
  return rows;
}

function getCatalog(root, copiesDir) {
  if (catalogCache && Date.now() < catalogCache.expiresAt) return catalogCache.rows;
  const entry = { expiresAt: Infinity };
  entry.rows = scanCatalog(root, copiesDir).then((rows) => {
    entry.expiresAt = Date.now() + catalogLifetimeMs;
    return rows;
  }).catch((error) => {
    if (catalogCache === entry) catalogCache = null;
    throw error;
  });
  catalogCache = entry;
  return entry.rows;
}

function seededRandom(seed) {
  let value = 2166136261;
  for (const character of seed) {
    value = Math.imul(value ^ character.charCodeAt(0), 16777619);
  }
  if (value === 0) value = 0x9e3779b9;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleRows(rows, seed) {
  const random = seededRandom(seed);
  for (let index = rows.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [rows[index], rows[other]] = [rows[other], rows[index]];
  }
  return rows;
}

function getVisitCatalog(session, root, copiesDir, seed, avoidId) {
  if (session.catalog?.seed === seed && session.catalog.avoidId === avoidId) {
    return session.catalog.rows;
  }
  const visit = { seed, avoidId };
  visit.rows = getCatalog(root, copiesDir).then((catalog) => {
    const rows = shuffleRows([...catalog], seed);
    const firstImage = rows.findIndex((row) => row.kind === 'image');
    if (firstImage > 0) [rows[0], rows[firstImage]] = [rows[firstImage], rows[0]];
    if (rows[0]?.kind === 'image' && firstToken(rows[0].url) === avoidId) {
      const replacement = rows.findIndex((row) => row.kind === 'image' && firstToken(row.url) !== avoidId);
      if (replacement > 0) [rows[0], rows[replacement]] = [rows[replacement], rows[0]];
    }
    return rows;
  }).catch((error) => {
    if (session.catalog === visit) session.catalog = null;
    throw error;
  });
  session.catalog = visit;
  return visit.rows;
}

async function catalogItem(root, { path: relative, kind, extension, url }) {
  const item = { kind, extension, url };
  if (kind !== 'video') return item;
  try {
    const source = await fs.realpath(path.join(root, relative));
    if (!isInside(root, source)) return item;
    const copy = await idx.available(source);
    if (copy) return { kind, extension: 'mp4', url: url + '&copy=' + copy.name, originalUrl: url };
  } catch (error) {
    audit('Integridad','consultar_copia','pendiente',Date.now(),{error,media:idx.token(relative)});
  }
  return item;
}

async function sendMedia(request, response, root, relative, copyName) {
  if (!relative || relative.includes('\0')) {
    sendJson(response, 404, { error: 'Archivo no encontrado.' });
    return;
  }
  const candidate = path.resolve(root, relative.split('/').join(path.sep));
  let target;
  try { target = await fs.realpath(candidate); }
  catch {
    sendJson(response, 404, { error: 'Archivo no encontrado.' });
    return;
  }
  if (!isInside(root, target)) {
    sendJson(response, 404, { error: 'Archivo no encontrado.' });
    return;
  }
  let stat;
  try { stat = await fs.stat(target); }
  catch {
    sendJson(response, 404, { error: 'Archivo no encontrado.' });
    return;
  }
  let extension = path.extname(target).toLowerCase();
  if (!stat.isFile() || !mediaExtensions.has(extension)) {
    sendJson(response, 404, { error: 'Archivo no encontrado.' });
    return;
  }
  response.mediaId=idx.token(target);
  if (copyName) {
    const copy = videoExtensions.has(extension) ? await idx.available(target,copyName) : null;
    if (!copy) {
      sendJson(response, 404, { error: 'Copia de video no disponible.' });
      return;
    }
    ({ target, stat } = copy);
    extension = '.mp4';
  }

  if (!getViewerSession(request)?.unlocked) {
    sendJson(response,403,{ error:'Acceso bloqueado.' });
    return;
  }
  const size = stat.size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || size === 0) {
      securityHeaders(response);
      response.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' });
      response.end();
      return;
    }
    if (match[1]) {
      start = Number(match[1]);
      end = match[2] ? Number(match[2]) : size - 1;
    } else {
      const suffixLength = Number(match[2]);
      start = Math.max(0, size - suffixLength);
      end = size - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) {
      securityHeaders(response);
      response.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' });
      response.end();
      return;
    }
    end = Math.min(end, size - 1);
    status = 206;
  }

  const headers = {
    'Content-Type': mimeOverrides.get(extension) || mimeTypes.get(extension) || 'application/octet-stream',
    'Content-Length': Math.max(0, end - start + 1),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  securityHeaders(response);
  response.writeHead(status, headers);
  if (size === 0) {
    response.end();
    return;
  }
  const stream = createReadStream(target, { start, end });
  response.once('close', () => stream.destroy());
  stream.on('error', () => response.destroy()).pipe(response);
}

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--config') result.config = argv[++i];
    else if (argv[i] === '--folder') result.folder = argv[++i];
    else if (argv[i] === '--host') result.host = argv[++i];
    else if (argv[i] === '--port') result.port = Number(argv[++i]);
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.config) throw failure('INDICA_CONFIG_PRIVADA');
  const configFile = path.resolve(args.config);
  space=privateSpace(configFile,'visor');
  const {root,config}=loadSettings(configFile,space,args.folder);
  const access=path.join(path.dirname(configFile),'acceso.json');
  if (!(await fs.lstat(access)).isFile()) throw failure('ACCESO_INVALIDO');
  intervals=JSON.parse((await fs.readFile(access,'utf8')).replace(/^\uFEFF/,'')).intervalos;
  if (!Array.isArray(intervals) || intervals.length<3 || intervals.length>16 ||
      !intervals.every(pair=>Array.isArray(pair) && pair.length===2 && pair.every(Number.isFinite) &&
        pair[0]>0 && pair[1]>=pair[0] && pair[1]<=10000)) throw failure('ACCESO_INVALIDO');
  idx=openIndex(space);
  const copiesDir=idx.copies;
  const host = args.host || config.host || '127.0.0.1';
  const port = args.port || Number(config.port) || 8767;
  const startedAt = Date.now();

  async function handleRequest(request, response) {
    const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    const pathname = requestUrl.pathname;
    // La consulta de salud no abre sesión ni registra actividad de usuario.
    if (request.method === 'GET' && pathname === '/salud') {
      sendJson(response, 200, { ok: true, app: 'Visualizador' });
      return;
    }
    track(request,response,pathname);

    if (request.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      createViewerSession(request, response);
      sendBytes(response, 200, await fs.readFile(path.join(baseDir, 'index.html')), 'text/html; charset=utf-8');
      return;
    }
    const staticAssets = new Map([['/styles.css', 'text/css; charset=utf-8'], ['/app.js', 'text/javascript; charset=utf-8']]);
    if (request.method === 'GET' && staticAssets.has(pathname)) {
      sendBytes(response, 200, await fs.readFile(path.join(baseDir, pathname.slice(1))), staticAssets.get(pathname));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/access/tap') {
      const payload = await readJsonBody(request);
      const session = getViewerSession(request);
      if (!session) {
        sendJson(response, 200, { unlocked: false });
        return;
      }
      const now = Date.now();
      const address = request.socket.remoteAddress || 'unknown';
      const limit = getUnlockLimit(address, now);
      if (limit.blockedUntil > now) {
        resetTapProgress(session);
        sendJson(response, 200, { unlocked: false });
        return;
      }
      const result = acceptTap(session, Number(payload?.time));
      if (result.failed) recordFailedAttempt(address, now);
      sendJson(response, 200, { unlocked: result.unlocked });
      return;
    }

    if (request.method === 'POST' && pathname === '/api/access/lock') {
      const session = getViewerSession(request);
      if (session) {
        session.unlocked = false;
        session.catalog = null;
        resetTapProgress(session);
      }
      sendJson(response, 200, { locked: true });
      return;
    }

    if (request.method !== 'GET') {
      sendJson(response, 405, { error: 'Método no permitido.' });
      return;
    }
    if (pathname === '/api/info') {
      if (!getViewerSession(request)?.unlocked) {
        sendJson(response, 403, { error: 'Acceso bloqueado.' });
        return;
      }
      const rows = await getCatalog(root, copiesDir);
      const images = rows.filter((row) => row.kind === 'image').length;
      sendJson(response, 200, {
        folder: path.basename(root), total: rows.length, images, videos: rows.length - images,
        uptime: Math.floor((Date.now() - startedAt) / 1000),
      });
      return;
    }
    if (pathname === '/api/images') {
      const session = getViewerSession(request);
      if (!session?.unlocked) {
        sendJson(response, 403, { error: 'Acceso bloqueado.' });
        return;
      }
      const seed = (requestUrl.searchParams.get('seed') || getViewerSessionId(request)).slice(0, 256);
      const avoidId = session.catalog?.seed===seed ? session.catalog.avoidId : session.lastFirst;
      const rows = await getVisitCatalog(session, root, copiesDir, seed, avoidId);
      const offset = Math.max(0, Number.parseInt(requestUrl.searchParams.get('offset') || '0', 10) || 0);
      const limit = Math.min(200, Math.max(1, Number.parseInt(requestUrl.searchParams.get('limit') || '80', 10) || 80));
      const items = [];
      // Limitar la lectura simultánea de videos grandes durante una reasociación.
      for (let i=offset; i<Math.min(rows.length,offset+limit); i+=2) {
        if (!session.unlocked || response.destroyed) break;
        items.push(...await Promise.all(rows.slice(i, Math.min(i+2,offset+limit)).map(row=>catalogItem(root,row))));
      }
      if (getViewerSession(request) !== session || !session.unlocked) {
        sendJson(response, 403, { error: 'Acceso bloqueado.' });
        return;
      }
      if (offset===0 && items[0]?.kind==='image') session.lastFirst=firstToken(items[0].url);
      sendJson(response, 200, { items, total: rows.length, offset, limit });
      return;
    }
    if (pathname === '/media') {
      if (!getViewerSession(request)?.unlocked) {
        sendJson(response, 403, { error: 'Acceso bloqueado.' });
        return;
      }
      await sendMedia(request, response, root, requestUrl.searchParams.get('path') || '', requestUrl.searchParams.get('copy'));
      return;
    }
    sendJson(response, 404, { error: 'No encontrado.' });
  }
  const server = http.createServer((request, response) => {
    void handleRequest(request, response).catch((error) => {
      audit('Errores','solicitud','error',Date.now(),{error});
      if (response.headersSent || response.destroyed) response.destroy();
      else sendJson(response, 500, { error: 'No se pudo atender la solicitud.' });
    });
  });

  server.on('clientError', (_error, socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
  server.on('error', error => {
    audit('Errores','inicio','error',started,{error});
    console.error('No se pudo iniciar el visor ('+codeOf(error)+').');
    process.exitCode=1;
  });
  server.on('close',()=>{ idx.close(); audit('Funcionamiento','cierre','ok',started); });
  server.listen(port,host,()=>{
    audit('Funcionamiento','inicio','ok',started);
    console.log('Visor listo.');
  });
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close());
}

main().catch(error=>{
  audit('Errores','inicio','error',started,{error});
  console.error('Revisa la configuración privada ('+codeOf(error)+').');
  process.exitCode=1;
});
