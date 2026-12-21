// تكليفاتي — الشاشة الافتراضية
// أول ما الفرد يفتح التطبيق يلاقي شغله قدامه، مش قائمة اجتماعات.
//
// التصفية بتحصل على السيرفر (`myAssignments` بترجّع تكليفاته هو بس)،
// والتبويبات هنا مجرد تقسيم للنتيجة اللي وصلت.

import { el, esc, emptyState } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';
import { ASTATUS, assignmentCard, openAssignmentDetail, isOverdue } from '../assignments-ui.js';

const TABS = [
  { key: 'due',  label: 'مستحقة' },
  { key: 'late', label: 'متأخرة' },
  { key: 'done', label: 'منفذة' },
];

export async function homeView(container) {
  setTitle('تكليفاتي');

  /* النداءان مع بعض — رحلة شبكة واحدة بدل اتنين متتاليتين على شبكة موبايل.
     فشل النقط مايوقّفش الشاشة: الشغل أهم من الكارت. */
  const [data, pts] = await Promise.all([
    api.myAssignments(),
    api.myPoints().catch(() => null),
  ]);
  let all = data.assignments;
  let comments = data.comments;

  const live = () => all.filter((a) => a.status !== ASTATUS.cancelled);
  const cancelled = () => all.filter((a) => a.status === ASTATUS.cancelled);

  const bucket = (key) => {
    if (key === 'done') {
      return live().filter((a) => a.status === ASTATUS.done)
        .sort((x, y) => String(y.done_at).localeCompare(String(x.done_at)));
    }
    const open = live().filter((a) => a.status === ASTATUS.open);
    const late = key === 'late';
    return open
      .filter((a) => isOverdue(a) === late)
      .sort((x, y) => (x.deadline || '9999').localeCompare(y.deadline || '9999'));
  };

  /* التبويب الافتراضي: المتأخرة لو فيه، وإلا المستحقة */
  let active = bucket('late').length ? 'late' : 'due';

  const tabsBar = el('ul', 'nav nav-pills mb-3 gap-2 flex-nowrap');
  const list = el('div');
  const page = el('div');
  page.append(tabsBar, list);

  function drawTabs() {
    tabsBar.replaceChildren();
    for (const t of TABS) {
      const li = el('li', 'nav-item flex-fill');
      const b = el('button', 'nav-link w-100 ' + (active === t.key ? 'active' : ''));
      b.type = 'button';
      b.innerHTML = `${esc(t.label)} <span class="badge text-bg-light border">${bucket(t.key).length}</span>`;
      b.addEventListener('click', () => { active = t.key; draw(); });
      li.append(b);
      tabsBar.append(li);
    }
  }

  function draw() {
    drawTabs();
    list.replaceChildren();

    const rows = bucket(active);

    if (!rows.length) {
      const msg = {
        due:  ['bi-check2-circle', 'مفيش حاجة مستحقة', 'كل اللي عليك متسلّم أو لسه ما اتسندش.'],
        late: ['bi-emoji-smile', 'مفيش متأخر', 'تمام — مفيش تكليف فات موعده.'],
        done: ['bi-inbox', 'مفيش منفذ لسه', 'أول ما تخلّص تكليف هيظهر هنا.'],
      }[active];
      list.append(emptyState({ icon: msg[0], title: msg[1], text: msg[2] }));
    }

    for (const a of rows) {
      list.append(assignmentCard(a, {
        comments: comments.filter((c) => c.assignment_id === a.id).length,
        onTap: openDetail,
      }));
    }

    const cx = cancelled().length;
    if (cx) {
      list.append(el('p', 'text-secondary small text-center mt-3 mb-0',
        `و${cx} تكليف ملغي مش ظاهر هنا.`));
    }
  }

  function openDetail(a) {
    openAssignmentDetail({
      assignment: a,
      comments: comments.filter((c) => c.assignment_id === a.id),
      onChanged: (updated) => {
        all = all.map((x) => (x.id === updated.id ? { ...x, ...updated } : x));
        draw();
      },
    });
  }

  const points = pts ? pointsCard(pts.points) : null;
  const before = [points].filter(Boolean);

  if (!all.length) {
    const empty = emptyState({
      icon: 'bi-check2-square',
      title: 'مفيش تكليفات لسه',
      text: 'التكليفات هتظهر هنا أول ما تتسند لك من محضر اجتماع.',
    });
    container.replaceChildren(...before, empty);
    return;
  }

  draw();
  container.replaceChildren(...before, page);
}


/* ═══════════════════════════════════════════════════════════════════════════
   كارت «نقاطي»
   ───────────────────────────────────────────────────────────────────────────
   الفرد يشوف نقطه هو وتفصيلها من غير أي صلاحية إضافية. الترتيب الكامل
   لصاحب p_view_leaderboard بس.
   ═══════════════════════════════════════════════════════════════════════════ */

function pointsCard(p) {
  const card = el('div', 'card-soft mb-3');

  const top = el('div', 'd-flex align-items-center gap-3');
  const num = el('div', 'text-center flex-shrink-0');
  num.innerHTML = `
    <div class="fs-3 fw-bold lh-1">${p.total}</div>
    <div class="small text-secondary">نقطة</div>
  `;

  const info = el('div', 'flex-grow-1 min-w-0');
  info.innerHTML = `
    <div class="fw-bold">نقاطي <span class="text-secondary fw-normal small">· كل المدة</span></div>
    <div class="small text-secondary">حضور ${p.attend_points} · تنفيذ ${p.task_points}</div>
  `;
  top.append(num, info);

  if (can('p_view_leaderboard')) {
    const link = el('a', 'btn btn-sm btn-light border flex-shrink-0');
    link.href = '#/more/leaderboard';
    link.innerHTML = '<i class="bi bi-bar-chart"></i> الترتيب';
    top.append(link);
  }
  card.append(top);

  const chips = el('div', 'd-flex flex-wrap gap-2 mt-2 small');
  const add = (text, cls) => {
    const c = el('span', `badge ${cls}`);
    c.textContent = text;
    chips.append(c);
  };
  if (p.firsts) add(`أول ${p.firsts}`, 'text-bg-primary');
  if (p.top) add(`متقدم ${p.top}`, 'text-bg-info');
  if (p.present) add(`حاضر ${p.present}`, 'text-bg-light border');
  if (p.absent) add(`غايب ${p.absent}`, 'text-bg-danger');
  if (p.ontime) add(`في الميعاد ${p.ontime}`, 'text-bg-success');
  if (p.late) add(`متأخر ${p.late}`, 'text-bg-warning');
  if (p.missed) add(`ما اتنفذش ${p.missed}`, 'text-bg-danger');

  if (chips.children.length) card.append(chips);
  else card.append(el('div', 'small text-secondary mt-2',
    'النقط هتبدأ تتحرك مع أول اجتماع وأول تكليف ليه موعد.'));

  return card;
}
