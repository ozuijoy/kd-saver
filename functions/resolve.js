// Cloudflare Pages Function: /resolve
// POST { "url": "https://v.douyin.com/xxxx/" } -> normalized media result
import { resolve } from '../shared/kd-core.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS });
}

export default async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'POST') {
    return json({ ok: false, error: '请使用 POST 请求' }, 405);
  }
  let url;
  try {
    const body = await request.json();
    url = body && body.url;
  } catch {
    return json({ ok: false, error: '请求体需要是 JSON 格式' }, 400);
  }
  if (!url) {
    return json({ ok: false, error: '缺少 url 参数' }, 400);
  }
  try {
    const result = await resolve(url);
    return json({ ok: true, ...result });
  } catch (e) {
    return json({ ok: false, error: (e && e.message) || '解析失败，请稍后再试' }, 400);
  }
};
