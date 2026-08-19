// Netlify Function: /.netlify/functions/download?src=<media_url>&name=kd_xxxxxxxx.mp4
// Streams the media file back with Content-Disposition so the browser saves it
// with the exact random filename (CDNs send no CORS header, so client-side
// fetch() cannot name the file).
import { Readable } from 'stream';
import { mediaFetchOptions } from '../../shared/kd-core.js';

const ALLOWED_EXT = ['mp4', 'mp3', 'jpg', 'jpeg', 'png'];
const MAX_BYTES = 400 * 1024 * 1024;

function sanitizeName(raw) {
  let n = String(raw || '')
    .replace(/[\\\/\u0000-\u001f]/g, '')
    .trim();
  const m = n.match(/^kd_[a-z0-9]{6,16}\.(mp4|mp3|jpe?g|png)$/i);
  if (!m) {
    n =
      'kd_' +
      Math.random()
        .toString(36)
        .slice(2, 10)
        .padEnd(8, '0')
        .slice(0, 8) +
      '.' +
      ALLOWED_EXT[0];
  }
  return n;
}

function contentTypeFor(name, upstreamType) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map = { mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
  if (upstreamType && upstreamType !== 'application/octet-stream') return upstreamType.split(';')[0];
  return map[ext] || 'application/octet-stream';
}

export const handler = async (event) => {
  const q = event.queryStringParameters || {};
  const src = q.src;
  const name = sanitizeName(q.name);

  const bad = (statusCode, msg) => ({
    statusCode,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ ok: false, error: msg }),
  });

  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
      body: '',
    };
  }

  if (!src || !/^https?:\/\//i.test(src)) {
    return bad(400, '缺少有效的 src 参数');
  }

  let upstream;
  try {
    upstream = await fetch(src, mediaFetchOptions(src));
  } catch {
    return bad(502, '下载源无法访问，请稍后再试');
  }
  if (!upstream.ok) {
    return bad(upstream.status >= 400 ? 502 : 500, `下载源返回 ${upstream.status}`);
  }

  const clen = upstream.headers.get('content-length');
  if (clen && Number(clen) > MAX_BYTES) {
    return bad(413, '文件过大，超出免费额度限制');
  }

  const headers = {
    'Content-Type': contentTypeFor(name, upstream.headers.get('content-type')),
    'Content-Disposition': `attachment; filename="${name}"`,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  };

  // Stream when possible (memory-light, starts early); fall back to a full buffer.
  let body;
  if (upstream.body && typeof Readable.fromWeb === 'function') {
    body = Readable.fromWeb(upstream.body);
  } else {
    body = Buffer.from(await upstream.arrayBuffer());
    if (body.length) headers['Content-Length'] = String(body.length);
  }

  return { statusCode: 200, headers, body };
};
