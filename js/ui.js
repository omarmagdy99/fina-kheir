// مكوّنات الواجهة المشتركة: أدوات DOM، الإشعارات، الدرج السفلي، نافذة التأكيد

import { normText } from './normalize.js';

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};

export function tpl(id) {
  const t = document.getElementById(id);
  if (!t) throw new Error('قالب غير موجود: ' + id);
  return t.content.firstElementChild.cloneNode(true);
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ═══════════════════════════════════════════════════════════════════════════
   مؤشر التحميل العالمي
   ═══════════════════════════════════════════════════════════════════════════ */

export function showGlobalLoader(text = 'جاري التحميل...') {
  const bar = $('#global-progress');
  const badge = $('#global-loader-badge');
  const txtEl = $('#global-loader-text');

  if (txtEl) txtEl.textContent = text;
  if (bar) bar.classList.remove('d-none');
  if (badge) badge.classList.remove('d-none');
}

export function hideGlobalLoader() {
  const bar = $('#global-progress');
  const badge = $('#global-loader-badge');

  if (bar) bar.classList.add('d-none');
  if (badge) badge.classList.add('d-none');
}

/* ═══════════════════════════════════════════════════════════════════════════
   الإشعارات
   ═══════════════════════════════════════════════════════════════════════════ */

const TOAST_STYLE = {
  success: 'text-bg-success',
  error:   'text-bg-danger',
  warn:    'text-bg-warning',
  info:    'text-bg-dark',
};

export function toast(message, { type = 'info', delay = 3500 } = {}) {
  const host = $('#toast-host');
  const t = el('div', `toast align-items-center border-0 shadow ${TOAST_STYLE[type] || TOAST_STYLE.info}`);
  t.setAttribute('role', 'alert');

  const row = el('div', 'd-flex align-items-center');
  row.append(el('div', 'toast-body flex-grow-1', esc(message)));

  const close = el('button', 'btn-close btn-close-white me-2 m-auto flex-shrink-0');
  close.type = 'button';
  close.setAttribute('data-bs-dismiss', 'toast');
  row.append(close);

  t.append(row);
  host.append(t);

  const inst = bootstrap.Toast.getOrCreateInstance(t, { delay, autohide: true });
  t.addEventListener('hidden.bs.toast', () => t.remove());
  inst.show();
  return t;
}

/** رسالة الخطأ الجاية من الـ API بشكل مفهوم */
export function toastError(e) {
  toast(e?.message || 'حصل خطأ غير متوقع.', { type: 'error', delay: 7000 });
}

/* ═══════════════════════════════════════════════════════════════════════════
   الدرج السفلي — بديل الموبايل للنوافذ المنبثقة
   ═══════════════════════════════════════════════════════════════════════════ */

let sheetOnClose = null;

/**
 * التنضيف بعد الإغلاق مؤجّل 260ms عشان الأنيميشن يخلص.
 * بنمسك رقمه عشان `openSheet` تلغيه.
 *
 * ⚠️ من غير الإلغاء ده، أي `closeSheet()` وبعدها `openSheet()` على طول
 *    (زي «تعديل التكليف» من درج التفاصيل) كان الدرج الجديد يظهر ويختفي
 *    بعد ربع ثانية: المؤقت القديم بيلحق يحط `d-none` ويفضّي `#sheet-body`
 *    وهو مليان بالمحتوى الجديد.
 */
let sheetHideTimer = null;

export function openSheet({ title, body, footer = null, onClose = null }) {
  const sheet = $('#sheet'), backdrop = $('#sheet-backdrop');

  if (sheetHideTimer) { clearTimeout(sheetHideTimer); sheetHideTimer = null; }

  /* الدرج لسه مفتوح؟ بنبدّل محتواه من غير أنيميشن جديدة — إعادة تشغيلها
     كانت هتنطّه لتحت وترجّعه، وده بيبان كأنه اتقفل بالغلط. */
  const wasOpen = !sheet.classList.contains('d-none');

  $('#sheet-title').textContent = title || '';

  const bodyEl = $('#sheet-body');
  bodyEl.replaceChildren(body);
  bodyEl.scrollTop = 0;

  const footEl = $('#sheet-footer');
  if (footer) { footEl.replaceChildren(footer); footEl.classList.remove('d-none'); }
  else { footEl.replaceChildren(); footEl.classList.add('d-none'); }

  sheetOnClose = onClose;
  backdrop.classList.remove('d-none');
  sheet.classList.remove('d-none');

  if (wasOpen) {
    backdrop.classList.add('show');
    sheet.classList.add('show');
  } else {
    requestAnimationFrame(() => {
      backdrop.classList.add('show');
      sheet.classList.add('show');
    });
  }

  document.body.style.overflow = 'hidden';
}

export function closeSheet() {
  const sheet = $('#sheet'), backdrop = $('#sheet-backdrop');
  if (sheet.classList.contains('d-none')) return;
  sheet.classList.remove('show');
  backdrop.classList.remove('show');
  document.body.style.overflow = '';

  if (sheetHideTimer) clearTimeout(sheetHideTimer);
  sheetHideTimer = setTimeout(() => {
    sheetHideTimer = null;
    sheet.classList.add('d-none');
    backdrop.classList.add('d-none');
    $('#sheet-body').replaceChildren();
  }, 260);

  if (sheetOnClose) { const f = sheetOnClose; sheetOnClose = null; f(); }
}

export function initSheet() {
  $('#btn-sheet-close').addEventListener('click', closeSheet);
  $('#sheet-backdrop').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
}

/* ═══════════════════════════════════════════════════════════════════════════
   نافذة التأكيد
   ═══════════════════════════════════════════════════════════════════════════ */

export function confirmDialog({ title, body, confirmText = 'تأكيد', danger = true }) {
  return new Promise((resolve) => {
    const modalEl = $('#modal');
    $('#modal-title').textContent = title;

    const bodyEl = $('#modal-body');
    bodyEl.replaceChildren();
    if (typeof body === 'string') bodyEl.append(el('p', 'mb-0', esc(body)));
    else bodyEl.append(body);

    const footer = $('#modal-footer');
    footer.replaceChildren();
    const cancel = el('button', 'btn btn-light', 'إلغاء');
    cancel.type = 'button';
    cancel.setAttribute('data-bs-dismiss', 'modal');
    const okBtn = el('button', `btn ${danger ? 'btn-danger' : 'btn-primary'} fw-bold`, esc(confirmText));
    okBtn.type = 'button';
    footer.append(cancel, okBtn);

    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };

    okBtn.addEventListener('click', () => { finish(true); modal.hide(); });
    modalEl.addEventListener('hidden.bs.modal', () => finish(false), { once: true });
    modal.show();
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   حالات
   ═══════════════════════════════════════════════════════════════════════════ */

export function setBusy(btn, busy, busyText = 'جاري...') {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner-border spinner-border-sm ms-2"></span>${esc(busyText)}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
}

export function emptyState({ icon = 'bi-inbox-fill', title, text, actionLabel, onAction }) {
  const n = tpl('tpl-empty');
  $('.empty-icon i', n).className = `bi ${icon}`;
  $('.empty-title', n).textContent = title;
  $('.empty-text', n).textContent = text || '';
  const btn = $('.empty-action', n);
  if (actionLabel && onAction) {
    btn.textContent = actionLabel;
    btn.addEventListener('click', onAction);
  } else btn.remove();
  return n;
}

export function loadingState(text = 'جاري التحميل...') {
  const n = tpl('tpl-loading');
  $('.loading-text', n).textContent = text;
  return n;
}

/* ═══════════════════════════════════════════════════════════════════════════
   النسخ للحافظة
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * نسخ نص للحافظة مع احتياطي.
 * `navigator.clipboard` محتاج سياق آمن (https أو localhost)، ومابيشتغلش
 * على GitHub Pages المفتوحة من http ولا في بعض متصفحات الموبايل القديمة —
 * فبنرجع لـ textarea مخفية و`execCommand`.
 */
export async function copyText(text, okMsg = 'اتنسخ') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    toast(okMsg, { type: 'success' });
    return true;
  } catch {
    toast('مانفعش النسخ — اختار النص بإيدك وانسخه', { type: 'warn' });
    return false;
  }
}


/* ═══════════════════════════════════════════════════════════════════════════
   تواريخ
   ═══════════════════════════════════════════════════════════════════════════ */

export const fmtDate = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('ar-EG',
      { day: 'numeric', month: 'long', year: 'numeric' });
  } catch { return ''; }
};

export const dayLabel = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d);  day.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return 'النهارده';
  if (diff === 1) return 'إمبارح';
  if (diff === -1) return 'بكرة';
  return fmtDate(iso);
};

/* ═══════════════════════════════════════════════════════════════════════════
   دروب داون بالبحث (مكوّن عام قابل لإعادة الاستخدام)
   ═══════════════════════════════════════════════════════════════════════════ */

export function searchPicker({ allLabel, searchPlaceholder, options, onPick, teardown = [], multiple = false }) {
  let value = multiple ? [] : '';

  const node = el('div', 'picker-drop');

  const btn = el('button', 'picker-drop-btn');
  btn.type = 'button';
  btn.setAttribute('aria-label', allLabel);
  btn.setAttribute('aria-expanded', 'false');

  const btnLabel = el('span', 'text-truncate');
  const caret = el('i', 'bi bi-chevron-down text-secondary flex-shrink-0');
  btn.append(btnLabel, caret);

  const panel = el('div', 'picker-drop-panel d-none');

  const search = el('input', 'form-control form-control-sm mb-2');
  search.type = 'search';
  search.placeholder = searchPlaceholder;
  search.autocomplete = 'off';
  search.setAttribute('aria-label', searchPlaceholder);

  const opts = el('div', 'picker-drop-opts');
  const empty = el('p', 'text-secondary small text-center py-3 mb-0 d-none', 'مفيش نتايج');

  panel.append(search, opts, empty);
  node.append(btn, panel);

  const rows = [{ value: '', label: allLabel, hint: '', count: null }, ...options];

  const buttons = rows.map((o) => {
    const b = el('button', 'picker-drop-opt');
    b.type = 'button';
    b.dataset.value = o.value;
    b.dataset.q = normText(o.label);
    b.innerHTML = `
      <span class="picker-opt-main">
        <span class="picker-opt-label">${esc(o.label)}</span>
        ${o.hint ? `<span class="picker-opt-hint">${esc(o.hint)}</span>` : ''}
      </span>
      ${o.count == null ? '' : `<span class="badge text-bg-light border flex-shrink-0">${o.count}</span>`}
      ${multiple ? '<i class="picker-check bi bi-square flex-shrink-0" aria-hidden="true"></i>' : ''}
    `;
    b.addEventListener('click', () => {
      if (multiple) {
        value = !o.value ? [] : value.includes(o.value)
          ? value.filter((v) => v !== o.value) : [...value, o.value];
      } else value = o.value;
      syncActive();
      if (!multiple) close();
      onPick(multiple ? [...value] : value);
    });
    opts.append(b);
    return b;
  });

  function syncActive() {
    const labels = options.filter((o) => multiple ? value.includes(o.value) : o.value === value).map((o) => o.label);
    btnLabel.textContent = labels.length ? labels.join('، ') : allLabel;
    btn.title = btnLabel.textContent;
    for (const b of buttons) {
      const active = multiple ? (b.dataset.value ? value.includes(b.dataset.value) : !value.length) : b.dataset.value === value;
      b.classList.toggle('active', active);
      if (multiple) {
        b.setAttribute('aria-pressed', String(active));
        b.querySelector('.picker-check').className = `picker-check bi ${active ? 'bi-check-square-fill' : 'bi-square'} flex-shrink-0`;
      }
    }
  }

  function filter() {
    const q = normText(search.value);
    let n = 0;
    for (const b of buttons) {
      /* «الكل» بيفضل ظاهر دايمًا — هو طريق الرجوع من التصفية */
      const hit = !q || b.dataset.value === '' || b.dataset.q.includes(q);
      b.classList.toggle('d-none', !hit);
      if (hit && b.dataset.value !== '') n++;
    }
    empty.classList.toggle('d-none', n > 0 || !q);
  }

  function open() {
    panel.classList.remove('d-none');
    btn.setAttribute('aria-expanded', 'true');
    caret.className = 'bi bi-chevron-up text-secondary flex-shrink-0';
    search.value = '';
    filter();
    /* مش بنعمل focus على الموبايل: الكيبورد بيطلع ويغطي القايمة نفسها */
    if (window.matchMedia('(min-width: 768px)').matches) search.focus();
  }

  function close() {
    panel.classList.add('d-none');
    btn.setAttribute('aria-expanded', 'false');
    caret.className = 'bi bi-chevron-down text-secondary flex-shrink-0';
  }

  const isOpen = () => !panel.classList.contains('d-none');

  btn.addEventListener('click', () => (isOpen() ? close() : open()));
  search.addEventListener('input', filter);

  const onDocClick = (e) => { if (isOpen() && !node.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape' && isOpen()) { close(); btn.focus(); } };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);
  if (teardown && Array.isArray(teardown)) {
    teardown.push(() => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
    });
  }

  btnLabel.textContent = allLabel;
  syncActive();

  return {
    node,
    reset() { value = multiple ? [] : ''; syncActive(); close(); },
    /** اختيار قيمة من برّه (استرجاع فلتر محفوظ) — قيمة مش موجودة = false */
    set(v) {
      if (multiple) {
        const requested = Array.isArray(v) ? v : v ? [v] : [];
        value = [...new Set(requested.filter((x) => x && options.some((o) => o.value === x)))];
        syncActive();
        return [...value];
      }
      const o = options.find((x) => x.value === v);
      if (!o) return false;
      value = o.value; btnLabel.textContent = o.label; syncActive();
      return true;
    },
  };
}



/* ═══════════════════════════════════════════════════════════════════════════
   أزرار التواصل — اتصال وواتساب
   ───────────────────────────────────────────────────────────────────────────
   لينكات مش أزرار: `tel:` بيفتح الاتصال و`wa.me` بيفتح المحادثة والرسالة
   مكتوبة جاهزة — الإرسال نفسه بيفضل على المستخدم. ⚠️ متتحطش جوه `<button>`
   (لينك جوه زرار HTML غلط، والنقرة بتروح للزرار) — حطها جنبه.
   ═══════════════════════════════════════════════════════════════════════════ */

/** 01xxxxxxxxx → 201xxxxxxxxx — الصيغة اللي wa.me عايزاها */
export function intlPhone(p) {
  const d = String(p).replace(/\D/g, '');
  return d.startsWith('0') ? '20' + d.slice(1) : d;
}

/** [اتصال، واتساب] — `message` فاضية = محادثة من غير نص جاهز */
export function contactButtons(phone, name, message = '') {
  const call = el('a', 'contact-btn text-primary');
  call.href = 'tel:' + phone;
  call.setAttribute('aria-label', 'اتصال بـ ' + name);
  call.innerHTML = '<i class="bi bi-telephone-fill"></i>';

  const wa = el('a', 'contact-btn text-success');
  wa.href = `https://wa.me/${intlPhone(phone)}` +
    (message ? `?text=${encodeURIComponent(message)}` : '');
  wa.target = '_blank';
  wa.rel = 'noopener';
  wa.setAttribute('aria-label', 'واتساب لـ ' + name);
  wa.innerHTML = '<i class="bi bi-whatsapp"></i>';

  /* النقرة متوصلش للكارت أو الصف اللي حواليها */
  for (const a of [call, wa]) a.addEventListener('click', (e) => e.stopPropagation());
  return [call, wa];
}
