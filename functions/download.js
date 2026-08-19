// Cloudflare Pages Function: /download?src=<media_url>&name=kd_xxxxxxxx.mp4
// Streams the media file back with Content-Disposition so the browser saves it
// with the exact random filename the user wants (CDNs here send no CORS header,
// so a client-side fetch() cannot name the file itself).
import { mediaFetchOptions } from '../shared/kd-core.js';

const ALLOWED_EXT = ['mp4', 'mp3', 'jpg', 'jpeg', 'png'];
const MAX_BYTES = 400 * 1024 * 1024; // safety cap (~400MB)

function sanitizeName(raw) {
  let n = String(raw || '')
    .replace(/[\\\/\u0000-\u001f]/g, '')
    .trim();
  // keep only the safe pattern kd_xxxxxxxx.ext, else fall back to a fresh name
  const m = n.match(/^kd_[a-z0-9]{6,16}\.(mp4|mp3|jpe?g|png)$/i);
  if (!m) {
    const ext = ALLOWED_EXT[0];
    n = 'kd_' + Math.random().toString(36).slice(2, 10).padEnd(8, '0').slice(0, 8) + '.' + ext;
  }
  return n;
}

function contentTypeFor(name, upstreamType) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map = { mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
  if (upstreamType && upstreamType !== 'application/octet-stream') return upstreamType.split(';')[0];
  return map[ext] || 'application/octet-stream';
}

export default async (request) => {
  const u = new URL(request.url);
  const src = u.searchParams.get('src');
  const name = sanitizeName(u.searchParams.get('name'));

  if (!src || !/^https?:\/\//i.test(src)) {
    return new Response(JSON.stringify({ ok: false, error: '缺少有效的 src 参数' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let upstream;
  try {
    upstream = await fetch(src, mediaFetchOptions(src));
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: '下载源无法访问，请稍后再试' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (!upstream.ok) {
    return new Response(JSON.stringify({ ok: false, error: `下载源返回 ${upstream.status}` }), {
      status: upstream.status >= 400 ? 502 : 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const clen = upstream.headers.get('content-length');
  if (clen && Number(clen) > MAX_BYTES) {
    return new Response(JSON.stringify({ ok: false, error: '文件过大，超出免费额度限制' }), {
      status: 413,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const headers = {
    'Content-Type': contentTypeFor(name, upstream.headers.get('content-type')),
    'Content-Disposition': `attachment; filename="${name}"`,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  };
  if (clen) headers['Content-Length'] = clen;

  // Stream the upstream body straight through (memory-light).
  return new Response(upstream.body, { status: 200, headers });
};
