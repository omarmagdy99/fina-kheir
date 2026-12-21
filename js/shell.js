// هيكل التطبيق: الشريط العلوي والشريط السفلي
//
// الشريط السفلي هو التنقّل الأساسي على الموبايل — في متناول الإبهام.
// من 768px وفوق بيتحوّل لشريط علوي بالـ CSS من غير أي كود هنا.

import { $, el } from './ui.js';
import { can } from './store.js';
import { toggleWidget, closeWidget } from './ai-widget.js';

/** عناصر التنقّل — الترتيب مقصود: شغل المستخدم الأول */
const NAV = [
  { path: '/',         icon: 'bi-check2-square', label: 'تكليفاتي' },
  /* أي واحدة من الاتنين تكفي — زي القاعدة على السيرفر بالظبط */
  { path: '/meetings', icon: 'bi-journal-text',  label: 'الاجتماعات',
    perms: ['p_view_minutes', 'p_edit_minutes'] },
  { path: '/search',   icon: 'bi-search',        label: 'بحث' },
  { path: '/more',     icon: 'bi-three-dots',    label: 'المزيد' },
];

export function setTitle(text) {
  $('#topbar-title').textContent = text || 'فينا خير';
}

export function showChrome(visible) {
  $('#topbar').classList.toggle('d-none', !visible);
  $('#bottomnav').classList.toggle('d-none', !visible);
  document.body.style.paddingBottom = visible ? '' : '0';
}

/** أزرار إضافية في الشريط العلوي — بتتمسح مع كل شاشة */
export function setActions(nodes = []) {
  $('#topbar-actions').replaceChildren(...nodes);
}

/**
 * زرار الرجوع — بيظهر في الشاشات الداخلية بس.
 * على الموبايل ده الطريق الوحيد للرجوع من غير ما المستخدم يدوّر في الشريط.
 */
export function setBack(handler) {
  const b = $('#btn-back');
  b.classList.toggle('d-none', !handler);
  b.onclick = handler || null;
}

export function renderNav(activePath) {
  const nav = $('#bottomnav');
  nav.replaceChildren();

  for (const item of NAV) {
    if (item.perms && !item.perms.some(can)) continue;

    const a = el('a', 'navitem');
    a.href = '#' + item.path;
    a.append(el('i', 'bi ' + item.icon));
    a.append(el('span', null, item.label));

    const isActive = item.path === '/'
      ? (activePath === '/' )
      : activePath.startsWith(item.path);
    if (isActive) a.classList.add('active');

    nav.append(a);
  }
}

export function renderAiFab(activePath) {
  let fab = $('#ai-fab');
  if (!fab) {
    fab = el('button', 'ai-fab');
    fab.id = 'ai-fab';
    fab.type = 'button';
    fab.setAttribute('aria-label', 'المساعد الذكي');
    fab.append(el('i', 'bi bi-stars'));
    fab.addEventListener('click', () => toggleWidget());
    document.body.append(fab);
  }

  const chrome = activePath !== '/auth';
  const show = chrome && can('p_manage_users') && activePath !== '/more/assistant';

  if (show) {
    fab.classList.remove('d-none');
  } else {
    fab.classList.add('d-none');
  }
  
  if (!show) {
    closeWidget();
  }
}
