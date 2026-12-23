(() => {
  'use strict';

  const feedEl = document.getElementById('feed');
  const searchInput = document.getElementById('searchInput');
  const filtersEl = document.getElementById('filters');
  const countLabel = document.getElementById('countLabel');
  const toastEl = document.getElementById('toast');
  const refreshBtn = document.getElementById('refreshBtn');
  const nextBatchBtn = document.getElementById('nextBatchBtn');
  const installBtn = document.getElementById('installBtn');
  const statCount = document.getElementById('statCount');
  const statUpdated = document.getElementById('statUpdated');
  const statNext = document.getElementById('statNext');

  const STATUS = {
    fresh: { label: '新信号', className: 'fresh' },
    rising: { label: '升温中', className: 'rising' },
    revived: { label: '回潮', className: 'revived' }
  };

  const BATCH_SIZE = 20;
  const BATCH_STORAGE_KEY = 'gengradar_shown_batches_v1';
  const state = { feed: null, items: [], filter: 'all', query: '', batch: [], initialLoad: true };
  let deferredPrompt = null;
  let toastTimer = null;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function safeUrl(value) {
    try {
      const u = new URL(value);
      return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '#';
    } catch (_) {
      return '#';
    }
  }

  function formatShort(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(d);
    } catch (_) {
      return '—';
    }
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function itemSearchText(item) {
    return [
      item.title, item.summary, item.origin, item.usage, item.why,
      item.first_seen_text, item._channel,
      ...(item.tags || []), ...(item.aliases || [])
    ].join(' ').toLowerCase();
  }

  function pickBatch() {
    const ids = state.items.map((item) => item.id);
    let shown = [];
    try { shown = JSON.parse(sessionStorage.getItem(BATCH_STORAGE_KEY) || '[]'); } catch (_) {}
    if (!Array.isArray(shown)) shown = [];
    shown = shown.filter((id) => ids.indexOf(id) >= 0);
    let pool = state.items.filter((item) => shown.indexOf(item.id) < 0);
    if (pool.length < Math.min(BATCH_SIZE, ids.length)) {
      const current = new Set(state.batch);
      shown = state.batch.slice();
      pool = state.items.filter((item) => !current.has(item.id));
    }
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    state.batch = pool.slice(0, BATCH_SIZE).map((item) => item.id);
    try {
      sessionStorage.setItem(BATCH_STORAGE_KEY, JSON.stringify(Array.from(new Set(shown.concat(state.batch)))));
    } catch (_) {}
  }

  function cardHtml(item, index) {
    const status = STATUS[item.status] || { label: '新信号', className: 'fresh' };
    const sources = Array.isArray(item.sources) ? item.sources : [];
    const sourceLinks = sources.map((source) => (
      '<li><a href="' + esc(safeUrl(source.url)) + '" target="_blank" rel="noopener noreferrer">' +
      '<span>' + esc(source.label || '查看来源') + '</span></a></li>'
    )).join('');
    const confidence = item.confidence === 'high' ? '来源可查' : '待核实';
    const number = String(index + 1).padStart(2, '0');

    return (
      '<article class="card" id="card-' + esc(item.id) + '" style="--i:' + Math.min(index, 8) + '">' +
        '<header class="card-head">' +
          '<span class="card-index">#' + number + ' · ' + esc(item._channel || '网络热梗') + '</span>' +
          '<span class="stamp ' + status.className + '">' + status.label + '</span>' +
        '</header>' +
        '<h3>' + esc(item.title) + '</h3>' +
        '<p class="card-summary">' + esc(item.summary) + '</p>' +
        '<div class="usage"><span class="label">怎么用</span><p>' + esc(item.usage) + '</p></div>' +
        '<details class="more">' +
          '<summary><span>出处、为什么火 · ' + sources.length + ' 个来源</span><span class="chev" aria-hidden="true">⌄</span></summary>' +
          '<div class="details-inner">' +
            '<span class="label">出处</span><p>' + esc(item.origin) + '</p>' +
            '<span class="label">为什么火</span><p>' + esc(item.why) + '</p>' +
            '<span class="label">来源链接（点开核对）</span>' +
            '<ol class="source-list">' + sourceLinks + '</ol>' +
          '</div>' +
        '</details>' +
        '<div class="meta">' +
          '<span>最早可见：<b>' + esc(item.first_seen_text || formatShort(item.first_seen)) + '</b></span>' +
          '<span>' + esc(sources.length) + ' 个来源</span>' +
          '<span>' + esc(confidence) + '</span>' +
        '</div>' +
        '<div class="card-actions">' +
          '<button type="button" data-action="copy" data-id="' + esc(item.id) + '">复制文案</button>' +
          '<button type="button" data-action="share" data-id="' + esc(item.id) + '">分享给朋友</button>' +
        '</div>' +
      '</article>'
    );
  }

  function renderStats() {
    const feed = state.feed || {};
    statCount.textContent = String(state.items.length);
    statUpdated.textContent = formatShort(feed.last_checked_at || feed.updated_at);
    statNext.textContent = formatShort(feed.next_check_at);
  }

  function renderFeed() {
    if (!state.feed) return;
    const q = state.query.trim().toLowerCase();
    const isDefault = state.filter === 'all' && !q;
    let visible;
    if (isDefault) {
      if (!state.batch.length) pickBatch();
      const chosen = new Set(state.batch);
      visible = state.items.filter((item) => chosen.has(item.id));
    } else {
      visible = state.items.filter((item) => {
        if (state.filter !== 'all' && item.status !== state.filter) return false;
        if (q && !itemSearchText(item).includes(q)) return false;
        return true;
      });
    }

    countLabel.textContent = isDefault
      ? '本批 ' + visible.length + ' / 共 ' + state.items.length + ' 条'
      : '显示 ' + visible.length + ' / ' + state.items.length + ' 条';

    if (!state.feed.channels || !state.items.length) {
      feedEl.innerHTML = '<div class="empty-card"><strong>雷达还在扫第一圈</strong><p>下一班扫描是 09:00 / 21:00，回来看看。</p></div>';
    } else if (!visible.length) {
      feedEl.innerHTML = '<div class="empty-card"><strong>没搜到这个词</strong><p>换个关键词，或者点“全部”看看所有新梗。</p></div>';
    } else {
      feedEl.innerHTML = visible.map(cardHtml).join('');
    }
    feedEl.setAttribute('aria-busy', 'false');
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) {}
      document.body.removeChild(area);
      return ok;
    }
  }

  function textForCopy(item) {
    return '【梗雷达】' + item.title + '\n' +
      item.summary + '\n\n怎么用：' + item.usage + '\n' +
      '出处：' + item.origin + '\n' +
      '来源：' + (item.sources || []).map((s) => s.url).join(' ');
  }

  function findItem(id) {
    return state.items.find((item) => item.id === id);
  }

  async function loadFeed(newBatch = false) {
    refreshBtn.disabled = true;
    try {
      const response = await fetch('./data/feed.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const feed = await response.json();
      if (!feed || !Array.isArray(feed.channels)) throw new Error('bad feed');
      state.feed = feed;
      state.items = feed.channels.flatMap((channel) =>
        (channel.items || []).map((item) => Object.assign({}, item, { _channel: channel.name }))
      );
      try { localStorage.setItem('gengradar_feed_cache', JSON.stringify(feed)); } catch (_) {}
      if (newBatch || !state.batch.length) pickBatch();
      renderStats();
      renderFeed();
      if (state.initialLoad) applyNewSinceLastVisit();
      state.initialLoad = false;
      return true;
    } catch (error) {
      let cached = null;
      try { cached = JSON.parse(localStorage.getItem('gengradar_feed_cache') || 'null'); } catch (_) {}
      if (cached && Array.isArray(cached.channels)) {
        state.feed = cached;
        state.items = cached.channels.flatMap((channel) =>
          (channel.items || []).map((item) => Object.assign({}, item, { _channel: channel.name }))
        );
        if (newBatch || !state.batch.length) pickBatch();
        renderStats();
        renderFeed();
        showToast('网络不稳，显示的是上次缓存');
      } else {
        feedEl.innerHTML = '<div class="error-card"><strong>雷达暂时连不上</strong><p>检查一下网络，再点刷新试试。</p><button class="chip" type="button" id="retryBtn">再试一次</button></div>';
        const retry = document.getElementById('retryBtn');
        if (retry) retry.addEventListener('click', () => loadFeed(true));
      }
      return false;
    } finally {
      refreshBtn.disabled = false;
    }
  }

  function applyNewSinceLastVisit() {
    const updated = state.feed.updated_at;
    const previous = localStorage.getItem('gengradar_seen_update');
    if (previous) {
      const previousDate = new Date(previous);
      const count = state.items.filter((item) => {
        const d = new Date(item.added_at || item.first_seen);
        return !Number.isNaN(d.getTime()) && d > previousDate;
      }).length;
      if (count > 0) setTimeout(() => showToast('上次之后新增 ' + count + ' 条新梗'), 500);
    }
    if (updated) localStorage.setItem('gengradar_seen_update', updated);
  }

  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    renderFeed();
  });

  filtersEl.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    filtersEl.querySelectorAll('.chip').forEach((chip) => {
      const active = chip === btn;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    renderFeed();
  });

  feedEl.addEventListener('click', async (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const item = findItem(btn.dataset.id);
    if (!item) return;

    if (btn.dataset.action === 'copy') {
      const ok = await copyText(textForCopy(item));
      showToast(ok ? '文案已复制，去粘贴吧' : '复制失败，请长按文字复制');
      return;
    }

    if (btn.dataset.action === 'share') {
      const url = location.origin + location.pathname + '#card-' + encodeURIComponent(item.id);
      if (navigator.share) {
        try {
          await navigator.share({ title: item.title + ' · 梗雷达', text: item.summary, url });
        } catch (error) {
          if (error && error.name !== 'AbortError') {
            const ok = await copyText(url);
            showToast(ok ? '链接已复制' : '分享失败');
          }
        }
      } else {
        const ok = await copyText(url);
        showToast(ok ? '链接已复制' : '分享失败');
      }
    }
  });

  async function loadNextBatch() {
    state.filter = 'all';
    state.query = '';
    searchInput.value = '';
    filtersEl.querySelectorAll('.chip').forEach((chip) => {
      const active = chip.dataset.filter === 'all';
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const ok = await loadFeed(true);
    if (ok) {
      showToast('换了一批，共 ' + Math.min(BATCH_SIZE, state.items.length) + ' 条');
      const heading = document.querySelector('.feed-heading');
      if (heading) window.scrollTo({ top: Math.max(0, heading.offsetTop - 58), behavior: 'smooth' });
    }
  }

  refreshBtn.addEventListener('click', loadNextBatch);
  if (nextBatchBtn) nextBatchBtn.addEventListener('click', loadNextBatch);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBtn.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    installBtn.hidden = true;
    showToast('已安装到手机桌面');
  });

  async function focusFromHash() {
    const hash = location.hash;
    if (!hash.startsWith('#card-')) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!el) return;
    const details = el.querySelector('details');
    if (details) details.open = true;
    el.scrollIntoView({ block: 'start' });
  }
  window.addEventListener('hashchange', focusFromHash);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  loadFeed(true).then(() => {
    focusFromHash();
  });
})();
