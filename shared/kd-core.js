// =============================================================================
// kd-saver  ·  shared/kd-core.js
// -----------------------------------------------------------------------------
// Platform-agnostic resolution core. Runs on BOTH Netlify Functions and
// Cloudflare Pages Functions. Depends only on the global `fetch` that both
// runtimes provide (no Node/Cloudflare-specific APIs here).
//
// Returns a normalized result:
//   {
//     platform: 'douyin' | 'kuaishou',
//     id: string,
//     title: string,
//     author: string,
//     media: [
//       { type: 'video', url, ext, note? },
//       { type: 'audio', url, ext },
//       { type: 'image', url, ext, index? }
//     ]
//   }
//
// NOTE: these platforms rotate their markup / anti-bot frequently. The parsers
// below are defensive (recursive search, multi-URL fallbacks) so they keep
// working across minor changes; if a platform ships a big change, only this
// file needs updating.
// =============================================================================

const UA_MOBILE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const RE_DY = /douyin\.com|iesdouyin\.com|amemv\.com/i;
const RE_KS = /kuaishou\.com|gifshow\.com|chenzhongtech\.com|kwai\.com|kwaicdn\.com/i;

export function detectPlatform(url = '') {
  if (RE_DY.test(url)) return 'douyin';
  if (RE_KS.test(url)) return 'kuaishou';
  return null;
}

// ---------------------------------------------------------------------------
// low-level helpers
// ---------------------------------------------------------------------------
async function fetchText(url, opts = {}) {
  const { ua = UA_MOBILE, referer, method = 'GET', headers = {} } = opts;
  const res = await fetch(url, {
    method,
    redirect: 'follow',
    headers: {
      'User-Agent': ua,
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      ...(referer ? { Referer: referer } : {}),
      ...headers,
    },
  });
  if (!res.ok) {
    throw new Error(`上游请求失败 (HTTP ${res.status})`);
  }
  return res.text();
}

/** Follow a single redirect and return the revealed target URL. */
async function resolveRedirect(url) {
  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': UA_MOBILE, Accept: 'text/html,*/*' },
    });
  } catch {
    return url;
  }
  const st = res.status;
  const loc = res.headers.get('location');
  // Always drain so the socket isn't left in a half-open state.
  try {
    if (res.body) res.body.cancel ? await res.body.cancel() : await res.text();
  } catch {
    /* ignore */
  }
  if (loc && st >= 300 && st < 400) {
    try {
      return new URL(loc, url).toString();
    } catch {
      return loc;
    }
  }
  return url;
}

/**
 * Find the first descendant object that has ALL of `keys`.
 * Used to robustly locate data nodes regardless of wrapper nesting.
 */
function findObjWith(o, keys) {
  if (!o || typeof o !== 'object') return null;
  if (keys.every((k) => k in o)) return o;
  const vals = Array.isArray(o) ? o : Object.values(o);
  for (const v of vals) {
    const r = findObjWith(v, keys);
    if (r) return r;
  }
  return null;
}

/** Extract the first usable string URL from a douyin-style url node. */
function firstUrl(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    for (const x of node) {
      const u = firstUrl(x);
      if (u) return u;
    }
    return '';
  }
  if (typeof node === 'object') {
    if (Array.isArray(node.url_list)) {
      for (const u of node.url_list) if (typeof u === 'string') return u;
    }
    for (const k of ['url', 'uri', 'src']) {
      if (node[k]) {
        const u = firstUrl(node[k]);
        if (u) return u;
      }
    }
  }
  return '';
}

function cleanUrl(u) {
  if (!u) return '';
  u = u.replace(/^https?:\/\/aweme\.snssdk\.com\/aweme\/v1\/playwm/, 'https://aweme.snssdk.com/aweme/v1/play');
  // turn relative play paths into absolute
  if (u.startsWith('/aweme/v1/play')) {
    u = 'https://aweme.snssdk.com' + u;
  }
  return u;
}

// ---------------------------------------------------------------------------
// DOUYIN (抖音)
// ---------------------------------------------------------------------------
function pickDouyinId(url) {
  let m = url.match(/(?:share\/video|video|note|share\/note)\/(\d{6,})/);
  if (m) return m[1];
  m = url.match(/modal_id=(\d{6,})/);
  if (m) return m[1];
  m = url.match(/\/(\d{15,25})(?:[/?#]|$)/);
  if (m) return m[1];
  return null;
}

function extractRouterData(html) {
  const m = html.match(
    /window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*;\s*(?:<\/script>|$)/
  );
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function findAwemeDetail(o) {
  if (!o || typeof o !== 'object') return null;
  if (
    o.video &&
    typeof o.video === 'object' &&
    (o.video.play_addr || o.video.playApi || o.video.bit_rate) &&
    (o.music || o.author || o.desc || o.images || o.desc !== undefined)
  ) {
    return o;
  }
  const vals = Array.isArray(o) ? o : Object.values(o);
  for (const v of vals) {
    const r = findAwemeDetail(v);
    if (r) return r;
  }
  return null;
}

async function resolveDouyin(input) {
  let id = pickDouyinId(input);
  if (!id) {
    const final = await resolveRedirect(input.trim());
    id = pickDouyinId(final);
  }
  if (!id) {
    throw new Error('无法从链接中解析出抖音视频 ID');
  }

  // The mobile share page is the most reliable, CORS-free source of _ROUTER_DATA.
  let html;
  try {
    html = await fetchText(`https://www.iesdouyin.com/share/video/${id}/`, {
      ua: UA_MOBILE,
      referer: 'https://www.iesdouyin.com/',
    });
  } catch (e) {
    throw new Error('无法访问抖音分享页，请稍后再试');
  }

  const routerData = extractRouterData(html);
  const detail = findAwemeDetail(routerData);

  if (!detail) {
    // The id is real but the page gave no detail — surface a friendly message.
    throw new Error('未能解析到视频数据（可能是私密作品、已删除，或链接不完整）');
  }

  const media = [];

  // ---- video (prefer highest-quality variant, no watermark) ----
  const videoUrls = [];
  const bitRates = detail.video && Array.isArray(detail.video.bit_rate) ? detail.video.bit_rate : [];
  for (const br of bitRates) {
    const u = firstUrl(br && br.play_addr);
    if (u) videoUrls.push(cleanUrl(u));
  }
  const basePlay = firstUrl(detail.video && detail.video.play_addr);
  if (basePlay) videoUrls.push(cleanUrl(basePlay));
  if (detail.video && detail.video.playApi) {
    videoUrls.push(cleanUrl(detail.video.playApi));
  }
  // de-dupe
  const videoSeen = new Set();
  for (const u of videoUrls) {
    if (u && !videoSeen.has(u)) {
      videoSeen.add(u);
      media.push({ type: 'video', url: u, ext: 'mp4' });
    }
  }

  // ---- audio (original music, mp3) ----
  const audioUrl =
    firstUrl(detail.music && detail.music.play_url) ||
    (detail.music && detail.music.url) ||
    '';
  if (audioUrl) {
    media.push({ type: 'audio', url: cleanUrl(audioUrl), ext: 'mp3' });
  }

  // ---- images (image / carousel post) ----
  let images = null;
  if (Array.isArray(detail.images)) images = detail.images;
  else if (detail.image_post_info && Array.isArray(detail.image_post_info.images)) {
    images = detail.image_post_info.images;
  }
  if (Array.isArray(images) && images.length) {
    images.forEach((img, i) => {
      const u = firstUrl(img);
      if (u) media.push({ type: 'image', url: u, ext: 'jpg', index: i + 1 });
    });
  }

  // ---- cover (when it's a video and not already the first frame) ----
  const isImagePost = media.some((m) => m.type === 'image');
  if (!isImagePost) {
    const cover =
      firstUrl(detail.video && detail.video.cover) ||
      firstUrl(detail.video && detail.video.origin_cover) ||
      '';
    if (cover) media.push({ type: 'image', url: cover, ext: 'jpg', note: 'cover' });
  }

  return {
    platform: 'douyin',
    id,
    title: detail.desc || '',
    author: (detail.author && (detail.author.nickname || detail.author.unique_id)) || '',
    media,
  };
}

// ---------------------------------------------------------------------------
// KUAISHOU (快手)
// ---------------------------------------------------------------------------
function pickKsPhotoId(...urls) {
  for (const u of urls) {
    if (!u) continue;
    let m = u.match(/photoId=([A-Za-z0-9_]+)/);
    if (m) return m[1];
    m = u.match(/\/(?:fw\/)?photo\/([A-Za-z0-9_]+)/);
    if (m) return m[1];
    m = u.match(/\/photo\/([A-Za-z0-9_]+)/);
    if (m) return m[1];
  }
  return null;
}

function unescapeKs(s) {
  return s
    .replace(/\\u002F/gi, '/')
    .replace(/\\u003E/gi, '>')
    .replace(/\\\//g, '/');
}

const KS_MEDIA_HOST = /(yximgs|kwaicdn|kwimgs|oskwai|kwai|kwimgs|chenzhongtech|gifshow|kwaicdn|txmov)/i;
function isKsMediaUrl(u) {
  if (!/^https?:\/\//.test(u)) return false;
  if (/\)?$/.test(u) || /\/assets\//.test(u) || /data:/.test(u)) return false;
  return KS_MEDIA_HOST.test(u);
}

async function resolveKuaishou(input) {
  const original = input.trim();
  const final = await resolveRedirect(original);
  const photoId = pickKsPhotoId(original, final);
  if (!photoId) {
    throw new Error('无法从链接中解析出快手作品 ID');
  }

  // Prefer the exact redirect target (carries the right token + host);
  // fall back to well-known mobile hosts otherwise.
  const candidates = [];
  if (/\/fw\/photo\//.test(final) || /\/photo\//.test(final)) candidates.push(final);
  candidates.push(`https://m.gifshow.com/fw/photo/${photoId}`);
  candidates.push(`https://m.chenzhongtech.com/fw/photo/${photoId}?photoId=${photoId}`);

  let html = null;
  let lastErr = null;
  for (const c of candidates) {
    try {
      const h = await fetchText(c, {
        ua: UA_MOBILE,
        referer: 'https://www.kuaishou.com/',
      });
      if (h && h.length > 1500 && /INIT_STATE|photo|video/i.test(h)) {
        html = h;
        break;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (!html) {
    throw new Error('无法访问快手作品页，请稍后再试' + (lastErr ? '' : ''));
  }

  const u = unescapeKs(html);

  const media = [];

  // ---- video (mp4) ----
  const vids = [...new Set(u.match(/https?:\/\/[^\s"'\\]+?\.mp4[^\s"'\\]*/g) || [])].filter(isKsMediaUrl);
  if (vids.length) {
    media.push({ type: 'video', url: vids[0], ext: 'mp4' });
  }
  // m3u8 fallback (only some posts) — kept for completeness; download of m3u8
  // requires a transcoder, so we expose it as a "stream" note rather than a file.
  const m3u8 = (u.match(/https?:\/\/[^\s"'\\]+?\.m3u8[^\s"'\\]*/g) || []).filter(isKsMediaUrl);
  if (m3u8.length && !vids.length) {
    media.push({ type: 'video', url: m3u8[0], ext: 'm3u8', note: 'hls' });
  }

  // ---- cover / images ----
  const imgs = [...new Set(u.match(/https?:\/\/[^\s"'\\]+?\.(?:jpe?g|png)[^\s"'\\]*/g) || [])].filter(
    isKsMediaUrl
  );
  // Prefer the primary photo host (yximgs) cover; drop duplicates by base path.
  const seen = new Set();
  const cover = [];
  for (const v of imgs) {
    const b = v.split('?')[0];
    if (seen.has(b)) continue;
    seen.add(b);
    cover.push(v);
    if (cover.length >= 9) break;
  }
  const isImagePost = cover.length > 0 && !vids.length;
  cover.forEach((v, i) => {
    const ext = /\.png/i.test(v) ? 'png' : 'jpg';
    media.push({ type: 'image', url: v, ext, index: i + 1, note: isImagePost ? 'image' : 'cover' });
  });

  // ---- audio (mp3) — best effort, often absent for Kuaishou ----
  const mp3 = (u.match(/https?:\/\/[^\s"'\\]+?\.mp3[^\s"'\\]*/g) || []).filter(isKsMediaUrl);
  if (mp3.length) media.push({ type: 'audio', url: mp3[0], ext: 'mp3' });

  // ---- caption (best effort) ----
  const title = extractKsCaption(html);

  return {
    platform: 'kuaishou',
    id: photoId,
    title,
    author: '',
    media,
  };
}

function extractKsCaption(html) {
  const m = html.match(/window\.INIT_STATE\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
  if (m) {
    try {
      const data = JSON.parse(m[1]);
      const byKey = findObjValueByKey(data, 'caption');
      if (typeof byKey === 'string' && byKey.trim()) return byKey.trim();
      // fallback: first reasonably-long CJK string
      const cjk = findObjWithCjk(data);
      if (cjk) return cjk;
    } catch {
      /* fall through */
    }
  }
  return '快手作品';
}

function findObjValueByKey(o, key) {
  if (!o || typeof o !== 'object') return undefined;
  if (key in o && typeof o[key] === 'string') return o[key];
  const vals = Array.isArray(o) ? o : Object.values(o);
  for (const v of vals) {
    const r = findObjValueByKey(v, key);
    if (r !== undefined) return r;
  }
  return undefined;
}

function findObjWithCjk(o, best = { s: '' }) {
  if (typeof o === 'string') {
    if (/[\u4e00-\u9fff]/.test(o) && o.length > best.s.length && !/ttExplain|videoId|pkey/.test(o)) {
      best.s = o;
    }
    return best.s;
  }
  if (o && typeof o === 'object') {
    const vals = Array.isArray(o) ? o : Object.values(o);
    for (const v of vals) findObjWithCjk(v, best);
  }
  return best.s;
}

// ---------------------------------------------------------------------------
// public entry point
// ---------------------------------------------------------------------------
export async function resolve(input) {
  const url = (input || '').trim();
  if (!url) throw new Error('请粘贴一个抖音或快手链接');
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('链接需要以 http:// 或 https:// 开头');
  }
  const platform = detectPlatform(url);
  if (!platform) {
    throw new Error('暂不支持该链接（仅支持抖音 douyin.com 与快手 kuaishou.com）');
  }
  if (platform === 'douyin') return resolveDouyin(url);
  return resolveKuaishou(url);
}

/**
 * Headers / options to fetch the actual media file from its CDN.
 * Sends a mobile UA and a platform-appropriate Referer so the CDN doesn't 403.
 */
export function mediaFetchOptions(src = '') {
  const s = src.toLowerCase();
  const headers = {
    'User-Agent': UA_MOBILE,
    Accept: '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  if (/(douyin|snssdk|aweme|douyinvod|bytedance)/.test(s)) {
    headers.Referer = 'https://www.douyin.com/';
  } else if (/(kuaishou|kwai|kwimgs|oskwai|yximgs|chenzhongtech|gifshow|txmov)/.test(s)) {
    headers.Referer = 'https://www.kuaishou.com/';
  }
  return { headers, redirect: 'follow' };
}

export const UA = UA_MOBILE;
