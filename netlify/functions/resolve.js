// Netlify Function: /.netlify/functions/resolve
// POST { "url": "https://v.douyin.com/xxxx/" } -> normalized media result
import { resolve } from '../../shared/kd-core.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function json(statusCode, body) {
  return { statusCode, headers: CORS, body: JSON.stringify(body) };
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return json(405, { ok: false, error: '请使用 POST 请求' });
  }
  let url;
  try {
    const raw = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body) : '';
    url = JSON.parse(raw).url;
  } catch {
    return json(400, { ok: false, error: '请求体需要是 JSON 格式' });
  }
  if (!url) {
    return json(400, { ok: false, error: '缺少 url 参数' });
  }
  try {
    const result = await resolve(url);
    return json(200, { ok: true, ...result });
  } catch (e) {
    return json(400, { ok: false, error: (e && e.message) || '解析失败，请稍后再试' });
  }
};
