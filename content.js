/* FastMoss / 郑和数据 / Kalodata 二维码常驻 */
(() => {
  if (window.__fmQrKeepLoaded) return;
  window.__fmQrKeepLoaded = true;

  const DEFAULT = { enabled: true, forceShow: true, float: true, autoOpen: true };
  let settings = { ...DEFAULT };
  let license = null;
  let licenseRequest = 0;
  let floatEl = null;
  let floatImgSrc = null;
  let floatDragListeners = null;
  let floatDismissed = false;
  let lastPageUrl = location.href;
  let observer = null;
  let scanTimer = null;
  let pendingScan = null;
  let lastScanAt = 0;
  let kalodataProduct = '';
  let kalodataTrigger = null;
  let keptPopover = null;
  let jahaRoute = '';
  let jahaQrRoute = '';
  let jahaQr = null;
  const forcedNodes = new Map();

  const FLOAT_ID = 'fm-qr-keep-float';
  const hasLicense = () => license?.status === 'active' &&
    (license.expiresAt === 0 || Date.now() < license.expiresAt);

  /* ---------- 工具 ---------- */
  const isZhenghePage = () => /zhenghedata\.com/i.test(location.hostname);
  const isJahaData = /(^|\.)jahadata\.com$/i.test(location.hostname);
  const isKalodataSite = /(^|\.)kalodata\.com$/i.test(location.hostname);

  const getQrSrc = (img) => {
    if (!img) return '';
    if (img.tagName === 'CANVAS') {
      try { return img.toDataURL('image/png'); } catch (e) { return ''; }
    }
    return img.currentSrc || img.src || '';
  };

  /* 二维码图片近似方形，用宽高比过滤误判 */
  const isQrLike = (img) => {
    if (img.tagName === 'CANVAS') return true;
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (!w || !h) return true;
    const ratio = Math.max(w, h) / Math.max(1, Math.min(w, h));
    return ratio < 1.6;
  };

  /* 弹窗文本特征：FastMoss「打开TikTok」/ 郑和数据「扫码查看」等 */
  const QR_TEXT_RE = /打开\s*TikTok|TikTok\s*扫码|扫描二维码|扫码查看|扫码.*商品|查看商品信息|手机.*扫/;

  /* ---------- 定位二维码弹窗 ----------
     规则：找直接文本里含二维码关键词的最小元素，
     再向上回溯到第一个包含二维码图片的容器，即弹窗本体。 */
  const findQrPopup = () => {
    const all = document.querySelectorAll('body *');
    for (const n of all) {
      if (n.id === FLOAT_ID || (n.closest && n.closest('#' + FLOAT_ID))) continue;
      if (n.childElementCount > 80) continue;
      const directText = Array.from(n.childNodes)
        .filter((c) => c.nodeType === Node.TEXT_NODE)
        .map((c) => c.textContent)
        .join(' ');
      if (!QR_TEXT_RE.test(directText)) continue;
      let cur = n;
      for (let i = 0; i < 10 && cur && cur !== document.body; i++) {
        const img = cur.querySelector('img[src], canvas');
        if (img && isQrLike(img)) return { node: cur, img };
        cur = cur.parentElement;
      }
    }
    return null;
  };

  /* 兜底：文本匹配不到时，按「固定/绝对定位容器里的方形大二维码图」识别弹窗。
     仅用于郑和数据，且必须以页面上存在小二维码图标（详情页特征）为前提，
     避免把登录弹窗里的微信/其他二维码误判成 TikTok 码。 */
  const findQrPopupByImage = () => {
    if (!isZhenghePage()) return null;
    if (!findZhengheQrIcon()) return null; /* 详情页特征：必须有 26px 小二维码图标 */
    const imgs = document.querySelectorAll('img[src], canvas');
    for (const img of imgs) {
      if (img.closest && img.closest('#' + FLOAT_ID)) continue;
      if (img.closest && img.closest('.ant-modal, .ant-modal-wrap, [role="dialog"]')) continue; /* 排除登录弹窗等 */
      const src = getQrSrc(img);
      if (img.tagName !== 'CANVAS' && !/data:image|qrcode|qr_/i.test(src)) continue;
      const r = img.getBoundingClientRect();
      if (!(r.width >= 90 && r.width <= 900 && r.height >= 90)) continue;
      if (!isQrLike(img)) continue;
      let cur = img.parentElement;
      let container = img;
      for (let i = 0; i < 5 && cur && cur !== document.body; i++) {
        const cs = getComputedStyle(cur);
        if (/fixed|absolute/.test(cs.position)) { container = cur; break; }
        cur = cur.parentElement;
      }
      return { node: container, img };
    }
    return null;
  };

  /* ---------- 强制保持展开 ---------- */
  const forceVisibility = (node, display) => {
    if (!forcedNodes.has(node)) {
      forcedNodes.set(node, null);
      node.setAttribute('data-fm-qr-force', '1');
    }
    if (display) {
      const previous = {
        display: node.style.getPropertyValue('display'),
        priority: node.style.getPropertyPriority('display'),
        override: display
      };
      forcedNodes.set(node, previous);
      node.style.setProperty('display', display, 'important');
    }
  };

  const applyForceShow = (node) => {
    if (!node) return;
    const { display } = getComputedStyle(node);
    forceVisibility(node, display === 'none' || display === 'contents' ? 'flex' : null);
    /* 若父链上存在被隐藏的容器，一并解除（限深度，避免影响整页） */
    let p = node.parentElement;
    let depth = 0;
    while (p && p !== document.body && depth < 6) {
      const pcs = getComputedStyle(p);
      if (pcs.display === 'none') {
        forceVisibility(p, 'block');
      }
      depth++;
      p = p.parentElement;
    }
  };

  /* ---------- 悬浮置顶窗口 ---------- */
  const cloneQr = (img) => {
    if (img.tagName === 'CANVAS') {
      try {
        const im = new Image();
        im.src = img.toDataURL('image/png');
        im.style.width = '100%';
        return im;
      } catch (e) {
        return null;
      }
    }
    const c = img.cloneNode(true);
    c.removeAttribute('class');
    c.removeAttribute('style');
    c.style.width = '100%';
    c.style.height = 'auto';
    c.style.display = 'block';
    return c;
  };

  const makeDraggable = (el) => {
    const head = el.querySelector('.fm-qr-keep-head');
    floatDragListeners = new AbortController();
    const options = { signal: floatDragListeners.signal };
    let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false;
    head.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      const r = el.getBoundingClientRect();
      ox = r.left;
      oy = r.top;
      el.classList.add('fm-qr-keep-dragging');
      e.preventDefault();
    }, options);
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      let nx = ox + (e.clientX - sx);
      let ny = oy + (e.clientY - sy);
      nx = Math.max(0, Math.min(window.innerWidth - el.offsetWidth, nx));
      ny = Math.max(0, Math.min(window.innerHeight - el.offsetHeight, ny));
      el.style.left = nx + 'px';
      el.style.top = ny + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    }, options);
    document.addEventListener('mouseup', () => {
      dragging = false;
      el.classList.remove('fm-qr-keep-dragging');
    }, options);
  };

  const removeFloat = () => {
    floatDragListeners?.abort();
    floatDragListeners = null;
    floatEl?.remove();
    floatEl = null;
    floatImgSrc = null;
  };

  const ensureFloat = (img) => {
    if (floatDismissed) return;
    if (floatEl) {
      const src = getQrSrc(img);
      if (src && src !== floatImgSrc) {
        floatImgSrc = src;
        const holder = floatEl.querySelector('.fm-qr-keep-body');
        holder.innerHTML = '';
        const clone = cloneQr(img);
        if (clone) holder.appendChild(clone);
      }
      return;
    }
    floatEl = document.createElement('div');
    floatEl.id = FLOAT_ID;
    floatEl.innerHTML =
      '<div class="fm-qr-keep-head">' +
      '<span class="fm-qr-keep-title">TikTok 扫码</span>' +
      '<button type="button" class="fm-qr-keep-close" title="关闭悬浮二维码">✕</button>' +
      '</div>' +
      '<div class="fm-qr-keep-body"></div>' +
      '<div class="fm-qr-keep-tip">手机 TikTok 扫一扫，查看商品</div>';
    document.body.appendChild(floatEl);
    const holder = floatEl.querySelector('.fm-qr-keep-body');
    const clone = cloneQr(img);
    if (clone) holder.appendChild(clone);
    floatImgSrc = getQrSrc(img);
    floatEl.querySelector('.fm-qr-keep-close').addEventListener('click', () => {
      floatDismissed = true;
      removeFloat();
    });
    makeDraggable(floatEl);
  };

  /* ---------- 自动弹出（无需鼠标操作） ---------- */

  /* FastMoss 商品页的二维码触发器：标题行右侧一个没有 title/aria 文字、
     仅用 SVG 二维码图标表示的 Icon Button。
     特征：svg 内恰好 1 个 path，且该 path 含 >=6 个 M 子路径（二维码网格）。 */
  const findQrTrigger = () => {
    const btns = document.querySelectorAll('button[aria-label="Icon Button"]');
    for (const b of btns) {
      if (!b.isConnected) continue;
      const st = getComputedStyle(b);
      if (st.display === 'none' || st.visibility === 'hidden') continue; /* 只处理可见按钮 */
      const svg = b.querySelector('svg');
      if (!svg) continue;
      /* 小尺寸方形图标（二维码网格类），排除翻译等大图标 */
      const vb = (svg.getAttribute('viewBox') || '').split(/\s+/);
      if (vb.length === 4) {
        const w = parseFloat(vb[2]), h = parseFloat(vb[3]);
        if (!(w > 0 && h > 0 && Math.max(w, h) <= 40)) continue;
      }
      const paths = svg.querySelectorAll('path');
      if (paths.length !== 1) continue;
      const d = paths[0].getAttribute('d') || '';
      if ((d.match(/M/g) || []).length >= 5) return b;
    }
    return null;
  };

  /* 郑和数据商品详情页的二维码触发器：标题行旁的 26px 小二维码图标。
     结构：div.code > div.ant-image > img.ant-image-img（src 为 data:image 二维码）。
     页面通过全局 mousemove 事件 + 坐标热区判断来决定是否显示大二维码弹窗。 */
  const findZhengheQrIcon = () => {
    if (!isZhenghePage()) return null;
    const cands = [];
    document.querySelectorAll('div.code img, .code img').forEach((i) => cands.push(i));
    /* 兜底：页面任意小尺寸方形 data:image 图 */
    if (!cands.length) {
      document.querySelectorAll('img[src^="data:image"], img[src*="data:image"]').forEach((i) => {
        const r = i.getBoundingClientRect();
        if (r.width > 0 && r.width <= 80 && r.height <= 80) cands.push(i);
      });
    }
    for (const img of cands) {
      if (!img.isConnected) continue;
      const cs = getComputedStyle(img);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      return img;
    }
    return null;
  };

  const AUTO_OPEN_SELECTORS = [
    '[title*="二维码"]',
    '[title*="扫码"]',
    '[aria-label*="二维码"]',
    '[aria-label*="扫码"]',
    '[aria-label*="QR" i]',
    '[data-testid*="qr" i]',
    'img[alt*="二维码"]',
    'img[alt*="扫码"]',
    'img[alt*="QR" i]'
  ];

  const findAutoOpenTarget = () => {
    const cands = [];
    for (const s of AUTO_OPEN_SELECTORS) {
      try { cands.push(...document.querySelectorAll(s)); } catch (e) { /* 忽略非法选择器 */ }
    }
    const uniq = [...new Set(cands)].filter((c) => c.isConnected);
    if (!uniq.length) return null;
    const visible = uniq.filter((c) => c.getClientRects().length > 0);
    const pool = visible.length ? visible : uniq;
    /* 优先取叶子级小元素（按钮/图标），避免误点大容器 */
    return pool.find((c) => c.childElementCount <= 2) || pool[0] || null;
  };

  let autoOpenAttempts = 0;
  let autoOpenTarget = null;
  let lastTriggerAt = 0;
  const MAX_AUTO_ATTEMPTS = 5;
  const RE_TRIGGER_COOLDOWN = 1500; /* 弹窗被页面移除后，冷却后允许重新触发同一目标 */

  const resetAutoOpen = () => {
    autoOpenAttempts = 0;
    autoOpenTarget = null;
  };

  const triggerOpen = (el, allowClick) => {
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const hasLayout = rect && rect.width > 0;
    const cx = hasLayout ? Math.round(rect.left + rect.width / 2) : Math.round(window.innerWidth / 2);
    const cy = hasLayout ? Math.round(rect.top + rect.height / 2) : Math.round(window.innerHeight / 2);
    const mk = (type, x, y) => {
      try {
        return new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: x,
          clientY: y
        });
      } catch (e) { return null; }
    };
    /* 郑和数据：全局 mousemove + 坐标热区 → 派发从元素左缘到中心的移动轨迹 */
    if (hasLayout) {
      for (let i = 0; i <= 6; i++) {
        const x = Math.round(rect.left + (rect.width * i) / 6);
        const ev = mk('mousemove', x, cy);
        if (ev) el.dispatchEvent(ev);
      }
    }
    /* hover 型 tooltip：按顺序派发鼠标移入事件（FastMoss 的 AntD Popover 由这些事件触发） */
    ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach((type) => {
      const ev = mk(type, cx, cy);
      if (ev) el.dispatchEvent(ev);
    });
    /* 弹窗型：点击 */
    if (allowClick) {
      try { el.click(); } catch (e) { /* 忽略 */ }
    }
  };

  const tryAutoOpen = (target, allowClick) => {
    if (!settings.autoOpen) return;
    if (!target || autoOpenAttempts >= MAX_AUTO_ATTEMPTS) return;
    /* 同一目标触发后有冷却，防止反复触发造成弹窗闪烁；
       弹窗被页面移除（如郑和数据离开热区会删 DOM）时，冷却结束后可重新触发 */
    if (target === autoOpenTarget && Date.now() - lastTriggerAt < RE_TRIGGER_COOLDOWN) return;
    autoOpenTarget = target;
    lastTriggerAt = Date.now();
    autoOpenAttempts++;
    triggerOpen(target, allowClick);
  };

  /* Kalodata 商品链接旁的独立扫码图标。只悬停图标，商品链接保持可手动点击。 */
  const findKalodataQrTrigger = (productId) => {
    const links = document.querySelectorAll('a[href^="https://www.tiktok.com/"], a[href^="https://shop.tiktok.com/"]');
    for (const link of links) {
      if (link.pathname.split('/').at(-1) !== productId) continue;
      const toolbar = link.closest('div.border-kds-accent-border');
      const trigger = toolbar?.querySelector(':scope > span.border-l.cursor-pointer');
      if (trigger?.getClientRects().length) return trigger;
    }
    return null;
  };

  const keepQrPopoverOpen = (node) => {
    if (node === keptPopover) return;
    keptPopover?.removeAttribute('data-fm-qr-popover');
    keptPopover = node;
    keptPopover?.setAttribute('data-fm-qr-popover', '');
  };

  const scanKalodata = () => {
    const params = new URLSearchParams(location.search);
    const id = /^\/product\/detail\/?$/.test(location.pathname) ? params.get('id') : null;
    const product = id ? `${id}:${params.get('region') || ''}` : '';
    const trigger = id ? findKalodataQrTrigger(id) : null;
    if (product !== kalodataProduct || trigger !== kalodataTrigger) {
      kalodataProduct = product;
      kalodataTrigger = trigger;
      keepQrPopoverOpen(null);
      removeFloat();
      resetAutoOpen();
    }
    if (!trigger) return;

    // Ant Design 用 aria-describedby 把触发器与弹窗关联，关闭时会移除该属性。
    const popupId = trigger.getAttribute('aria-describedby');
    const tooltip = popupId ? document.getElementById(popupId) : null;
    const node = tooltip?.closest('.ant-popover') || keptPopover;
    const canvas = node?.isConnected ? node.querySelector('.ant-qrcode canvas') : null;
    if (!canvas) {
      keepQrPopoverOpen(null);
      tryAutoOpen(trigger, false);
      return;
    }

    resetAutoOpen();
    if (settings.forceShow) keepQrPopoverOpen(node);
    if (settings.float) ensureFloat(canvas);
  };

  const scanJahaData = () => {
    const detail = /\/product\/search\/detail(?:-old)?\/?$/.test(location.pathname);
    const id = detail ? new URLSearchParams(location.search).get('id') : '';
    const route = /^\d{10,}$/.test(id) ? location.pathname + location.search : '';
    if (route !== jahaRoute) {
      jahaRoute = route;
      keepQrPopoverOpen(null);
      removeFloat();
      resetAutoOpen();
    }
    if (!route) return;

    // 标题旁的 .code 图片只是触发图标。只有弹层内的 #qrcode 才是商品码。
    const popup = document.querySelector('.code-popover');
    const qr = popup?.querySelector('#qrcode canvas, #qrcode img[src]');
    if (qr && (qr !== jahaQr || jahaQrRoute === route)) {
      jahaQr = qr;
      jahaQrRoute = route;
      resetAutoOpen();
      if (settings.forceShow) keepQrPopoverOpen(popup);
      if (settings.float) ensureFloat(qr);
      return;
    }

    const trigger = document.querySelector('div.code');
    if (trigger?.getClientRects().length) tryAutoOpen(trigger, false);
  };

  /* ---------- 主扫描逻辑 ---------- */
  const scan = () => {
    if (!hasLicense()) {
      cleanup();
      return;
    }
    if (!settings.enabled) return;
    const now = Date.now();
    if (now - lastScanAt < 300) return;
    lastScanAt = now;
    if (lastPageUrl !== location.href) {
      lastPageUrl = location.href;
      floatDismissed = false;
      removeFloat();
    }
    if (isKalodataSite) {
      scanKalodata();
      return;
    }
    if (isJahaData) {
      scanJahaData();
      return;
    }
    let found = findQrPopup() || findQrPopupByImage();
    let zhengheFallback = false;
    if (!found && isZhenghePage()) {
      /* 郑和数据：不依赖页面弹窗触发（其 Popover 触发不稳定），
         直接使用标题旁 26px 小二维码图标作为二维码源，放大显示到悬浮窗。 */
      const icon = findZhengheQrIcon();
      if (icon) { found = { node: icon, img: icon }; zhengheFallback = true; }
    }
    if (found) {
      if (settings.forceShow) applyForceShow(found.node);
      if (settings.float) ensureFloat(found.img);
      if (!zhengheFallback) {
        if (settings.autoOpen) resetAutoOpen();
        return;
      }
    }
    if (settings.autoOpen) {
      /* 优先打开网站的大二维码弹窗，郑和数据的小图仍可用于悬浮窗。 */
      tryAutoOpen(findQrTrigger() || findZhengheQrIcon() || findAutoOpenTarget(), true);
    }
  };

  const scheduleScan = () => {
    if (pendingScan) return;
    pendingScan = setTimeout(() => {
      pendingScan = null;
      scan();
    }, 300);
  };

  const startWatcher = () => {
    if (observer) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-describedby']
    });
    scan();
    if (!scanTimer) scanTimer = setInterval(scan, 1200);
  };

  const cleanup = () => {
    if (observer) { observer.disconnect(); observer = null; }
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (pendingScan) { clearTimeout(pendingScan); pendingScan = null; }
    for (const [node, previous] of forcedNodes) {
      node.removeAttribute('data-fm-qr-force');
      if (previous && node.style.getPropertyValue('display') === previous.override && node.style.getPropertyPriority('display') === 'important') {
        node.style.setProperty('display', previous.display, previous.priority);
      }
    }
    forcedNodes.clear();
    removeFloat();
    keepQrPopoverOpen(null);
    resetAutoOpen();
    lastScanAt = 0;
  };

  const apply = () => {
    if (!settings.enabled || !hasLicense()) {
      cleanup();
      return;
    }
    if (!settings.float) removeFloat();
    if (isKalodataSite && !settings.forceShow) keepKalodataPopupOpen(null);
    startWatcher();
    scan();
  };

  const refreshLicense = async () => {
    const request = ++licenseRequest;
    license = null;
    cleanup();
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'fmQrLicenseStatus' });
    } catch {
      return;
    }
    if (request !== licenseRequest) return;
    license = result;
    apply();
  };

  /* ---------- 设置读写 ---------- */
  chrome.storage.local.get('fmQrKeep', (res) => {
    settings = Object.assign({}, DEFAULT, (res && res.fmQrKeep) || {});
    apply();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.fmQrLicense) void refreshLicense();
    if (changes.fmQrKeep) {
      const next = Object.assign({}, DEFAULT, changes.fmQrKeep.newValue || {});
      if ((!settings.float && next.float) || (!settings.enabled && next.enabled)) floatDismissed = false;
      settings = next;
      apply();
    }
  });
  void refreshLicense();
})();
