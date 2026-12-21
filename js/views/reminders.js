// رسالة واحدة مع اسم كل فرد — فتح واتساب فقط، والإرسال من المستخدم.
import { el, esc, contactButtons, emptyState } from '../ui.js';
import { api } from '../api.js';
import { can, getUser } from '../store.js';
import { setTitle } from '../shell.js';
import { compareText, normText, normPhone, isValidPhone } from '../normalize.js';

const NAME_TOKENS = [
  { tag: '{الاسم}', label: 'الاسم كامل', part: null },
  { tag: '{الاسم الأول}', label: 'الاسم الأول', part: 0 },
  { tag: '{الاسم الثاني}', label: 'الاسم الثاني', part: 1 },
  { tag: '{الاسم الثالث}', label: 'الاسم الثالث', part: 2 },
];
const TITLES = new Set(['الشيخ', 'الأستاذ', 'الاستاذ', 'الدكتور', 'المهندس', 'أستاذ', 'استاذ', 'د.', 'م.']);

/** أجزاء الاسم من غير اللقب (الشيخ…) — «الشيخ محمد علي» ← [محمد، علي] */
function nameParts(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && TITLES.has(words[0])) words.shift();
  return words;
}

/** يبدّل كل أشكال {الاسم…} في الرسالة؛ الجزء الناقص بيرجع للاسم كامل */
function fillNames(text, fullName) {
  const parts = nameParts(fullName);
  let out = text;
  for (const t of NAME_TOKENS) {
    out = out.split(t.tag).join(t.part === null ? fullName : (parts[t.part] || fullName));
  }
  return out;
}

export async function remindersView(container) {
  setTitle('إرسال تذكير');
  if (!can('p_manage_users')) {
    container.replaceChildren(emptyState({ icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية', text: 'الشاشة دي للي عنده صلاحية إدارة المستخدمين.' }));
    return;
  }

  const draftKey = 'tl_reminder_draft_' + getUser().id;
  const card = el('div', 'card-soft');
  const label = el('label', 'form-label fw-bold', 'رسالة التذكير');
  label.htmlFor = 'reminder-message';
  const message = el('textarea', 'form-control');
  message.id = label.htmlFor;
  message.rows = 5;
  message.placeholder = 'السلام عليكم يا {الاسم}، بنفكرك بميعاد الاجتماع…';
  try { message.value = localStorage.getItem(draftKey) || ''; } catch { /* التخزين اختياري */ }
  const insertBar = el('div', 'd-flex flex-wrap gap-2 mt-2');
  for (const token of NAME_TOKENS) {
    const b = el('button', 'btn btn-outline-primary btn-sm', token.label);
    b.type = 'button';
    b.title = 'إدراج ' + token.tag;
    b.addEventListener('click', () => {
      message.setRangeText(token.tag, message.selectionStart, message.selectionEnd, 'end');
      message.focus();
      message.dispatchEvent(new Event('input'));
    });
    insertBar.append(b);
  }
  const hint = el('p', 'small text-secondary mt-2 mb-0',
    'اختار شكل الاسم من الأزرار: {الاسم} كامل، أو {الاسم الأول} أو {الاسم الثاني} أو {الاسم الثالث} فقط. ' +
    'لو الفرد مالوش اسم ثاني أو ثالث بيتكتب اسمه كامل. اضغط علامة واتساب لفتح الرسالة، وبعدها ابعتها من هناك.');
  card.append(label, message, insertBar, hint);

  const search = el('input', 'form-control mt-3');
  search.type = 'search';
  search.placeholder = 'دوّر بالاسم أو الرقم';
  search.setAttribute('aria-label', search.placeholder);
  const summary = el('p', 'small text-secondary mt-2');
  summary.setAttribute('aria-live', 'polite');
  const list = el('div');
  const { users } = await api.listUsers();
  const recipients = users.filter((u) => u.active && u.reminder_on).sort((a, b) => compareText(a.name, b.name));

  function draw() {
    const q = normText(search.value);
    const shown = recipients.filter((u) => normText(u.name).includes(q) || normText(u.phone).includes(q));
    summary.textContent = `${shown.length} من ${recipients.length} فرد أكتيف`;
    list.replaceChildren();
    if (!shown.length) {
      list.append(emptyState({ icon: 'bi-people', title: 'مفيش أفراد',
        text: q ? 'جرّب اسم أو رقم تاني.' : 'مفيش أفراد أكتيف — علّم على الأفراد من «تعديل الفرد» في شاشة المستخدمين.' }));
      return;
    }
    for (const u of shown) {
      const row = el('div', 'card-soft d-flex align-items-start gap-2');
      const main = el('div', 'flex-grow-1');
      main.style.minWidth = '0';
      main.append(el('div', 'fw-bold', esc(u.name)), el('div', 'small text-secondary ltr text-start', esc(u.phone)));
      const preview = el('p', 'small mb-0 mt-2');
      preview.style.whiteSpace = 'pre-wrap';
      preview.style.overflowWrap = 'anywhere';
      preview.textContent = fillNames(message.value, u.name);
      main.append(preview);
      row.append(main);
      if (message.value.trim() && isValidPhone(u.phone)) {
        const [, whatsapp] = contactButtons(normPhone(u.phone), u.name, preview.textContent);
        row.append(whatsapp);
      } else {
        const disabled = el('button', 'contact-btn text-secondary');
        disabled.type = 'button';
        disabled.disabled = true;
        disabled.innerHTML = '<i class="bi bi-whatsapp"></i>';
        const reason = isValidPhone(u.phone) ? 'اكتب الرسالة الأول' : 'رقم الهاتف غير صالح';
        disabled.setAttribute('aria-label', reason + ' — ' + u.name);
        disabled.title = reason;
        row.append(disabled);
        if (!isValidPhone(u.phone)) main.append(el('p', 'small text-danger mb-0', reason));
      }
      list.append(row);
    }
  }

  message.addEventListener('input', () => {
    try { localStorage.setItem(draftKey, message.value); } catch { /* تظل الرسالة متاحة في الشاشة */ }
    draw();
  });
  search.addEventListener('input', draw);
  container.replaceChildren(card, search, summary, list);
  draw();
}
