// زرار «تحسين النص» — بيتلزق جنب أي خانة كتابة
//
// بينادي `aiRewrite` بستايل «قصير»: بيظبّط الإملاء والصياغة ويحافظ على
// المعنى والطول، من غير ما يقسّم النص لعناوين وبنود زي وضع المحضر.
//
// ⚠️ للمدير بس — نفس شرط المساعد. و**مافيش استبدال تلقائي**: النتيجة
//    بتتعرض جنب النص الأصلي والمستخدم هو اللي يقرر.
// ⚠️ كل ضغطة بتتحسب من `ai_daily_limit` زي أي رسالة للمساعد.

import { api } from './api.js';
import { can } from './store.js';
import { setBusy, toast, toastError, el, esc } from './ui.js';

const AI_CODES = ['AI_NOT_CONFIGURED', 'AI_DISABLED', 'AI_LIMIT', 'AI_UPSTREAM'];
const MAX_LEN = 8000;

/**
 * @param {HTMLTextAreaElement|HTMLInputElement} field
 * @param {{ style?: string, label?: string }} [opts]
 */
export function attachEnhance(field, opts = {}) {
  if (!field || !can('p_manage_users')) return;
  if (field.dataset.enhanceAttached) return;
  field.dataset.enhanceAttached = '1';

  const style = opts.style || 'short';

  const btn = el('button', 'btn btn-outline-primary btn-sm mt-2 mb-1',
    `<i class="bi bi-stars"></i> ${esc(opts.label || 'تحسين النص')}`);
  btn.type = 'button';

  let inFlight = false;

  btn.addEventListener('click', async () => {
    if (inFlight) return;

    const value = String(field.value || '');
    if (value.trim().length < 10) { toast('اكتب النص الأول', { type: 'warn' }); return; }
    if (value.length > MAX_LEN) { toast('النص طويل أوي', { type: 'warn' }); return; }

    inFlight = true;
    setBusy(btn, true, 'بيظبّطه...');
    try {
      const { text } = await api.aiRewrite(value, style);
      showSuggestion(field, btn, String(text || ''));
    } catch (err) {
      if (AI_CODES.includes(err && err.code)) {
        toast(err.message || 'المساعد مش متاح دلوقتي', { type: 'error' });
      } else {
        toastError(err);
      }
    } finally {
      setBusy(btn, false);
      inFlight = false;
    }
  });

  field.insertAdjacentElement('afterend', btn);
}

/**
 * الاقتراح بيتعرض **تحت الخانة نفسها** مش في درج.
 * ⚠️ الدرج في التطبيق واحد عام: لو فتحنا درج جديد فوق درج «تعديل البند»
 *    كنا هنمسح الفورم اللي الخانة جواه، والمستخدم يضيّع اللي كتبه.
 *    والنص القديم أصلًا قدامه في الخانة، فالمقارنة مباشرة.
 */
function showSuggestion(field, btn, newText) {
  const old = field.parentNode.querySelector('.ai-suggest');
  if (old) old.remove();

  const card = el('div', 'ai-suggest card-soft mt-2 mb-1 p-2');
  card.append(el('div', 'small text-primary fw-semibold mb-1',
    '<i class="bi bi-stars"></i> النص المقترح'));

  const pre = el('div', 'p-2 rounded border border-primary bg-primary bg-opacity-10');
  pre.style.whiteSpace = 'pre-wrap';
  pre.style.maxHeight = '220px';
  pre.style.overflowY = 'auto';
  pre.textContent = newText;           // نص النموذج مايتحطش كـ HTML أبدًا
  card.append(pre);

  const row = el('div', 'd-flex gap-2 mt-2');
  const ok = el('button', 'btn btn-primary btn-sm flex-fill', '<i class="bi bi-check2"></i> استبدل');
  const cancel = el('button', 'btn btn-light border btn-sm flex-fill', 'إلغاء');
  ok.type = cancel.type = 'button';

  ok.addEventListener('click', () => {
    field.value = newText;
    /* أي عدّاد حروف أو تكبير تلقائي للخانة بيسمع الحدث ده */
    field.dispatchEvent(new Event('input', { bubbles: true }));
    card.remove();
    toast('اتغيّر', { type: 'success' });
  });
  cancel.addEventListener('click', () => card.remove());

  row.append(ok, cancel);
  card.append(row);
  btn.insertAdjacentElement('afterend', card);
  card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** كل خانة عليها `data-enhance` جوه عنصر معيّن */
export function attachEnhanceAll(root, opts = {}) {
  if (!root || !can('p_manage_users')) return;
  for (const f of root.querySelectorAll('textarea[data-enhance], input[data-enhance]')) {
    attachEnhance(f, opts);
  }
}
