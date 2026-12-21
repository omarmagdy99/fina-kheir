// الإشعارات — تفعيل على الجهاز + ضبط التذكيرات
//
// الشاشة دي بتخدم دورين في صفحة واحدة:
//   • **كل فرد**: يفعّل الإشعارات على جهازه، يجرّبها، ويشوف أجهزته.
//   • **المدير** (`p_manage_users`): يضبط إيقاع التذكيرات للجميع.
//
// القسم التاني بيتخفي على غير المدير — والإخفاء ده **شكلي بس**:
// `setSettings` محميّة بـ `p_manage_users` على السيرفر زي أي عملية إدارة.

import { el, $, esc, setBusy, toast, toastError, emptyState,
         confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';
import { pushState, isIOS, isStandalone, enablePush, disablePush,
         currentSubscription } from '../push.js';

/* رسالة لكل سبب منع — الأهم إن كل واحدة تقول **يعمل إيه**، مش بس إن في مشكلة */
const BLOCKED = {
  'ios-needs-install': {
    icon: 'bi-phone',
    title: 'ثبّت التطبيق الأول',
    text: 'على الآيفون الإشعارات بتشتغل بس لما التطبيق يتثبّت على الشاشة الرئيسية. '
        + 'من سفاري: زرار المشاركة ⬆️ ← «إضافة إلى الشاشة الرئيسية»، وبعدين افتح '
        + 'التطبيق من الأيقونة الجديدة وارجع هنا.',
  },
  denied: {
    icon: 'bi-bell-slash-fill',
    title: 'الإشعارات مرفوضة',
    text: 'رفضت الإذن قبل كده، والمتصفح مش هيسأل تاني. افتح إعدادات الموقع '
        + '(الأيقونة جنب العنوان) وحوّل الإشعارات لـ «سماح»، وبعدين حدّث الصفحة.',
  },
  'no-push': {
    icon: 'bi-x-octagon',
    title: 'المتصفح ده مش بيدعم الإشعارات',
    text: 'جرّب كروم أو Edge أو فايرفوكس على نفس الجهاز.',
  },
  'no-sw': {
    icon: 'bi-x-octagon',
    title: 'الإشعارات مش متاحة هنا',
    text: 'التطبيق لازم يتفتح من رابط https عشان الإشعارات تشتغل.',
  },
  'no-notification': {
    icon: 'bi-x-octagon',
    title: 'الإشعارات مش متاحة هنا',
    text: 'المتصفح ده مش بيدعم إشعارات الويب.',
  },
};

/* إعدادات المدير — كل واحد بمنتقي بدل خانة رقم، عشان الاختيارات الشايعة
   تبقى نقرة واحدة والرقم الحر يفضل متاح */
const EVERY_OPTIONS = [
  ['0', 'مفيش تذكير دوري'],
  ['1', 'كل يوم'],
  ['2', 'كل يومين'],
  ['3', 'كل 3 أيام'],
  ['7', 'كل أسبوع'],
  ['14', 'كل أسبوعين'],
  ['30', 'كل شهر'],
];

const BEFORE_OPTIONS = [
  ['0', 'يوم الموعد بس'],
  ['1', 'قبله بيوم'],
  ['3', 'قبله بـ 3 أيام'],
  ['7', 'قبله بأسبوع'],
  ['14', 'قبله بأسبوعين'],
  ['30', 'قبله بشهر'],
  ['90', 'من أول ما يتكتب'],
];

const TOGGLES = [
  ['notif_on_new', 'تكليف جديد اتسند ليّا', 'أول ما المدير يكتب تكليف باسمك'],
  ['notif_on_due', 'يوم الموعد ويوم ما يفوت', 'إشعار خاص باللحظتين دول'],
  ['notif_on_comment', 'تعليق جديد على تكليفك', 'لما حد يعلّق على تكليف إنت مكلَّف بيه'],
];

export async function notificationsView(container) {
  setTitle('الإشعارات');

  const admin = can('p_manage_users');

  /* نداءان مع بعض — إعدادات المدير مش لازم تستنى حالة الجهاز */
  const [cfg, settingsRes] = await Promise.all([
    api.pushConfig(),
    admin ? api.getSettings() : Promise.resolve(null),
  ]);

  const page = el('div');

  /* ═══════ 1) الجهاز ده ═══════ */
  page.append(el('p', 'section-title', 'الجهاز ده'));
  page.append(await deviceCard(cfg, container));

  /* ═══════ 2) أجهزتك ═══════ */
  if (cfg.devices.length) {
    page.append(el('p', 'section-title', `أجهزتك (${cfg.devices.length})`));
    page.append(devicesCard(cfg.devices, container));
  }

  /* ═══════ 3) ضبط التذكيرات — للمدير ═══════ */
  if (admin && settingsRes) {
    page.append(el('p', 'section-title', 'ضبط التذكيرات (لكل الأفراد)'));
    page.append(adminCard(settingsRes.settings));
  }

  container.replaceChildren(page);
}

/* ═══════════════════════════════════════════════════════════════════════════
   الجهاز الحالي
   ═══════════════════════════════════════════════════════════════════════════ */

async function deviceCard(cfg, container) {
  const card = el('div', 'card-soft');

  /* السيرفر لسه ماتظبّطش — مفيش لازمة نعرض زرار مش هيشتغل */
  if (!cfg.ready) {
    card.append(el('div', 'alert alert-warning mb-0'));
    card.lastChild.innerHTML = `
      <div class="fw-bold mb-1"><i class="bi bi-tools"></i> السيرفر لسه ماتظبّطش</div>
      <div class="small">مفاتيح الإشعارات مش متحطّة على السيرفر.
        شغّل <code class="ltr">node worker/tools/gen-vapid.mjs</code> واتبع الخطوات.</div>
    `;
    return card;
  }

  /* المدير قافل الإشعارات لكل الناس */
  if (!cfg.enabled) {
    card.append(el('div', 'alert alert-secondary mb-0'));
    card.lastChild.innerHTML = `
      <div class="fw-bold mb-1"><i class="bi bi-bell-slash"></i> الإشعارات مقفولة</div>
      <div class="small">المدير وقّف الإشعارات لكل الأفراد من ضبط التذكيرات.</div>
    `;
    return card;
  }

  const st = pushState();

  if (!st.can) {
    const b = BLOCKED[st.reason] || BLOCKED['no-push'];
    card.innerHTML = `
      <div class="d-flex gap-3">
        <i class="bi ${b.icon} fs-3 text-secondary"></i>
        <div>
          <div class="fw-bold mb-1">${esc(b.title)}</div>
          <div class="small text-secondary">${esc(b.text)}</div>
        </div>
      </div>
    `;
    return card;
  }

  const sub = await currentSubscription();
  const on = !!sub && Notification.permission === 'granted';

  card.innerHTML = `
    <div class="d-flex align-items-center gap-3 mb-3">
      <i class="bi ${on ? 'bi-bell-fill text-success' : 'bi-bell text-secondary'} fs-3"></i>
      <div>
        <div class="fw-bold">${on ? 'الإشعارات مفعّلة' : 'الإشعارات مقفولة'}</div>
        <div class="small text-secondary">
          ${on ? 'هتوصلك تذكيرات التكليفات على الجهاز ده.'
               : 'فعّلها عشان تعرف بتكليفاتك من غير ما تفتح التطبيق.'}
        </div>
      </div>
    </div>
  `;

  const btn = el('button', `btn w-100 ${on ? 'btn-outline-danger' : 'btn-primary'}`,
    on ? 'إيقاف الإشعارات على الجهاز ده' : 'تفعيل الإشعارات');
  btn.type = 'button';

  /* ⚠️ `requestPermission` لازم تتنده من النقرة مباشرة. المفتاح جاي من
     `cfg` اللي اتحمّل قبل كده — من غير أي `await` قبل الطلب. */
  btn.addEventListener('click', async () => {
    setBusy(btn, true, on ? 'جاري الإيقاف...' : 'جاري التفعيل...');
    try {
      if (on) {
        await disablePush();
        toast('الإشعارات اتقفلت على الجهاز ده', { type: 'success' });
      } else {
        await enablePush(cfg.vapid_public_key);
        toast('تمام — جرّبها بزرار الاختبار', { type: 'success' });
      }
      await notificationsView(container);       // إعادة رسم بالحالة الجديدة
    } catch (err) {
      setBusy(btn, false);
      const m = {
        denied: 'رفضت الإذن. غيّره من إعدادات الموقع في المتصفح.',
        dismissed: 'قفلت الطلب من غير اختيار. جرّب تاني.',
        'ios-needs-install': 'ثبّت التطبيق على الشاشة الرئيسية الأول.',
        'no-vapid': 'السيرفر مش متظبّط للإشعارات.',
      }[err.message];
      if (m) toast(m, { type: 'warn' });
      else toastError(err);
    }
  });
  card.append(btn);

  if (on) {
    const test = el('button', 'btn btn-outline-secondary w-100 mt-2', 'ابعتلي إشعار تجريبي');
    test.type = 'button';
    test.addEventListener('click', async () => {
      setBusy(test, true, 'جاري الإرسال...');
      try {
        await api.testPush();
        toast('اتبعت — لو ما وصلش خلال ثواني راجع إعدادات إشعارات الجهاز',
          { type: 'success', delay: 6000 });
      } catch (err) { toastError(err); } finally { setBusy(test, false); }
    });
    card.append(test);
  }

  /* آيفون متثبّت — تنبيه إن إلغاء التثبيت بيلغي الإشعارات */
  if (isIOS() && isStandalone()) {
    card.append(el('p', 'small text-secondary mt-3 mb-0',
      'على الآيفون: لو شيلت التطبيق من الشاشة الرئيسية، الإشعارات بتتلغي معاه.'));
  }

  return card;
}

/* ═══════════════════════════════════════════════════════════════════════════
   كشف الأجهزة
   ═══════════════════════════════════════════════════════════════════════════ */

function devicesCard(devices, container) {
  const box = el('div');

  for (const d of devices) {
    const row = el('div', 'card-soft d-flex align-items-center gap-3 mb-2');
    const when = d.created_at ? String(d.created_at).slice(0, 10) : '';
    row.innerHTML = `
      <i class="bi bi-phone fs-4 text-secondary"></i>
      <div class="flex-grow-1 min-w-0">
        <div class="fw-semibold text-truncate">${esc(d.ua || 'جهاز')}</div>
        <div class="small text-secondary">${esc(when ? 'اتفعّل ' + when : '')}</div>
      </div>
    `;

    const rm = el('button', 'btn btn-sm btn-outline-danger flex-shrink-0');
    rm.type = 'button';
    rm.innerHTML = '<i class="bi bi-trash"></i>';
    rm.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'إيقاف الجهاز',
        body: 'الجهاز ده مش هيستقبل إشعارات تاني. تكمّل؟',
        confirmText: 'إيقاف',
      });
      if (!ok) return;
      try {
        await api.deletePushSubscription({ id: d.id });
        toast('اتوقف', { type: 'success' });
        await notificationsView(container);
      } catch (err) { toastError(err); }
    });

    row.append(rm);
    box.append(row);
  }

  return box;
}

/* ═══════════════════════════════════════════════════════════════════════════
   ضبط المدير
   ═══════════════════════════════════════════════════════════════════════════ */

function adminCard(settings) {
  const cur = {};
  for (const s of settings) cur[s.key] = s.value;

  const card = el('div', 'card-soft');
  const fields = {};

  /* --- القفل العام ---
     ⚠️ `.form-check` في `app.css` معمولة `display:flex`، فالشرح **لازم**
        يبقى جوه الـ `<label>` كـ `d-block`. لو اتحط `<div>` منفصل بيبقى
        عنصر فلكس تالت ويقف **جنب** الليبل مش تحته. نفس نمط `users.js`. */
  const master = el('div', 'form-check form-switch mb-3');
  master.innerHTML = `
    <input class="form-check-input" type="checkbox" role="switch" id="n-master">
    <label class="form-check-label" for="n-master">
      <span class="fw-semibold">تشغيل الإشعارات</span>
      <span class="d-block small text-secondary">لو قفلته، مفيش أي إشعار هيتبعت لأي فرد.</span>
    </label>
  `;
  const masterInput = $('#n-master', master);
  masterInput.checked = cur.notif_enabled === 1;
  fields.notif_enabled = () => (masterInput.checked ? 1 : 0);
  card.append(master);

  card.append(el('hr'));

  /* --- الإيقاع --- */
  fields.notif_every_days = picker(card, 'n-every', 'يعيد التذكير كل قد إيه؟',
    'التكليف المعلّق بيفكّر الفرد بالإيقاع ده لحد ما ينفّذه.',
    EVERY_OPTIONS, cur.notif_every_days);

  fields.notif_before_days = picker(card, 'n-before', 'يبدأ التذكير إمتى؟',
    'قبل الموعد بكام يوم يبدأ الكلام. قبل كده سكوت.',
    BEFORE_OPTIONS, cur.notif_before_days);

  fields.notif_overdue_every_days = picker(card, 'n-over',
    'بعد ما الموعد يفوت، يعيد كل قد إيه؟',
    'التكليف المتأخر بيفضل يذكّر بالإيقاع ده.',
    EVERY_OPTIONS, cur.notif_overdue_every_days);

  /* --- ساعة الإرسال --- */
  const hourRow = el('div', 'mb-3');
  hourRow.innerHTML = `
    <label class="form-label fw-semibold mb-1" for="n-hour">ساعة التذكير اليومي</label>
    <div class="small text-secondary mb-2">بتوقيت القاهرة. التذكير المجمَّع بيتبعت مرة واحدة في اليوم عندها.</div>
  `;
  const hour = el('select', 'form-select');
  hour.id = 'n-hour';
  for (let h = 0; h < 24; h++) {
    const o = el('option', null, `${String(h).padStart(2, '0')}:00`);
    o.value = String(h);
    hour.append(o);
  }
  hour.value = String(cur.notif_hour ?? 8);
  hourRow.append(hour);
  card.append(hourRow);
  fields.notif_hour = () => Number(hour.value);

  card.append(el('hr'));

  /* --- الإشعارات الفورية --- */
  card.append(el('p', 'fw-semibold mb-2', 'إشعارات فورية'));
  for (const [key, label, hint] of TOGGLES) {
    const row = el('div', 'form-check form-switch mb-3');
    row.innerHTML = `
      <input class="form-check-input" type="checkbox" role="switch" id="t-${key}">
      <label class="form-check-label" for="t-${key}">
        <span class="fw-semibold">${esc(label)}</span>
        <span class="d-block small text-secondary">${esc(hint)}</span>
      </label>
    `;
    const input = $(`#t-${key}`, row);
    input.checked = cur[key] === 1;
    fields[key] = () => (input.checked ? 1 : 0);
    card.append(row);
  }

  /* --- الحفظ --- */
  const save = el('button', 'btn btn-primary w-100 mt-2', 'حفظ الضبط');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const payload = {};
    for (const k of Object.keys(fields)) payload[k] = fields[k]();

    setBusy(save, true, 'جاري الحفظ...');
    try {
      await api.setSettings(payload);
      toast('الضبط اتحفظ', { type: 'success' });
    } catch (err) { toastError(err); } finally { setBusy(save, false); }
  });
  card.append(save);

  card.append(el('p', 'small text-secondary mt-3 mb-0',
    'الضبط ده هو الافتراضي. أي تكليف ممكن يتحطله إيقاع خاص من درج تحرير التكليف.'));

  return card;
}

/**
 * منتقي أرقام بخيارات جاهزة + «غير كده» لرقم حر.
 * بيرجّع دالة بتقرأ القيمة الحالية.
 */
function picker(parent, id, label, hint, options, value) {
  const row = el('div', 'mb-3');
  row.innerHTML = `
    <label class="form-label fw-semibold mb-1" for="${id}">${esc(label)}</label>
    <div class="small text-secondary mb-2">${esc(hint)}</div>
  `;

  const sel = el('select', 'form-select');
  sel.id = id;
  for (const [v, t] of options) {
    const o = el('option', null, t);
    o.value = v;
    sel.append(o);
  }
  const other = el('option', null, 'غير كده...');
  other.value = 'other';
  sel.append(other);

  const num = el('input', 'form-control mt-2 ltr text-start');
  num.type = 'number';
  num.min = '0';
  num.max = '90';
  num.step = '1';
  num.inputMode = 'numeric';
  num.placeholder = 'عدد الأيام';

  const v = String(value ?? 1);
  const known = options.some(([o]) => o === v);
  sel.value = known ? v : 'other';
  num.value = v;
  num.hidden = known;

  sel.addEventListener('change', () => {
    num.hidden = sel.value !== 'other';
    if (!num.hidden) num.focus();
  });

  row.append(sel, num);
  parent.append(row);

  return () => {
    if (sel.value !== 'other') return Number(sel.value);
    const n = Number(num.value);
    return Number.isInteger(n) && n >= 0 && n <= 90 ? n : 1;
  };
}
