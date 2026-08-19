/* kd-saver — frontend */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const urlInput = $('urlInput');
  const goBtn = $('goBtn');
  const pasteBtn = $('pasteBtn');
  const goLabel = goBtn.querySelector('.go-label');
  const spinner = goBtn.querySelector('.spinner');
  const errorMsg = $('errorMsg');
  const hintMsg = $('hintMsg');
  const platformBadge = $('platformBadge');
  const resultSection = $('resultSection');
  const resultMedia = $('resultMedia');
  const resPlatform = $('resPlatform');
  const resAuthor = $('resAuthor');
  const resTitle = $('resTitle');
  const dlGrid = $('dlGrid');
  const dlImages = $('dlImages');
  const dlImagesLabel = $('dlImagesLabel');
  const thumbGrid = $('thumbGrid');
  const dlAllBtn = $('dlAllBtn');
  const tipMsg = $('tipMsg');

  const RE_DY = /douyin\.com|iesdouyin\.com|amemv\.com/i;
  const RE_KS = /kuaishou\.com|gifshow\.com|chenzhongtech\.com|kwai\.com/i;

  // ------------------------------------------------------------------ utils
  function detectPlatform(s = '') {
    if (RE_DY.test(s)) return 'douyin';
    if (RE_KS.test(s)) return 'kuaishou';
    return null;
  }

  /** Pull the first URL out of arbitrary pasted share text. */
  function extractUrl(s = '') {
    const m = s.match(/https?:\/\/[^\s"'<>]+/i);
    return m ? m[0].replace(/[),.;]+$/, '') : s.trim();
  }

  /** kd_xxxxxxxx.<ext>  (8 random chars) */
  function randName(ext) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let r = '';
    for (let i = 0; i < 8; i++) r += chars[(Math.random() * chars.length) | 0];
    return 'kd_' + r + '.' + ext;
  }

  /** Resolve the functions base path for the current host (Netlify vs Cloudflare). */
  function apiBase() {
    const h = location.hostname;
    if (/(^|\.)netlify\.(app|com)$/.test(h) || /netlify\.app/.test(h)) return '/.netlify/functions';
    return '';
  }

  async function resolveApi(url) {
    const payload = JSON.stringify({ url });
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload };
    const primary = apiBase() + '/resolve';
    let res = await fetch(primary, init);
    if (res.status === 404) {
      // fallback to the other platform's route
      res = await fetch((apiBase() ? '' : '/.netlify/functions') + '/resolve', init);
    }
    return res;
  }

  function downloadProxyUrl(src, ext) {
    const name = randName(ext);
    return apiBase() + '/download?src=' + encodeURIComponent(src) + '&name=' + name;
  }

  /** Trigger a browser download by clicking a same-origin link (server sets the filename). */
  function triggerDownload(href) {
    const a = document.createElement('a');
    a.href = href;
    a.rel = 'noopener';
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // ------------------------------------------------------------------ state
  function setLoading(on) {
    spinner.hidden = !on;
    goLabel.textContent = on ? '解析中' : '解析';
    goBtn.disabled = on || !urlInput.value.trim();
    urlInput.disabled = on;
  }
  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.hidden = !msg;
  }
  function updateBadge() {
    const raw = urlInput.value.trim();
    const p = raw ? detectPlatform(extractUrl(raw)) : null;
    if (p) {
      platformBadge.hidden = false;
      platformBadge.textContent = p === 'douyin' ? '抖音' : '快手';
      platformBadge.classList.toggle('ks', p === 'kuaishou');
      goBtn.disabled = false;
    } else {
      platformBadge.hidden = true;
      goBtn.disabled = !raw;
    }
  }

  // ------------------------------------------------------------------ render
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function render(result) {
    const media = result.media || [];
    const video = media.find((m) => m.type === 'video' && m.ext !== 'm3u8');
    const hls = media.find((m) => m.type === 'video' && m.ext === 'm3u8');
    const audio = media.find((m) => m.type === 'audio');
    const images = media.filter((m) => m.type === 'image');
    const imagePost = images.length > 1 || images.some((m) => m.note === 'image');
    const cover = !imagePost ? images.find((m) => m.note === 'cover') || images[0] : null;

    // preview
    if (video) {
      resultMedia.innerHTML = `<video controls playsinline preload="metadata" src="${esc(video.url)}"></video>`;
    } else if (images.length) {
      resultMedia.innerHTML = `<img src="${esc(images[0].url)}" alt="preview" />`;
    } else if (audio) {
      resultMedia.innerHTML = `<audio controls src="${esc(audio.url)}" style="width:90%"></audio>`;
    } else {
      resultMedia.innerHTML = `<div class="empty">未找到可下载的媒体</div>`;
    }

    // head
    const plat = result.platform === 'douyin' ? '抖音' : '快手';
    resPlatform.textContent = plat;
    resPlatform.className = 'platform-badge sm' + (result.platform === 'kuaishou' ? ' ks' : '');
    resAuthor.textContent = result.author ? '@' + result.author : '';
    resTitle.textContent = result.title || (plat + '作品');

    // download buttons
    let html = '';
    if (video) {
      html += dlButton('🎬', '无水印视频', 'MP4', video.url, 'mp4');
    }
    if (hls) {
      html += dlButton('📺', '视频 (HLS 流)', 'M3U8', hls.url, 'm3u8', '此作品为 HLS 流，建议用播放器保存');
    }
    if (audio) {
      html += dlButton('🎵', '音频', 'MP3', audio.url, 'mp3');
    }
    if (cover) {
      html += dlButton('🖼️', '封面图片', cover.ext === 'png' ? 'PNG' : 'JPG', cover.url, cover.ext);
    }
    dlGrid.innerHTML = html;
    dlGrid.querySelectorAll('.dl-btn[data-url]').forEach(bindDownload);

    // image post grid
    if (imagePost) {
      dlImagesLabel.textContent = `共 ${images.length} 张图片 · 点击单张下载`;
      thumbGrid.innerHTML = images
        .map(
          (im, i) =>
            `<button class="thumb" data-url="${esc(im.url)}" data-ext="${im.ext}" title="下载图片 ${i + 1}">
               <img loading="lazy" src="${esc(im.url)}" alt="图 ${i + 1}" />
               <span class="num">${i + 1}</span>
             </button>`
        )
        .join('');
      dlImages.hidden = false;
      thumbGrid.querySelectorAll('.thumb').forEach(bindDownload);
      dlAllBtn.onclick = () => downloadAll(images);
    } else {
      dlImages.hidden = true;
    }

    // tip
    tipMsg.textContent =
      '提示：文件将通过服务器转发下载并自动命名为 kd_xxxxxxxx.*。极长的视频在免费额度下可能超过时限。';

    resultSection.hidden = false;
    resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function dlButton(ico, label, ext, url, extKey, note) {
    return `<button class="dl-btn" data-url="${esc(url)}" data-ext="${extKey}">
      <span class="ico">${ico}</span>
      <span class="txt">
        <span class="lbl">${esc(label)}</span>
        <span class="ext">${esc(ext)}${note ? ' · ' + esc(note) : ''}</span>
      </span>
    </button>`;
  }

  function bindDownload(btn) {
    btn.addEventListener('click', () => {
      const url = btn.dataset.url;
      const ext = btn.dataset.ext || 'mp4';
      if (!url) return;
      if (ext === 'm3u8') {
        window.open(url, '_blank'); // can't cleanly name an HLS stream
        return;
      }
      const original = btn.classList;
      btn.classList.add('busy');
      const lbl = btn.querySelector('.lbl');
      const oldTxt = lbl ? lbl.textContent : '';
      if (lbl) lbl.textContent = '开始下载…';
      triggerDownload(downloadProxyUrl(url, ext));
      setTimeout(() => {
        btn.classList.remove('busy');
        if (lbl) lbl.textContent = oldTxt;
      }, 1500);
    });
  }

  async function downloadAll(images) {
    for (let i = 0; i < images.length; i++) {
      triggerDownload(downloadProxyUrl(images[i].url, images[i].ext));
      if (i < images.length - 1) await new Promise((r) => setTimeout(r, 450));
    }
  }

  // ------------------------------------------------------------------ flow
  async function onResolve() {
    const url = extractUrl(urlInput.value);
    if (!url) return;
    showError('');
    setLoading(true);
    try {
      const res = await resolveApi(url);
      let data = {};
      try {
        data = await res.json();
      } catch {}
      if (!res.ok || !data.ok) {
        throw new Error((data && data.error) || `解析失败（HTTP ${res.status}）`);
      }
      render(data);
    } catch (e) {
      resultSection.hidden = true;
      showError(e.message || '发生错误，请稍后再试。');
    } finally {
      setLoading(false);
    }
  }

  // ------------------------------------------------------------------ events
  urlInput.addEventListener('input', () => {
    showError('');
    updateBadge();
  });
  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !goBtn.disabled) onResolve();
  });
  goBtn.addEventListener('click', onResolve);
  pasteBtn.addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        urlInput.value = t.trim();
        updateBadge();
        urlInput.focus();
      }
    } catch {
      urlInput.focus();
      hintMsg.textContent = '无法读取剪贴板，请手动粘贴链接。';
    }
  });

  updateBadge();
})();
