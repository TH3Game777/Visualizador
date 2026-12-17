import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { privateConfig, privateSpace, loadSettings, failure, codeOf } from './privado.mjs';
import { openIndex, digest } from './indice.mjs';
import { promisify } from 'node:util';
import { isInside, mediaExtensions, videoExtensions, walkMedia } from './media-files.mjs';

const run = promisify(execFile);
const configFile = path.resolve(process.argv[2] || privateConfig);
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';
const localImage = 'personal-music-video-stream:ffmpeg';
const executableOptions = { windowsHide: true, maxBuffer: 1024 * 1024 };
const scaleForPhone = "scale='min(iw,if(gte(iw,ih),1920,1080))':'min(ih,if(gte(iw,ih),1080,1920))':force_original_aspect_ratio=decrease:force_divisible_by=2";

async function videoTools(root, output) {
  try {
    await Promise.all([ffmpeg, ffprobe].map((command) => run(command, ['-version'], { ...executableOptions, timeout: 10000 })));
    return { ffmpeg, ffprobe, run, input: (file) => file, output: (file) => file };
  } catch {
    if (!process.env.FFMPEG_PATH && !process.env.FFPROBE_PATH && !root.includes(',') && !output.includes(',')) {
      try {
        await run('docker', ['image', 'inspect', localImage, '--format', '{{.Id}}'], { ...executableOptions, timeout: 10000 });
        return {
          ffmpeg: 'ffmpeg', ffprobe: 'ffprobe',
          input: (file) => isInside(output,file) ? '/copies/'+path.basename(file) : '/input/' + path.relative(root, file).split(path.sep).join('/'),
          output: (file) => '/copies/' + path.basename(file),
          run: (command, args, options) => run('docker', [
            'run', '--rm', '--pull=never', '--network=none',
            '--mount', 'type=bind,source=' + root + ',target=/input,readonly',
            '--mount', 'type=bind,source=' + output + ',target=/copies',
            '--entrypoint', command, localImage, ...args,
          ], options),
        };
      } catch {
        // The fallback uses only the existing local image.
      }
    }
    return null;
  }
}

async function probe(tools, source) {
  const { stdout } = await tools.run(tools.ffprobe, [
    '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-show_entries', 'stream=index,codec_type,codec_name,pix_fmt,width,height,color_transfer,duration:stream_disposition=attached_pic:stream_side_data=side_data_type:format=bit_rate,duration',
    '-of', 'json', tools.input(source),
  ], { ...executableOptions, timeout: 30000 });
  return JSON.parse(stdout);
}


const tracks = (probe,kind) => (probe.streams||[]).filter(s=>s.codec_type===kind&&!s.disposition?.attached_pic);
async function validate(tools,file,original) {
  const output = await probe(tools,file);
  const [v] = tracks(output,'video');
  if (!v || v.codec_name!=='h264' || !v.width || !v.height || v.pix_fmt!=='yuv420p') throw failure('VIDEO_INVALIDO');
  const audios=tracks(output,'audio');
  const before=tracks(original,'audio');
  if (audios.length!==before.length || audios.some(a=>a.codec_name!=='aac')) throw failure('AUDIO_INVALIDO');
  const compare=(a,b,required=false)=>{
    const left=Number(a), right=Number(b);
    if (!required && (!Number.isFinite(left)||!Number.isFinite(right))) return;
    if (!(left>0 && right>0) || Math.abs(left-right)>0.5) throw failure('DURACION_INVALIDA');
  };
  compare(original.format?.duration,output.format?.duration,true);
  compare(tracks(original,'video')[0].duration,v.duration);
  before.forEach((a,i)=>compare(a.duration,audios[i].duration));
  await tools.run(tools.ffmpeg,['-v','error','-nostdin','-xerror','-err_detect','explode','-protocol_whitelist','file,pipe',
    '-threads','2','-i',tools.input(file),'-map','0:v:0','-map','0:a?','-f','null','-'],executableOptions);
}
async function prepare(tools,source,src,idx) {
  const original = await probe(tools,source);
  const {format}=original;
  const [video]=tracks(original,'video');
  if (!video) throw failure('SIN_VIDEO');
  const existing = await idx.verified(src,true);
  if (existing) {
    await validate(tools,existing.target,original);
    await idx.unchanged(source,src);
    if (!await idx.verified(src,true)) throw failure('COPIA_CAMBIANTE');
    return 'existing';
  }
  const target=path.join(idx.copies,src.name);
  try { await fs.lstat(target); throw failure('COPIA_EN_REVISION'); }
  catch (error) { if (error.code!=='ENOENT') throw error; }
  const streams=original.streams;
  const hdr = ['smpte2084', 'arib-std-b67'].includes(video.color_transfer)
    || video.side_data_list?.some((data) => /DOVI|Dolby Vision|Mastering display/i.test(data.side_data_type || ''));
  if (hdr) return 'hdr';
  const audio = streams.filter((stream) => stream.codec_type === 'audio');
  const fits = Math.max(video.width, video.height) <= 1920 && Math.min(video.width, video.height) <= 1080;
  const videoFits = video.codec_name === 'h264' && video.pix_fmt === 'yuv420p'
    && fits && Number(format?.bit_rate) > 0 && Number(format.bit_rate) <= 6500000;
  const temporary = path.join(idx.copies, randomUUID() + '.partial.mp4');
  try {
    await tools.run(tools.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
      '-xerror', '-i', tools.input(source), '-map', '0:' + video.index, '-map', '0:a?', '-map_metadata', '-1', '-map_chapters', '-1',
      ...(videoFits ? ['-c:v', 'copy'] : [
        '-threads','2','-vf', scaleForPhone, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium',
        '-crf', '19', '-maxrate', '6M', '-bufsize', '12M',
      ]),
      ...(audio.every((stream) => stream.codec_name === 'aac') ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k']),
      '-movflags', '+faststart', tools.output(temporary),
    ], executableOptions);
    const checksum=await digest(temporary);
    await validate(tools,temporary,original);
    await idx.unchanged(source,src);
    if (await digest(temporary)!==checksum) throw failure('COPIA_CAMBIANTE');
    // En Windows el volumen puede no admitir enlaces. El índice solo habilita copias verificadas.
    await fs.copyFile(temporary,target,fs.constants.COPYFILE_EXCL);
    if (await digest(target)!==checksum) throw failure('TRANSFERENCIA_INCOMPLETA');
    idx.record(src,'ok',checksum);
    return 'prepared';
  } finally {
    await fs.unlink(temporary).catch(error=>{if(error.code!=='ENOENT') throw error;});
  }
}

const start=Date.now();
let space;
async function main() {
  space=privateSpace(configFile,'preparador');
  const {root}=loadSettings(configFile,space);
  const idx=openIndex(space);
  const counts={images:0,prepared:0,existing:0,hdr:0,failed:0,unreadable:0};
  const pending=[];
  let fatal;
  try {
    const tools=await videoTools(root,idx.copies);
    if (!tools) throw failure('FALTAN_HERRAMIENTAS');
    space.log('Optimización','inicio','ok',start);
    for await (const {filename,extension} of walkMedia(root,mediaExtensions,idx.copies,()=>{counts.unreadable++;})) {
      const at=Date.now();
      let src;
      const video=videoExtensions.has(extension);
      try {
        const file=await fs.realpath(filename);
        if (!isInside(root,file)) throw failure('FUERA_DE_BIBLIOTECA');
        src=await idx.identify(file);
        const status=video ? await prepare(tools,file,src,idx) : 'images';
        counts[status]++;
        space.log('Integridad',status==='images'?'indexar_imagen':status==='hdr'?'conservar_hdr':status==='existing'?'validar_existente':'validar_nueva',status==='hdr'?'omitido':'ok',at,{media:src.id});
      } catch (error) {
        counts.failed++;
        const id=src?.id || idx.token(filename);
        if (src && video) idx.pending(src,codeOf(error));
        pending.push({id,codigo:codeOf(error)});
        space.log('Integridad','revisar_archivo','pendiente',at,{error,media:id});
      }
    }
  } catch (error) {fatal=error;throw error;}
  finally {
    idx.close();
    const bad=Boolean(fatal || counts.failed || counts.unreadable);
    const error=fatal || (bad?failure('REVISION_PENDIENTE'):null);
    const report={fecha:new Date().toISOString(),ejecucion:space.id,proceso:'preparador',duracionMs:Date.now()-start,
      resultado:bad?'pendiente':'ok',codigo:error?codeOf(error):null,
      fotos:counts.images,preparadas:counts.prepared,reutilizadas:counts.existing,
      hdrOriginales:counts.hdr,fallos:counts.failed,carpetasNoLegibles:counts.unreadable,pendientes:pending};
    await fs.writeFile(path.join(space.logs,'Optimización',space.id+'.json'),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
    space.log('Optimización','fin',report.resultado,start,{error});
    console.log(JSON.stringify(report));
    if (bad) process.exitCode=1;
  }
}
main().catch(error=>{
  try {space?.log('Errores','preparar','error',start,{error});} catch {}
  console.error('Preparación interrumpida ('+codeOf(error)+'). Revisa la configuración privada, FFmpeg y FFprobe.');
  process.exitCode=1;
});
