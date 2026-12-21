// موجّه بسيط بالـ hash — مفيش سيرفر ورا الموقع، فالـ hash هو الطريقة الوحيدة
// اللي مابتديش 404 على GitHub Pages.

import { $, el, loadingState, toastError } from './ui.js';
import { isLoggedIn, mustChangePassword } from './store.js';

const routes = new Map();
let cleanup = null;          // دالة تنضيف الشاشة الحالية (توقيف مؤقتات مثلًا)
let onBeforeRender = null;

/**
 * @param {string} path
 * @param {(container:HTMLElement, params:object) => (void|Function|Promise)} handler
 *        لو رجّعت دالة، بتتنده قبل ما الشاشة تتبدل — استخدمها للتنضيف.
 * @param {{ isPublic?: boolean }} [opts]
 */
export function route(path, handler, opts = {}) {
  routes.set(path, { handler, isPublic: !!opts.isPublic });
}

export const currentPath = () => (location.hash || '#/').slice(1).split('?')[0] || '/';

export function go(path, { replace = false } = {}) {
  const target = '#' + path;
  if (location.hash === target) { render(); return; }
  if (replace) location.replace(target);
  else location.hash = target;
}

export function setBeforeRender(fn) { onBeforeRender = fn; }

/**
 * مطابقة المسار: المطابقة الحرفية الأول، وبعدين الأنماط اللي فيها `:param`.
 * مسار زي `/meetings/:id` بيدي params = { id: 'mtg_x' }.
 */
function match(path) {
  const exact = routes.get(path);
  if (exact) return { entry: exact, params: {} };

  const parts = path.split('/');
  for (const [pattern, entry] of routes) {
    if (pattern.indexOf(':') < 0) continue;
    const pp = pattern.split('/');
    if (pp.length !== parts.length) continue;

    const params = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) params[pp[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (pp[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { entry, params };
  }
  return null;
}

export async function render() {
  if (cleanup) { try { cleanup(); } catch { /* تجاهل */ } cleanup = null; }

  const path = currentPath();
  const hit = match(path);

  if (!hit) { go('/', { replace: true }); return; }
  const { entry, params } = hit;

  /* الحارس: مفيش جلسة ← شاشة الدخول. وفي جلسة وواقف على الدخول ← الرئيسية */
  if (!entry.isPublic && !isLoggedIn()) { go('/auth', { replace: true }); return; }

  /* الباسورد المؤقت اللي المدير حطه لازم يتغيّر قبل أي شاشة تانية.
     شاشة /auth هي اللي بتعرض التغيير الإجباري، فبتفضل مفتوحة. */
  if (isLoggedIn() && mustChangePassword() && path !== '/auth') {
    go('/auth', { replace: true });
    return;
  }
  if (entry.isPublic && isLoggedIn() && !mustChangePassword() && path === '/auth') {
    go('/', { replace: true });
    return;
  }

  if (onBeforeRender) onBeforeRender(path);

  /**
   * كل عرض بياخد صندوقه الخاص جوه #view.
   *
   * السبب مش تنظيم: الشاشة بتجيب داتاها بـ await، ولو المستخدم خرج منها
   * قبل ما الرد يوصل، الرد القديم كان بيرسم فوق الشاشة الجديدة — تدوس «بحث»
   * وأنت مستني الاجتماعات، فتلاقي قايمة الاجتماعات نطّت مكان شاشة البحث.
   * دلوقتي الصندوق القديم بيتشال من الـ DOM أول ما عرض جديد يبدأ، فالكتابة
   * المتأخرة بتروح لعنصر مفصول ومحدش بيشوفها.
   */
  const host = $('#view');
  const container = el('div');
  container.append(loadingState());
  host.replaceChildren(container);

  try {
    const result = await entry.handler(container, params);
    if (typeof result === 'function') cleanup = result;
  } catch (err) {
    /* الشاشة اتغيّرت خلاص؟ الخطأ بتاع طلب قديم — مايزعجش المستخدم */
    if (container.isConnected) {
      toastError(err);
      container.replaceChildren();
    }
  }

  if (container.isConnected) window.scrollTo(0, 0);
}

export function start() {
  window.addEventListener('hashchange', render);
  render();
}
