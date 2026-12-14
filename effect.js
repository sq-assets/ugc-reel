(()=>{
  const HLS = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.light.min.js';
  let hlsP;
  // Chrome says it "maybe" plays these streams but can't, so use hls.js wherever it works
  const useHlsJs = !!(window.MediaSource || window.ManagedMediaSource);
  const loadHls = () => hlsP || (hlsP = new Promise((ok, no) => {
    if (window.Hls) return ok(window.Hls);
    const s = document.createElement('script'); s.src = HLS; s.onload = () => ok(window.Hls); s.onerror = no; document.head.append(s);
  }));

  // put a video source on a <video> (Squarespace streams need hls.js outside Safari)
  const attach = (v, src, big) => {
    if (v._src === src) return Promise.resolve(); v._src = src;
    if (/\.m3u8/.test(src) && useHlsJs) return loadHls().then(Hls => {
      if (!Hls || !Hls.isSupported()) { v.src = src; return; }
      const h = new Hls({ startLevel: big ? -1 : 0, capLevelToPlayerSize: !big, maxBufferLength: big ? 30 : 6 });
      h.loadSource(src); h.attachMedia(v); v._hls = h;
    });
    v.src = src; return Promise.resolve();
  };
  const play = v => { const p = v.play(); if (p) p.catch(() => {}); };

  // a Squarespace Video Block's details -> stream, still and shape
  const fromCfg = raw => {
    try {
      const c = JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      if (c.alexandriaUrl) return { src: c.alexandriaUrl.replace('{variant}', 'playlist.m3u8'), still: c.alexandriaUrl.replace('{variant}', 'thumbnail'), ar: c.aspectRatio };
    } catch (e) {}
  };
  const cfgIn = html => { const m = /data-config-video="([^"]+)"/.exec(html); return m && fromCfg(m[1]); };

  // one item: video in a blog post's body, an .mp4 / Dropbox Source URL, or (portfolio) found on its page later
  const parse = it => {
    // a Source URL that isn't a video file = the page the video links to (instead of the post)
    const isVid = /\.(mp4|mov|webm|m3u8)(\?|$)|dropbox/i.test(it.sourceUrl || '');
    const title = (it.title || '').replace(/&amp;/g, '&'), url = (!isVid && it.sourceUrl) || it.fullUrl || '', poster = it.assetUrl && /^image/.test(it.contentType || 'image') && !/\/$/.test(it.assetUrl) ? it.assetUrl + '?format=750w' : '';
    const v = cfgIn(it.body || '');
    if (v) return { title, url, src: v.src, poster: poster || v.still, ar: v.ar };
    let s = it.sourceUrl || '';
    if (/dropbox\.com/.test(s)) s = s.replace('www.dropbox.com', 'dl.dropboxusercontent.com').replace(/([?&])dl=0&?/, '$1');
    if (/\.(mp4|mov|webm|m3u8)(\?|$)|dropboxusercontent/i.test(s)) return { title, url, src: s, poster, ar: 0 };
    return url ? { title, url, page: it.fullUrl || url, poster, ar: 0 } : null;
  };

  // portfolio project: read its page only until the first Video Block turns up
  const resolve = it => it.src || !it.page ? Promise.resolve(it) : it._p || (it._p = (async () => {
    try {
      const r = await fetch(it.page), rd = r.body.getReader(), dec = new TextDecoder(); let html = '';
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        html += dec.decode(value, { stream: true });
        const i = html.indexOf('data-config-video="');
        if (i > -1 && html.indexOf('"', i + 19) > -1) { rd.cancel(); break; }
      }
      const v = cfgIn(html); if (v) Object.assign(it, { src: v.src, ar: v.ar, poster: it.poster || v.still });
    } catch (e) {}
    return it;
  })());
  const getItems = async (url, max) => {
    const out = []; let next = url.split('?')[0] + '?format=json';
    while (next && out.length < max) {
      const j = await fetch(next).then(r => r.json());
      (j.items || []).forEach(it => { const v = parse(it); if (v) out.push(v); });
      next = j.pagination && j.pagination.nextPage ? j.pagination.nextPageUrl + '&format=json' : null;
    }
    return out.slice(0, max);
  };

  const init = async (root, testItems) => {
    if (root._ugc) return; root._ugc = 1;
    const o = root.dataset, num = (k, d) => o[k] !== undefined && o[k] !== '' ? parseFloat(o[k]) : d;
    const items = testItems || await getItems(o.collection || '/ugc', num('max', 20)).catch(() => []);
    if (!items.length) { root.textContent = 'UGC reel: no videos found in ' + (o.collection || '/ugc'); return; }

    const ratio = (o.ratio || '9/16').split('/').reduce((a, b) => a / b);
    const speed = num('speed', 40), boostAmt = num('boost', .6), maxBoost = num('maxBoost', 14), dir = o.direction === 'right' ? 1 : -1;
    const openMode = o.open || 'centre', linkText = o.linkText || 'View project', showLink = o.link !== 'off';
    const sound = o.sound !== 'off', caps = o.captions === 'on', reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    ['border', 'radius', 'gap', 'backdrop', 'tilt'].forEach(k => { if (o[k] !== undefined) root.style.setProperty('--ugc-' + k, /^\d+$/.test(o[k]) ? o[k] + (k === 'tilt' ? 'deg' : 'px') : o[k]); });

    const vp = document.createElement('div'); vp.className = 'ugc-vp';
    const track = document.createElement('div'); track.className = 'ugc-track';
    vp.append(track); root.replaceChildren(vp);

    let setW = 0, x = 0, boost = 0, open = false, visible = true;

    // data-pin="on": the section holds still while scrolling down slides the strip across once
    let pinWrap = null, pinLen = 0, pinTop = 0;
    const sec = o.pin === 'on' && !document.body.classList.contains('sqs-edit-mode-active') && root.closest('section');
    // data-pin-with="above": the section above (e.g. a banner) pins with it, sitting on top
    const above = sec && o.pinWith === 'above' && sec.previousElementSibling && sec.previousElementSibling.matches('section') ? sec.previousElementSibling : null;
    if (sec) {
      // keep each section's own top spacing (Squarespace adds header space to a "first" section)
      [above, sec].forEach(s => s && s.style.setProperty('padding-top', getComputedStyle(s).paddingTop, 'important'));
      pinWrap = document.createElement('div'); pinWrap.className = 'ugc-pin';
      sec.parentNode.insertBefore(pinWrap, above || sec);
      if (above) { pinWrap.append(above); above.classList.add('ugc-pinned'); }
      pinWrap.append(sec); sec.classList.add('ugc-pinned');
      // entering Edit mode: put the sections back exactly as Squarespace had them
      const unpin = () => {
        if (!pinWrap || !document.body.classList.contains('sqs-edit-mode-active')) return;
        [above, sec].forEach(s => { if (!s) return; s.classList.remove('ugc-pinned'); s.style.removeProperty('padding-top'); s.style.removeProperty('--ugc-pin-top'); s.style.removeProperty('z-index'); });
        pinWrap.replaceWith(...pinWrap.children); pinWrap = null; mo.disconnect();
      };
      const mo = new MutationObserver(unpin);
      mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    const io = new IntersectionObserver(es => es.forEach(e => {
      const v = e.target.querySelector('video');
      if (!e.isIntersecting || open) return v.pause();
      resolve(e.target._item).then(it => { if (it.src && !open) attach(v, it.src).then(() => play(v)); });
    }), { rootMargin: '0px 300px' });

    const build = () => {
      io.disconnect(); track.replaceChildren();
      const mob = innerWidth < 768;
      const fill = (o.height || 'fill') === 'fill';
      const block = root.closest('.fe-block, .sqs-block') || root.parentElement;
      let aboveH = 0;
      if (pinWrap) {
        const hd = document.querySelector('#header'), fixed = hd && /fixed|sticky/.test(getComputedStyle(hd).position);
        pinTop = fixed ? hd.getBoundingClientRect().bottom : 0; aboveH = above ? above.offsetHeight : 0;
      }
      // data-height="fit": fill the screen left under the header (and pinned banner), minus the gap above the reel
      const fit = (mob ? o.heightMobile || o.height : o.height) === 'fit';
      let h = fit ? innerHeight - (pinTop || 0) - aboveH - Math.max(0, root.getBoundingClientRect().top - (sec || root).getBoundingClientRect().top) - 28 - (caps ? 30 : 0) - num('fitGap', 24)
        : mob && o.heightMobile ? innerHeight * num('heightMobile', 50) / 100
        : fill ? block.clientHeight - 28 - (caps ? 30 : 0) : innerHeight * num('height', 60) / 100;
      if (!h || h < 120) h = innerHeight * (mob ? .5 : .6);
      root.style.setProperty('--ugc-h', h + 'px');
      if (o.bleed !== 'off') { const r = root.getBoundingClientRect(); vp.style.marginLeft = -r.left + 'px'; vp.style.width = document.documentElement.clientWidth + 'px'; }
      const w = h * ratio, gap = parseFloat(getComputedStyle(root).getPropertyValue('--ugc-gap')) || 24;
      setW = items.length * (w + gap);
      const copies = Math.max(2, Math.ceil(vp.clientWidth / setW) + 1);
      if (pinWrap) {
        if (above) { above.style.setProperty('--ugc-pin-top', pinTop + 'px'); above.style.zIndex = 2; }
        sec.style.setProperty('--ugc-pin-top', pinTop + aboveH + 'px');
        pinLen = o.pinLength ? num('pinLength', 2) * innerHeight : setW / num('pinSpeed', 1);
        pinWrap.style.height = aboveH + sec.offsetHeight + pinLen + 'px';
      }
      for (let c = 0; c < copies; c++) items.forEach(it => {
        const t = document.createElement('button'); t.type = 'button'; t.className = 'ugc-tile'; t._item = it;
        t.setAttribute('aria-label', 'Play ' + (it.title || 'video'));
        t.innerHTML = '<div class="ugc-media" style="--w:' + w + 'px"><video muted loop playsinline preload="none"></video>' + (it.poster ? '<img alt="" loading="lazy">' : '') + '</div>' + (caps ? '<div class="ugc-cap" style="--w:' + w + 'px"></div>' : '');
        const v = t.querySelector('video'), img = t.querySelector('img'); v.muted = true;
        if (img) img.src = it.poster;
        v.addEventListener('playing', () => t.firstChild.classList.add('ready'), { once: true });
        if (caps) t.querySelector('.ugc-cap').textContent = it.title;
        t.addEventListener('click', () => openMode === 'page' && it.url ? location.href = it.url : lightbox(t));
        track.append(t); io.observe(t);
      });
    };

    // the endless sideways drift, faster while the page is scrolling
    let lastY = scrollY, lastT = performance.now();
    addEventListener('scroll', () => {
      const now = performance.now(), v = Math.abs(scrollY - lastY) / Math.min(100, Math.max(16, now - lastT)) * 1000;
      if (!reduce && !pinWrap) boost = Math.max(boost, Math.min(speed * maxBoost, v * boostAmt));
      lastY = scrollY; lastT = now;
    }, { passive: true });
    new IntersectionObserver(es => visible = es[0].isIntersecting).observe(root);
    let prev = performance.now();
    const tick = now => {
      const dt = Math.min(.05, (now - prev) / 1000); prev = now;
      boost *= Math.pow(.06, dt);
      if (visible && !open && setW) {
        x += dir * (speed * (reduce ? .3 : 1) + boost) * dt;
        x = ((x % setW) - setW) % setW;
        const p = pinWrap ? Math.min(1, Math.max(0, (pinTop - pinWrap.getBoundingClientRect().top) / pinLen)) : 0;
        const at = (((x + dir * p * setW) % setW) - setW) % setW;
        track.style.transform = 'translate3d(' + at + 'px,0,0)';
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    // click: the video grows into the centre of the screen
    const lightbox = tile => {
      const it = tile._item;
      if (open) return;
      if (!it.src) { if (it.url) location.href = it.url; return; }
      open = true;
      const tv = tile.querySelector('video'), r = tv.getBoundingClientRect();
      const ar = o.enlargeShape === 'video' && it.ar ? it.ar : ratio, maxH = innerHeight * .86, maxW = innerWidth * .92;
      let h = maxH, w = h * ar; if (w > maxW) { w = maxW; h = w / ar; }
      const L = (innerWidth - w) / 2, T = (innerHeight - h) / 2;
      const from = 'translate(' + (r.left - L) + 'px,' + (r.top - T) + 'px) scale(' + r.width / w + ',' + r.height / h + ')';
      const lb = document.createElement('div'); lb.className = 'ugc-lb';
      ['border', 'radius', 'backdrop'].forEach(k => { const v = getComputedStyle(root).getPropertyValue('--ugc-' + k); if (v) lb.style.setProperty('--ugc-' + k, v); });
      if (o.wordColor) lb.style.setProperty('--ugc-word-color', o.wordColor);
      if (o.uiColor) lb.style.setProperty('--ugc-ui', o.uiColor);
      if (o.wordSpeed) lb.style.setProperty('--ugc-word-speed', o.wordSpeed + 's');
      lb.innerHTML = '<div class="ugc-lb-bg"></div>' + (o.word ? '<div class="ugc-lb-word"></div>' : '') + '<div class="ugc-lb-v"><video playsinline loop></video></div><button class="ugc-lb-x" type="button" aria-label="Close">&times;</button><div class="ugc-lb-bar">' + (sound ? '<button class="ugc-lb-sound" type="button">Sound off</button>' : '') + (showLink && it.url ? '<a href="' + it.url + '"></a>' : '') + '</div>';
      const box = lb.querySelector('.ugc-lb-v'), v = box.querySelector('video'), sb = lb.querySelector('.ugc-lb-sound'), la = lb.querySelector('.ugc-lb-bar a');
      if (la) la.textContent = linkText + ' →';
      // big name sliding behind the video (data-word), rows alternate direction
      const wl = lb.querySelector('.ugc-lb-word');
      if (wl) for (let i = 0; i < num('wordRows', 3); i++) {
        const row = document.createElement('div'); row.className = 'ugc-lb-row';
        for (let k = 0; k < 8; k++) { const s = document.createElement('span'); s.textContent = o.word; row.append(s); }
        row.style.animationDelay = -i * 7 + 's'; wl.append(row);
      }
      Object.assign(box.style, { width: w + 'px', height: h + 'px', left: L + 'px', top: T + 'px', transform: from });
      v.poster = it.poster || ''; v.muted = !sound;
      const t0 = tv.currentTime || 0;
      attach(v, it.src, true).then(() => { v.addEventListener('loadedmetadata', () => { try { v.currentTime = t0; } catch (e) {} }, { once: true }); const p = v.play(); if (p) p.catch(() => { v.muted = true; play(v); if (sb) sb.textContent = 'Sound on'; }); });
      document.body.append(lb); document.documentElement.style.overflow = 'hidden';
      track.querySelectorAll('video').forEach(x => x.pause());
      lb.offsetWidth; lb.classList.add('on'); box.style.transform = 'none';
      if (sb) sb.onclick = e => { e.stopPropagation(); v.muted = !v.muted; sb.textContent = v.muted ? 'Sound on' : 'Sound off'; };
      const close = () => {
        removeEventListener('keydown', esc); lb.classList.remove('on');
        const r2 = tv.getBoundingClientRect();
        box.style.transform = 'translate(' + (r2.left - L) + 'px,' + (r2.top - T) + 'px) scale(' + r2.width / w + ',' + r2.height / h + ')';
        setTimeout(() => { v.pause(); if (v._hls) v._hls.destroy(); lb.remove(); document.documentElement.style.overflow = ''; open = false; track.querySelectorAll('.ugc-tile').forEach(t => io.unobserve(t) || io.observe(t)); }, 600);
      };
      const esc = e => { if (e.key === 'Escape') close(); };
      addEventListener('keydown', esc);
      lb.querySelector('.ugc-lb-bg').onclick = close; lb.querySelector('.ugc-lb-x').onclick = close; box.onclick = () => v.paused ? play(v) : v.pause();
    };

    build();
    let rw = innerWidth, rt; addEventListener('resize', () => { if (innerWidth === rw) return; rw = innerWidth; clearTimeout(rt); rt = setTimeout(build, 200); });
    // phones that block autoplay: start on first touch
    addEventListener('touchstart', () => track.querySelectorAll('video').forEach(v => v._src && !open && play(v)), { once: true, passive: true });
  };

  window.UGCReel = { init };
  const go = () => document.querySelectorAll('.ugc-reel').forEach(el => init(el));
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', go) : go();
  window.addEventListener('mercury:load', go);
})();
