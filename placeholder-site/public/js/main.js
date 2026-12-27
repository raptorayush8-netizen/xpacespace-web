/* xpacespace site loader + binder + banner slider */
(async () => {
  const SLIDE_DURATION = 6000;
  const REFRESH_INTERVAL = 20000;

  // Optional API origin (set in js/config.js). Empty = same origin:
  // Netlify Functions (production / `npm run dev`) or local `python server.py`.
  const API_BASE = String(window.XPACE_API_BASE || '').replace(/\/+$/, '');
  function apiUrl(path) { return API_BASE + path; }
  // When the API lives on another origin, uploaded images stored as "/uploads/..." must load from it.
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

  const toastEl = document.getElementById('toast');
  function toast(message, kind = '') {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.className = 'toast show ' + kind;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (toastEl.className = 'toast'), 3200);
  }
  function esc(s) { return String(s ?? ''); }
  // Accepts #section, /page, mailto:, tel:, full URLs AND bare domains like "instagram.com/xpacespace".
  // Anything unsafe (javascript:, data:, etc.) falls back safely.
  function normalizeLink(link, fallback = '') {
    const value = String(link ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!value) return fallback;
    if (value.startsWith('//')) return 'https:' + value;
    if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return fallback;
    if (value.startsWith('#') || value.startsWith('/') || value.startsWith('?')) return value;
    const looksLikeFile = /\.(html?|php|aspx?|pdf|jpe?g|png|webp|gif|svg|mp4|webm|zip)$/i.test(value);
    if (!looksLikeFile && (/^www\./i.test(value) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(value))) return 'https://' + value;
    if (/^[\w.~/+-]+([?#].*)?$/.test(value)) return value;
    return fallback;
  }
  function safeLink(link, fallback = '/about.html') {
    return normalizeLink(link, fallback) || fallback;
  }
  function pageKey(pathname) {
    let p = String(pathname || '/').replace(/\/index\.html?$/i, '/');
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
    return (p || '/').toLowerCase();
  }
  function isCurrentHref(href) {
    try {
      const url = new URL(href, location.href);
      return url.origin === location.origin && pageKey(url.pathname) === pageKey(location.pathname);
    } catch (_) { return false; }
  }
  function markActiveNav() {
    const navLinks = document.getElementById('nav-links');
    if (navLinks) {
      navLinks.querySelectorAll('a').forEach(a => {
        const active = isCurrentHref(a.getAttribute('href') || '');
        a.classList.toggle('active', active);
        if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
    }
    const cta = document.getElementById('nav-cta');
    if (cta) {
      if (isCurrentHref(cta.getAttribute('href') || '')) cta.setAttribute('aria-current', 'page');
      else cta.removeAttribute('aria-current');
    }
  }
  function isExternalLink(url) {
    return /^https?:\/\//i.test(url) && !url.startsWith(window.location.origin + '/') && url !== window.location.origin;
  }
  function applyLink(anchor, link, fallback = '#about') {
    if (!anchor) return;
    const href = safeLink(link, fallback);
    anchor.href = href;
    if (isExternalLink(href)) {
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    } else {
      anchor.removeAttribute('target');
      anchor.removeAttribute('rel');
    }
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function nl2br(text) {
    return esc(text).split('\n').map((part, i, arr) => {
      const span = document.createTextNode(part);
      const frag = document.createDocumentFragment();
      frag.appendChild(span);
      if (i < arr.length - 1) frag.appendChild(document.createElement('br'));
      return frag;
    });
  }
  function setText(id, value) {
    const el = document.getElementById(id);
    if (el && value !== undefined && value !== null) el.textContent = esc(value);
  }
  function setHTMLBreaks(id, value) {
    const el = document.getElementById(id);
    if (!el || value === undefined || value === null) return;
    el.textContent = '';
    nl2br(value).forEach(n => el.appendChild(n));
  }

  async function loadSections() {
    const slots = [...document.querySelectorAll('[data-section]')];
    await Promise.all(slots.map(async (slot) => {
      const url = slot.getAttribute('data-section');
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(res.status);
        slot.innerHTML = await res.text();
      } catch (e) {
        slot.innerHTML = `<div style="padding:24px;color:#999;font-family:monospace;font-size:12px;">Failed to load section: ${url}</div>`;
      }
    }));
  }

  // -------- banner slider --------
  let banners = [];
  let index = 0;
  let timer = null;
  let paused = false;
  let lastSignature = '';

  function slidesEl() { return document.getElementById('hero-slides'); }
  function dotsEl() { return document.getElementById('hero-dots'); }

  function stopTimer() { if (timer) clearInterval(timer); timer = null; }
  function startTimer() {
    stopTimer();
    if (banners.length < 2 || paused || document.hidden) return;
    timer = setInterval(() => show(index + 1), SLIDE_DURATION);
  }

  function show(next) {
    if (!banners.length) return;
    index = ((next % banners.length) + banners.length) % banners.length;
    const slide = banners[index];

    document.querySelectorAll('.hero-slide').forEach((el, i) => el.classList.toggle('active', i === index));
    document.querySelectorAll('.hero-dot').forEach((el, i) => {
      el.classList.toggle('active', i === index);
      el.setAttribute('aria-selected', String(i === index));
    });

    setText('hero-eyebrow', (slide.eyebrow !== undefined && slide.eyebrow !== null) ? slide.eyebrow : 'xpacespace');
    setHTMLBreaks('hero-title', slide.title || 'Building the next\nfrontier.');
    setText('hero-subtitle', slide.subtitle || '');
    const cta = document.getElementById('hero-cta');
    if (cta) {
      applyLink(cta, slide.link, '/about.html');
      cta.innerHTML = '';
      cta.append(document.createTextNode((slide.cta || 'Discover more') + ' '));
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      cta.appendChild(arrow);
      cta.classList.toggle('hidden', !(slide.cta && slide.cta.trim()));
    }
    setText('hero-current', pad(index + 1));
    setText('hero-total', pad(banners.length));
    startTimer();
  }

  function renderBanners() {
    const sEl = slidesEl();
    const dEl = dotsEl();
    if (!sEl || !dEl) return;
    sEl.innerHTML = '';
    dEl.innerHTML = '';
    document.documentElement.style.setProperty('--slide-duration', SLIDE_DURATION + 'ms');

    const empty = document.getElementById('hero-empty');
    const content = document.getElementById('hero-content');
    if (!banners.length) {
      if (empty) empty.classList.remove('hidden');
      if (content) content.classList.add('hidden');
      dEl.classList.add('hidden');
      setText('hero-current', '00');
      setText('hero-total', '00');
      return;
    }
    if (empty) empty.classList.add('hidden');
    if (content) content.classList.remove('hidden');
    dEl.classList.remove('hidden');

    banners.forEach((b, i) => {
      const slide = document.createElement('div');
      slide.className = 'hero-slide' + (i === 0 ? ' active' : '');
      const img = document.createElement('img');
      img.src = b.image;
      img.alt = b.title || 'Banner';
      img.loading = i === 0 ? 'eager' : 'lazy';
      img.decoding = 'async';
      slide.appendChild(img);
      sEl.appendChild(slide);

      const dot = document.createElement('button');
      dot.className = 'hero-dot' + (i === 0 ? ' active' : '');
      dot.type = 'button';
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-label', 'Go to banner ' + (i + 1));
      dot.setAttribute('aria-selected', String(i === 0));
      dot.addEventListener('click', () => show(i));
      dEl.appendChild(dot);
    });
    index = 0;
    show(0);
  }

  function bindHeroControls() {
    const stage = document.getElementById('hero-stage');
    if (!stage) return; // hero only exists on the home page
    const prev = document.getElementById('hero-prev');
    const next = document.getElementById('hero-next');
    if (prev) prev.addEventListener('click', () => show(index - 1));
    if (next) next.addEventListener('click', () => show(index + 1));
    const hero = document.querySelector('.hero');
    if (hero) {
      hero.addEventListener('mouseenter', () => { paused = true; stopTimer(); });
      hero.addEventListener('mouseleave', () => { paused = false; startTimer(); });
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopTimer(); else startTimer(); });
    document.addEventListener('keydown', (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
      if (e.key === 'ArrowRight') show(index + 1);
      if (e.key === 'ArrowLeft') show(index - 1);
    });
  }

  // -------- site content binding --------
  const CREW_STATES = { active: 'In progress', done: 'Complete', soon: 'Upcoming', open: 'Open' };

  function bindIntro(intro) {
    if (!intro) return;
    setText('intro-kicker', intro.kicker);
    setHTMLBreaks('intro-title', intro.title);
    setText('intro-lead', intro.lead);
    setText('intro-text', intro.text);
    setText('intro-image-tag', intro.imageTag);
    const img = document.getElementById('intro-image');
    if (img && intro.image) { img.src = intro.image; img.alt = intro.imageTag || 'xpacespace introduction'; }
    const cta = document.getElementById('intro-cta');
    if (cta) {
      const label = String(intro.buttonText ?? 'More about us').trim();
      applyLink(cta, intro.buttonLink, '/about.html');
      cta.innerHTML = '';
      cta.append(document.createTextNode(label + ' '));
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      cta.appendChild(arrow);
      cta.classList.toggle('hidden', !label);
    }
    const stats = document.getElementById('intro-stats');
    if (stats) {
      stats.innerHTML = '';
      const items = Array.isArray(intro.stats) ? intro.stats.filter(s => s && (s.value || s.label)) : [];
      items.forEach((s) => {
        const cell = document.createElement('div');
        cell.className = 'intro-stat';
        const val = document.createElement('span');
        val.className = 'intro-stat-value';
        val.textContent = s.value || '';
        const lab = document.createElement('span');
        lab.className = 'intro-stat-label';
        lab.textContent = s.label || '';
        cell.append(val, lab);
        stats.appendChild(cell);
      });
    }
  }

  function bindCrew(crew) {
    if (!crew) return;
    setText('crew-kicker', crew.kicker);
    setHTMLBreaks('crew-title', crew.title);
    setText('crew-note', crew.note);
    const list = document.getElementById('crew-list');
    if (!list) return;
    list.innerHTML = '';
    const items = Array.isArray(crew.items) ? crew.items.filter(Boolean) : [];
    items.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = 'crew-row';
      const idx = document.createElement('span');
      idx.className = 'crew-index';
      idx.textContent = pad(i + 1);
      const main = document.createElement('div');
      main.className = 'crew-main';
      const label = document.createElement('span');
      label.className = 'crew-label';
      label.textContent = item.label || '';
      const value = document.createElement('span');
      value.className = 'crew-value';
      value.textContent = item.value || '';
      main.append(label, value);
      const detail = document.createElement('span');
      detail.className = 'crew-detail';
      detail.textContent = item.detail || '';
      const stateKey = CREW_STATES[item.state] ? item.state : 'active';
      const state = document.createElement('span');
      state.className = 'crew-state state-' + stateKey;
      const dot = document.createElement('i');
      dot.setAttribute('aria-hidden', 'true');
      state.append(dot, document.createTextNode(CREW_STATES[stateKey]));
      row.append(idx, main, detail, state);
      list.appendChild(row);
    });
  }

  function bindJoin(join) {
    if (!join) return;
    setText('join-kicker', join.kicker);
    setHTMLBreaks('join-title', join.title);
    setText('join-text', join.text);
    setText('join-note', join.note);
    const btn = document.getElementById('join-button');
    if (btn) {
      const label = String(join.buttonText ?? 'Join the crew').trim();
      applyLink(btn, join.buttonLink, '/contact.html');
      btn.innerHTML = '';
      btn.append(document.createTextNode(label + ' '));
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      btn.appendChild(arrow);
      btn.classList.toggle('hidden', !label);
    }
    const perks = document.getElementById('join-perks');
    if (perks) {
      perks.innerHTML = '';
      const list = Array.isArray(join.perks) ? join.perks.map(p => String(p ?? '').trim()).filter(Boolean) : [];
      list.forEach((p) => {
        const chip = document.createElement('span');
        chip.className = 'join-perk';
        chip.textContent = p;
        perks.appendChild(chip);
      });
      perks.classList.toggle('hidden', !list.length);
    }
  }

  function bindAbout(about) {
    if (!about) return;
    setText('about-kicker', about.kicker);
    setHTMLBreaks('about-title', about.title);
    setText('about-lead', about.lead);
    setText('about-text', about.text);
    setText('about-image-tag', about.imageTag);
    setText('about-tag-index', about.tagIndex || '01');
    setText('about-signature-name', about.signatureName);
    setText('about-signature-note', about.signatureNote);
    const img = document.getElementById('about-image');
    if (img && about.image) { img.src = about.image; img.alt = about.imageTag || 'About image'; }
  }

  function bindCapabilities(cap) {
    if (!cap) return;
    setText('capabilities-kicker', cap.kicker);
    setHTMLBreaks('capabilities-title', cap.title);
    setText('capabilities-note', cap.note);
    const grid = document.getElementById('capabilities-grid');
    if (!grid || !Array.isArray(cap.items)) return;
    const icons = [
      '<svg width="28" height="28" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.2"/><path d="M12 4v16M4 12h16" stroke="currentColor" stroke-width="1.2" opacity=".5"/></svg>',
      '<svg width="28" height="28" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M4 12h10M4 17h7" stroke="currentColor" stroke-width="1.2"/><rect x="16" y="14" width="4" height="5" rx=".5" stroke="currentColor" stroke-width="1.2"/></svg>',
      '<svg width="28" height="28" viewBox="0 0 24 24" fill="none"><path d="M12 3l7 4v10l-7 4-7-4V7l7-4Z" stroke="currentColor" stroke-width="1.2"/><path d="M12 12l7-5M12 12v9M12 12 5 7" stroke="currentColor" stroke-width="1.2" opacity=".5"/></svg>'
    ];
    grid.innerHTML = '';
    cap.items.forEach((item, i) => {
      const card = document.createElement('article');
      card.className = 'cap-card';
      card.innerHTML = `
        <div class="cap-top">
          <span class="cap-index">${esc(item.index || pad(i + 1))}</span>
          <div class="cap-icon" aria-hidden="true">${icons[i % icons.length]}</div>
        </div>
        <h3></h3>
        <p></p>`;
      card.querySelector('h3').textContent = esc(item.title || '');
      card.querySelector('p').textContent = esc(item.text || '');
      grid.appendChild(card);
    });
  }

  function bindStatement(s) {
    if (!s) return;
    setText('statement-kicker', s.kicker);
    setHTMLBreaks('statement-title', s.title);
    setText('statement-text', s.text);
  }

  function bindGallery(g) {
    if (!g) return;
    setText('gallery-kicker', g.kicker);
    setHTMLBreaks('gallery-title', g.title);
    setText('gallery-note', g.note);
    const grid = document.getElementById('gallery-grid');
    if (!grid || !Array.isArray(g.items)) return;
    grid.innerHTML = '';
    g.items.forEach((item, i) => {
      const fig = document.createElement('figure');
      fig.className = 'gallery-tile' + (item.size === 'wide' ? ' gallery-tile-wide' : '');
      const img = document.createElement('img');
      img.src = item.image || '';
      img.alt = item.label || ('Gallery image ' + (i + 1));
      img.loading = 'lazy';
      const cap = document.createElement('figcaption');
      const num = document.createElement('span');
      num.textContent = pad(i + 1);
      cap.appendChild(num);
      cap.append(' ' + esc(item.label || ''));
      fig.append(img, cap);
      grid.appendChild(fig);
    });
  }

  function bindContact(c) {
    if (!c) return;
    setText('contact-kicker', c.kicker);
    setHTMLBreaks('contact-title', c.title);
    setText('contact-lead', c.lead);
    const email = document.getElementById('contact-email');
    if (email) {
      const addr = String(c.email || '').trim();
      email.textContent = addr;
      if (addr) email.href = 'mailto:' + addr; else email.removeAttribute('href');
    }
    setText('contact-location', c.location);
    setText('contact-button-text', c.buttonText || 'Send message');
  }

  function bindBrand(site) {
    const brand = site.brand || {};
    setText('brand-name', brand.name || 'xpacespace');
    setText('footer-name', brand.name || 'xpacespace');
    setText('footer-tagline', brand.tagline || '');
    setText('footer-copy', (site.footer && site.footer.copyright) || '© 2026 xpacespace. All rights reserved.');
    setText('footer-backtotop', (site.footer && site.footer.backToTopLabel) || 'Back to top');
    const fEmail = document.getElementById('footer-email');
    if (fEmail) {
      const email = String(brand.email || '').trim();
      fEmail.textContent = email;
      if (email) fEmail.href = 'mailto:' + email; else fEmail.removeAttribute('href');
      fEmail.classList.toggle('hidden', !email);
    }
    const fLoc = document.getElementById('footer-location');
    if (fLoc) {
      const loc = String(brand.location || '').trim();
      fLoc.textContent = loc;
      fLoc.classList.toggle('hidden', !loc);
    }
    const logo = document.getElementById('brand-logo');
    if (logo && brand.logo) logo.src = brand.logo;
    document.querySelectorAll('.sig-logo, .footer-logo').forEach(img => { if (brand.logo) img.src = brand.logo; });
  }

  function bindNav(navData) {
    if (!navData) return;
    const navLinks = document.getElementById('nav-links');
    if (navLinks && Array.isArray(navData.links)) {
      navLinks.innerHTML = '';
      navData.links.forEach(link => {
        const a = document.createElement('a');
        applyLink(a, link.href, '#');
        a.textContent = esc(link.label || '');
        navLinks.appendChild(a);
      });
    }
    const cta = document.getElementById('nav-cta');
    if (cta) { cta.textContent = navData.ctaLabel || 'Get in touch'; applyLink(cta, navData.ctaHref, '/contact.html'); }
    markActiveNav();
  }

  async function loadSite(initial = false) {
    try {
      const res = await fetch(apiUrl('/api/site'), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const site = resolveAssetUrls(data.site || {});
      const hero = site.hero || {};
      const list = Array.isArray(hero.banners) ? hero.banners.filter(b => b && b.active !== false).sort((a,b)=>(a.order||0)-(b.order||0)) : [];
      const signature = JSON.stringify({ banners: list, site: { ...site, hero: { ...hero, banners: undefined } } });
      if (signature === lastSignature) return;
      lastSignature = signature;
      banners = list;
      bindBrand(site);
      bindNav(site.nav);
      bindIntro(site.intro);
      bindCrew(site.crew);
      bindJoin(site.join);
      bindAbout(site.about);
      bindCapabilities(site.capabilities);
      bindStatement(site.statement);
      bindGallery(site.gallery);
      bindContact(site.contact);
      if (hero.scrollLabel !== undefined && hero.scrollLabel !== null) setText('hero-scroll-label', hero.scrollLabel);
      const sec = document.getElementById('hero-secondary-cta');
      if (sec) { sec.textContent = hero.secondaryCtaLabel || 'Contact us'; applyLink(sec, hero.secondaryCtaLink, '/contact.html'); }
      renderBanners();
    } catch (e) {
      if (initial) {
        // fallback: try old banners endpoint
        try {
          const res = await fetch(apiUrl('/api/banners'), { cache: 'no-store' });
          const data = await res.json();
          banners = resolveAssetUrls(Array.isArray(data.banners) ? data.banners : []);
          renderBanners();
        } catch (_) { banners = []; renderBanners(); }
      }
    }
  }

  function bindNavAndForms() {
    const nav = document.getElementById('site-nav');
    const onScroll = () => { if (nav) nav.classList.toggle('scrolled', window.scrollY > 24); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // Mobile menu (sections now live on separate pages, so nav must stay reachable on phones)
    const toggle = document.getElementById('nav-toggle');
    const links = document.getElementById('nav-links');
    if (toggle && links) {
      const setOpen = (open) => {
        links.classList.toggle('open', open);
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      };
      toggle.addEventListener('click', (e) => { e.stopPropagation(); setOpen(!links.classList.contains('open')); });
      links.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
      document.addEventListener('click', (e) => { if (links.classList.contains('open') && !e.target.closest('#site-nav')) setOpen(false); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
      window.addEventListener('resize', () => { if (window.innerWidth > 900) setOpen(false); });
    }
    markActiveNav();

    const form = document.getElementById('contact-form');
    if (form) {
      const statusEl = document.getElementById('contact-status');
      const submitBtn = document.getElementById('contact-submit');
      const setStatus = (message, kind = '') => {
        if (!statusEl) return;
        statusEl.textContent = message;
        statusEl.className = 'form-status' + (kind ? ' ' + kind : '');
      };
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('c-name').value.trim();
        const email = document.getElementById('c-email').value.trim();
        const message = document.getElementById('c-msg').value.trim();
        if (!name || !email || !message) { setStatus('Please fill in your name, email and message.', 'error'); return; }
        if (submitBtn) submitBtn.disabled = true;
        setStatus('Sending your message…');
        try {
          const res = await fetch(apiUrl('/api/contact'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, message }),
          });
          let data = {};
          try { data = await res.json(); } catch (_) {}
          if (!res.ok) throw new Error(data.error || 'Could not send your message. Please try again.');
          form.reset();
          setStatus('Thank you — your message has been sent. We’ll get back to you soon.', 'success');
          toast('Message sent', 'success');
        } catch (err) {
          setStatus(err.message || 'Could not send your message. Please try again.', 'error');
          toast(err.message || 'Could not send your message', 'error');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }

  function bindStatementParallax() {
    const statement = document.querySelector('.statement');
    const orbits = document.querySelectorAll('.statement-orbit');
    const glow = document.querySelector('.statement-glow');
    const stars = document.getElementById('statement-stars');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (statement && !reduce) {
      let ticking = false;
      const updateStatement = () => {
        ticking = false;
        const r = statement.getBoundingClientRect();
        const vh = window.innerHeight || 1;
        const progress = (vh - r.top) / (vh + r.height);
        const shift = (progress - 0.5) * 90;
        if (stars) stars.style.transform = `translate3d(0, ${shift * 0.35}px, 0)`;
        orbits.forEach((el, i) => {
          const factor = i === 0 ? 0.18 : 0.28;
          el.style.transform = `translateY(calc(-50% + ${(progress - 0.5) * 120 * factor}px)) rotate(${(progress - 0.5) * 18 * (i === 0 ? 1 : -1)}deg)`;
        });
        if (glow) glow.style.transform = `translate3d(${(progress - 0.5) * -40}px, ${(progress - 0.5) * 60}px, 0)`;
      };
      window.addEventListener('scroll', () => { if (!ticking) { requestAnimationFrame(updateStatement); ticking = true; } }, { passive: true });
      updateStatement();
    }
  }

  function bindHeroParallax() {
    const heroStage = document.getElementById('hero-stage');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (heroStage && !reduce) {
      let ht = false;
      const updateHero = () => {
        ht = false;
        const y = window.scrollY || 0;
        const h = heroStage.offsetHeight || 1;
        const p = Math.min(1, Math.max(0, y / h));
        const activeImg = heroStage.querySelector('.hero-slide.active img');
        if (activeImg) activeImg.style.transform = `scale(${1 + p * 0.04}) translate3d(0, ${p * 42}px, 0)`;
        const content = document.getElementById('hero-content');
        if (content) { content.style.transform = `translate3d(0, ${p * 36}px, 0)`; content.style.opacity = String(1 - p * 0.35); }
      };
      window.addEventListener('scroll', () => { if (!ht) { requestAnimationFrame(updateHero); ht = true; } }, { passive: true });
      updateHero();
    }
  }

  function setupReveals() {
    const selectors = [
      '.intro-copy', '.intro-visual', '.intro-stats', '.crew-board', '.join-panel',
      '.about-visual', '.about-copy', '.section-head', '.cap-card',
      '.statement-kicker, .statement-title, .statement-text',
      '.gallery-tile', '.contact-intro', '.contact-form',
      '.kicker', '.section-title', '.section-note'
    ];
    const nodes = document.querySelectorAll(selectors.join(','));
    nodes.forEach((node, i) => {
      if (node.closest('.hero')) return;
      node.classList.add('reveal');
    });
    // stagger cards/tiles
    document.querySelectorAll('.cap-card').forEach((el, i) => el.classList.add('reveal-delay-' + ((i % 3) + 1)));
    document.querySelectorAll('.gallery-tile').forEach((el, i) => el.classList.add('reveal-delay-' + ((i % 3) + 1)));
    const introCopy = document.querySelector('.intro-copy');
    const introVisual = document.querySelector('.intro-visual');
    if (introCopy) introCopy.classList.add('reveal-delay-1');
    if (introVisual) introVisual.classList.add('reveal-delay-2');

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      nodes.forEach(n => n.classList.add('visible'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    nodes.forEach(n => { if (!n.closest('.hero')) io.observe(n); });
  }

  await loadSections();
  bindHeroControls();
  bindNavAndForms();
  bindStatementParallax();
  bindHeroParallax();
  await loadSite(true);
  setupReveals();
  setInterval(() => loadSite(false), REFRESH_INTERVAL);
})();
