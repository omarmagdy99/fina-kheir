// إعدادات النقط — القيم الثمانية اللي بيتحسب عليها الترتيب
//
// النقط **مش متخزّنة**: بتتحسب لحظيًا من الإعدادات دي كل مرة. يعني تغيير
// أي قيمة هنا بيعيد حساب الماضي كله — ده مقصود، والتحذير تحت بيقوله بصراحة.

import { el, $, esc, setBusy, toast, toastError, emptyState } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';

const GROUPS = [
  {
    title: 'نقط الحضور',
    note: 'شرائح ثابتة — حجم الاجتماع مايأثرش على النقط.',
    keys: [
      ['pts_attend_first',   'أول واحد يحضر',        'المركز الأول في ترتيب الحضور'],
      ['pts_attend_top',     'المراكز المتقدمة',      'اللي بعد الأول لحد الحد اللي تحت'],
      ['attend_top_size',    'آخر مركز يعتبر متقدم',  'مثلًا 3 = المراكز 2 و3 ياخدوا نقط المتقدمين'],
      ['pts_attend_present', 'حاضر عادي',            'حضر من غير ترتيب أو بعد المراكز المتقدمة'],
      ['pts_attend_absent',  'غايب',                 'تقبل السالب لو الغياب بيخصم'],
    ],
  },
  {
    title: 'نقط تكليفات الأفراد',
    note: 'المدى بيتحسب بموعد التسليم (deadline) مش بتاريخ الاجتماع.',
    keys: [
      ['pts_task_ontime', 'اتنفذ في ميعاده',        'خلّصه قبل الموعد أو فيه'],
      ['pts_task_late',   'اتنفذ متأخر',            'خلّصه بعد الموعد'],
      ['pts_task_missed', 'فات موعده ولسه معلق',    'تقبل السالب'],
    ],
  },
  {
    title: 'نقط تكليفات القطاعات',
    note: 'لوحة ترتيب مستقلة للقطاعات — النقط بتيجي من تنفيذ التكليفات فقط.',
    keys: [
      ['pts_sector_task_ontime', 'اتنفذ في ميعاده (قطاع)', 'القطاع خلّصه قبل الموعد أو فيه'],
      ['pts_sector_task_late',   'اتنفذ متأخر (قطاع)',     'القطاع خلّصه بعد الموعد'],
      ['pts_sector_task_missed', 'فات موعده ولسه معلق (قطاع)', 'تقبل السالب'],
    ],
  },
];

export async function settingsView(container) {
  setTitle('إعدادات النقط');

  if (!can('p_manage_users')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'الشاشة دي للي عنده صلاحية إدارة المستخدمين.',
    }));
    return;
  }

  const r = await api.getSettings();
  const current = {};
  for (const s of r.settings) current[s.key] = s.value;

  const page = el('div');

  const warn = el('div', 'alert alert-warning');
  warn.innerHTML = `
    <div class="fw-bold mb-1"><i class="bi bi-exclamation-triangle-fill"></i> خد بالك</div>
    <div class="small mb-0">
      النقط بتتحسب لحظيًا مش متخزّنة، يعني أي تغيير هنا
      <span class="fw-bold">بيعيد حساب كل الاجتماعات والتكليفات القديمة</span>
      بالقيم الجديدة. غيّرها في أول الترم أحسن.
    </div>
  `;
  page.append(warn);

  const inputs = {};

  for (const g of GROUPS) {
    page.append(el('p', 'section-title', g.title));

    const card = el('div', 'card-soft');
    card.append(el('p', 'small text-secondary mb-3', g.note));

    for (const [key, label, hint] of g.keys) {
      const row = el('div', 'mb-3');
      row.innerHTML = `
        <label class="form-label fw-semibold mb-1" for="s-${key}">${esc(label)}</label>
        <div class="small text-secondary mb-2">${esc(hint)}</div>
      `;

      const input = el('input', 'form-control ltr text-start');
      input.type = 'number';
      input.id = 's-' + key;
      input.step = '1';
      input.inputMode = 'numeric';
      input.value = String(current[key] ?? 0);
      if (key === 'attend_top_size') { input.min = '1'; input.max = '50'; }
      else { input.min = '-50'; input.max = '50'; }

      inputs[key] = input;
      row.append(input);
      card.append(row);
    }

    page.append(card);
  }

  // --- المساعد الذكي ---
  // We only show these settings if they exist in the backend (current contains ai_enabled)
  if ('ai_enabled' in current) {
    page.append(el('p', 'section-title', 'المساعد الذكي'));
    const aiCard = el('div', 'card-soft');

    // ai_enabled (Switch)
    const aiEnableRow = el('div', 'form-check form-switch mb-3');
    aiEnableRow.innerHTML = `
      <input class="form-check-input" type="checkbox" role="switch" id="s-ai_enabled">
      <label class="form-check-label" for="s-ai_enabled">
        <span class="fw-semibold">المساعد الذكي</span>
        <span class="d-block small text-secondary">تشغيل المساعد الذكي لكل الأفراد.</span>
      </label>
    `;
    const aiEnableInput = $('#s-ai_enabled', aiEnableRow);
    aiEnableInput.checked = current.ai_enabled === 1;
    inputs.ai_enabled = { 
      get value() { return aiEnableInput.checked ? '1' : '0'; },
      set value(v) { aiEnableInput.checked = String(v) === '1'; },
      focus() { aiEnableInput.focus(); }
    };
    aiCard.append(aiEnableRow);

    // ai_daily_limit (Number)
    const aiLimitRow = el('div', 'mb-3');
    aiLimitRow.innerHTML = `
      <label class="form-label fw-semibold mb-1" for="s-ai_daily_limit">الحد اليومي</label>
      <div class="small text-secondary mb-2">رسايل لكل فرد في اليوم — 0 يقفله للكل</div>
    `;
    const aiLimitInput = el('input', 'form-control ltr text-start');
    aiLimitInput.type = 'number';
    aiLimitInput.id = 's-ai_daily_limit';
    aiLimitInput.step = '1';
    aiLimitInput.inputMode = 'numeric';
    aiLimitInput.min = '0';
    aiLimitInput.max = '500';
    aiLimitInput.value = String(current.ai_daily_limit ?? 40);
    inputs.ai_daily_limit = aiLimitInput;
    aiLimitRow.append(aiLimitInput);
    aiCard.append(aiLimitRow);

    page.append(aiCard);
  }

  const save = el('button', 'btn btn-primary w-100 mt-4', 'حفظ الإعدادات');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const payload = {};
    for (const key of Object.keys(inputs)) {
      const raw = String(inputs[key].value).trim();
      const n = Number(raw);
      if (raw === '' || !Number.isInteger(n)) {
        toast('كل القيم لازم تكون أرقام صحيحة', { type: 'warn' });
        inputs[key].focus();
        return;
      }
      payload[key] = n;
    }
    if (payload.attend_top_size < 1) {
      toast('عدد المراكز المتقدمة لازم 1 على الأقل', { type: 'warn' });
      return;
    }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      const res = await api.setSettings(payload);
      for (const s of res.settings) {
        if (inputs[s.key]) inputs[s.key].value = String(s.value);
      }
      toast('الإعدادات اتحفظت', { type: 'success' });
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(save, false);
    }
  });

  page.append(save);

  const last = r.settings.find((s) => s.updated_at);
  if (last) {
    page.append(el('p', 'small text-secondary text-center mt-3 mb-0',
      `آخر تعديل: ${esc(last.updated_by || '—')}`));
  }

  container.replaceChildren(page);
}
