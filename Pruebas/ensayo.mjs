// Ensayo aislado con medios de laboratorio. No usa configuración ni archivos del usuario.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const p=path.join;
const home=fileURLToPath(new URL('../',import.meta.url));
const workspace=fs.mkdtempSync(p(os.tmpdir(),'galeria-'));
const project=p(workspace,'Aplicación de prueba'), pub=p(project,'Público'), app=p(pub,'App');
const priv=p(project,'Privado'), cfg=p(priv,'Instalación','Configuración'), file=p(cfg,'config.json');
const data=p(priv,'Instalación','Datos'), copies=p(data,'Videos optimizados'),logs=p(priv,'Auditoría');
const access=p(cfg,'acceso.json');
let library=p(workspace,'Colección de ensayo'), browser, child, exited, base;
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const checks=[];
function check(pass,description) {
  assert.ok(pass,description); checks.push(description); console.log('OK '+checks.length+' '+description);
}
function run(cmd,args,status=0,opts={}) {
  const r=spawnSync(cmd,args,{cwd:workspace,timeout:60000,encoding:'utf8',windowsHide:true,...opts});
  if (r.error) throw r.error;
  assert.equal(r.status,status,cmd+' · '+r.status+' · '+r.stdout.slice(-420)+' '+r.stderr.slice(-200));
  return r.stdout;
}
const ff=(...args)=>run('ffmpeg',['-nostdin','-v','error',...args]);
const prep=(status=0,options={})=>JSON.parse(run(process.execPath,[p(app,'prepare-videos.mjs')],status,options));
const mk=d=>fs.mkdirSync(d,{recursive:true});
const write=(f,v)=>fs.writeFileSync(f,JSON.stringify(v));
function list(folder){return fs.readdirSync(folder,{recursive:true}).filter(n=>fs.statSync(p(folder,n)).isFile()).sort();}
const snapshot=dir=>list(dir).map(f=>[f,sha(p(dir,f)),fs.statSync(p(dir,f)).mtimeMs]);
async function port() {
  const srv=createServer(); srv.listen(0,'127.0.0.1');await once(srv,'listening');
  const num=srv.address().port;await new Promise(ok=>srv.close(ok));return num;
}
let output='';
async function start() {
  const n=await port();base='http://127.0.0.1:'+n;
  write(file,{images_folder:library,host:'127.0.0.1',port:n});
  child=spawn(process.execPath,['server.mjs','--config',path.relative(app,file)],{cwd:app,windowsHide:true,stdio:['ignore','pipe','pipe']});
  exited=once(child,'close');
  child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
  for(let k=0;k<160;k++) {
    if(child.exitCode!==null) throw Error('Inicio fallido '+output);
    const r=await fetch(base+'/salud',{signal:AbortSignal.timeout(1500)}).catch(()=>null);
    if(r) {check(r.status===200&&(await r.json()).ok&&!r.headers.has('set-cookie'),'Salud sin abrir sesión');return;}
    await wait(50);
  }
  throw Error('Tiempo de inicio agotado');
}
async function stop(){if(child){if(child.exitCode===null)child.kill();await exited;child=null;}}
const fake={intervalos:[[20,650],[20,650],[20,650]]};
async function open(previous='') {
  const r=await fetch(base+'/',{headers:{cookie:previous}});
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const get=(route,extra={})=>fetch(base+route,{...extra,headers:{cookie,...extra.headers}});
  check((await get('/api/images')).status===403,'Catálogo cerrado al entrar');
  let answer;
  for(let k=0;k<=fake.intervalos.length;k++) answer=await (await get('/api/access/tap',{method:'POST',body:JSON.stringify({time:k*175})})).json();
  assert.equal(answer.unlocked,true);
  const catalog=async()=> (await (await get('/api/images?seed=ensayo')).json()).items;
  return {cookie,get,catalog};
}
async function ui(){
  const require=createRequire(import.meta.url);
  const {chromium}=require(process.env.PLAYWRIGHT_DIR||'playwright');
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run']});
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  page.setDefaultTimeout(6500);
  const errors=[];page.on('pageerror',e=>errors.push(e.name));
  await page.addInitScript(()=>{ localStorage.setItem('visualizador-last-first','ficticia.png');sessionStorage.setItem('visualizador-last-first','ficticia.png'); });
  const isClean=()=>page.evaluate(()=>!localStorage.length&&!sessionStorage.length);
  const enter=async()=>{
    for(let k=0;k<=fake.intervalos.length;k++){await page.touchscreen.tap(165,290);await wait(115);}
    await page.waitForFunction(()=>document.querySelector('#viewer-content img')?.naturalWidth>0);
    return page.locator('#viewer-content img').getAttribute('src');
  };
  await page.goto(base+'/');
  check(await isClean(),'Retirada de la referencia antigua en los dos almacenes del navegador');
  const first=await enter();let images=0,videos=0;
  for(let i=1;i<=5;i++) {
    if(i>1) await page.locator('#viewer-next').click();
    await page.waitForFunction(n=>document.querySelector('#viewer-position').textContent===n+' / 5',i);
    const media=page.locator('#viewer-content .current-media');
    if((await media.evaluate(m=>m.tagName))==='VIDEO'){
      const good=await media.evaluate(async el=>{
        el.muted=true;await el.play();
        for(let k=0;k<50&&!el.ended;k++) await new Promise(ok=>setTimeout(ok,115));
        return el.ended && el.currentSrc.includes('&copy=')&&el.getVideoPlaybackQuality().totalVideoFrames>24 && !el.error;
      });
      if(good)videos++;
    } else {await page.waitForFunction(()=>document.querySelector('#viewer-content img')?.naturalWidth>0);images++;}
  }
  check(images===3&&videos===2,'Chrome móvil emulado, tres fotos y dos copias reproducidas hasta el final');
  await page.keyboard.press('ArrowLeft');await page.waitForFunction(()=>document.querySelector('#viewer-position').textContent==='4 / 5');
  check(await isClean()&&errors.length===0,'Navegación hacia atrás sin persistir nombres ni producir errores');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await wait(300);
  check(await isClean()&&await page.locator('#construction-screen').isVisible()&&await page.locator('#viewer-content > *').count()===0&&
    await page.evaluate(async()=> (await fetch('/api/info')).status===403),'Pérdida de foco, sesión bloqueada y pantalla limpia');
  await page.reload();const second=await enter();
  check(first!==second&&await isClean(),'La nueva visita comienza con otra foto sin guardar rutas en el navegador');
  await browser.close();browser=null;
}
try {
  mk(pub);mk(cfg);mk(library);
  fs.cpSync(p(home,'App'),app,{recursive:true});
  const before=snapshot(app);
  write(file,{images_folder:library,host:'127.0.0.1',port:17867});write(access,fake);
  const scan=p(pub,'Pruebas','privacidad.mjs');mk(path.dirname(scan));
  fs.copyFileSync(p(home,'Pruebas','privacidad.mjs'),scan);
  run(process.execPath,[scan]);
  const dummy=p(pub,'config.json');write(dummy,{simulado:true});
  run(process.execPath,[scan],1);fs.unlinkSync(dummy);
  check(true,'El filtro admite el código limpio y bloquea configuración privada');
  const media=p(library,'Álbum secreto');mk(media);
  for(const [name,color] of [['Foto #1.png','blue'],['Otra & 2.jpg','green'],['Foto 3.png','pink']]) {
    ff('-f','lavfi','-i','color=c='+color+':s=160x120','-frames:v','1','-threads','1',p(media,name));
  }
  for(const [name,codec] of [['Prueba A.mov','mpeg4'],['Prueba B.mp4','libx264']]){
    ff('-f','lavfi','-i','testsrc2=s=240x160:r=24','-f','lavfi','-i','sine=frequency=750',
       '-t','2','-threads','2','-pix_fmt','yuv420p','-c:v',codec,'-c:a',codec==='mpeg4'?'pcm_s16le':'aac',p(media,name));
  }
  fs.writeFileSync(p(media,'ignorar.txt'),'no es un medio');
  const original=snapshot(library);
  const missing=prep(1,{env:{...process.env,FFMPEG_PATH:p(workspace,'ausente')}});
  check(missing.codigo==='FALTAN_HERRAMIENTAS','La falta de dependencias se informa sin procesar archivos');
  const result=prep();
  check(result.fotos===3&&result.preparadas===2&&!result.fallos,'Preparación desde la ubicación privada predeterminada');
  const initial=snapshot(copies);const cached=prep();
  check(initial.length===2&&cached.reutilizadas===2&&cached.preparadas===0,'Segunda ejecución sin reconversión');
  assert.deepEqual(initial,snapshot(copies));
  for(const [name] of initial){
    const r=JSON.parse(run('ffprobe',['-v','error','-show_entries','stream=codec_name:format=duration','-of','json',p(copies,name)]));
    check(r.streams.map(s=>s.codec_name).join(',')==='h264,aac'&&Number(r.format.duration)>1.9,'Video H.264 y audio AAC durante el tiempo esperado');
  }
  await start();const first=await open();const items=await first.catalog();
  const linked=items.filter(i=>i.originalUrl);
  check(items.length===5&&linked.length===2,'Catálogo completo con las dos copias enlazadas');
  const queryUrl=linked[0].url;
  const range=await first.get(queryUrl,{headers:{range:'bytes=100-499'}});
  check(range.status===206&&(await range.arrayBuffer()).byteLength===400,'Lectura de fragmento de video');
  await first.get('/api/access/lock',{method:'POST'});
  check((await first.get(queryUrl)).status===403,'Sesión cerrada sin acceso a medios');
  const reopened=await open(first.cookie);
  check((await reopened.catalog())[0].url!==items[0].url,'No se repite la primera imagen incluso con el mismo orden inicial');
  if(process.argv.includes('--navegador'))await ui();
  await stop();
  assert.deepEqual(original,snapshot(library));
  const renamed=p(workspace,'Movida de prueba');
  assert.equal(path.dirname(library),workspace);assert.equal(path.dirname(renamed),workspace);
  fs.renameSync(library,renamed);library=renamed;
  const folder=p(library,'Álbum secreto');
  fs.renameSync(p(folder,'Prueba A.mov'),p(folder,'Otro título.mov'));
  const moved=snapshot(library);
  await start();const session=await open();const aliases=await session.catalog();
  check(aliases.filter(i=>i.originalUrl).length===2,'El visor reconoce ambas copias tras cambiar ruta y nombre sin reindexar');
  const relink=prep();
  check(relink.reutilizadas===2&&relink.preparadas===0,'La preparación reasocia los contenidos sin volver a convertir');
  assert.deepEqual(initial,snapshot(copies));
  const oldUrls=aliases.filter(i=>i.originalUrl).map(i=>i.url);
  const target=p(copies,initial[0][0]);const other=p(copies,initial[1][0]);
  const old=fs.readFileSync(target);fs.writeFileSync(target,old.subarray(0,64));
  const url=oldUrls.find(s=>s.includes(initial[0][0]));
  const bad=await session.get(url);
  check(bad.status===404,'Se rechaza una copia truncada de 64 bytes aunque se hubiera consultado antes');
  const fallback=await session.catalog();
  check(fallback.filter(i=>i.originalUrl).length===1&&fallback.filter(i=>i.kind==='video').length===2,'El original sigue disponible cuando falla su copia');
  const damaged=prep(1);
  check(damaged.reutilizadas===1&&damaged.fallos===1&&damaged.pendientes.length===1&&fs.statSync(target).size===64,'Daño registrado como pendiente sin sustituir el archivo');
  const modified=fs.readFileSync(other);modified[modified.length-20]^=1;fs.writeFileSync(other,modified);
  check((await session.get(oldUrls.find(s=>s.includes(initial[1][0])))).status===404,'Se detecta una alteración de un byte del mismo tamaño');
  await stop();
  assert.deepEqual(moved,snapshot(library));assert.deepEqual(before,snapshot(app));
  check(true,'Cero escrituras en los originales y en el código durante el procesamiento');
  check(['Funcionamiento','Errores','Migraciones','Optimización','Integridad'].every(n=>fs.statSync(p(logs,n)).isDirectory()),'Cinco categorías privadas de auditoría');
  const logFiles=list(logs);const contents=logFiles.map(n=>fs.readFileSync(p(logs,n),'utf8')).join('\n');
  const all=output+contents;
  check(!['Álbum secreto','Prueba A','Otro título','Prueba B','Foto #1','127.0.0.1','visualizador_session','Galería temporal','?path=',workspace].some(s=>all.includes(s)),'Registros de prueba y consola sin rutas, nombres, cookies ni direcciones');
  const rows=logFiles.filter(n=>n.endsWith('.jsonl')).flatMap(n=>fs.readFileSync(p(logs,n),'utf8').trim().split('\n').map(s=>JSON.parse(s)));
  check(rows.every(r=>r.proceso&&r.ejecucion&&r.fecha&&r.operacion&&r.resultado&&Number.isInteger(r.duracionMs)&&'codigo' in r&&'recurso' in r)&&
    [200,206,403,404].every(s=>rows.some(r=>r.http===s)),'Auditoría con fecha, proceso, duración, resultado, código y estados HTTP');
  check(logFiles.filter(n=>n.endsWith('.json')).length===5,'Informe individual de las cinco ejecuciones, incluidas las fallidas');
  console.log('Comprobaciones satisfactorias: '+checks.length);
} finally {
  if(browser) await browser.close();
  await stop();
  const safeRoot=fs.realpathSync(workspace);
  if(path.dirname(safeRoot)===fs.realpathSync(os.tmpdir()) && /^galeria-[a-zA-Z0-9]{6}$/.test(path.basename(safeRoot))&&!fs.lstatSync(workspace).isSymbolicLink()){
    fs.rmSync(safeRoot,{recursive:true,maxRetries:3,retryDelay:200});
  }
}
