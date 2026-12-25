/* ============================================================
   YATU — carnet de commandes d'atelier
   Données 100 % locales (localStorage), aucune dépendance externe.
   ============================================================ */
(function () {
  'use strict';

  const STORAGE_KEY = 'yatu_orders_v1';
  const GALLERY_KEY = 'yatu_realisations_v1';
  const CLIENTS_KEY = 'yatu_clients_v1';
  const DAY_MS = 86400000;

  const $ = (id) => document.getElementById(id);

  const clickSound = new Audio('assets/click.mp3');
  clickSound.preload = 'auto';
  function playClickSound() {
    try {
      const s = clickSound.cloneNode(true);
      s.volume = 0.45;
      const p = s.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  }

  const notifSound = new Audio('assets/notif.mp3');
  notifSound.preload = 'auto';
  function playNotifSound() {
    try {
      const s = notifSound.cloneNode(true);
      s.volume = 0.85;
      const p = s.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  }

  const els = {};
  let orders = [];
  let filterMode = 'all'; // 'all' | 'active' | 'delivered'
  let editingId = null;
  let detailId = null;
  let confirmAction = null;
  let confirmCancelAction = null;
  let justAddedId = null;
  let pendingPhotoOrderId = null;
  let pendingPhotoMode = null;
  let freePhotoId = null;
  let gallery = [];
  let clients = [];
  let mobileTab = 'atelier';
  let formStep = 1;
  let formPhoto = '';
  let overlayStack = [];
  let openOverlayEl = null;
  let toastTimer = 0;

  /* ---------------- dates & formats ---------------- */
  function pad2(n) { return String(n).padStart(2, '0'); }

  function toISO(date) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return '';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function parseISO(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return null;
    const parts = String(iso).split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    if (d.getFullYear() !== parts[0] || d.getMonth() !== parts[1] - 1 || d.getDate() !== parts[2]) return null;
    return d;
  }

  function todayISO() { return toISO(new Date()); }

  function addDaysISO(iso, days) {
    const d = parseISO(iso) || new Date();
    d.setDate(d.getDate() + days);
    return toISO(d);
  }

  function daysBetween(fromISO, toISOStr) {
    const a = parseISO(fromISO), b = parseISO(toISOStr);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / DAY_MS);
  }

  const shortDateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
  const longDateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const moneyFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

  function fmtShortDate(iso) {
    const d = parseISO(iso);
    if (!d) return '—';
    let txt = shortDateFmt.format(d).replace('.', '');
    if (d.getFullYear() !== new Date().getFullYear()) txt += ' ' + d.getFullYear();
    return txt;
  }

  function fmtCardDate(iso) {
    const d = parseISO(iso);
    if (!d) return '—';
    const today = todayISO();
    if (iso === today) return 'Aujourd’hui';
    if (iso === addDaysISO(today, 1)) return 'Demain';
    if (iso === addDaysISO(today, -1)) return 'Hier';
    return fmtShortDate(iso);
  }

  function fmtLongDate(iso) {
    const d = parseISO(iso);
    return d ? longDateFmt.format(d) : '—';
  }

  function fmtPrice(n) {
    const v = Number(n);
    const val = Number.isFinite(v) ? Math.round(v) : 0;
    return moneyFmt.format(val).replace(/[\u202f\u00a0]/g, ' ') + ' FCFA';
  }

  /* ---------------- utilitaires ---------------- */
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC_MAP[c]); }

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function hashStr(s) {
    let h = 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function cleanPhone(phone) {
    return String(phone || '').replace(/[^\d+]/g, '');
  }

  function makeId() {
    return 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function iconSvg(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  /* ---------------- statuts & icônes ---------------- */
  function statusFor(o) {
    if (o.delivered) {
      return { key: 'delivered', short: 'Livrée', long: 'Commande livrée', bg: '#7C5CFC', ink: '#FFFFFF' };
    }
    const today = todayISO();
    const diff = daysBetween(today, o.deliveryDate);
    if (diff < 0) {
      const late = Math.abs(diff);
      return {
        key: 'late',
        short: 'En retard',
        long: 'En retard de ' + late + ' jour' + (late > 1 ? 's' : ''),
        bg: '#FF4F8F',
        ink: '#111111'
      };
    }
    if (diff === 0) {
      return { key: 'today', short: 'Aujourd’hui', long: 'À livrer aujourd’hui', bg: '#FFC81B', ink: '#111111' };
    }
    const upcomingBg = (hashStr(o.id || o.client) % 2) ? '#4CD137' : '#B8E62E';
    return {
      key: 'upcoming',
      short: diff === 1 ? 'Demain' : 'Dans ' + diff + ' j',
      long: diff === 1 ? 'À livrer demain' : 'À livrer dans ' + diff + ' jours',
      bg: upcomingBg,
      ink: '#111111'
    };
  }

  function iconForOrder(o) {
    const m = norm(o && o.model);
    if (/retouche|ourlet|fermeture|zip|bouton|couture/.test(m)) return 'scissors';
    if (/costume|veste|pantalon|jupe|short|ensemble|complet/.test(m)) return 'hanger';
    if (/robe|chemise|blouse|manteau|tenue|haut|pull|gilet/.test(m)) return 'shirt';
    if (/mesure|patron|essai|projet/.test(m)) return 'ruler';
    return 'spool';
  }

  /* ---------------- stockage local ---------------- */
  function normalizeOrder(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const client = String(raw.client || '').trim();
    if (!client) return null;
    const today = todayISO();
    const orderDate = parseISO(raw.orderDate) ? raw.orderDate : today;
    const deliveryDate = parseISO(raw.deliveryDate) ? raw.deliveryDate : orderDate;
    const priceNum = Number(raw.price);
    return {
      id: String(raw.id || makeId()),
      client,
      phone: String(raw.phone || '').trim(),
      model: String(raw.model || '').trim(),
      price: Number.isFinite(priceNum) && priceNum >= 0 ? Math.round(priceNum) : 0,
      orderDate,
      deliveryDate,
      delivered: !!raw.delivered,
      deliveredAt: Number(raw.deliveredAt) || 0,
      photo: (typeof raw.photo === 'string' && raw.photo.indexOf('data:image/') === 0) ? raw.photo : '',
      createdAt: Number(raw.createdAt) || Date.now()
    };
  }

  function loadOrders() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) {
        // Démarrage vierge : aucune donnée de démonstration
        orders = [];
        persist();
        return;
      }
      const parsed = JSON.parse(raw);
      orders = Array.isArray(parsed) ? parsed.map(normalizeOrder).filter(Boolean) : [];
    } catch (e) {
      orders = [];
    }
  }

  function syncNative() {
    try {
      if (window.AndroidYatu && typeof window.AndroidYatu.syncOrders === 'function') {
        window.AndroidYatu.syncOrders(JSON.stringify(orders));
      }
    } catch (e) {}
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(orders));
      syncNative();
      return true;
    } catch (e) {
      return false;
    }
  }

  function normalizeGalleryItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.photo !== 'string' || raw.photo.indexOf('data:image/') !== 0) return null;
    return {
      id: String(raw.id || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7))),
      photo: raw.photo,
      name: String(raw.name || '').trim().slice(0, 80),
      createdAt: Number(raw.createdAt) || Date.now()
    };
  }

  function loadGallery() {
    try {
      const raw = localStorage.getItem(GALLERY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      gallery = Array.isArray(parsed) ? parsed.map(normalizeGalleryItem).filter(Boolean) : [];
    } catch (e) {
      gallery = [];
    }
  }

  function persistGallery() {
    try {
      localStorage.setItem(GALLERY_KEY, JSON.stringify(gallery));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- contacts / clients ---------------- */
  const COUNTRY_DIAL = {
    SN: '221', ML: '223', CI: '225', BF: '226', NE: '227', TG: '228', BJ: '229', GN: '224',
    MR: '222', GM: '220', GW: '245', SL: '232', LR: '231', GH: '233', NG: '234', CM: '237',
    FR: '33', BE: '32', CH: '41', CA: '1', US: '1', MA: '212', DZ: '213', TN: '216', GA: '241',
    CG: '242', CD: '243', TD: '235', CF: '236', MG: '261', MU: '230', RW: '250', BI: '257'
  };
  let cachedDialCode = '';

  function phoneKey(phone) {
    return String(phone || '').replace(/\D/g, '');
  }

  function getUserDialCode() {
    if (cachedDialCode) return cachedDialCode;
    try {
      if (window.AndroidYatu && typeof window.AndroidYatu.getCountryCode === 'function') {
        const cc = String(window.AndroidYatu.getCountryCode() || '').replace(/\D/g, '');
        if (cc) { cachedDialCode = cc; return cc; }
      }
    } catch (e) {}
    try {
      const loc = (navigator.languages && navigator.languages[0]) || navigator.language || '';
      const m = String(loc).match(/[-_]([A-Za-z]{2})$/);
      if (m && COUNTRY_DIAL[m[1].toUpperCase()]) {
        cachedDialCode = COUNTRY_DIAL[m[1].toUpperCase()];
        return cachedDialCode;
      }
    } catch (e) {}
    cachedDialCode = '221';
    return cachedDialCode;
  }

  /* Convertit un numéro local en format international pour WhatsApp (ex. 77 123 45 67 → 221771234567) */
  function waNumber(phone) {
    const raw = String(phone || '').trim();
    let digits = raw.replace(/\D/g, '');
    if (!digits) return '';
    const cc = getUserDialCode();
    if (raw.charAt(0) === '+') return digits;
    if (digits.indexOf('00') === 0) return digits.slice(2);
    if (digits.charAt(0) === '0') return cc + digits.replace(/^0+/, '');
    if (digits.length <= 10) return cc + digits;
    return digits;
  }

  function clientKeyOf(name, phone) {
    const p = phoneKey(phone);
    return p ? 'p:' + p : 'n:' + norm(name);
  }

  function normalizeClient(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || raw.client || '').trim();
    const phone = String(raw.phone || '').trim();
    if (!name && !phone) return null;
    return {
      id: String(raw.id || ('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6))),
      name,
      phone,
      createdAt: Number(raw.createdAt) || Date.now(),
      updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now()
    };
  }

  function loadClients() {
    try {
      const raw = localStorage.getItem(CLIENTS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      clients = Array.isArray(parsed) ? parsed.map(normalizeClient).filter(Boolean) : [];
    } catch (e) {
      clients = [];
    }
    const seen = {};
    clients = clients.filter((c) => {
      const k = clientKeyOf(c.name, c.phone);
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
  }

  function persistClients() {
    try {
      localStorage.setItem(CLIENTS_KEY, JSON.stringify(clients));
      return true;
    } catch (e) {
      return false;
    }
  }

  function rememberClient(name, phone) {
    const n = String(name || '').trim();
    const p = String(phone || '').trim();
    if (!n && !p) return false;
    const pk = phoneKey(p);
    const nk = norm(n);
    let found = null;
    if (pk) found = clients.find((c) => phoneKey(c.phone) === pk);
    if (!found && nk) found = clients.find((c) => norm(c.name) === nk);
    if (found) {
      let changed = false;
      if (n && found.name !== n) { found.name = n; changed = true; }
      if (p && found.phone !== p) { found.phone = p; changed = true; }
      if (changed) { found.updatedAt = Date.now(); return true; }
      return false;
    }
    clients.push({
      id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: n,
      phone: p,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
    return true;
  }

  function syncContactsFromOrders() {
    let changed = false;
    for (let i = 0; i < orders.length; i++) {
      if (rememberClient(orders[i].client, orders[i].phone)) changed = true;
    }
    if (changed) persistClients();
  }

  /* ---------------- toast ---------------- */
  function showToast(message, tone) {
    if (!els.toast) return;
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.toggle('warn', tone === 'warn');
    els.toast.classList.remove('show');
    // force reflow pour rejouer l'animation
    void els.toast.offsetWidth;
    els.toast.classList.add('show');
    toastTimer = window.setTimeout(() => els.toast.classList.remove('show'), 2800);
  }

  /* ---------------- rendu principal ---------------- */
  function getVisibleOrders() {
    const q = norm(els.searchInput.value.trim());
    let list = orders.filter((o) => {
      if (filterMode === 'active') return !o.delivered;
      if (filterMode === 'delivered') return !!o.delivered;
      return true;
    });
    if (q) {
      list = list.filter((o) => norm(o.client).includes(q) || norm(o.phone).includes(q) || norm(o.model).includes(q));
    }
    list.sort((a, b) => {
      if (filterMode === 'delivered') {
        return String(b.deliveryDate).localeCompare(String(a.deliveryDate)) || (b.createdAt || 0) - (a.createdAt || 0);
      }
      if (!!a.delivered !== !!b.delivered) return a.delivered ? 1 : -1;
      return String(a.deliveryDate).localeCompare(String(b.deliveryDate)) || (b.createdAt || 0) - (a.createdAt || 0);
    });
    return list;
  }

  function orderCardHTML(o) {
    const st = statusFor(o);
    const fresh = o.id === justAddedId;
    return '<article class="ticket' + (fresh ? ' just-added' : '') + '" data-folder="' + esc(o.id) + '">' +
      '<span class="ticket-stripe" style="background:' + st.bg + '" aria-hidden="true"></span>' +
      '<button class="ticket-btn" type="button" data-open="' + esc(o.id) + '" aria-label="Ouvrir la commande de ' + esc(o.client) + '">' +
        '<span class="ticket-icon" style="background:' + st.bg + ';color:' + st.ink + '">' + iconSvg(iconForOrder(o)) + '</span>' +
        '<span class="ticket-main">' +
          '<span class="ticket-name">' + esc(o.client) + '</span>' +
          '<span class="ticket-model">' + esc(o.model) + '</span>' +
          '<span class="ticket-meta">' +
            '<span>' + iconSvg('calendar') + ' Reçue ' + esc(fmtShortDate(o.orderDate)) + '</span>' +
            '<span>' + iconSvg('calendar') + ' Livraison ' + esc(fmtCardDate(o.deliveryDate)) + '</span>' +
          '</span>' +
        '</span>' +
        '<span class="ticket-stub">' +
          '<span class="ticket-price">' + esc(fmtPrice(o.price)) + '</span>' +
          '<span class="status-badge" style="background:' + st.bg + ';color:' + st.ink + '">' + esc(st.short) + '</span>' +
          '<span class="ticket-arrow" aria-hidden="true">→</span>' +
        '</span>' +
      '</button>' +
    '</article>';
  }

  function setEmptyState(mode, title, text, actionLabel, artIcon) {
    els.emptyState.hidden = false;
    els.emptyArt.innerHTML = iconSvg(artIcon || 'scissors');
    els.emptyTitle.textContent = title;
    els.emptyText.textContent = text;
    els.emptyAction.textContent = actionLabel;
    els.emptyAction.dataset.mode = mode;
  }

  function render() {
    const visible = getVisibleOrders();
    const freshId = justAddedId;
    justAddedId = null;

    const activeCount = orders.filter((o) => !o.delivered).length;
    const deliveredCount = orders.length - activeCount;
    const revenue = orders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);

    els.sectionTitle.textContent = filterMode === 'active'
      ? 'Commandes en cours'
      : (filterMode === 'delivered' ? 'Commandes livrées' : 'Toutes les commandes');
    els.orderCount.textContent = String(visible.length);
    els.statActive.textContent = String(activeCount);
    els.statDelivered.textContent = String(deliveredCount);
    els.statTotal.textContent = fmtPrice(revenue);
    els.footInfo.textContent = orders.length
      ? activeCount + ' en cours · ' + deliveredCount + ' livrée' + (deliveredCount > 1 ? 's' : '') + ' · ' + fmtPrice(revenue)
      : 'Aucune commande';

    renderAgenda();
    renderPhotos();
    renderClients();
    els.menuOrdersBadge.textContent = String(orders.length);
    els.menuOrdersBadge.hidden = !orders.length;
    const photoTotal = orders.filter((o) => o.delivered && o.photo).length + gallery.length;
    els.menuPhotosBadge.textContent = String(photoTotal);
    els.menuPhotosBadge.hidden = !photoTotal;

    document.querySelectorAll('[data-filter]').forEach((tab) => {
      const on = tab.dataset.filter === filterMode;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    });

    if (!visible.length) {
      els.ordersGrid.innerHTML = '';
      const hasQuery = !!els.searchInput.value.trim();
      if (!orders.length) {
        setEmptyState('add', 'Aucune commande pour l’instant', 'Ajoutez votre première commande au carnet de l’atelier.', '+ Nouvelle commande', 'scissors');
      } else if (hasQuery) {
        setEmptyState('clear-search', 'Aucune commande trouvée', 'Essayez un autre nom, numéro de téléphone ou modèle.', 'Effacer la recherche', 'search');
      } else if (filterMode === 'delivered') {
        setEmptyState('all-filter', 'Aucune commande livrée', 'Marquez une commande comme livrée pour la retrouver ici.', 'Voir toutes les commandes', 'folder');
      } else if (filterMode === 'active') {
        setEmptyState('delivered-filter', 'Aucune commande en cours', 'Toutes les commandes du carnet sont déjà livrées.', 'Voir les commandes livrées', 'check');
      } else {
        setEmptyState('add', 'Aucune commande pour l’instant', 'Ajoutez votre première commande au carnet de l’atelier.', '+ Nouvelle commande', 'scissors');
      }
      return;
    }

    els.emptyState.hidden = true;
    justAddedId = freshId;
    const html = visible.map((o) => orderCardHTML(o)).join('');
    justAddedId = null;
    els.ordersGrid.innerHTML = html;

    if (freshId) {
      const node = Array.from(els.ordersGrid.querySelectorAll('[data-folder]')).find((n) => n.dataset.folder === freshId);
      if (node) {
        window.requestAnimationFrame(() => {
          try { node.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
        });
      }
    }
  }

  function renderAgenda() {
    const active = orders.filter((o) => !o.delivered)
      .sort((a, b) => String(a.deliveryDate).localeCompare(String(b.deliveryDate)) || (a.createdAt || 0) - (b.createdAt || 0));
    els.agendaCount.textContent = String(active.length);
    const upcoming = active.slice(0, 4);
    if (!upcoming.length) {
      els.nextList.innerHTML = '<p class="agenda-empty">Aucune livraison en attente. Ajoutez une commande pour remplir votre carnet.</p>';
      return;
    }
    els.nextList.innerHTML = upcoming.map((o) => {
      const st = statusFor(o);
      return '<button class="agenda-item" type="button" data-open="' + esc(o.id) + '" aria-label="Ouvrir la commande de ' + esc(o.client) + '">' +
        '<span class="agenda-icon" style="background:' + st.bg + ';color:' + st.ink + '">' + iconSvg(iconForOrder(o)) + '</span>' +
        '<span class="agenda-info"><b>' + esc(o.client) + '</b><span>' + esc(o.model) + '</span></span>' +
        '<span class="agenda-side"><span class="status-badge" style="background:' + st.bg + ';color:' + st.ink + '">' + esc(st.short) + '</span><small>' + esc(fmtShortDate(o.deliveryDate)) + '</small></span>' +
      '</button>';
    }).join('');
  }

  function renderPhotos() {
    const orderItems = orders.filter((o) => o.delivered && o.photo).map((o) => ({
      kind: 'order',
      id: o.id,
      photo: o.photo,
      name: o.client,
      model: o.model,
      when: o.deliveredAt ? toISO(new Date(o.deliveredAt)) : o.deliveryDate,
      time: o.deliveredAt || 0,
      price: o.price
    }));
    const freeItems = gallery.map((g) => ({
      kind: 'free',
      id: g.id,
      photo: g.photo,
      name: g.name,
      model: '',
      when: toISO(new Date(g.createdAt)),
      time: g.createdAt || 0,
      price: null
    }));
    const all = orderItems.concat(freeItems)
      .sort((a, b) => (b.time || 0) - (a.time || 0) || String(b.when).localeCompare(String(a.when)));
    els.photoCount.textContent = String(all.length);
    if (!all.length) {
      els.photosGrid.innerHTML = '';
      els.photosEmpty.hidden = false;
      return;
    }
    els.photosEmpty.hidden = true;
    els.photosGrid.innerHTML = all.map((item) => {
      if (item.kind === 'order') {
        return '<article class="photo-card">' +
          '<button class="photo-btn" type="button" data-open="' + esc(item.id) + '" aria-label="Voir la commande de ' + esc(item.name) + '">' +
            '<span class="photo-frame"><img src="' + esc(item.photo) + '" alt="Tenue : ' + esc(item.model) + '" loading="lazy"></span>' +
            '<span class="photo-info">' +
              '<span class="photo-name">' + esc(item.name) + '</span>' +
              '<span class="photo-model">' + esc(item.model) + '</span>' +
              '<span class="photo-meta"><span class="photo-date">Livrée le ' + esc(fmtShortDate(item.when)) + '</span><b class="photo-price">' + esc(fmtPrice(item.price)) + '</b></span>' +
            '</span>' +
          '</button>' +
        '</article>';
      }
      const head = item.name
        ? '<span class="photo-name">' + esc(item.name) + '</span><span class="photo-model">Photo d’atelier</span>'
        : '<span class="photo-name">Photo d’atelier</span>';
      return '<article class="photo-card free">' +
        '<button class="photo-btn" type="button" data-free-open="' + esc(item.id) + '" aria-label="Ouvrir la photo de réalisation">' +
          '<span class="photo-frame"><img src="' + esc(item.photo) + '" alt="' + esc(item.name || 'Photo d’atelier') + '" loading="lazy"></span>' +
          '<span class="photo-info">' + head +
            '<span class="photo-meta"><span class="photo-date">Ajoutée le ' + esc(fmtShortDate(item.when)) + '</span><span class="photo-tag">Atelier</span></span>' +
          '</span>' +
        '</button>' +
      '</article>';
    }).join('');
  }

  function renderClients() {
    if (!els.clientsGrid) return;
    const stats = {};
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      const k = clientKeyOf(o.client, o.phone);
      const s = stats[k] || (stats[k] = { count: 0, delivered: 0, total: 0, last: 0, lastDate: '' });
      s.count += 1;
      if (o.delivered) s.delivered += 1;
      s.total += Number(o.price) || 0;
      const t = o.deliveredAt || o.createdAt || 0;
      if (t >= s.last) { s.last = t; s.lastDate = o.orderDate || ''; }
    }
    const rows = clients.map((c) => {
      const k = clientKeyOf(c.name, c.phone);
      const st = stats[k] || { count: 0, delivered: 0, total: 0, last: 0, lastDate: '' };
      return { c, st };
    }).sort((a, b) => b.st.count - a.st.count || b.st.total - a.st.total || (b.st.last - a.st.last) || a.c.name.localeCompare(b.c.name, 'fr'));
    els.clientsCount.textContent = String(rows.length);
    if (!rows.length) {
      els.clientsGrid.innerHTML = '';
      els.clientsEmpty.hidden = false;
      return;
    }
    els.clientsEmpty.hidden = true;
    const palettes = [
      ['#FFC81B', '#111111'],
      ['#FFDCE8', '#111111'],
      ['#B8E62E', '#111111'],
      ['#7C5CFC', '#FFFFFF'],
      ['#FF4F8F', '#111111']
    ];
    els.clientsGrid.innerHTML = rows.map((row, i) => {
      const c = row.c, st = row.st, rank = i + 1;
      const initials = (c.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('').toUpperCase() || '?';
      const pal = palettes[i % palettes.length];
      const countTxt = st.count === 0 ? 'Aucune commande' : st.count + ' commande' + (st.count > 1 ? 's' : '');
      const lastTxt = st.count
        ? 'Dernière : ' + fmtShortDate(st.lastDate || todayISO())
        : 'Contact enregistré';
      const tags = [];
      if (rank === 1 && st.count > 0) tags.push('<span class="client-tag">★ Meilleur client</span>');
      if (st.count >= 2) tags.push('<span class="client-tag">Fidèle</span>');
      const phoneLink = c.phone
        ? '<span class="client-phone">' + iconSvg('phone') + ' ' + esc(c.phone) + '</span>'
        : '';
      const callBtn = c.phone
        ? '<span class="client-actions">' +
            '<a class="client-call" href="tel:' + esc(cleanPhone(c.phone)) + '" aria-label="Appeler ' + esc(c.name || 'ce client') + '" title="Appeler">' + iconSvg('phone') + '</a>' +
            '<a class="client-wa" href="https://wa.me/' + esc(waNumber(c.phone)) + '" data-wa="' + esc(waNumber(c.phone)) + '" aria-label="Écrire à ' + esc(c.name || 'ce client') + ' sur WhatsApp" title="WhatsApp">' + iconSvg('whatsapp') + '</a>' +
          '</span>'
        : '';
      return '<article class="client-card' + (rank === 1 && st.count > 0 ? ' top' : '') + '">' +
        '<span class="client-rank" aria-label="Rang ' + rank + '">#' + rank + '</span>' +
        '<span class="client-avatar" style="background:' + pal[0] + ';color:' + pal[1] + '">' + esc(initials) + '</span>' +
        '<div class="client-info">' +
          '<div class="client-head"><b class="client-name">' + esc(c.name || 'Client') + '</b>' + tags.join('') + '</div>' +
          phoneLink +
          '<div class="client-meta">' +
            '<span class="client-count">' + esc(countTxt) + '</span>' +
            (st.count ? '<span class="client-spent">' + esc(fmtPrice(st.total)) + '</span>' : '') +
            '<span class="client-last">' + esc(lastTxt) + '</span>' +
          '</div>' +
        '</div>' +
        callBtn +
      '</article>';
    }).join('');
  }

  function setTab(tab, opts) {
    if (tab !== 'atelier' && tab !== 'orders' && tab !== 'clients' && tab !== 'photos') tab = 'atelier';
    mobileTab = tab;
    document.body.dataset.tab = tab;
    document.querySelectorAll('.menu-item').forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle('on', on);
      if (on) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    if (!opts || opts.scroll !== false) {
      const a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) { try { a.blur(); } catch (e) {} }
      try { window.scrollTo(0, 0); } catch (e) {}
    }
  }

  function openOrderFromNative(id) {
    if (!id) return;
    const o = orders.find((x) => x.id === id);
    if (!o) return;
    setTab('orders', { scroll: false });
    openDetail(id);
  }

  /* ---------------- overlays ---------------- */
  function openOverlay(el) {
    if (!el) return;
    if (!overlayStack.includes(el)) {
      el._prevFocus = document.activeElement;
      overlayStack.push(el);
    }
    openOverlayEl = el;
    el.classList.remove('hidden');
    el.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
  }

  function closeOverlay(el, restoreFocus) {
    if (!el) return;
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
    const wasTop = openOverlayEl === el;
    overlayStack = overlayStack.filter((x) => x !== el);
    if (wasTop) {
      openOverlayEl = overlayStack[overlayStack.length - 1] || null;
      if (!openOverlayEl) document.body.classList.remove('modal-open');
      if (restoreFocus !== false && el._prevFocus && typeof el._prevFocus.focus === 'function') {
        try { el._prevFocus.focus({ preventScroll: true }); } catch (e) {}
      }
    }
    if (el === els.formOverlay) editingId = null;
    if (el === els.detailOverlay) detailId = null;
    if (el === els.freePhotoOverlay) freePhotoId = null;
    if (el === els.confirmOverlay) { confirmAction = null; confirmCancelAction = null; }
  }

  function closeTopOverlay() {
    if (openOverlayEl) closeOverlay(openOverlayEl);
  }

  function askConfirm(opts) {
    els.confirmTitle.textContent = opts.title || 'Confirmer ?';
    els.confirmText.textContent = opts.text || '';
    els.confirmCancel.textContent = opts.cancelLabel || 'Annuler';
    els.confirmOk.textContent = opts.okLabel || 'Confirmer';
    els.confirmOk.className = 'btn ' + (opts.okClass || 'danger-solid');
    els.confirmIcon.innerHTML = iconSvg(opts.icon || 'trash');
    confirmAction = typeof opts.onConfirm === 'function' ? opts.onConfirm : null;
    confirmCancelAction = typeof opts.onCancel === 'function' ? opts.onCancel : null;
    openOverlay(els.confirmOverlay);
    try { els.confirmCancel.focus({ preventScroll: true }); } catch (e) {}
  }

  /* ---------------- fiche commande ---------------- */
  function openDetail(id) {
    const o = orders.find((x) => x.id === id);
    if (!o) return;
    detailId = id;
    const st = statusFor(o);
    const photoBlock = o.photo
      ? '<div class="detail-photo"><img src="' + esc(o.photo) + '" alt="Photo de la tenue : ' + esc(o.model) + '"></div>'
      : '';
    const photoAction = o.delivered
      ? '<div class="detail-photo-actions">' +
          '<button class="btn ghost detail-photo-btn" id="detailPhotoBtn" type="button">' + (o.photo ? 'Reprendre la photo' : 'Prendre une photo') + '</button>' +
          '<button class="btn ghost detail-photo-btn" id="detailPhotoGalleryBtn" type="button">' + (o.photo ? 'Choisir une autre photo' : 'Choisir dans la galerie') + '</button>' +
        '</div>'
      : '';
    els.detailBody.innerHTML =
      photoBlock +
      '<div class="detail-hero">' +
        '<span class="detail-icon" style="background:' + st.bg + ';color:' + st.ink + '">' + iconSvg(iconForOrder(o)) + '</span>' +
        '<div class="detail-hero-info">' +
          '<span class="status-badge" style="background:' + st.bg + ';color:' + st.ink + '">' + esc(st.short) + '</span>' +
          '<h3 class="detail-name" id="detailName">' + esc(o.client) + '</h3>' +
          '<p class="detail-model">' + esc(o.model) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="detail-grid">' +
        '<div class="detail-cell full"><small>' + iconSvg('phone') + ' Téléphone</small><b>' +
          (cleanPhone(o.phone) ? '<a href="tel:' + esc(cleanPhone(o.phone)) + '">' + esc(o.phone || '—') + '</a>' : esc(o.phone || '—')) +
        '</b></div>' +
        '<div class="detail-cell"><small>Prix</small><b>' + esc(fmtPrice(o.price)) + '</b></div>' +
        '<div class="detail-cell"><small>Statut</small><b>' + esc(st.long) + '</b></div>' +
        '<div class="detail-cell full"><small>' + iconSvg('calendar') + ' Date de commande</small><b>' + esc(fmtLongDate(o.orderDate)) + '</b></div>' +
        '<div class="detail-cell full"><small>' + iconSvg('calendar') + ' Date de livraison</small><b>' + esc(fmtLongDate(o.deliveryDate)) + '</b></div>' +
      '</div>' +
      photoAction;

    els.detailToggle.textContent = o.delivered ? 'Rouvrir la commande' : 'Marquer livrée';
    els.detailToggle.className = 'btn ' + (o.delivered ? 'ghost' : 'green');
    openOverlay(els.detailOverlay);
    try { els.detailClose.focus({ preventScroll: true }); } catch (e) {}
  }

  function markDelivered(id, withPhoto) {
    const o = orders.find((x) => x.id === id);
    if (!o) return;
    o.delivered = true;
    o.deliveredAt = Date.now();
    if (!persist()) showToast('Sauvegarde impossible sur cet appareil.', 'warn');
    closeOverlay(els.detailOverlay);
    render();
    showToast('Commande marquée comme livrée');
    if (withPhoto) openPhotoPicker(id);
  }

  function toggleDetailDelivered() {
    const o = orders.find((x) => x.id === detailId);
    if (!o) return;
    if (o.delivered) {
      o.delivered = false;
      if (!persist()) showToast('Sauvegarde impossible sur cet appareil.', 'warn');
      closeOverlay(els.detailOverlay);
      render();
      showToast('Commande rouverte');
      return;
    }
    askConfirm({
      title: 'Commande terminée ?',
      text: 'La commande de ' + o.client + ' (' + o.model + ') va être marquée livrée. ' +
        (o.photo ? 'Une photo y est déjà jointe : souhaitez-vous la reprendre ?' : 'Souhaitez-vous prendre une photo de la tenue ?'),
      cancelLabel: 'Non merci',
      okLabel: o.photo ? 'Reprendre la photo' : 'Prendre en photo',
      okClass: 'primary',
      icon: 'camera',
      onCancel: () => markDelivered(o.id, false),
      onConfirm: () => markDelivered(o.id, true)
    });
  }

  function openPhotoSource(source, mode, orderId) {
    pendingPhotoMode = mode;
    pendingPhotoOrderId = orderId || null;
    const input = source === 'gallery' ? els.galleryInput : els.photoInput;
    try {
      input.value = '';
      input.click();
    } catch (e) {
      pendingPhotoMode = null;
      pendingPhotoOrderId = null;
      showToast('Sélection de photo indisponible sur cet appareil.', 'warn');
    }
  }

  function openPhotoPicker(id) {
    openPhotoSource('camera', 'order', id);
  }

  function openGalleryForOrder(id) {
    openPhotoSource('gallery', 'order', id);
  }

  function openFreePhotoPicker(source) {
    openPhotoSource(source === 'camera' ? 'camera' : 'gallery', 'free', null);
  }

  function openFormPhotoPicker(source) {
    openPhotoSource(source === 'camera' ? 'camera' : 'gallery', 'form', null);
  }

  function renderFormPhoto() {
    if (!els.formPhotoPreview) return;
    const has = !!formPhoto;
    els.formPhotoPreview.hidden = !has;
    els.formPhotoEmpty.hidden = has;
    els.formPhotoRemoveBtn.hidden = !has;
    if (has) els.formPhotoImg.src = formPhoto;
    else els.formPhotoImg.removeAttribute('src');
  }

  function openFreePhoto(id, isNew) {
    const item = gallery.find((x) => x.id === id);
    if (!item) return;
    freePhotoId = id;
    els.freePhotoTitle.textContent = isNew ? 'Photo ajoutée !' : 'Photo d’atelier';
    els.freePhotoImg.src = item.photo;
    els.freePhotoName.value = item.name || '';
    els.freePhotoSave.textContent = isNew ? 'Enregistrer le nom' : 'Enregistrer';
    openOverlay(els.freePhotoOverlay);
    try { els.freePhotoClose.focus({ preventScroll: true }); } catch (e) {}
  }

  function saveFreePhoto() {
    const item = gallery.find((x) => x.id === freePhotoId);
    if (!item) return;
    const name = els.freePhotoName.value.trim().slice(0, 80);
    item.name = name;
    if (!persistGallery()) { showToast('Sauvegarde impossible sur cet appareil.', 'warn'); return; }
    render();
    closeOverlay(els.freePhotoOverlay);
    showToast(name ? 'Nom enregistré' : 'Photo gardée sans nom');
  }

  function deleteFreePhoto() {
    const item = gallery.find((x) => x.id === freePhotoId);
    if (!item) return;
    askConfirm({
      title: 'Supprimer la photo ?',
      text: 'Cette réalisation' + (item.name ? ' « ' + item.name + ' »' : '') + ' sera définitivement supprimée.',
      okLabel: 'Supprimer',
      icon: 'trash',
      onConfirm: () => {
        gallery = gallery.filter((x) => x.id !== item.id);
        persistGallery();
        closeOverlay(els.freePhotoOverlay);
        render();
        showToast('Réalisation supprimée', 'warn');
      }
    });
  }

  function compressPhoto(file, maxDim, quality) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('image'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) { reject(new Error('size')); return; }
          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function onPhotoInputChange(e) {
    const input = e && e.target ? e.target : els.photoInput;
    const file = input.files && input.files[0];
    try { input.value = ''; } catch (err) {}
    if (!file) { pendingPhotoMode = null; pendingPhotoOrderId = null; return; }
    if (!pendingPhotoMode) {
      if (els.formOverlay && !els.formOverlay.classList.contains('hidden') && formStep === 2) {
        pendingPhotoMode = 'form';
        pendingPhotoOrderId = null;
      } else if (els.detailOverlay && !els.detailOverlay.classList.contains('hidden') && detailId) {
        pendingPhotoMode = 'order';
        pendingPhotoOrderId = detailId;
      } else {
        pendingPhotoMode = 'free';
        pendingPhotoOrderId = null;
      }
    }
    handlePickedFile(file);
  }

  async function handlePickedFile(file) {
    const mode = pendingPhotoMode;
    const orderId = pendingPhotoOrderId;
    pendingPhotoMode = null;
    pendingPhotoOrderId = null;
    if (!file || !mode) return;
    if (mode === 'form') {
      try {
        formPhoto = await compressPhoto(file, 900, 0.72);
        renderFormPhoto();
        showToast('Photo ajoutée à la commande');
      } catch (e) {
        showToast('Impossible de lire la photo.', 'warn');
      }
      return;
    }
    if (mode === 'free') {
      let data;
      try { data = await compressPhoto(file, 900, 0.72); }
      catch (e) { showToast('Impossible de lire la photo.', 'warn'); return; }
      const item = {
        id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        photo: data,
        name: '',
        createdAt: Date.now()
      };
      gallery.unshift(item);
      if (!persistGallery()) {
        try { item.photo = await compressPhoto(file, 600, 0.55); } catch (e) {}
        if (!persistGallery()) {
          gallery = gallery.filter((x) => x.id !== item.id);
          persistGallery();
          showToast('Photo trop lourde pour être enregistrée.', 'warn');
          return;
        }
      }
      render();
      openFreePhoto(item.id, true);
      showToast('Photo ajoutée aux réalisations');
      return;
    }
    const o = orders.find((x) => x.id === orderId);
    if (!o) return;
    const prevPhoto = o.photo || '';
    const prevDelivered = o.delivered;
    const prevDeliveredAt = o.deliveredAt || 0;
    try {
      o.photo = await compressPhoto(file, 900, 0.72);
      if (!persist()) {
        o.photo = await compressPhoto(file, 600, 0.55);
        if (!persist()) {
          o.photo = prevPhoto;
          o.delivered = prevDelivered;
          o.deliveredAt = prevDeliveredAt;
          persist();
          showToast('Photo trop lourde pour être enregistrée.', 'warn');
          return;
        }
      }
    } catch (e) {
      o.photo = prevPhoto;
      o.delivered = prevDelivered;
      o.deliveredAt = prevDeliveredAt;
      persist();
      showToast('Impossible de lire la photo.', 'warn');
      return;
    }
    render();
    if (detailId === orderId && openOverlayEl === els.detailOverlay) openDetail(orderId);
    showToast('Photo ajoutée aux réalisations');
  }

  function testNotification() {
    try {
      if (window.AndroidYatu && typeof window.AndroidYatu.testNotification === 'function') {
        const res = window.AndroidYatu.testNotification();
        if (res === 'denied') showToast('Autorisez les notifications pour YATU dans les réglages.', 'warn');
        else showToast('Notification de test envoyée');
        return;
      }
      if ('Notification' in window) {
        const fire = () => {
          try {
            playNotifSound();
            new Notification('YATU', { body: 'Les notifications fonctionnent : vous serez prévenu des livraisons.' });
            showToast('Notification de test envoyée');
          } catch (e) { showToast('Notifications indisponibles sur cet appareil.', 'warn'); }
        };
        if (Notification.permission === 'granted') fire();
        else if (Notification.permission !== 'denied') {
          Notification.requestPermission().then((p) => {
            if (p === 'granted') fire();
            else showToast('Notifications refusées par le navigateur.', 'warn');
          });
        } else showToast('Notifications refusées par le navigateur.', 'warn');
      } else {
        showToast('Notifications disponibles dans l’app mobile.', 'warn');
      }
    } catch (e) {
      showToast('Notifications indisponibles sur cet appareil.', 'warn');
    }
  }

  function deleteDetailOrder() {
    const o = orders.find((x) => x.id === detailId);
    if (!o) return;
    askConfirm({
      title: 'Supprimer la commande ?',
      text: 'La commande de ' + o.client + ' (' + o.model + ') sera définitivement supprimée du carnet.',
      okLabel: 'Supprimer',
      icon: 'trash',
      onConfirm: () => {
        orders = orders.filter((x) => x.id !== o.id);
        if (!persist()) showToast('Sauvegarde impossible sur cet appareil.', 'warn');
        closeOverlay(els.detailOverlay);
        render();
        showToast('Commande supprimée', 'warn');
      }
    });
  }

  /* ---------------- formulaire ---------------- */
  const FIELD_INPUTS = {};
  const FIELD_ERRORS = {};

  function clearFieldError(name) {
    const input = FIELD_INPUTS[name], err = FIELD_ERRORS[name];
    if (input) input.removeAttribute('aria-invalid');
    if (err) { err.textContent = ''; err.hidden = true; }
  }

  function setFieldError(name, message) {
    const input = FIELD_INPUTS[name], err = FIELD_ERRORS[name];
    if (input) input.setAttribute('aria-invalid', 'true');
    if (err) { err.textContent = message; err.hidden = false; }
  }

  function clearAllErrors() {
    Object.keys(FIELD_INPUTS).forEach(clearFieldError);
    els.formError.hidden = true;
    els.formError.textContent = '';
  }

  function parsePriceInput(value) {
    const cleaned = String(value || '').trim().replace(/\s/g, '').replace(',', '.');
    if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
    return Number(cleaned);
  }

  function openForm(id) {
    clearAllErrors();
    const editing = id ? orders.find((x) => x.id === id) : null;
    if (id && !editing) return;
    editingId = editing ? editing.id : null;
    formPhoto = editing ? (editing.photo || '') : '';

    if (editing) {
      els.clientInput.value = editing.client;
      els.phoneInput.value = editing.phone;
      els.modelInput.value = editing.model;
      els.priceInput.value = Number.isInteger(editing.price) ? String(editing.price) : String(editing.price).replace('.', ',');
      els.orderDateInput.value = editing.orderDate;
      els.deliveryDateInput.value = editing.deliveryDate;
    } else {
      els.orderForm.reset();
      els.clientInput.value = '';
      els.phoneInput.value = '';
      els.modelInput.value = '';
      els.priceInput.value = '';
      els.orderDateInput.value = todayISO();
      els.deliveryDateInput.value = addDaysISO(todayISO(), 7);
    }
    els.deliveryDateInput.min = els.orderDateInput.value || '';
    renderFormPhoto();
    openOverlay(els.formOverlay);
    goFormStep(1);
    window.setTimeout(() => {
      try { els.clientInput.focus({ preventScroll: true }); } catch (e) {}
    }, 70);
  }

  function goFormStep(step, opts) {
    if (step < 1) step = 1;
    if (step > 4) step = 4;
    formStep = step;
    const editing = !!editingId;
    const panes = document.querySelectorAll('[data-step-pane]');
    for (let i = 0; i < panes.length; i++) panes[i].hidden = Number(panes[i].dataset.stepPane) !== step;
    const dots = document.querySelectorAll('[data-step-dot]');
    for (let i = 0; i < dots.length; i++) {
      const n = Number(dots[i].dataset.stepDot);
      dots[i].classList.toggle('done', n < step);
      dots[i].classList.toggle('on', n === step);
    }
    const stepTitles = ['Le client', 'La tenue', 'Les dates', 'Récapitulatif'];
    els.formKicker.textContent = (editing ? 'Modifier la commande' : 'Nouvelle commande') + ' · Étape ' + step + ' sur 4';
    els.formTitle.textContent = stepTitles[step - 1];
    els.formCancel.textContent = step > 1 ? '← Retour' : 'Annuler';
    els.formSubmit.textContent = step < 4 ? 'Continuer →' : (editing ? 'Enregistrer les modifications' : 'Enregistrer la commande');
    if (step === 4) buildFormRecap();
    const sheet = els.formOverlay.querySelector('.form-sheet');
    if (sheet) sheet.scrollTop = 0;
    if (opts && opts.focus) {
      const pane = document.querySelector('[data-step-pane="' + step + '"]');
      const input = pane ? pane.querySelector('input:not([type="date"])') : null;
      if (input) { try { input.focus({ preventScroll: false }); } catch (e) {} }
      else {
        const a = document.activeElement;
        if (a && typeof a.blur === 'function') { try { a.blur(); } catch (e) {} }
      }
    }
  }

  function buildFormRecap() {
    const client = els.clientInput.value.trim();
    const phone = els.phoneInput.value.trim();
    const model = els.modelInput.value.trim();
    const priceNum = parsePriceInput(els.priceInput.value.trim());
    const priceTxt = Number.isFinite(priceNum) ? fmtPrice(priceNum) : '—';
    const rows = [
      { step: 1, icon: 'phone', label: 'Client', value: client + (phone ? ' · ' + phone : '') },
      { step: 2, icon: iconForOrder({ model }), label: 'Tenue', value: model + ' · ' + priceTxt },
      { step: 3, icon: 'calendar', label: 'Dates', value: 'Commande le ' + fmtShortDate(els.orderDateInput.value) + ' · Livraison le ' + fmtShortDate(els.deliveryDateInput.value) }
    ];
    els.formRecap.innerHTML = rows.map((r) =>
      '<button class="recap-row" type="button" data-goto-step="' + r.step + '">' +
        '<span class="recap-icon">' + iconSvg(r.icon) + '</span>' +
        '<span class="recap-text"><small>' + esc(r.label) + '</small><b>' + esc(r.value) + '</b></span>' +
      '</button>'
    ).join('') + '<p class="recap-hint">Touchez une ligne pour la modifier.</p>';
  }

  function validateStep(step) {
    let firstInvalid = null;
    const fail = (name, message) => {
      setFieldError(name, message);
      if (!firstInvalid) firstInvalid = FIELD_INPUTS[name];
    };
    if (step === 1) {
      clearFieldError('client');
      clearFieldError('phone');
      const client = els.clientInput.value.trim();
      const phone = els.phoneInput.value.trim();
      if (client.length < 2) fail('client', 'Indiquez le nom du client (2 caractères minimum).');
      if (!phone) fail('phone', 'Indiquez le numéro de téléphone.');
      else if (phone.replace(/\D/g, '').length < 6) fail('phone', 'Numéro trop court (6 chiffres minimum).');
    } else if (step === 2) {
      clearFieldError('model');
      clearFieldError('price');
      const model = els.modelInput.value.trim();
      const rawPrice = els.priceInput.value.trim();
      const price = parsePriceInput(rawPrice);
      if (model.length < 2) fail('model', 'Indiquez le modèle ou la tenue.');
      if (!rawPrice) fail('price', 'Indiquez le prix de la commande.');
      else if (!Number.isFinite(price) || price < 0) fail('price', 'Prix invalide (ex. 25000).');
      else if (price > 999999999) fail('price', 'Prix trop élevé.');
    } else if (step === 3) {
      clearFieldError('orderDate');
      clearFieldError('deliveryDate');
      const orderDate = els.orderDateInput.value;
      const deliveryDate = els.deliveryDateInput.value;
      if (!parseISO(orderDate)) fail('orderDate', 'Choisissez une date de commande valide.');
      if (!parseISO(deliveryDate)) fail('deliveryDate', 'Choisissez une date de livraison valide.');
      else if (parseISO(orderDate) && deliveryDate < orderDate) {
        fail('deliveryDate', 'La livraison ne peut pas précéder la commande.');
      }
    }
    if (firstInvalid) {
      try { firstInvalid.focus({ preventScroll: false }); } catch (e) {}
      return false;
    }
    return true;
  }

  function submitForm(e) {
    if (e) e.preventDefault();
    els.formError.hidden = true;
    els.formError.textContent = '';

    if (formStep < 4) {
      if (validateStep(formStep)) goFormStep(formStep + 1, { focus: true });
      return;
    }
    for (let s = 1; s <= 3; s++) {
      if (!validateStep(s)) { goFormStep(s, { focus: true }); return; }
    }
    clearAllErrors();

    const client = els.clientInput.value.trim();
    const phone = els.phoneInput.value.trim();
    const model = els.modelInput.value.trim();
    const price = parsePriceInput(els.priceInput.value.trim());
    const orderDate = els.orderDateInput.value;
    const deliveryDate = els.deliveryDateInput.value;

    const payload = {
      client,
      phone,
      model,
      price: Math.round(price),
      orderDate,
      deliveryDate,
      photo: formPhoto || ''
    };

    if (editingId) {
      const o = orders.find((x) => x.id === editingId);
      if (!o) { closeOverlay(els.formOverlay); return; }
      Object.assign(o, payload);
      if (rememberClient(client, phone)) persistClients();
      if (!persist()) showToast('Sauvegarde impossible sur cet appareil.', 'warn');
      closeOverlay(els.formOverlay);
      render();
      showToast('Commande modifiée');
    } else {
      const o = Object.assign({ id: makeId(), delivered: false, createdAt: Date.now() }, payload);
      orders.push(o);
      if (rememberClient(client, phone)) persistClients();
      justAddedId = o.id;
      filterMode = 'all';
      els.searchInput.value = '';
      if (!persist()) showToast('Sauvegarde impossible sur cet appareil.', 'warn');
      closeOverlay(els.formOverlay);
      setTab('orders');
      render();
      showToast('Commande enregistrée');
    }
  }

  /* ---------------- paramètres ---------------- */
  function updateSettingsStats() {
    const total = orders.length;
    const delivered = orders.filter((o) => o.delivered).length;
    const active = total - delivered;
    const revenue = orders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
    els.settingsStats.innerHTML =
      '<div class="stat-card accent"><span>Commandes</span><b>' + total + '</b></div>' +
      '<div class="stat-card"><span>En cours</span><b>' + active + '</b></div>' +
      '<div class="stat-card pink"><span>Livrées</span><b>' + delivered + '</b></div>' +
      '<div class="stat-card"><span>Montant total</span><b>' + esc(fmtPrice(revenue)) + '</b></div>';
  }

  function openSettings() {
    updateSettingsStats();
    openOverlay(els.settingsOverlay);
    try { els.settingsClose.focus({ preventScroll: true }); } catch (e) {}
  }

  function handleResetClick() {
    const n = orders.length;
    if (!n) { showToast('Aucune commande à effacer', 'warn'); return; }
    askConfirm({
      title: 'Effacer toutes les commandes ?',
      text: n === 1
        ? 'La commande enregistrée sur cet appareil sera définitivement supprimée.'
        : 'Les ' + n + ' commandes enregistrées sur cet appareil seront définitivement supprimées.',
      okLabel: 'Tout effacer',
      icon: 'trash',
      onConfirm: () => {
        orders = [];
        persist();
        filterMode = 'all';
        els.searchInput.value = '';
        closeOverlay(els.settingsOverlay);
        render();
        showToast('Toutes les commandes ont été effacées', 'warn');
      }
    });
  }

  /* ---------------- événements ---------------- */
  function bindEvents() {
    els.addBtn.addEventListener('click', () => openForm());

    document.querySelectorAll('.menu-item').forEach((btn) => {
      btn.addEventListener('click', () => setTab(btn.dataset.tab));
    });

    els.nextList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open]');
      if (btn) openDetail(btn.getAttribute('data-open'));
    });

    els.photosGrid.addEventListener('click', (e) => {
      const free = e.target.closest('[data-free-open]');
      if (free) { openFreePhoto(free.getAttribute('data-free-open'), false); return; }
      const btn = e.target.closest('[data-open]');
      if (btn) openDetail(btn.getAttribute('data-open'));
    });

    els.addFreePhotoBtn.addEventListener('click', () => openFreePhotoPicker('gallery'));
    els.addFreePhotoCameraBtn.addEventListener('click', () => openFreePhotoPicker('camera'));
    els.freePhotoClose.addEventListener('click', () => closeOverlay(els.freePhotoOverlay));
    els.freePhotoSave.addEventListener('click', saveFreePhoto);
    els.freePhotoDelete.addEventListener('click', deleteFreePhoto);
    els.freePhotoName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveFreePhoto(); }
    });

    els.detailBody.addEventListener('click', (e) => {
      if (e.target.closest('#detailPhotoBtn')) { if (detailId) openPhotoPicker(detailId); return; }
      if (e.target.closest('#detailPhotoGalleryBtn')) { if (detailId) openGalleryForOrder(detailId); }
    });

    els.photoInput.addEventListener('change', onPhotoInputChange);
    els.galleryInput.addEventListener('change', onPhotoInputChange);
    const clearPendingPhoto = () => { pendingPhotoOrderId = null; pendingPhotoMode = null; };
    els.photoInput.addEventListener('cancel', clearPendingPhoto);
    els.galleryInput.addEventListener('cancel', clearPendingPhoto);
    els.emptyAction.addEventListener('click', () => {
      const mode = els.emptyAction.dataset.mode;
      if (mode === 'clear-search') {
        els.searchInput.value = '';
        render();
        try { els.searchInput.focus(); } catch (e) {}
      } else if (mode === 'all-filter') {
        filterMode = 'all';
        render();
      } else if (mode === 'delivered-filter') {
        filterMode = 'delivered';
        render();
      } else {
        openForm();
      }
    });

    els.searchInput.addEventListener('input', render);

    document.querySelectorAll('[data-filter]').forEach((tab) => {
      tab.addEventListener('click', () => {
        filterMode = tab.dataset.filter;
        render();
      });
    });

    els.ordersGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open]');
      if (btn) openDetail(btn.getAttribute('data-open'));
    });

    els.detailClose.addEventListener('click', () => closeOverlay(els.detailOverlay));
    els.detailEdit.addEventListener('click', () => {
      const id = detailId;
      if (!id) return;
      closeOverlay(els.detailOverlay, false);
      openForm(id);
    });
    els.detailToggle.addEventListener('click', toggleDetailDelivered);
    els.detailDelete.addEventListener('click', deleteDetailOrder);

    els.formClose.addEventListener('click', () => closeOverlay(els.formOverlay));
    els.formPhotoGalleryBtn.addEventListener('click', () => openFormPhotoPicker('gallery'));
    els.formPhotoCameraBtn.addEventListener('click', () => openFormPhotoPicker('camera'));
    els.formPhotoRemoveBtn.addEventListener('click', () => {
      formPhoto = '';
      renderFormPhoto();
      showToast('Photo retirée');
    });
    els.formCancel.addEventListener('click', () => {
      if (formStep > 1) { goFormStep(formStep - 1, { focus: true }); return; }
      closeOverlay(els.formOverlay);
    });
    els.formRecap.addEventListener('click', (e) => {
      const row = e.target.closest('[data-goto-step]');
      if (row) goFormStep(Number(row.dataset.gotoStep), { focus: true });
    });
    els.orderForm.addEventListener('submit', submitForm);

    Object.keys(FIELD_INPUTS).forEach((name) => {
      const input = FIELD_INPUTS[name];
      input.addEventListener('input', () => {
        clearFieldError(name);
        els.formError.hidden = true;
      });
    });

    els.orderDateInput.addEventListener('change', () => {
      if (els.orderDateInput.value) els.deliveryDateInput.min = els.orderDateInput.value;
      clearFieldError('orderDate');
    });
    els.deliveryDateInput.addEventListener('change', () => {
      clearFieldError('deliveryDate');
    });

    els.settingsBtn.addEventListener('click', openSettings);
    els.settingsClose.addEventListener('click', () => closeOverlay(els.settingsOverlay));
    els.settingsArchiveBtn.addEventListener('click', () => {
      closeOverlay(els.settingsOverlay);
      filterMode = 'delivered';
      setTab('orders');
      render();
      showToast('Commandes livrées affichées');
    });
    els.resetDataBtn.addEventListener('click', handleResetClick);

    els.confirmCancel.addEventListener('click', () => {
      const cb = confirmCancelAction;
      confirmCancelAction = null;
      confirmAction = null;
      closeOverlay(els.confirmOverlay);
      if (cb) cb();
    });
    els.confirmOk.addEventListener('click', () => {
      const cb = confirmAction;
      confirmAction = null;
      confirmCancelAction = null;
      closeOverlay(els.confirmOverlay);
      if (cb) cb();
    });

    [els.formOverlay, els.detailOverlay, els.settingsOverlay, els.confirmOverlay, els.freePhotoOverlay].forEach((ov) => {
      ov.addEventListener('click', (e) => {
        if (e.target === ov) closeOverlay(ov);
      });
    });

    document.addEventListener('click', (e) => {
      const tel = e.target && e.target.closest ? e.target.closest('a[href^="tel:"]') : null;
      if (tel) {
        if (window.AndroidYatu && typeof window.AndroidYatu.dial === 'function') {
          e.preventDefault();
          try {
            window.AndroidYatu.dial(decodeURIComponent(tel.getAttribute('href').slice(4)));
          } catch (err) {}
        }
        return;
      }
      const wa = e.target && e.target.closest ? e.target.closest('a.client-wa[data-wa]') : null;
      if (wa && window.AndroidYatu && typeof window.AndroidYatu.openWhatsApp === 'function') {
        e.preventDefault();
        try { window.AndroidYatu.openWhatsApp(wa.getAttribute('data-wa')); } catch (err) {}
      }
    }, true);

    document.addEventListener('click', (e) => {
      const hit = e.target.closest('button, a, input, select, textarea, [role="button"], [role="tab"]');
      if (hit && !hit.disabled) playClickSound();
    }, true);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && openOverlayEl) {
        e.preventDefault();
        closeOverlay(openOverlayEl);
        return;
      }
      if (e.key === 'Tab' && openOverlayEl) {
        const focusables = Array.from(openOverlayEl.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
          .filter((el) => el.offsetParent !== null && el.getAttribute('aria-hidden') !== 'true');
        if (!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
  }

  /* ---------------- initialisation ---------------- */
  function init() {
    [
      'settingsBtn', 'todayChip', 'statActive', 'statDelivered', 'statTotal',
      'searchInput', 'addBtn', 'sectionTitle', 'orderCount', 'ordersGrid', 'emptyState',
      'emptyArt', 'emptyTitle', 'emptyText', 'emptyAction', 'footInfo', 'detailOverlay',
      'detailClose', 'detailHeading', 'detailBody', 'detailEdit', 'detailToggle',
      'detailDelete', 'formOverlay', 'formKicker', 'formTitle', 'formClose', 'orderForm',
      'clientInput', 'clientErr', 'phoneInput', 'phoneErr', 'modelInput', 'modelErr',
      'priceInput', 'priceErr', 'orderDateInput', 'orderDateErr', 'deliveryDateInput',
      'deliveryDateErr', 'formError', 'formCancel', 'formSubmit', 'settingsOverlay',
      'settingsClose', 'settingsStats', 'settingsArchiveBtn', 'resetDataBtn',
      'confirmOverlay', 'confirmIcon', 'confirmTitle', 'confirmText', 'confirmCancel', 'confirmOk',
      'agendaCount', 'nextList', 'photoCount', 'photosGrid', 'photosEmpty', 'photoInput',
      'mobileMenu', 'menuOrdersBadge', 'menuPhotosBadge', 'toast',
      'formSteps', 'formRecap', 'addFreePhotoBtn', 'addFreePhotoCameraBtn', 'galleryInput',
      'freePhotoOverlay', 'freePhotoTitle',
      'freePhotoImg', 'freePhotoName', 'freePhotoClose', 'freePhotoSave', 'freePhotoDelete',
      'formPhotoPreview', 'formPhotoImg', 'formPhotoEmpty',
      'formPhotoGalleryBtn', 'formPhotoCameraBtn', 'formPhotoRemoveBtn',
      'clientsSection', 'clientsGrid', 'clientsEmpty', 'clientsCount',
      'notifNote'
    ].forEach((id) => { els[id] = $(id); });

    FIELD_INPUTS.client = els.clientInput;
    FIELD_INPUTS.phone = els.phoneInput;
    FIELD_INPUTS.model = els.modelInput;
    FIELD_INPUTS.price = els.priceInput;
    FIELD_INPUTS.orderDate = els.orderDateInput;
    FIELD_INPUTS.deliveryDate = els.deliveryDateInput;

    FIELD_ERRORS.client = els.clientErr;
    FIELD_ERRORS.phone = els.phoneErr;
    FIELD_ERRORS.model = els.modelErr;
    FIELD_ERRORS.price = els.priceErr;
    FIELD_ERRORS.orderDate = els.orderDateErr;
    FIELD_ERRORS.deliveryDate = els.deliveryDateErr;

    els.todayChip.textContent = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
      .format(new Date()).replace('.', '');

    window.YatuOpenOrder = openOrderFromNative;

    if (els.notifNote && !(window.AndroidYatu && typeof window.AndroidYatu.syncOrders === 'function')) {
      els.notifNote.textContent = 'Les rappels automatiques de livraison sont disponibles dans l’application Android YATU.';
    }

    loadOrders();
    loadGallery();
    loadClients();
    syncContactsFromOrders();
    bindEvents();
    setTab('atelier', { scroll: false });
    render();
    syncNative();
  }

  function registerServiceWorker() {
    try {
      if (!('serviceWorker' in navigator)) return;
      const host = location.hostname;
      if (/appassets\.androidplatform\.net$/i.test(host)) return;
      const secure = location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
      if (!secure) return;
      const hadController = !!navigator.serviceWorker.controller;
      let reloadedForUpdate = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloadedForUpdate) return;
        reloadedForUpdate = true;
        try { window.location.reload(); } catch (e) {}
      });
      const doRegister = () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      };
      if (document.readyState === 'complete') doRegister();
      else window.addEventListener('load', doRegister);
    } catch (e) {}
  }

  registerServiceWorker();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
