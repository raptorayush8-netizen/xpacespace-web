/* Admin panel — manages banners and all site sections */
(() => {
  const TOKEN_KEY = 'xp_admin_token';
  const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const MAX_BYTES = 4 * 1024 * 1024;

  // Optional API origin (set in js/config.js). Empty = same origin (Netlify Functions or local server).
  const API_BASE = String(window.XPACE_API_BASE || '').replace(/\/+$/, '');
  function apiUrl(path) { return API_BASE + path; }
  // Show "/uploads/..." images from the API origin when it differs from the static site.
  function resolveAssetUrls(value) {
    if (!API_BASE) return value;
    if (typeof value === 'string') return value.startsWith('/uploads/') ? API_BASE + value : value;
    if (Array.isArray(value)) return value.map(resolveAssetUrls);
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) value[key] = resolveAssetUrls(value[key]);
      return value;
    }
    return value;
  }
  // Store upload paths relative ("/uploads/...") again before sending JSON to the API.
  function stripApiBase(text) {
    if (!API_BASE || typeof text !== 'string') return text;
    return text.split(API_BASE + '/uploads/').join('/uploads/');
  }

  const $ = (id) => document.getElementById(id);
  const loginScreen = $('login-screen');
  const dashboard = $('dashboard');
  const loginForm = $('login-form');
  const passwordInput = $('admin-password');
  const logoutBtn = $('logout-btn');
  const toastEl = $('toast');

  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let site = null;
  let banners = [];
  let selectedFile = null;
  let previewUrl = null;
  let messages = [];

  function toast(message, kind = '') {
    toastEl.textContent = message;
    toastEl.className = 'toast show ' + kind;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (toastEl.className = 'toast'), 3600);
  }
  function esc(v) { return String(v ?? ''); }
  function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  // Auto-fix links typed without a protocol, e.g. "instagram.com/xpacespace" -> "https://instagram.com/xpacespace".
  function normalizeLink(value) {
    const v = String(value ?? '').trim();
    if (!v) return '';
    if (/^(https?:\/\/|mailto:|tel:)/i.test(v)) return v;
    if (v.startsWith('//')) return 'https:' + v;
    if (v.startsWith('#') || v.startsWith('/') || v.startsWith('?')) return v;
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return v;
    const looksLikeFile = /\.(html?|php|aspx?|pdf|jpe?g|png|webp|gif|svg|mp4|webm|zip)$/i.test(v);
    if (!looksLikeFile && (/^www\./i.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(v))) return 'https://' + v;
    return v;
  }
  function normalizeLinkField(input) {
    if (!input) return;
    const next = normalizeLink(input.value);
    if (next !== input.value) input.value = next;
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  async function api(path, options = {}) {
    const opts = { ...options, headers: { ...(options.headers || {}) } };
    if (token) opts.headers['X-Admin-Token'] = token;
    if (API_BASE && typeof opts.body === 'string') opts.body = stripApiBase(opts.body);
    const res = await fetch(apiUrl(path), opts);
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (res.status === 401) {
      token = '';
      sessionStorage.removeItem(TOKEN_KEY);
      showLogin();
      throw new Error('Session expired — please log in again');
    }
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }

  function showLogin() { loginScreen.classList.remove('hidden'); dashboard.classList.add('hidden'); passwordInput.value = ''; passwordInput.focus(); }
  function showDashboard() { loginScreen.classList.add('hidden'); dashboard.classList.remove('hidden'); }

  function validateFile(file) {
    if (!file) return 'Please choose an image';
    if (!ALLOWED.includes(file.type)) return 'Only PNG, JPG, WebP and GIF are supported';
    if (file.size > MAX_BYTES) return 'Image must be smaller than 4 MB';
    return null;
  }

  async function uploadImage(file) {
    const err = validateFile(file);
    if (err) throw new Error(err);
    const data = await api('/api/upload', { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
    return data.url;
  }

  // ---------- auth ----------
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('login-btn');
    btn.disabled = true; btn.textContent = 'Checking...';
    try {
      const res = await fetch(apiUrl('/api/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: passwordInput.value }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      token = data.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      showDashboard();
      await loadAll();
      toast('Admin panel unlocked', 'success');
    } catch (err) { toast(err.message, 'error'); }
    finally { btn.disabled = false; btn.textContent = 'Unlock panel →'; }
  });

  logoutBtn.addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch (_) {}
    token = ''; sessionStorage.removeItem(TOKEN_KEY); showLogin();
  });

  // ---------- tabs ----------
  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.admin-tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== 'tab-' + btn.dataset.tab));
      if (btn.dataset.tab === 'messages') openMessagesTab();
    });
  });

  // ---------- contact messages inbox ----------
  function pad2(n) { return String(n).padStart(2, '0'); }

  function updateMessagesBadge() {
    const unread = messages.filter(m => !m.read).length;
    const badge = $('messages-badge');
    if (badge) {
      badge.textContent = String(unread);
      badge.classList.toggle('hidden', unread === 0);
    }
    const count = $('messages-count');
    if (count) count.textContent = pad2(messages.length);
  }

  function formatMessageDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function renderMessages() {
    const list = $('message-list');
    const empty = $('messages-empty');
    if (!list) return;
    list.innerHTML = '';
    if (!messages.length) {
      if (empty) empty.classList.remove('hidden');
      updateMessagesBadge();
      return;
    }
    if (empty) empty.classList.add('hidden');
    messages.forEach((m) => {
      const isNew = !m.read || !!m._fresh;
      const card = el('article', 'message-card' + (isNew ? ' unread' : ''));
      const who = el('div', 'message-who');
      const top = el('div', 'message-meta');
      top.append(el('span', 'message-name', m.name || 'Unknown'));
      const mail = el('a', '', m.email || '');
      if (m.email) mail.href = 'mailto:' + m.email;
      top.appendChild(mail);
      top.appendChild(el('span', '', formatMessageDate(m.createdAt)));
      if (isNew) top.appendChild(el('span', 'status-pill', 'New'));
      who.appendChild(top);
      const body = el('p', 'message-body', m.message || '');
      const actions = el('div', 'message-actions');
      const toggle = el('button', 'btn ghost sm', m.read ? 'Mark as unread' : 'Mark as read');
      toggle.type = 'button';
      toggle.addEventListener('click', async () => {
        toggle.disabled = true;
        try {
          const data = await api('/api/messages/' + encodeURIComponent(m.id), {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ read: !m.read }),
          });
          m.read = data.message ? !!data.message.read : !m.read;
          m._fresh = false;
          renderMessages();
        } catch (e) { toast(e.message, 'error'); toggle.disabled = false; }
      });
      const del = el('button', 'btn danger sm', 'Delete');
      del.type = 'button';
      del.addEventListener('click', async () => {
        if (!confirm('Delete this message from ' + (m.name || 'this sender') + '?')) return;
        del.disabled = true;
        try {
          await api('/api/messages/' + encodeURIComponent(m.id), { method: 'DELETE' });
          messages = messages.filter(x => x.id !== m.id);
          renderMessages();
          toast('Message deleted');
        } catch (e) { toast(e.message, 'error'); del.disabled = false; }
      });
      actions.append(mail.cloneNode(true), toggle, del);
      card.append(who, body, actions);
      list.appendChild(card);
    });
    updateMessagesBadge();
  }

  async function loadMessages() {
    const data = await api('/api/messages');
    messages = Array.isArray(data.messages) ? data.messages : [];
    renderMessages();
    return messages;
  }

  // Opening the inbox loads the latest messages and quietly marks the new ones as read.
  async function openMessagesTab() {
    try {
      await loadMessages();
      const unread = messages.filter(m => !m.read);
      if (!unread.length) return;
      await Promise.all(unread.map(m =>
        api('/api/messages/' + encodeURIComponent(m.id), {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ read: true }),
        }).then(data => { m.read = data.message ? !!data.message.read : true; m._fresh = true; }).catch(() => {})
      ));
      renderMessages();
    } catch (e) { toast(e.message, 'error'); }
  }

  const refreshMessagesBtn = $('refresh-messages');
  if (refreshMessagesBtn) refreshMessagesBtn.addEventListener('click', async () => {
    try { await loadMessages(); toast('Messages refreshed'); } catch (e) { toast(e.message, 'error'); }
  });

  // ---------- site load/bind ----------
  async function loadAll() {
    const data = await api('/api/site');
    site = resolveAssetUrls(data.site || {});
    const b = await api('/api/banners/all');
    banners = resolveAssetUrls(b.banners || []);
    bindGlobal();
    bindHome();
    bindAbout();
    bindCapabilities();
    bindStatement();
    bindGallery();
    bindContact();
    bindAdvanced();
    renderBannerList();
    loadMessages().catch(() => {});
  }

  function renderBannerList() {
    listEl.innerHTML = '';
    banners.forEach((b, i) => listEl.appendChild(buildCard(b, i, banners.length)));
    countEl.textContent = String(banners.length).padStart(2, '0');
    emptyList.classList.toggle('hidden', banners.length > 0);
  }

  function bindAbout() {
    const a = site.about || {};
    $('about-kicker-input').value = esc(a.kicker);
    $('about-title-input').value = esc(a.title);
    $('about-lead-input').value = esc(a.lead);
    $('about-text-input').value = esc(a.text);
    $('about-image-tag-input').value = esc(a.imageTag);
    $('about-signature-name-input').value = esc(a.signatureName);
    $('about-signature-note-input').value = esc(a.signatureNote);
    $('about-image-preview').src = esc(a.image || '');
  }

  function bindCapabilities() {
    const c = site.capabilities || {};
    $('cap-kicker').value = esc(c.kicker);
    $('cap-title').value = esc(c.title);
    $('cap-note').value = esc(c.note);
    const list = $('cap-admin-list');
    list.innerHTML = '';
    (c.items || []).forEach((item, i) => list.appendChild(capabilityCard(item, i)));
  }

  function capabilityCard(item, i) {
    const wrap = el('div', 'cap-admin-card');
    wrap.innerHTML = `
      <div class="cap-admin-head"><span>Item ${i + 1}</span></div>
      <div class="field"><label>Index</label><input data-k="index" value="${escHtml(item.index || '')}"></div>
      <div class="field"><label>Title</label><input data-k="title" value="${escHtml(item.title || '')}"></div>
      <div class="field"><label>Text</label><textarea data-k="text" rows="3">${escHtml(item.text || '')}</textarea></div>`;
    return wrap;
  }

  function collectCapabilities() {
    const items = [...$('cap-admin-list').querySelectorAll('.cap-admin-card')].map((card) => {
      const obj = {};
      card.querySelectorAll('[data-k]').forEach(inp => obj[inp.dataset.k] = inp.value.trim());
      return obj;
    });
    return { kicker: $('cap-kicker').value.trim(), title: $('cap-title').value, note: $('cap-note').value.trim(), items };
  }

  function bindStatement() {
    const s = site.statement || {};
    $('statement-kicker-input').value = esc(s.kicker);
    $('statement-title-input').value = esc(s.title);
    $('statement-text-input').value = esc(s.text);
  }

  function bindGallery() {
    const g = site.gallery || {};
    $('gallery-kicker-input').value = esc(g.kicker);
    $('gallery-title-input').value = esc(g.title);
    $('gallery-note-input').value = esc(g.note);
    const list = $('gallery-admin-list');
    list.innerHTML = '';
    (g.items || []).forEach((item, i) => list.appendChild(galleryCard(item, i)));
  }

  function galleryCard(item, i) {
    const wrap = el('div', 'gallery-admin-card');
    wrap.innerHTML = `
      <div class="gallery-admin-thumb"><img src="${escHtml(item.image || '')}" alt="Gallery item ${i+1}"></div>
      <div class="gallery-admin-fields">
        <div class="field"><label>Label</label><input data-k="label" value="${escHtml(item.label || '')}"></div>
        <div class="field"><label>Size</label>
          <select data-k="size">
            <option value="normal" ${item.size !== 'wide' ? 'selected' : ''}>Normal</option>
            <option value="wide" ${item.size === 'wide' ? 'selected' : ''}>Wide</option>
          </select>
        </div>
        <div class="banner-row">
          <button class="btn ghost sm" type="button" data-action="upload">Upload image</button>
          <button class="btn danger sm" type="button" data-action="remove">Remove</button>
          <input type="file" class="file-hidden" accept="image/png,image/jpeg,image/webp,image/gif">
        </div>
      </div>`;
    const fileInput = wrap.querySelector('input[type="file"]');
    wrap.querySelector('[data-action="upload"]').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0]; if (!file) return;
      try {
        const url = await uploadImage(file);
        item.image = url;
        wrap.querySelector('img').src = resolveAssetUrls(url);
        toast('Image uploaded', 'success');
      } catch (e) { toast(e.message, 'error'); }
    });
    wrap.querySelector('[data-action="remove"]').addEventListener('click', () => {
      wrap.remove();
    });
    return wrap;
  }

  function collectGallery() {
    const items = [...$('gallery-admin-list').querySelectorAll('.gallery-admin-card')].map((card) => {
      return {
        image: card.querySelector('img')?.getAttribute('src') || '',
        label: card.querySelector('[data-k="label"]').value.trim(),
        size: card.querySelector('[data-k="size"]').value
      };
    });
    return { kicker: $('gallery-kicker-input').value.trim(), title: $('gallery-title-input').value.trim(), note: $('gallery-note-input').value.trim(), items };
  }

  function bindContact() {
    const c = site.contact || {};
    const f = site.footer || {};
    $('contact-kicker-input').value = esc(c.kicker);
    $('contact-title-input').value = esc(c.title);
    $('contact-lead-input').value = esc(c.lead);
    $('contact-email-input').value = esc(c.email);
    $('contact-location-input').value = esc(c.location);
    $('contact-button-input').value = esc(c.buttonText);
    $('footer-copy-input').value = esc(f.copyright);
    $('footer-backtotop-input').value = esc(f.backToTopLabel);
  }

  function bindGlobal() {
    const b = site.brand || {};
    const n = site.nav || {};
    const h = site.hero || {};
    const links = Array.isArray(n.links) ? n.links : [];
    $('global-brand-name').value = esc(b.name);
    $('global-tagline').value = esc(b.tagline);
    $('global-email').value = esc(b.email);
    $('global-location').value = esc(b.location);
    $('global-logo-preview').src = esc(b.logo || '');
    [1,2,3,4].forEach((i) => {
      const l = links[i-1] || {};
      $(`nav${i}-label`).value = esc(l.label);
      $(`nav${i}-href`).value = esc(l.href);
    });
    $('nav-cta-label').value = esc(n.ctaLabel);
    $('nav-cta-href').value = esc(n.ctaHref);
    $('hero-secondary-label').value = esc(h.secondaryCtaLabel);
    $('hero-secondary-link').value = esc(h.secondaryCtaLink);
    $('hero-scroll-label-input').value = esc(h.scrollLabel);
  }

  // ---------- home page sections (Introduction / Crew status / Join the crew) ----------
  const CREW_STATE_OPTIONS = [
    { value: 'active', label: 'In progress' },
    { value: 'done', label: 'Complete' },
    { value: 'soon', label: 'Upcoming' },
    { value: 'open', label: 'Open' },
  ];

  function homeField(labelText, control, gridColumn) {
    const field = el('div', 'field');
    const lab = el('label', '', labelText);
    field.append(lab, control);
    if (gridColumn) field.style.gridColumn = gridColumn;
    return field;
  }

  function introStatCard(stat = {}) {
    const card = el('div', 'home-card');
    const head = el('div', 'home-card-head');
    head.appendChild(el('span', '', 'Stat'));
    const remove = el('button', 'btn danger sm', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => card.remove());
    head.appendChild(remove);
    const grid = el('div', 'home-card-grid');
    const value = el('input'); value.type = 'text'; value.dataset.k = 'value'; value.placeholder = '01'; value.value = stat.value || '';
    const label = el('input'); label.type = 'text'; label.dataset.k = 'label'; label.placeholder = 'Flagship mission'; label.value = stat.label || '';
    grid.append(homeField('Value', value), homeField('Label', label));
    card.append(head, grid);
    return card;
  }

  function crewItemCard(item = {}) {
    const card = el('div', 'home-card');
    const head = el('div', 'home-card-head');
    head.appendChild(el('span', '', 'Status row'));
    const remove = el('button', 'btn danger sm', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => card.remove());
    head.appendChild(remove);
    const grid = el('div', 'home-card-grid');
    const label = el('input'); label.type = 'text'; label.dataset.k = 'label'; label.placeholder = 'Mission'; label.value = item.label || '';
    const value = el('input'); value.type = 'text'; value.dataset.k = 'value'; value.placeholder = 'BUDHI X'; value.value = item.value || '';
    const detail = el('input'); detail.type = 'text'; detail.dataset.k = 'detail'; detail.placeholder = 'Flagship model rocket'; detail.value = item.detail || '';
    const select = el('select'); select.dataset.k = 'state';
    CREW_STATE_OPTIONS.forEach((opt) => {
      const o = el('option', '', opt.label);
      o.value = opt.value;
      if ((item.state || 'active') === opt.value) o.selected = true;
      select.appendChild(o);
    });
    grid.append(homeField('Label', label), homeField('Value', value), homeField('Detail', detail, '1 / -1'), homeField('Status', select));
    card.append(head, grid);
    return card;
  }

  function bindHome() {
    const intro = site.intro || {};
    $('home-intro-kicker').value = esc(intro.kicker);
    $('home-intro-title').value = esc(intro.title);
    $('home-intro-lead').value = esc(intro.lead);
    $('home-intro-text').value = esc(intro.text);
    $('home-intro-image-tag').value = esc(intro.imageTag);
    $('home-intro-btn-text').value = esc(intro.buttonText);
    $('home-intro-btn-link').value = esc(intro.buttonLink);
    $('home-intro-image-preview').src = esc(intro.image || '');
    const statsList = $('home-intro-stats-list');
    statsList.innerHTML = '';
    (Array.isArray(intro.stats) ? intro.stats : []).forEach((s) => statsList.appendChild(introStatCard(s)));

    const crew = site.crew || {};
    $('home-crew-kicker').value = esc(crew.kicker);
    $('home-crew-title').value = esc(crew.title);
    $('home-crew-note').value = esc(crew.note);
    const crewList = $('home-crew-list');
    crewList.innerHTML = '';
    (Array.isArray(crew.items) ? crew.items : []).forEach((item) => crewList.appendChild(crewItemCard(item)));

    const join = site.join || {};
    $('home-join-kicker').value = esc(join.kicker);
    $('home-join-title').value = esc(join.title);
    $('home-join-text').value = esc(join.text);
    $('home-join-perks').value = Array.isArray(join.perks) ? join.perks.join('\n') : '';
    $('home-join-btn-text').value = esc(join.buttonText);
    $('home-join-btn-link').value = esc(join.buttonLink);
    $('home-join-note').value = esc(join.note);
  }

  function collectIntro() {
    return {
      kicker: $('home-intro-kicker').value.trim(),
      title: $('home-intro-title').value,
      lead: $('home-intro-lead').value.trim(),
      text: $('home-intro-text').value.trim(),
      image: $('home-intro-image-preview').getAttribute('src') || '',
      imageTag: $('home-intro-image-tag').value.trim(),
      stats: [...$('home-intro-stats-list').querySelectorAll('.home-card')].map((card) => ({
        value: (card.querySelector('[data-k="value"]')?.value || '').trim(),
        label: (card.querySelector('[data-k="label"]')?.value || '').trim(),
      })).filter((s) => s.value || s.label),
      buttonText: $('home-intro-btn-text').value.trim(),
      buttonLink: normalizeLink($('home-intro-btn-link').value),
    };
  }

  function collectCrew() {
    return {
      kicker: $('home-crew-kicker').value.trim(),
      title: $('home-crew-title').value,
      note: $('home-crew-note').value.trim(),
      items: [...$('home-crew-list').querySelectorAll('.home-card')].map((card) => ({
        label: (card.querySelector('[data-k="label"]')?.value || '').trim(),
        value: (card.querySelector('[data-k="value"]')?.value || '').trim(),
        detail: (card.querySelector('[data-k="detail"]')?.value || '').trim(),
        state: card.querySelector('[data-k="state"]')?.value || 'active',
      })).filter((i) => i.label || i.value || i.detail),
    };
  }

  function collectJoin() {
    return {
      kicker: $('home-join-kicker').value.trim(),
      title: $('home-join-title').value,
      text: $('home-join-text').value.trim(),
      perks: $('home-join-perks').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      buttonText: $('home-join-btn-text').value.trim(),
      buttonLink: normalizeLink($('home-join-btn-link').value),
      note: $('home-join-note').value.trim(),
    };
  }

  function bindAdvanced() {
    const box = $('advanced-json');
    if (box) box.value = JSON.stringify(site, null, 2);
  }

  async function saveSection(key, payload) {
    const data = await api('/api/site', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: payload }) });
    site = resolveAssetUrls(data.site || site);
    return site;
  }

  // ---------- save handlers ----------
  $('save-home-intro').addEventListener('click', async () => {
    try { await saveSection('intro', collectIntro()); toast('Introduction saved', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('home-intro-image-upload').addEventListener('click', () => $('home-intro-image-file').click());
  $('home-intro-image-file').addEventListener('change', async () => {
    const file = $('home-intro-image-file').files[0]; if (!file) return;
    try {
      const url = await uploadImage(file);
      $('home-intro-image-preview').src = resolveAssetUrls(url);
      toast('Image uploaded. Click Save introduction to apply.', 'success');
    } catch (e) { toast(e.message, 'error'); }
    finally { $('home-intro-image-file').value = ''; }
  });
  $('add-intro-stat').addEventListener('click', () => {
    const list = $('home-intro-stats-list');
    const card = introStatCard({});
    list.appendChild(card);
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const first = card.querySelector('input');
    if (first) first.focus();
    toast('Stat added — fill in the details, then click Save introduction', 'success');
  });

  $('save-home-crew').addEventListener('click', async () => {
    try { await saveSection('crew', collectCrew()); toast('Crew status saved', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('add-crew-item').addEventListener('click', () => {
    const list = $('home-crew-list');
    const card = crewItemCard({ state: 'active' });
    list.appendChild(card);
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const first = card.querySelector('input');
    if (first) first.focus();
    toast('Status row added — fill in the details, then click Save crew status', 'success');
  });

  $('save-home-join').addEventListener('click', async () => {
    try { await saveSection('join', collectJoin()); toast('Join the crew section saved', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });

  $('save-about').addEventListener('click', async () => {
    try {
      await saveSection('about', {
        kicker: $('about-kicker-input').value.trim(),
        title: $('about-title-input').value,
        lead: $('about-lead-input').value.trim(),
        text: $('about-text-input').value.trim(),
        image: $('about-image-preview').getAttribute('src') || '',
        imageTag: $('about-image-tag-input').value.trim(),
        signatureName: $('about-signature-name-input').value.trim(),
        signatureNote: $('about-signature-note-input').value.trim(),
      });
      toast('About section saved', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('about-image-upload').addEventListener('click', () => $('about-image-file').click());
  $('about-image-file').addEventListener('change', async () => {
    const file = $('about-image-file').files[0]; if (!file) return;
    try {
      const url = await uploadImage(file);
      $('about-image-preview').src = resolveAssetUrls(url);
      toast('Image uploaded. Click Save to apply.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('save-capabilities').addEventListener('click', async () => {
    try { await saveSection('capabilities', collectCapabilities()); toast('Capabilities saved', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });

  $('save-statement').addEventListener('click', async () => {
    try {
      await saveSection('statement', {
        kicker: $('statement-kicker-input').value.trim(),
        title: $('statement-title-input').value,
        text: $('statement-text-input').value.trim(),
      });
      toast('Statement saved', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('add-gallery-item').addEventListener('click', () => {
    const list = $('gallery-admin-list');
    const card = galleryCard({ image: '/assets/gallery-1.svg', label: 'New item', size: 'normal' }, list.children.length);
    list.appendChild(card);
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const labelInput = card.querySelector('[data-k="label"]');
    if (labelInput) { labelInput.focus(); labelInput.select(); }
    toast('Gallery item added — upload an image/label, then click Save gallery', 'success');
  });
  $('save-gallery').addEventListener('click', async () => {
    try { await saveSection('gallery', collectGallery()); toast('Gallery saved', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  });

  $('save-contact').addEventListener('click', async () => {
    try {
      await saveSection('contact', {
        kicker: $('contact-kicker-input').value.trim(),
        title: $('contact-title-input').value,
        lead: $('contact-lead-input').value.trim(),
        email: $('contact-email-input').value.trim(),
        location: $('contact-location-input').value.trim(),
        buttonText: $('contact-button-input').value.trim(),
      });
      await saveSection('footer', {
        ...(site.footer || {}),
        copyright: $('footer-copy-input').value.trim(),
        backToTopLabel: $('footer-backtotop-input').value.trim(),
      });
      toast('Contact & footer saved', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  ['nav1-href','nav2-href','nav3-href','nav4-href','nav-cta-href','hero-secondary-link','home-intro-btn-link','home-join-btn-link','new-link'].forEach((id) => {
    const inp = $(id);
    if (inp) inp.addEventListener('blur', () => normalizeLinkField(inp));
  });

  $('global-logo-upload').addEventListener('click', () => $('global-logo-file').click());
  $('global-logo-file').addEventListener('change', async () => {
    const file = $('global-logo-file').files[0]; if (!file) return;
    try {
      const url = await uploadImage(file);
      $('global-logo-preview').src = resolveAssetUrls(url);
      toast('Logo uploaded. Click Save to apply.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('save-global').addEventListener('click', async () => {
    try {
      await saveSection('brand', {
        ...(site.brand || {}),
        name: $('global-brand-name').value.trim(),
        tagline: $('global-tagline').value.trim(),
        email: $('global-email').value.trim(),
        location: $('global-location').value.trim(),
        logo: $('global-logo-preview').getAttribute('src') || (site.brand || {}).logo || '',
      });
      await saveSection('nav', {
        ...(site.nav || {}),
        links: [1,2,3,4].map(i => ({ label: $(`nav${i}-label`).value.trim(), href: normalizeLink($(`nav${i}-href`).value) })).filter(l => l.label || l.href),
        ctaLabel: $('nav-cta-label').value.trim(),
        ctaHref: normalizeLink($('nav-cta-href').value),
      });
      await saveSection('hero', {
        ...(site.hero || {}),
        secondaryCtaLabel: $('hero-secondary-label').value.trim(),
        secondaryCtaLink: normalizeLink($('hero-secondary-link').value),
        scrollLabel: $('hero-scroll-label-input').value.trim(),
      });
      await loadAll();
      toast('Global settings saved', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });

  $('save-advanced').addEventListener('click', async () => {
    try {
      const parsed = JSON.parse($('advanced-json').value);
      const data = await api('/api/site', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ __replace_all__: true, site: parsed }) });
      site = resolveAssetUrls(data.site || site);
      bindGlobal(); bindHome(); bindAbout(); bindCapabilities(); bindStatement(); bindGallery(); bindContact(); bindAdvanced();
      toast('Full site JSON saved', 'success');
    } catch (e) { toast(e.message, 'error'); }
  });
  $('reload-advanced').addEventListener('click', async () => { try { await loadAll(); toast('Reloaded'); } catch(e){ toast(e.message,'error'); } });

  // ---------- banner management (existing) ----------
  const dropzone = $('dropzone');
  const newImage = $('new-image');
  const clearImage = $('clear-image');
  const addBtn = $('add-btn');
  const listEl = $('banner-list');
  const emptyList = $('empty-list');
  const countEl = $('banner-count');

  function setSelectedFile(file) {
    const err = validateFile(file);
    if (err) { toast(err, 'error'); return; }
    selectedFile = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    const old = dropzone.querySelector('.dropzone-preview');
    if (old) old.remove();
    const img = el('img', 'dropzone-preview');
    img.src = previewUrl; img.alt = 'Selected banner preview';
    dropzone.prepend(img);
    dropzone.classList.add('has-image');
    clearImage.classList.remove('hidden');
  }
  function clearSelectedFile() {
    selectedFile = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    const old = dropzone.querySelector('.dropzone-preview');
    if (old) old.remove();
    dropzone.classList.remove('has-image');
    clearImage.classList.add('hidden');
    newImage.value = '';
  }
  dropzone.addEventListener('click', () => newImage.click());
  dropzone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); newImage.click(); } });
  newImage.addEventListener('change', () => { if (newImage.files[0]) setSelectedFile(newImage.files[0]); });
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
  dropzone.addEventListener('drop', (e) => { e.preventDefault(); dropzone.classList.remove('drag'); if (e.dataTransfer.files[0]) setSelectedFile(e.dataTransfer.files[0]); });
  clearImage.addEventListener('click', clearSelectedFile);

  function metaFromForm() {
    return {
      eyebrow: $('new-eyebrow').value.trim(), title: $('new-title').value.trim(),
      subtitle: $('new-subtitle').value.trim(), cta: $('new-cta').value.trim(), link: normalizeLink($('new-link').value),
    };
  }

  addBtn.addEventListener('click', async () => {
    if (!selectedFile) { toast('Please choose a banner image first', 'error'); dropzone.focus(); return; }
    const err = validateFile(selectedFile); if (err) return toast(err, 'error');
    addBtn.disabled = true; addBtn.textContent = 'Uploading...';
    try {
      let data = await api('/api/banners', { method: 'POST', headers: { 'Content-Type': selectedFile.type }, body: selectedFile });
      const meta = metaFromForm();
      if (Object.values(meta).some(Boolean)) {
        data = await api('/api/banners/' + data.banner.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
      }
      clearSelectedFile();
      ['new-eyebrow','new-title','new-subtitle','new-cta','new-link'].forEach(id => $(id).value = '');
      await loadBanners();
      toast('Banner added', 'success');
    } catch (e) { toast(e.message, 'error'); }
    finally { addBtn.disabled = false; addBtn.textContent = 'Add banner →'; }
  });

  function makeField(label, value, multiline = false) {
    const field = el('div', 'field');
    field.appendChild(el('label', '', label));
    const input = el(multiline ? 'textarea' : 'input');
    input.value = value || '';
    field.appendChild(input);
    return { field, input };
  }

  function buildCard(banner, position, total) {
    const card = el('article', 'banner-card' + (banner.active ? '' : ' inactive'));
    const thumb = el('div', 'banner-thumb');
    const img = el('img'); img.src = banner.image; img.alt = banner.title || 'Banner';
    thumb.append(img, el('span', 'badge', '#' + String(position + 1).padStart(2, '0')));
    card.appendChild(thumb);

    const info = el('div', 'banner-info');
    const eyebrow = makeField('Eyebrow', banner.eyebrow);
    const title = makeField('Title (line break = new line)', banner.title, true);
    const subtitle = makeField('Subtitle', banner.subtitle, true);
    const row = el('div', 'banner-row');
    const cta = makeField('Button text', banner.cta);
    const link = makeField('Button link', banner.link);
    cta.field.style.flex = '1'; link.field.style.flex = '1';
    link.input.placeholder = '/about.html or https://instagram.com/xpacespace';
    link.input.addEventListener('blur', () => normalizeLinkField(link.input));
    row.append(cta.field, link.field);
    info.append(eyebrow.field, title.field, subtitle.field, row);

    const actions = el('div', 'banner-actions');
    const toggleLabel = el('label', 'toggle');
    const toggle = el('input'); toggle.type = 'checkbox'; toggle.checked = !!banner.active;
    toggleLabel.append(toggle, el('span', '', 'Show on site'));
    toggle.addEventListener('change', async () => {
      try { await api('/api/banners/' + banner.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: toggle.checked }) }); await loadBanners(); toast(toggle.checked ? 'Banner visible' : 'Banner hidden', 'success'); }
      catch (e) { toast(e.message, 'error'); }
    });

    const saveBtn = el('button', 'btn sm', 'Save text'); saveBtn.type = 'button';
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        await api('/api/banners/' + banner.id, { method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ eyebrow: eyebrow.input.value.trim(), title: title.input.value, subtitle: subtitle.input.value.trim(), cta: cta.input.value.trim(), link: normalizeLink(link.input.value) }) });
        await loadBanners(); toast('Banner saved', 'success');
      } catch (e) { toast(e.message, 'error'); } finally { saveBtn.disabled = false; }
    });

    const replaceBtn = el('button', 'btn ghost sm', 'Replace image'); replaceBtn.type = 'button';
    const replaceInput = el('input', 'file-hidden'); replaceInput.type = 'file'; replaceInput.accept = ALLOWED.join(',');
    replaceBtn.addEventListener('click', () => replaceInput.click());
    replaceInput.addEventListener('change', async () => {
      const file = replaceInput.files[0]; if (!file) return;
      const err = validateFile(file); if (err) return toast(err, 'error');
      replaceBtn.disabled = true; replaceBtn.textContent = 'Uploading...';
      try { await api('/api/banners/' + banner.id + '/image', { method:'POST', headers:{'Content-Type': file.type}, body: file }); await loadBanners(); toast('Image replaced', 'success'); }
      catch (e) { toast(e.message, 'error'); } finally { replaceBtn.disabled = false; replaceBtn.textContent = 'Replace image'; }
    });

    const upBtn = el('button', 'btn ghost sm', '↑'); upBtn.type='button'; upBtn.disabled = position===0; upBtn.addEventListener('click', ()=>move(position,-1));
    const downBtn = el('button', 'btn ghost sm', '↓'); downBtn.type='button'; downBtn.disabled = position===total-1; downBtn.addEventListener('click', ()=>move(position,1));
    const delBtn = el('button', 'btn danger sm', 'Delete'); delBtn.type='button';
    delBtn.addEventListener('click', async () => {
      if (!confirm('Delete this banner?')) return;
      try { await api('/api/banners/' + banner.id, { method:'DELETE' }); await loadBanners(); toast('Banner deleted'); } catch (e) { toast(e.message, 'error'); }
    });

    actions.append(toggleLabel, saveBtn, replaceBtn, upBtn, downBtn, el('span','spacer'), delBtn);
    info.appendChild(actions);
    card.appendChild(info);
    return card;
  }

  async function move(pos, delta) {
    const ids = banners.map(b => b.id);
    const target = pos + delta;
    [ids[pos], ids[target]] = [ids[target], ids[pos]];
    try { await api('/api/banners/reorder', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ ids }) }); await loadBanners(); }
    catch (e) { toast(e.message, 'error'); }
  }

  async function loadBanners() {
    const data = await api('/api/banners/all');
    banners = resolveAssetUrls(data.banners || []);
    renderBannerList();
  }

  // ---------- boot ----------
  (async () => {
    if (!token) return showLogin();
    try { showDashboard(); await loadAll(); }
    catch (_) { showLogin(); }
  })();
})();
