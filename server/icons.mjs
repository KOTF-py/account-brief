import {attributes, createSiteReader, plain} from './article.mjs';

const signature = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');

// Check the actual raster container. Some publishers label PNG favicons as ICO.
// Never relay HTML, SVG or a remote content type to the browser.
function png(bytes, width, height) {
  if (bytes.length < 57 || !bytes.subarray(0,16).equals(signature)) return false;
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  if (Math.min(w,h) < 8 || Math.max(w,h) > 1024 || w > h*3 || h > w*3) return false;
  if (width && (width !== w || height !== h)) return false;
  let pixels = false;
  for (let i=33; i+12<=bytes.length;) {
    const size = bytes.readUInt32BE(i), tag = bytes.toString('latin1',i+4,i+8);
    i += size + 12;
    if (tag === 'acTL' || tag === 'IHDR') return false;
    if (tag === 'IDAT' && size) pixels = true;
    if (tag === 'IEND') return pixels && size === 0 && i === bytes.length;
  }
  return false;
}

function raster(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  if (png(bytes)) return {type:'image/png',bytes};
  if (bytes.length < 22 || bytes.readUInt32LE(0)!==65536) return null;
  const count = bytes.readUInt16LE(4);
  if (!count || count > 16 || bytes.length < 6+16*count) return null;
  for (let n=0; n<count; n++) {
    const i=6+n*16, width=bytes[i]||256, height=bytes[i+1]||256;
    const size=bytes.readUInt32LE(i+8), start=bytes.readUInt32LE(i+12);
    if (start < 6+16*count || size < 40 || start+size > bytes.length) return null;
    const frame = bytes.subarray(start,start+size);
    if (png(frame,width,height)) continue;
    // Classic Windows ICO stores a BITMAPINFOHEADER with a doubled height for the mask.
    if (frame.readUInt32LE(0)!==40 || frame.readUInt32LE(4)!==width || frame.readUInt32LE(8)!==2*height ||
        frame.readUInt16LE(12)!==1 || ![1,4,8,16,24,32].includes(frame.readUInt16LE(14)) ||
        frame.readUInt32LE(16)!==0 || size < 40+Math.ceil(width*frame.readUInt16LE(14)/32)*4*height) return null;
  }
  return {type:'image/x-icon',bytes};
}

function candidates(page,domain) {
  if (page.nofollow || !['text/html','application/xhtml+xml'].includes(page.type)) return [];
  const urls = new Map();
  const head = page.body.slice(0,128*1024).replace(/<!--[^]*?(?:-->|$)/g,'')
    .replace(/<(script|style|template|noscript)\b[^]*?(?:<\/\1\s*>|$)/ig,'')
    .split(/<\/head\s*>|<body\b/i,1)[0];
  for (const [tag] of head.matchAll(/<(?:link|meta)\s[^<>]{1,2048}>/ig)) {
    const a=attributes(tag);
    if (/^(robots|accountgraph)$/i.test(a.name) && /\b(?:nofollow|none)\b/i.test(a.content)) return [];
    if (!a.href || !/(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/i.test(a.rel) ||
        /\b(?:nofollow|ugc|sponsored)\b/i.test(a.rel) || /svg/i.test(a.type)) continue;
    const url=URL.parse(plain(a.href),page.url);
    if (!url || url.protocol!=='https:' || url.username || url.password || url.port ||
        (url.hostname!==domain && !url.hostname.endsWith('.'+domain)) ||
        /\.(?:svgz?|gif|webp|jpe?g)$/i.test(url.pathname) ||
        (url.search && !/^\?(?:(?:v|ver|version)=)?[\w.-]{1,64}$/i.test(url.search))) continue;
    url.hash='';
    const size=Number(a.sizes?.match(/^(\d{1,4})x/i)?.[1]) || (/apple-touch/i.test(a.rel)?180:16);
    const rank = (size > 512 ? 0 : Math.min(size,192)) + (/\.png$/i.test(url.pathname) ? 256 : 0);
    urls.set(url.href,Math.max(rank,urls.get(url.href) || 0));
  }
  const fallback=new URL('/favicon.ico',page.url).href;
  const best = [...urls].sort((a,b)=>b[1]-a[1]).slice(0,2).map(([url])=>url);
  return [...new Set([...best,fallback])];
}

export async function fetchIcon(domain,{signal}={}) {
  const timeout=AbortSignal.timeout(12000);
  const stop=signal ? AbortSignal.any([signal,timeout]) : timeout;
  try {
    const read=createSiteReader(domain,{signal:stop});
    let page;
    for (const host of [domain,'www.'+domain]) {
      if (stop.aborted) return null;
      page=await read('https://'+host+'/').catch(()=>null);
      if (page) break;
    }
    if (!page) return null;
    for (const url of candidates(page,domain.toLowerCase().replace(/^www\./,''))) {
      if (stop.aborted) break;
      const response=await read(url,{icon:true}).catch(()=>null);
      const image=raster(response?.bytes);
      if (image) return image;
    }
  } catch { /* Invalid, restricted or offline site. The UI supplies a local fallback. */ }
  return null;
}
