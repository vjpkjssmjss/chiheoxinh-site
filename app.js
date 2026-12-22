(() => {
  const PAGE_SIZE = 24;
  const STORAGE_FAVS = 'chx_favs_v1';
  const STORAGE_HISTORY = 'chx_history_v1';
  const STORAGE_LOCAL_OVERRIDE = 'chx_local_catalog_override_v1';

  const state = {
    catalog: null,
    channelMap: {},
    heroVideos: [],
    heroIndex: 0,
    heroTimer: null,
    selectedChannel: 'ALL',
    selectedCategory: 'ALL',
    onlyFavs: false,
    searchQuery: '',
    sortBy: 'newest',
    visibleCount: PAGE_SIZE,
    filteredVideos: [],
    currentVideo: null,
    favorites: new Set(loadJson(STORAGE_FAVS, [])),
    history: loadJson(STORAGE_HISTORY, []),
  };

  const CATEGORIES = [
    { id: 'ALL', label: '✨ Tất cả' },
    { id: 'Shin Bút Chì', label: '🖍️ Shin Bút Chì' },
    { id: 'Doraemon', label: '🔔 Doraemon' },
    { id: 'Tổng Hợp', label: '🍱 Tổng Hợp / Ăn Cơm' },
    { id: 'Shorts', label: '⚡ Shorts' },
    { id: 'Anime Khác', label: '🌸 Anime Khác' },
  ];

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore storage quota errors
    }
  }

  function normalizeVN(str) {
    return (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');
  }

  function formatViews(num) {
    const n = Number(num || 0);
    if (!n) return 'Mới đăng';
    if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace('.0', '')}Tr lượt xem`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace('.0', '')}N lượt xem`;
    return `${n.toLocaleString('vi-VN')} lượt xem`;
  }

  function formatDateVN(iso) {
    if (!iso) return 'Kho tập kinh điển';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return 'Kho tập';
    const diffMs = Date.now() - dt.getTime();
    const diffDays = Math.floor(diffMs / 86400000);
    if (diffDays <= 0) return 'Hôm nay';
    if (diffDays === 1) return 'Hôm qua';
    if (diffDays < 7) return `${diffDays} ngày trước`;
    return dt.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function isNewVideo(iso) {
    if (!iso) return false;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return false;
    return Date.now() - dt.getTime() <= 7 * 86400000;
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function makeThumbUrl(videoId) {
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }

  function makeMaxThumbUrl(videoId) {
    return `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`;
  }

  function renderAvatarHtml(ch, size = 44) {
    const initial = (ch?.short_name || ch?.title || 'H').trim().charAt(0).toUpperCase();
    const bg = ch?.badge_color || '#FF4D8D';
    if (ch?.avatar_url) {
      return `<img src="${escapeHtml(ch.avatar_url)}" alt="${escapeHtml(ch.title)}" class="channel-avatar" style="width:${size}px;height:${size}px;" onerror="this.outerHTML='<div class=\\'channel-avatar\\' style=\\'width:${size}px;height:${size}px;background:${bg}\\'>${escapeHtml(initial)}</div>'" />`;
    }
    return `<div class="channel-avatar" style="width:${size}px;height:${size}px;background:${bg}">${escapeHtml(initial)}</div>`;
  }

  // ==================== LOAD CATALOG ====================
  async function init() {
    let data = null;
    try {
      const resp = await fetch('data/catalog.json?v=' + Date.now());
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      data = await resp.json();
    } catch (err) {
      console.error('Lỗi tải catalog.json:', err);
      $('heroTitle').textContent = 'Không tải được danh sách tập phim (hãy chạy qua web server cục bộ hoặc GitHub Pages).';
      return;
    }

    // Nếu người dùng có bản chỉnh sửa nháp trong Admin Panel trên trình duyệt này, gộp vào xem trước!
    const localOverride = loadJson(STORAGE_LOCAL_OVERRIDE, null);
    if (localOverride && Array.isArray(localOverride.videos) && localOverride.videos.length) {
      data = localOverride;
      showToast('✨ Đang hiển thị bản xem trước từ Trang Quản Trị');
    }

    state.catalog = data;
    state.channelMap = {};
    (data.channels || []).forEach((c) => {
      state.channelMap[c.channel_id] = c;
    });

    // Cập nhật thống kê
    $('statChannels').textContent = (data.channels || []).length;
    $('statVideos').textContent = (data.videos || []).length.toLocaleString('vi-VN');
    $('statUpdated').textContent = `🔄 Đồng bộ: ${formatDateVN(data.updated_at)}`;
    updateFavBadge();

    buildHeroList();
    renderHero();
    startHeroAutoplay();
    renderChannelsStrip();
    renderContinueWatching();
    applyFilters(true);
    bindEvents();
    checkDeepLink();
  }

  // ==================== HERO ====================
  function buildHeroList() {
    const vids = state.catalog.videos || [];
    // Ưu tiên tập được ghim featured -> sau đó các tập ngang 16:9 mới nhất & view tốt (loại trừ Shorts)
    const pinned = vids.filter((v) => v.featured);
    const nonShorts = vids.filter((v) => !(v.categories || []).includes('Shorts'));
    const topRecent = nonShorts.slice(0, 20).sort((a, b) => (b.views || 0) - (a.views || 0));

    const picked = [];
    const seen = new Set();
    [...pinned, ...nonShorts.slice(0, 2), ...topRecent].forEach((v) => {
      if (picked.length < 5 && !seen.has(v.video_id)) {
        seen.add(v.video_id);
        picked.push(v);
      }
    });
    state.heroVideos = picked.length ? picked : vids.slice(0, 5);
    state.heroIndex = 0;
  }

  function renderHero() {
    const v = state.heroVideos[state.heroIndex];
    if (!v) return;
    const ch = state.channelMap[v.channel_id] || {};
    $('heroChannelBadge').textContent = `📺 ${ch.title || 'Chị Heo Xinh'}`;
    $('heroTitle').textContent = v.title;
    $('heroMeta').innerHTML = `
      <span>📅 ${formatDateVN(v.published_at)}</span>
      <span>👀 ${formatViews(v.views)}</span>
      ${v.duration ? `<span>⏱️ ${escapeHtml(v.duration)}</span>` : ''}
      <span>🏷️ ${(v.categories || []).slice(0, 2).join(' • ')}</span>
    `;

    const img = $('heroThumbImg');
    img.src = makeMaxThumbUrl(v.video_id);
    img.onerror = () => {
      img.onerror = null;
      img.src = makeThumbUrl(v.video_id);
    };
    img.alt = v.title;

    const isFav = state.favorites.has(v.video_id);
    $('heroFavBtn').innerHTML = isFav ? '<span>♥</span> Đã Lưu Yêu Thích' : '<span>♡</span> Lưu Yêu Thích';

    // Dots
    const dotsWrap = $('heroDots');
    dotsWrap.innerHTML = state.heroVideos
      .map(
        (_, idx) =>
          `<button type="button" class="hero-dot ${idx === state.heroIndex ? 'active' : ''}" data-hero-idx="${idx}" aria-label="Slide ${idx + 1}"></button>`
      )
      .join('');
    dotsWrap.querySelectorAll('.hero-dot').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.heroIndex = Number(btn.dataset.heroIdx);
        renderHero();
        startHeroAutoplay();
      });
    });
  }

  function startHeroAutoplay() {
    clearInterval(state.heroTimer);
    if (state.heroVideos.length <= 1) return;
    state.heroTimer = setInterval(() => {
      state.heroIndex = (state.heroIndex + 1) % state.heroVideos.length;
      renderHero();
    }, 7000);
  }

  // ==================== CHANNELS STRIP ====================
  function renderChannelsStrip() {
    const strip = $('channelsStrip');
    const channels = state.catalog.channels || [];
    const totalVideos = (state.catalog.videos || []).length;

    const allChip = `
      <button type="button" class="channel-chip ${state.selectedChannel === 'ALL' ? 'active' : ''}" data-cid="ALL">
        <div class="channel-avatar" style="background:linear-gradient(135deg,#FF4D8D,#FACC15);">🌈</div>
        <div class="channel-info">
          <span class="channel-name">Tất Cả Kênh</span>
          <span class="channel-meta">${channels.length} kênh • ${totalVideos} tập</span>
        </div>
      </button>
    `;

    const chips = channels
      .map((ch) => {
        const active = state.selectedChannel === ch.channel_id ? 'active' : '';
        return `
          <button type="button" class="channel-chip ${active}" data-cid="${escapeHtml(ch.channel_id)}">
            ${renderAvatarHtml(ch, 44)}
            <div class="channel-info">
              <span class="channel-name">${escapeHtml(ch.title)}</span>
              <span class="channel-meta">${escapeHtml(ch.subscriber_text || '')} • ${ch.synced_video_count || 0} tập</span>
            </div>
          </button>
        `;
      })
      .join('');

    strip.innerHTML = allChip + chips;
    strip.querySelectorAll('.channel-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedChannel = btn.dataset.cid;
        state.onlyFavs = false;
        $('favFilterBtn').classList.remove('active');
        renderChannelsStrip();
        updateActiveChannelBanner();
        applyFilters(true);
      });
    });
  }

  function updateActiveChannelBanner() {
    const banner = $('activeChannelBanner');
    if (state.selectedChannel === 'ALL') {
      banner.classList.remove('show');
      return;
    }
    const ch = state.channelMap[state.selectedChannel];
    if (!ch) {
      banner.classList.remove('show');
      return;
    }
    const av = $('bannerChAvatar');
    if (ch.avatar_url) {
      av.src = ch.avatar_url;
      av.style.display = 'block';
    } else {
      av.style.display = 'none';
    }
    $('bannerChTitle').textContent = `${ch.title} (${ch.handle || ''})`;
    $('bannerChMeta').textContent = `${ch.subscriber_text || ''} người đăng ký • ${ch.synced_video_count || 0} tập phim trên web`;
    const ytUrl = ch.handle
      ? `https://www.youtube.com/${ch.handle}?sub_confirmation=1`
      : `https://www.youtube.com/channel/${ch.channel_id}?sub_confirmation=1`;
    $('bannerChSubLink').href = ytUrl;
    banner.classList.add('show');
  }

  // ==================== CATEGORY PILLS ====================
  function renderCategoryPills(baseList) {
    const counts = { ALL: baseList.length };
    baseList.forEach((v) => {
      (v.categories || []).forEach((c) => {
        counts[c] = (counts[c] || 0) + 1;
      });
    });

    const wrap = $('categoryPills');
    wrap.innerHTML = CATEGORIES.map((cat) => {
      const cnt = counts[cat.id] || 0;
      const active = state.selectedCategory === cat.id ? 'active' : '';
      return `
        <button type="button" class="cat-pill ${active}" data-cat="${escapeHtml(cat.id)}">
          <span>${cat.label}</span>
          <span class="mini-num">(${cnt})</span>
        </button>
      `;
    }).join('');

    wrap.querySelectorAll('.cat-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.dataset.cat;
        applyFilters(true);
      });
    });
  }

  // ==================== FILTER & RENDER GRID ====================
  function applyFilters(resetPage = false) {
    if (resetPage) state.visibleCount = PAGE_SIZE;

    const q = normalizeVN(state.searchQuery.trim());
    let baseList = state.catalog.videos || [];

    if (state.onlyFavs) {
      baseList = baseList.filter((v) => state.favorites.has(v.video_id));
    }

    if (state.selectedChannel !== 'ALL') {
      baseList = baseList.filter((v) => v.channel_id === state.selectedChannel);
    }

    if (q) {
      baseList = baseList.filter((v) => {
        const ch = state.channelMap[v.channel_id];
        const hay = normalizeVN(`${v.title} ${ch?.title || ''} ${(v.categories || []).join(' ')}`);
        return hay.includes(q);
      });
    }

    renderCategoryPills(baseList);

    let result = baseList;
    if (state.selectedCategory !== 'ALL') {
      result = result.filter((v) => (v.categories || []).includes(state.selectedCategory));
    }

    result = [...result];
    if (state.sortBy === 'popular') {
      result.sort((a, b) => (b.views || 0) - (a.views || 0));
    } else if (state.sortBy === 'oldest') {
      result.sort((a, b) => (a.published_at || '9999').localeCompare(b.published_at || '9999'));
    } else {
      result.sort((a, b) => (b.published_at || '0000').localeCompare(a.published_at || '0000'));
    }

    state.filteredVideos = result;

    // Heading
    if (state.onlyFavs) {
      $('gridHeading').textContent = '❤️ Tập Phim Yêu Thích Của Bạn';
    } else if (state.selectedChannel !== 'ALL') {
      const ch = state.channelMap[state.selectedChannel];
      $('gridHeading').textContent = `Tập Phim Kênh ${ch?.title || ''}`;
    } else if (state.selectedCategory !== 'ALL') {
      $('gridHeading').textContent = `Chuyên Mục: ${state.selectedCategory}`;
    } else {
      $('gridHeading').textContent = 'Tất Cả Tập Phim Mới Nhất';
    }

    $('resultCountText').textContent = `Tìm thấy ${result.length.toLocaleString('vi-VN')} tập phim`;
    renderGrid();
  }

  function renderGrid() {
    const grid = $('videoGrid');
    const empty = $('emptyState');
    const loadWrap = $('loadMoreWrap');

    if (!state.filteredVideos.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      loadWrap.style.display = 'none';
      return;
    }

    empty.style.display = 'none';
    const slice = state.filteredVideos.slice(0, state.visibleCount);

    grid.innerHTML = slice
      .map((v) => {
        const ch = state.channelMap[v.channel_id] || {};
        const isFav = state.favorites.has(v.video_id);
        const isNew = isNewVideo(v.published_at);
        const mainCat = (v.categories || [])[0] || 'Hoạt hình';
        return `
          <article class="video-card" data-vid="${escapeHtml(v.video_id)}">
            <div class="thumb-wrap">
              <img src="${makeThumbUrl(v.video_id)}" alt="${escapeHtml(v.title)}" loading="lazy" />
              <div class="thumb-play-hover">
                <div class="thumb-play-circle">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                </div>
              </div>
              ${isNew ? '<span class="badge-new">MỚI</span>' : ''}
              ${v.duration ? `<span class="badge-duration">${escapeHtml(v.duration)}</span>` : ''}
              <button type="button" class="fav-card-btn ${isFav ? 'saved' : ''}" data-fav-vid="${escapeHtml(v.video_id)}" title="Lưu yêu thích">
                ${isFav ? '♥' : '♡'}
              </button>
            </div>
            <div class="card-body">
              <div class="card-tags">
                <span class="card-ch-tag" style="background:${escapeHtml(ch.badge_color || '#0EA5E9')}">${escapeHtml(ch.short_name || ch.title || 'Heo Xinh')}</span>
                <span class="card-cat-tag">${escapeHtml(mainCat)}</span>
              </div>
              <h3 class="card-title">${escapeHtml(v.title)}</h3>
              <div class="card-footer">
                <span>📅 ${formatDateVN(v.published_at)}</span>
                <span>👀 ${formatViews(v.views)}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.video-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        const favBtn = e.target.closest('.fav-card-btn');
        if (favBtn) {
          e.stopPropagation();
          toggleFavorite(favBtn.dataset.favVid);
          return;
        }
        openTheaterById(card.dataset.vid);
      });
    });

    if (state.filteredVideos.length > state.visibleCount) {
      const remain = state.filteredVideos.length - state.visibleCount;
      $('loadMoreBtn').textContent = `✨ Xem Thêm Tập Phim (còn ${remain} tập)`;
      loadWrap.style.display = 'block';
    } else {
      loadWrap.style.display = 'none';
    }
  }

  // ==================== FAVORITES & HISTORY ====================
  function updateFavBadge() {
    $('favCountBadge').textContent = state.favorites.size;
  }

  function toggleFavorite(videoId) {
    if (!videoId) return;
    if (state.favorites.has(videoId)) {
      state.favorites.delete(videoId);
      showToast('Đã bỏ khỏi danh sách Yêu thích');
    } else {
      state.favorites.add(videoId);
      showToast('❤️ Đã lưu tập phim vào mục Yêu thích!');
    }
    saveJson(STORAGE_FAVS, [...state.favorites]);
    updateFavBadge();
    renderHero();
    if (state.onlyFavs) {
      applyFilters(false);
    } else {
      renderGrid();
    }
    if (state.currentVideo && state.currentVideo.video_id === videoId) {
      updateModalFavBtn();
    }
  }

  function pushHistory(videoId) {
    state.history = [videoId, ...state.history.filter((id) => id !== videoId)].slice(0, 8);
    saveJson(STORAGE_HISTORY, state.history);
    renderContinueWatching();
  }

  function renderContinueWatching() {
    const sec = $('continueSection');
    const row = $('continueRow');
    if (!state.history.length || !state.catalog) {
      sec.classList.remove('show');
      return;
    }
    const vidMap = {};
    state.catalog.videos.forEach((v) => {
      vidMap[v.video_id] = v;
    });
    const items = state.history.map((id) => vidMap[id]).filter(Boolean).slice(0, 4);
    if (!items.length) {
      sec.classList.remove('show');
      return;
    }
    row.innerHTML = items
      .map((v) => {
        const ch = state.channelMap[v.channel_id] || {};
        return `
          <div class="mini-history-card" data-vid="${escapeHtml(v.video_id)}">
            <img src="${makeThumbUrl(v.video_id)}" alt="${escapeHtml(v.title)}" class="mini-history-thumb" />
            <div style="min-width:0;">
              <div class="mini-history-title">${escapeHtml(v.title)}</div>
              <div style="font-size:0.72rem;color:#64748B;font-weight:700;margin-top:3px;">▶ ${escapeHtml(ch.short_name || ch.title || '')}</div>
            </div>
          </div>
        `;
      })
      .join('');
    row.querySelectorAll('.mini-history-card').forEach((el) => {
      el.addEventListener('click', () => openTheaterById(el.dataset.vid));
    });
    sec.classList.add('show');
  }

  // ==================== THEATER PLAYER ====================
  function openTheaterById(videoId) {
    const v = (state.catalog?.videos || []).find((x) => x.video_id === videoId);
    if (!v) return;
    state.currentVideo = v;
    pushHistory(v.video_id);

    // Cập nhật hash để chia sẻ link trực tiếp
    if (window.location.hash !== `#watch=${v.video_id}`) {
      history.replaceState(null, '', `#watch=${v.video_id}`);
    }

    const ch = state.channelMap[v.channel_id] || {};
    $('playerStage').innerHTML = `
      <iframe
        src="https://www.youtube.com/embed/${encodeURIComponent(v.video_id)}?autoplay=1&rel=0&modestbranding=1"
        title="${escapeHtml(v.title)}"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
      ></iframe>
    `;
    $('theaterTitle').textContent = v.title;
    $('theaterChAvatarWrap').innerHTML = renderAvatarHtml(ch, 40);
    $('theaterChName').textContent = ch.title || 'Chị Heo Xinh';
    $('theaterStats').textContent = `${formatDateVN(v.published_at)} • ${formatViews(v.views)}${v.duration ? ' • ' + v.duration : ''}`;
    $('theaterDesc').textContent = v.description || 'Chúc các bạn xem phim hoạt hình vui vẻ cùng Chị Heo Xinh! Nhớ bấm Like và Đăng ký kênh YouTube để xem thêm nhiều tập mới mỗi ngày nhé.';
    $('modalYtLink').href = `https://www.youtube.com/watch?v=${encodeURIComponent(v.video_id)}`;

    updateModalFavBtn();
    renderUpNext(v);

    $('theaterModal').classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function updateModalFavBtn() {
    if (!state.currentVideo) return;
    const saved = state.favorites.has(state.currentVideo.video_id);
    const btn = $('modalFavBtn');
    btn.classList.toggle('active', saved);
    btn.textContent = saved ? '♥ Đã yêu thích' : '♡ Yêu thích';
  }

  function renderUpNext(current) {
    // Gợi ý: ưu tiên tập cùng kênh + cùng chuyên mục
    const pool = state.filteredVideos.length > 1 ? state.filteredVideos : state.catalog.videos;
    const idx = pool.findIndex((x) => x.video_id === current.video_id);
    let suggested = [];
    if (idx >= 0) {
      suggested = [...pool.slice(idx + 1, idx + 13), ...pool.slice(Math.max(0, idx - 4), idx)];
    } else {
      suggested = pool.filter((x) => x.channel_id === current.channel_id && x.video_id !== current.video_id).slice(0, 14);
    }

    const list = $('upnextList');
    list.innerHTML = suggested
      .map((v) => {
        const ch = state.channelMap[v.channel_id] || {};
        return `
          <button type="button" class="upnext-item" data-vid="${escapeHtml(v.video_id)}">
            <img src="${makeThumbUrl(v.video_id)}" alt="${escapeHtml(v.title)}" class="upnext-thumb" loading="lazy" />
            <div style="min-width:0;">
              <div class="upnext-title">${escapeHtml(v.title)}</div>
              <div class="upnext-sub">${escapeHtml(ch.short_name || '')} • ${formatDateVN(v.published_at)}</div>
            </div>
          </button>
        `;
      })
      .join('');

    list.querySelectorAll('.upnext-item').forEach((btn) => {
      btn.addEventListener('click', () => openTheaterById(btn.dataset.vid));
    });
  }

  function stepModalVideo(delta) {
    if (!state.currentVideo) return;
    const pool = state.filteredVideos.length ? state.filteredVideos : state.catalog.videos;
    const idx = pool.findIndex((x) => x.video_id === state.currentVideo.video_id);
    if (idx < 0) return;
    const nextIdx = (idx + delta + pool.length) % pool.length;
    openTheaterById(pool[nextIdx].video_id);
  }

  function closeTheater() {
    $('theaterModal').classList.remove('open');
    $('playerStage').innerHTML = '';
    document.body.style.overflow = '';
    if (window.location.hash.startsWith('#watch=')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  function checkDeepLink() {
    const m = window.location.hash.match(/^#watch=([A-Za-z0-9_-]{11})/);
    if (m) {
      openTheaterById(m[1]);
    }
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    const searchInput = $('searchInput');
    const clearBtn = $('searchClearBtn');

    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      clearBtn.classList.toggle('show', Boolean(state.searchQuery));
      applyFilters(true);
    });

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      state.searchQuery = '';
      clearBtn.classList.remove('show');
      applyFilters(true);
      searchInput.focus();
    });

    $('sortSelect').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      applyFilters(true);
    });

    $('loadMoreBtn').addEventListener('click', () => {
      state.visibleCount += PAGE_SIZE;
      renderGrid();
    });

    $('favFilterBtn').addEventListener('click', () => {
      state.onlyFavs = !state.onlyFavs;
      $('favFilterBtn').classList.toggle('active', state.onlyFavs);
      applyFilters(true);
      $('episodesSection').scrollIntoView({ behavior: 'smooth' });
    });

    $('brandHomeBtn').addEventListener('click', () => {
      resetAllFilters();
    });

    $('bannerResetChBtn').addEventListener('click', () => {
      state.selectedChannel = 'ALL';
      renderChannelsStrip();
      updateActiveChannelBanner();
      applyFilters(true);
    });

    $('resetAllFiltersBtn').addEventListener('click', resetAllFilters);

    $('clearHistoryBtn').addEventListener('click', () => {
      state.history = [];
      saveJson(STORAGE_HISTORY, []);
      renderContinueWatching();
      showToast('Đã xóa lịch sử vừa xem');
    });

    // Hero buttons
    $('heroPlayBtn').addEventListener('click', () => {
      const v = state.heroVideos[state.heroIndex];
      if (v) openTheaterById(v.video_id);
    });
    $('heroThumbBox').addEventListener('click', () => {
      const v = state.heroVideos[state.heroIndex];
      if (v) openTheaterById(v.video_id);
    });
    $('heroFavBtn').addEventListener('click', () => {
      const v = state.heroVideos[state.heroIndex];
      if (v) toggleFavorite(v.video_id);
    });
    $('heroPrevBtn').addEventListener('click', () => {
      if (!state.heroVideos.length) return;
      state.heroIndex = (state.heroIndex - 1 + state.heroVideos.length) % state.heroVideos.length;
      renderHero();
      startHeroAutoplay();
    });
    $('heroNextBtn').addEventListener('click', () => {
      if (!state.heroVideos.length) return;
      state.heroIndex = (state.heroIndex + 1) % state.heroVideos.length;
      renderHero();
      startHeroAutoplay();
    });

    // Modal controls
    $('closeModalBtn').addEventListener('click', closeTheater);
    $('theaterModal').addEventListener('click', (e) => {
      if (e.target === $('theaterModal')) closeTheater();
    });
    $('modalPrevBtn').addEventListener('click', () => stepModalVideo(-1));
    $('modalNextBtn').addEventListener('click', () => stepModalVideo(1));
    $('modalFavBtn').addEventListener('click', () => {
      if (state.currentVideo) toggleFavorite(state.currentVideo.video_id);
    });
    $('modalDimBtn').addEventListener('click', () => {
      const modal = $('theaterModal');
      const isDim = modal.classList.toggle('cinema-dim');
      $('modalDimBtn').textContent = isDim ? '☀️ Bật đèn' : '🌙 Tắt đèn';
    });
    $('modalShareBtn').addEventListener('click', async () => {
      if (!state.currentVideo) return;
      const shareUrl = `${window.location.origin}${window.location.pathname}#watch=${state.currentVideo.video_id}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('🔗 Đã sao chép link tập phim để chia sẻ!');
      } catch {
        showToast('Link tập: ' + shareUrl);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && $('theaterModal').classList.contains('open')) {
        closeTheater();
      }
    });
    window.addEventListener('hashchange', checkDeepLink);
  }

  function resetAllFilters() {
    state.selectedChannel = 'ALL';
    state.selectedCategory = 'ALL';
    state.onlyFavs = false;
    state.searchQuery = '';
    state.sortBy = 'newest';
    $('searchInput').value = '';
    $('searchClearBtn').classList.remove('show');
    $('sortSelect').value = 'newest';
    $('favFilterBtn').classList.remove('active');
    renderChannelsStrip();
    updateActiveChannelBanner();
    applyFilters(true);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
