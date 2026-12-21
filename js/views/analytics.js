// تحليل التكليفات — مؤشرات ورسوم بيانية لإنجاز التكليفات
//
// مرخّص لصاحب p_view_all_assignments.
// نداء واحد بس (listAssignments) مع تحميل كسول لـ Chart.js 4 و chartjs-plugin-datalabels،
// وكل التصفية والتصفية المتقاطعة (Cross-Filtering) وجدول البيانات بيتم تحديثها بالكامل محلياً
// من غير طلبات شبكة إضافية وبدون إعادة تحميل الصفحة.

import { el, $, esc, emptyState, loadingState, toast, fmtDate } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';
import { compareText } from '../normalize.js';
import { ASTATUS, isOverdue, dueInfo, sectorLabel } from '../domain.js';
import { rangeOf, PERIODS, todayYmd } from '../periods.js';

const NO_ASSIGNEE = '(من غير مكلَّف)';
const FILTERS_KEY = 'tl_analytics_filters';
const COLLAPSE_KEY = 'tl_analytics_filters_collapsed';

const BUCKET_DEFS = [
  { key: 'done', label: 'منفذ', color: '#10b981', activeBg: '#10b981' },
  { key: 'late', label: 'متأخر', color: '#ef4444', activeBg: '#ef4444' },
  { key: 'pending', label: 'معلق', color: '#3b82f6', activeBg: '#3b82f6' },
  { key: 'claim', label: 'مستني اعتماد', color: '#8b5cf6', activeBg: '#8b5cf6' },
];

const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

const DEFAULT_FILTERS = {
  who: '',
  kind: '',
  meeting: '',
  buckets: ['done', 'late', 'pending', 'claim'],
  from: '',
  to: '',
  dateBy: 'deadline',
  lateOnly: false,
  hasDeadline: false,
  sort: 'total',
  limit: 'all',
  period: 'all',
  merge: true, // دمج القطاعات في مسؤوليها افتراضياً
};

/* ═══════════════════════════════════════════════════════════════════════════
   التحميل الكسول لمكتبة Chart.js 4 و plugin-datalabels
   ═══════════════════════════════════════════════════════════════════════════ */

let chartJsPromise = null;
function loadChartJs() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (!chartJsPromise) {
    chartJsPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src*="chart.js"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(window.Chart));
        existing.addEventListener('error', (err) => reject(err));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4';
      script.async = true;
      script.onload = () => {
        if (window.Chart) {
          window.Chart.defaults.font.family = "'Cairo', -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
          window.Chart.defaults.font.size = 12;
          window.Chart.defaults.color = '#475569';
          window.Chart.defaults.responsive = true;
          window.Chart.defaults.maintainAspectRatio = false;
          if (window.Chart.defaults.plugins) {
            if (window.Chart.defaults.plugins.legend) {
              window.Chart.defaults.plugins.legend.rtl = true;
              window.Chart.defaults.plugins.legend.textDirection = 'rtl';
            }
            if (window.Chart.defaults.plugins.tooltip) {
              window.Chart.defaults.plugins.tooltip.rtl = true;
              window.Chart.defaults.plugins.tooltip.textDirection = 'rtl';
              window.Chart.defaults.plugins.tooltip.titleFont = { family: "'Cairo', sans-serif", size: 12, weight: 'bold' };
              window.Chart.defaults.plugins.tooltip.bodyFont = { family: "'Cairo', sans-serif", size: 12 };
              window.Chart.defaults.plugins.tooltip.padding = 10;
              window.Chart.defaults.plugins.tooltip.cornerRadius = 8;
            }
          }
        }
        resolve(window.Chart);
      };
      script.onerror = () => {
        chartJsPromise = null;
        reject(new Error('فشل تحميل مكتبة الرسوم البيانية (Chart.js)'));
      };
      document.head.appendChild(script);
    });
  }
  return chartJsPromise;
}

let dataLabelsPromise = null;
function loadDataLabels() {
  if (window.ChartDataLabels) return Promise.resolve(window.ChartDataLabels);
  if (!dataLabelsPromise) {
    dataLabelsPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/chartjs-plugin-datalabels@2';
      script.async = true;
      script.onload = () => {
        if (window.ChartDataLabels && window.Chart) {
          try {
            window.Chart.register(window.ChartDataLabels);
            window.Chart.defaults.set('plugins.datalabels', { display: false });
          } catch {}
        }
        resolve(window.ChartDataLabels);
      };
      script.onerror = () => {
        console.warn('تعذر تحميل chartjs-plugin-datalabels من الـ CDN');
        resolve(null);
      };
      document.head.appendChild(script);
    });
  }
  return dataLabelsPromise;
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات الألوان وتعتيم العناصر غير المحددة (Dimming for Cross-Filtering)
   ═══════════════════════════════════════════════════════════════════════════ */

function hexToRgba(hex, alpha = 1) {
  if (!hex) return `rgba(100, 116, 139, ${alpha})`;
  if (hex.startsWith('rgba')) {
    return hex.replace(/[\d\.]+\)$/, `${alpha})`);
  }
  if (hex.startsWith('rgb')) {
    return hex.replace('rgb', 'rgba').replace(')', `, ${alpha})`);
  }
  let c = hex.replace('#', '');
  if (c.length === 3) c = c.split('').map((x) => x + x).join('');
  const num = parseInt(c, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/* ═══════════════════════════════════════════════════════════════════════════
   حفظ واسترجاع الفلاتر في localStorage
   ═══════════════════════════════════════════════════════════════════════════ */

function loadStoredFilters() {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    if (!raw) return { ...DEFAULT_FILTERS };
    const parsed = JSON.parse(raw);
    return {
      who: typeof parsed.who === 'string' ? parsed.who : '',
      kind: typeof parsed.kind === 'string' ? parsed.kind : '',
      meeting: typeof parsed.meeting === 'string' ? parsed.meeting : '',
      buckets: Array.isArray(parsed.buckets) && parsed.buckets.length > 0 ? parsed.buckets : [...DEFAULT_FILTERS.buckets],
      from: typeof parsed.from === 'string' ? parsed.from : '',
      to: typeof parsed.to === 'string' ? parsed.to : '',
      dateBy: ['deadline', 'meeting', 'created'].includes(parsed.dateBy) ? parsed.dateBy : 'deadline',
      lateOnly: !!parsed.lateOnly,
      hasDeadline: !!parsed.hasDeadline,
      sort: ['total', 'done', 'late', 'rate'].includes(parsed.sort) ? parsed.sort : 'total',
      limit: ['5', '10', '20', 'all'].includes(parsed.limit) ? parsed.limit : 'all',
      period: typeof parsed.period === 'string' ? parsed.period : 'all',
      merge: parsed.merge !== undefined ? !!parsed.merge : true,
    };
  } catch {
    return { ...DEFAULT_FILTERS };
  }
}

function saveStoredFilters(f) {
  try {
    localStorage.setItem(FILTERS_KEY, JSON.stringify(f));
  } catch {}
}

/* ═══════════════════════════════════════════════════════════════════════════
   تنزيل الرسم البياني كصورة PNG عالية الدقة بخلفية بيضاء
   ═══════════════════════════════════════════════════════════════════════════ */

function downloadChartImage(chart, title) {
  try {
    const srcCanvas = chart?.canvas;
    if (!srcCanvas) return;

    const scale = 2;
    const cssWidth = srcCanvas.clientWidth || 600;
    const cssHeight = srcCanvas.clientHeight || 400;

    const targetW = cssWidth * scale;
    const targetH = cssHeight * scale;

    const padX = 24 * scale;
    const padTop = 18 * scale;
    const titleH = 46 * scale;
    const padBottom = 20 * scale;

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = targetW + padX * 2;
    exportCanvas.height = targetH + titleH + padTop + padBottom;

    const ctx = exportCanvas.getContext('2d');

    // 1. خلفية بيضاء صلبة ونقية
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    // 2. ترويسة العنوان بالخط العربي ومحاذاة اليمين
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold ${16 * scale}px Cairo, -apple-system, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(title, exportCanvas.width - padX, padTop + 24 * scale);

    // توثيق وتاريخ الإنشاء
    ctx.fillStyle = '#64748b';
    ctx.font = `${10 * scale}px Cairo, -apple-system, sans-serif`;
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    const nowStr = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' });
    ctx.fillText(`فينا خير • ${nowStr}`, padX, padTop + 24 * scale);

    // خط فاصل رفيع
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1 * scale;
    ctx.beginPath();
    ctx.moveTo(padX, padTop + 34 * scale);
    ctx.lineTo(exportCanvas.width - padX, padTop + 34 * scale);
    ctx.stroke();

    // 3. رسم الكانفاس الخاص بالرسم البياني (يتضمن DataLabels المرسومة على الكانفاس)
    ctx.drawImage(srcCanvas, padX, padTop + titleH, targetW, targetH);

    // 4. تصدير للتحميل
    exportCanvas.toBlob((blob) => {
      if (!blob) {
        toast('تعذر إنشاء ملف الصورة', { type: 'error' });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (title || 'chart').replace(/[\\/:*?"<>|]/g, '_').trim();
      a.download = `${safeName}.png`;
      a.href = url;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 200);
      toast('تم تنزيل الرسم البياني كصورة', { type: 'success' });
    }, 'image/png');
  } catch (err) {
    console.error('Download chart error:', err);
    toast('حدث خطأ أثناء تنزيل الصورة', { type: 'error' });
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   الشاشة الرئيسية للتحليلات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function analyticsView(container) {
  setTitle('تحليل التكليفات');

  if (!can('p_view_all_assignments')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'الشاشة دي للي عنده صلاحية رؤية كل التكليفات.',
    }));
    return;
  }

  container.replaceChildren(loadingState('جاري تحميل بيانات التكليفات والتحليلات...'));

  let data, sectorsData;
  try {
    [data, sectorsData] = await Promise.all([
      api.listAssignments(),
      api.listSectors().catch(() => ({ sectors: [] })),
      /* الـ datalabels لازم تتحمل **بعد** Chart.js — لو اتحمّلوا مع بعض
         الإضافة بتتقيّم قبل ما Chart يتعرّف فمابتتسجّلش والأرقام ماتظهرش */
      loadChartJs().then(
        (c) => loadDataLabels().then(() => c).catch(() => c),
        (err) => {
          console.warn('Chart.js CDN load warning:', err);
          return null;
        },
      ),
    ]);
  } catch (err) {
    container.replaceChildren(emptyState({
      icon: 'bi-exclamation-triangle-fill',
      title: 'تعذر تحميل البيانات',
      text: err?.message || 'حصل خطأ أثناء تحميل التكليفات.',
      actionLabel: 'إعادة المحاولة',
      onAction: () => analyticsView(container),
    }));
    return;
  }

  if (!window.Chart) {
    container.replaceChildren(emptyState({
      icon: 'bi-wifi-off',
      title: 'مكتبة الرسوم غير متوفرة',
      text: 'تأكد من الاتصال بالإنترنت لتحميل مكتبة الرسوم البيانية ثم أعد المحاولة.',
      actionLabel: 'إعادة المحاولة',
      onAction: () => analyticsView(container),
    }));
    return;
  }

  // استبعاد «ملغي» تماماً من كل التحليلات والإحصائيات
  const allAssignments = (data?.assignments || []).filter((a) => a && a.status !== ASTATUS.cancelled);

  if (!allAssignments.length) {
    container.replaceChildren(emptyState({
      icon: 'bi-check2-square',
      title: 'مفيش تكليفات نشطة',
      text: 'لا توجد تكليفات نشطة للتحليل حالياً.',
    }));
    return;
  }

  /* ─────────── خرائط القطاعات ومسؤوليها (Merge Attribution) ─────────── */

  const leaderById = new Map((sectorsData?.sectors || [])
    .filter((s) => s.leader_id && s.leader_name)
    .map((s) => [String(s.id), s.leader_name]));

  const leaderByName = new Map((sectorsData?.sectors || [])
    .filter((s) => s.leader_id && s.leader_name)
    .map((s) => [s.name, s.leader_name]));

  for (const a of allAssignments) {
    if (a && a.assignee_name && a.sector_leader_name) {
      leaderByName.set(a.assignee_name, a.sector_leader_name);
    }
  }

  const sectorNameById = new Map((sectorsData?.sectors || [])
    .map((s) => [String(s.id), s.name]));

  const isSector = (a) => a.assignee_kind === 'قطاع' || !!a.sector_id || a.assignee_type === 'sector';

  // حالة الفلاتر المحفوظة
  const filters = loadStoredFilters();

  /**
   * تحديد المكلَّف المعتمد للتكليف:
   * عند تفعيل الدمج (merge: true):
   *   - تكليف القطاع ينسب لمسؤول القطاع مباشرة.
   *   - القطاع الذي ليس له مسؤول ينسب لمجموعة «قطاع X (بلا مسؤول)».
   * عند إيقاف الدمج: ينسب للاسم الأصلي مع المسؤول «قطاع X (المسؤول: فلان)».
   */
  function ownerOf(a) {
    const secId = String(a.sector_id || '');
    const rawName = a.assignee_name || sectorNameById.get(secId) || '';
    const leader = a.sector_leader_name || (secId && leaderById.get(secId)) || (rawName && leaderByName.get(rawName));

    if (filters.merge && isSector(a)) {
      if (leader) return leader;
      return sectorLabel(rawName, null);
    }
    if (!filters.merge && isSector(a)) {
      return sectorLabel(rawName, leader);
    }
    return a.assignee_name || NO_ASSIGNEE;
  }

  const mergedIn = (a) => isSector(a) && ownerOf(a) !== (a.assignee_name || NO_ASSIGNEE);

  function classify(a) {
    if (a.done_claim) return 'claim';
    if (a.status === ASTATUS.done) return 'done';
    if (isOverdue(a)) return 'late';
    return 'pending';
  }

  function getMonthKey(a) {
    let d = a.deadline;
    if (!d && a.created_at) d = String(a.created_at).slice(0, 10);
    if (!d && a.meeting_date) d = String(a.meeting_date).slice(0, 10);
    if (d && /^\d{4}-\d{2}/.test(d)) return d.slice(0, 7);
    return 'غير محدد';
  }

  function formatMonth(ym) {
    if (!ym || !ym.includes('-')) return ym || '';
    const [y, m] = ym.split('-');
    const idx = parseInt(m, 10) - 1;
    const name = ARABIC_MONTHS[idx] || m;
    return `${name} ${y}`;
  }

  /* قوائم الاجتماعات */
  const meetings = (() => {
    const m = new Map();
    for (const a of allAssignments) {
      const id = a.meeting_id || '';
      if (!m.has(id)) {
        m.set(id, { id, title: a.meeting_title || '(اجتماع محذوف)', date: a.meeting_date || '', n: 0 });
      }
      m.get(id).n++;
    }
    return [...m.values()].sort((x, y) =>
      String(y.date).localeCompare(String(x.date)) || compareText(x.title, y.title));
  })();

  const rawSectorNames = [...new Set([
    ...(sectorsData?.sectors || []).filter((x) => x.active !== false && x.name).map((x) => x.name),
    ...allAssignments.filter(isSector).map((a) => a.assignee_name).filter(Boolean),
  ])].sort(compareText);

  const rawPeopleNames = [...new Set(
    allAssignments.filter((a) => !isSector(a)).map((a) => a.assignee_name || NO_ASSIGNEE)
  )].sort(compareText);

  /* ─────────── حالة التصفية المتقاطعة (In-Memory Cross-Filters) ─────────── */

  const crossFilters = {
    who: null,       // اسم المكلَّف المحدد
    bucket: null,    // الحالة المحددة (done / late / pending / claim)
    month: null,     // الشهر المحدد
    activeSource: null, // معرف المخطط الذي تم النقر عليه
  };

  const hasCrossFilter = () => !!(crossFilters.who || crossFilters.bucket || crossFilters.month);

  function clearCrossFilters() {
    crossFilters.who = null;
    crossFilters.bucket = null;
    crossFilters.month = null;
    crossFilters.activeSource = null;
    renderAll();
  }

  function matchesCrossFilter(a) {
    if (crossFilters.who && ownerOf(a) !== crossFilters.who) return false;
    if (crossFilters.bucket && classify(a) !== crossFilters.bucket) return false;
    if (crossFilters.month && getMonthKey(a) !== crossFilters.month) return false;
    return true;
  }

  /* ─────────── عناصر الصفحة الأساسية ─────────── */

  const activeCharts = [];

  const page = el('div');
  const filtersCard = el('div', 'card-soft mb-3');
  const crossFilterBar = el('div', 'card-soft mb-3 p-2 bg-light border d-none');
  const kpiRow = el('div', 'row g-2 mb-3');
  const emptyBanner = el('div', 'card-soft text-center py-4 my-3 d-none');
  const chartsSection = el('div');
  const tableSection = el('div', 'mt-4');

  page.append(filtersCard, crossFilterBar, kpiRow, emptyBanner, chartsSection, tableSection);

  /* ─────────── هيكل بطاقة الفلاتر ─────────── */

  let isFiltersCollapsed = false;
  try {
    isFiltersCollapsed = localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {}

  filtersCard.innerHTML = `
    <div class="d-flex justify-content-between align-items-center" id="filter-header" style="cursor: pointer;" role="button" tabindex="0">
      <div class="d-flex align-items-center gap-2">
        <i class="bi bi-funnel-fill text-primary fs-5"></i>
        <span class="fw-bold fs-6">فلاتر التحليل</span>
        <span class="badge text-bg-primary rounded-pill" id="filter-active-count"></span>
      </div>
      <div class="d-flex align-items-center gap-1 text-secondary small">
        <span id="filter-toggle-label">${isFiltersCollapsed ? 'عرض الفلاتر' : 'إخفاء'}</span>
        <i class="bi ${isFiltersCollapsed ? 'bi-chevron-down' : 'bi-chevron-up'}" id="filter-chevron"></i>
      </div>
    </div>

    <div id="filter-body" class="${isFiltersCollapsed ? 'd-none' : ''} mt-3">
      <!-- تبديل دمج القطاعات في مسؤوليها -->
      <div class="p-2 mb-3 bg-light border rounded-3 d-flex align-items-center justify-content-between">
        <div>
          <label class="form-check-label small fw-bold text-dark d-block" for="f-merge">
            <i class="bi bi-diagram-3-fill text-primary me-1"></i> دمج القطاعات في مسؤوليها
          </label>
          <span class="text-secondary small" style="font-size: 0.78rem;">
            تنسب تكليفات كل قطاع لمسؤوله، وتظهر الرسوم للأفراد فقط
          </span>
        </div>
        <div class="form-check form-switch m-0">
          <input class="form-check-input" type="checkbox" id="f-merge">
        </div>
      </div>

      <!-- نوع المكلّف واسم المكلّف -->
      <div class="row g-2 mb-2">
        <div class="col-12 col-sm-5" id="f-kind-col">
          <label class="form-label fw-semibold small mb-1" for="f-kind">نوع المكلَّف</label>
          <select class="form-select" id="f-kind">
            <option value="">الكل (أفراد وقطاعات)</option>
            <option value="فرد">أفراد فقط</option>
            <option value="قطاع">قطاعات فقط</option>
          </select>
        </div>
        <div class="col-12 col-sm-7" id="f-who-col">
          <label class="form-label fw-semibold small mb-1" for="f-who">المكلَّف</label>
          <select class="form-select" id="f-who">
            <option value="">كل المكلَّفين</option>
          </select>
        </div>
      </div>

      <!-- الاجتماع -->
      <div class="mb-2">
        <label class="form-label fw-semibold small mb-1" for="f-meeting">الاجتماع</label>
        <select class="form-select" id="f-meeting">
          <option value="">كل الاجتماعات</option>
          ${meetings.map((m) => `<option value="${esc(m.id)}">${esc(m.title)}${m.date ? ` (${fmtDate(m.date)})` : ''}</option>`).join('')}
        </select>
      </div>

      <!-- حالات التكليف (اختيار متعدد) -->
      <div class="mb-3">
        <label class="form-label fw-semibold small mb-1">حالات التكليف (متعدد)</label>
        <div class="d-flex flex-wrap gap-2" id="bucket-toggles"></div>
      </div>

      <!-- مدى التاريخ وتطبيقه -->
      <div class="p-2 border rounded-3 bg-light mb-2">
        <div class="row g-2 mb-2">
          <div class="col-12 col-sm-6">
            <label class="form-label small mb-1 fw-semibold" for="f-date-by">التاريخ المعتمد</label>
            <select class="form-select" id="f-date-by">
              <option value="deadline">موعد التسليم</option>
              <option value="meeting">تاريخ الاجتماع</option>
              <option value="created">تاريخ الإنشاء</option>
            </select>
          </div>
          <div class="col-12 col-sm-6">
            <label class="form-label small mb-1 fw-semibold" for="f-period">فترة سريعة</label>
            <select class="form-select" id="f-period">
              ${PERIODS.map((p) => `<option value="${p.key}">${esc(p.label)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="row g-2">
          <div class="col-6">
            <label class="form-label small mb-1" for="f-from">من تاريخ</label>
            <input type="date" class="form-control" id="f-from">
          </div>
          <div class="col-6">
            <label class="form-label small mb-1" for="f-to">إلى تاريخ</label>
            <input type="date" class="form-control" id="f-to">
          </div>
        </div>
      </div>

      <!-- مفاتيح التبديل (المتأخر فقط / له موعد) -->
      <div class="row g-2 mb-2">
        <div class="col-6">
          <div class="form-check form-switch pt-1">
            <input class="form-check-input" type="checkbox" id="f-late-only">
            <label class="form-check-label small fw-semibold" for="f-late-only">المتأخر فقط</label>
          </div>
        </div>
        <div class="col-6">
          <div class="form-check form-switch pt-1">
            <input class="form-check-input" type="checkbox" id="f-has-deadline">
            <label class="form-check-label small fw-semibold" for="f-has-deadline">له موعد تسليم</label>
          </div>
        </div>
      </div>

      <!-- الترتيب والحد الأعلى للنتائج -->
      <div class="row g-2 mb-3">
        <div class="col-12 col-sm-7">
          <label class="form-label small mb-1 fw-semibold" for="f-sort">ترتيب الرسوم حسب</label>
          <select class="form-select" id="f-sort">
            <option value="total">الأعلى إجمالي تكليفات</option>
            <option value="done">الأعلى إنجازاً (منفذ)</option>
            <option value="late">الأكثر تأخيراً</option>
            <option value="rate">الأعلى نسبة إنجاز %</option>
          </select>
        </div>
        <div class="col-12 col-sm-5">
          <label class="form-label small mb-1 fw-semibold" for="f-limit">حد العرض (Top-N)</label>
          <select class="form-select" id="f-limit">
            <option value="all">كل المكلَّفين (الكل)</option>
            <option value="5">أعلى 5 فقط</option>
            <option value="10">أعلى 10 فقط</option>
            <option value="20">أعلى 20 فقط</option>
          </select>
        </div>
      </div>

      <!-- شريط الإجراءات والمسح -->
      <div class="d-flex justify-content-between align-items-center pt-2 border-top">
        <span class="text-secondary small" id="filter-summary-count"></span>
        <button type="button" class="btn btn-outline-danger btn-sm px-3" id="btn-clear-filters">
          <i class="bi bi-x-circle me-1"></i> مسح الفلاتر
        </button>
      </div>
    </div>
  `;

  /* طي وفتح لوحة الفلاتر */
  const filterHeader = $('#filter-header', filtersCard);
  const filterBody = $('#filter-body', filtersCard);
  const filterChevron = $('#filter-chevron', filtersCard);
  const filterToggleLabel = $('#filter-toggle-label', filtersCard);

  function toggleFilterCollapse() {
    isFiltersCollapsed = !isFiltersCollapsed;
    filterBody.classList.toggle('d-none', isFiltersCollapsed);
    filterChevron.className = `bi ${isFiltersCollapsed ? 'bi-chevron-down' : 'bi-chevron-up'}`;
    filterToggleLabel.textContent = isFiltersCollapsed ? 'عرض الفلاتر' : 'إخفاء';
    try {
      localStorage.setItem(COLLAPSE_KEY, isFiltersCollapsed ? '1' : '0');
    } catch {}
  }
  filterHeader.addEventListener('click', toggleFilterCollapse);
  filterHeader.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleFilterCollapse();
    }
  });

  /* ─────────── مزامنة عناصر الإدخال ─────────── */

  const mergeSwitch = $('#f-merge', filtersCard);
  const whoSelect = $('#f-who', filtersCard);
  const kindSelect = $('#f-kind', filtersCard);
  const kindCol = $('#f-kind-col', filtersCard);
  const whoCol = $('#f-who-col', filtersCard);
  const meetingSelect = $('#f-meeting', filtersCard);
  const bucketTogglesBox = $('#bucket-toggles', filtersCard);
  const dateBySelect = $('#f-date-by', filtersCard);
  const periodSelect = $('#f-period', filtersCard);
  const fromInput = $('#f-from', filtersCard);
  const toInput = $('#f-to', filtersCard);
  const lateOnlySwitch = $('#f-late-only', filtersCard);
  const hasDeadlineSwitch = $('#f-has-deadline', filtersCard);
  const sortSelect = $('#f-sort', filtersCard);
  const limitSelect = $('#f-limit', filtersCard);
  const activeCountBadge = $('#filter-active-count', filtersCard);
  const summaryCountText = $('#filter-summary-count', filtersCard);
  const clearBtn = $('#btn-clear-filters', filtersCard);

  function syncWhoOptions() {
    const cur = filters.who;
    let opts = '<option value="">كل المكلَّفين</option>';

    if (filters.merge) {
      // عند الدمج: القائمة تحتوي على الأفراد فقط (بما يشمل مسؤولي القطاعات)
      const mergedPeople = [...new Set(allAssignments.map((a) => ownerOf(a)))].sort(compareText);
      opts += mergedPeople.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
      kindSelect.disabled = true;
      kindSelect.value = '';
      kindCol.classList.add('opacity-50');
      kindCol.title = 'القطاعات مدمجة في مسؤوليها (أفراد)';
      whoCol.className = 'col-12 col-sm-12';
      kindCol.className = 'col-12 col-sm-12 d-none';
    } else {
      kindSelect.disabled = false;
      kindCol.classList.remove('opacity-50');
      kindCol.title = '';
      whoCol.className = 'col-12 col-sm-7';
      kindCol.className = 'col-12 col-sm-5';

      if (filters.kind === 'فرد') {
        opts += rawPeopleNames.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
      } else if (filters.kind === 'قطاع') {
        opts += rawSectorNames.map((s) => {
          const l = leaderByName.get(s);
          const lbl = sectorLabel(s, l);
          return `<option value="${esc(lbl)}">${esc(lbl)}</option>`;
        }).join('');
      } else {
        if (rawPeopleNames.length) {
          opts += `<optgroup label="الأفراد">${rawPeopleNames.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</optgroup>`;
        }
        if (rawSectorNames.length) {
          opts += `<optgroup label="القطاعات">${rawSectorNames.map((s) => {
            const l = leaderByName.get(s);
            const lbl = sectorLabel(s, l);
            return `<option value="${esc(lbl)}">${esc(lbl)}</option>`;
          }).join('')}</optgroup>`;
        }
      }
    }

    whoSelect.innerHTML = opts;
    whoSelect.value = cur;
    if (whoSelect.value !== cur) {
      filters.who = '';
      whoSelect.value = '';
    }
  }

  function renderBucketToggles() {
    bucketTogglesBox.replaceChildren();
    for (const b of BUCKET_DEFS) {
      const active = filters.buckets.includes(b.key);
      const btn = el('button', 'btn btn-sm d-inline-flex align-items-center gap-1');
      btn.type = 'button';
      if (active) {
        btn.style.backgroundColor = b.activeBg;
        btn.style.color = '#ffffff';
        btn.style.borderColor = b.activeBg;
        btn.innerHTML = `<i class="bi bi-check2"></i> <span>${esc(b.label)}</span>`;
      } else {
        btn.className += ' btn-light border text-secondary';
        btn.innerHTML = `<i class="bi bi-circle"></i> <span>${esc(b.label)}</span>`;
      }
      btn.addEventListener('click', () => {
        if (filters.buckets.includes(b.key)) {
          if (filters.buckets.length <= 1) {
            toast('لازم تفضل حالة واحدة على الأقل مختارة', { type: 'warn' });
            return;
          }
          filters.buckets = filters.buckets.filter((k) => k !== b.key);
        } else {
          filters.buckets.push(b.key);
        }
        saveStoredFilters(filters);
        renderBucketToggles();
        renderAll();
      });
      bucketTogglesBox.append(btn);
    }
  }

  function applyInputsToState() {
    mergeSwitch.checked = filters.merge;
    kindSelect.value = filters.kind;
    syncWhoOptions();
    whoSelect.value = filters.who;
    meetingSelect.value = filters.meeting;
    dateBySelect.value = filters.dateBy;
    periodSelect.value = filters.period || 'all';
    fromInput.value = filters.from || '';
    toInput.value = filters.to || '';
    lateOnlySwitch.checked = filters.lateOnly;
    hasDeadlineSwitch.checked = filters.hasDeadline;
    sortSelect.value = filters.sort;
    limitSelect.value = filters.limit;
    renderBucketToggles();
  }

  /* مستمعو التغيير */
  mergeSwitch.addEventListener('change', (e) => {
    filters.merge = e.target.checked;
    saveStoredFilters(filters);
    syncWhoOptions();
    // مسح التصفية المتقاطعة لتجنب أسماء قديمة
    clearCrossFilters();
  });

  kindSelect.addEventListener('change', (e) => {
    filters.kind = e.target.value;
    syncWhoOptions();
    saveStoredFilters(filters);
    renderAll();
  });

  whoSelect.addEventListener('change', (e) => {
    filters.who = e.target.value;
    saveStoredFilters(filters);
    renderAll();
  });

  meetingSelect.addEventListener('change', (e) => {
    filters.meeting = e.target.value;
    saveStoredFilters(filters);
    renderAll();
  });

  dateBySelect.addEventListener('change', (e) => {
    filters.dateBy = e.target.value;
    saveStoredFilters(filters);
    renderAll();
  });

  periodSelect.addEventListener('change', (e) => {
    const key = e.target.value;
    filters.period = key;
    if (key === 'month' || key === 'd30' || key === 'd90') {
      const r = rangeOf(key);
      filters.from = r.from;
      filters.to = r.to;
      fromInput.value = r.from;
      toInput.value = r.to;
    } else if (key === 'all') {
      filters.from = '';
      filters.to = '';
      fromInput.value = '';
      toInput.value = '';
    }
    saveStoredFilters(filters);
    renderAll();
  });

  fromInput.addEventListener('change', (e) => {
    filters.from = e.target.value;
    filters.period = 'custom';
    periodSelect.value = 'custom';
    saveStoredFilters(filters);
    renderAll();
  });

  toInput.addEventListener('change', (e) => {
    filters.to = e.target.value;
    filters.period = 'custom';
    periodSelect.value = 'custom';
    saveStoredFilters(filters);
    renderAll();
  });

  lateOnlySwitch.addEventListener('change', (e) => {
    filters.lateOnly = e.target.checked;
    saveStoredFilters(filters);
    renderAll();
  });

  hasDeadlineSwitch.addEventListener('change', (e) => {
    filters.hasDeadline = e.target.checked;
    saveStoredFilters(filters);
    renderAll();
  });

  sortSelect.addEventListener('change', (e) => {
    filters.sort = e.target.value;
    saveStoredFilters(filters);
    renderAll();
  });

  limitSelect.addEventListener('change', (e) => {
    filters.limit = e.target.value;
    saveStoredFilters(filters);
    renderAll();
  });

  function resetFilters() {
    Object.assign(filters, DEFAULT_FILTERS, { buckets: [...DEFAULT_FILTERS.buckets] });
    saveStoredFilters(filters);
    applyInputsToState();
    clearCrossFilters();
    toast('تم مسح جميع الفلاتر', { type: 'info' });
  }

  clearBtn.addEventListener('click', resetFilters);

  /* ─────────── التصفية المعتمدة على الفلاتر العادية ─────────── */

  function getPanelFilteredList() {
    return allAssignments.filter((a) => {
      // 1. نوع المكلَّف (في حال عدم الدمج فقط)
      if (!filters.merge) {
        const sec = isSector(a);
        if (filters.kind === 'فرد' && sec) return false;
        if (filters.kind === 'قطاع' && !sec) return false;
      }

      // 2. اسم المكلَّف
      const owner = ownerOf(a);
      if (filters.who && owner !== filters.who) return false;

      // 3. الاجتماع
      if (filters.meeting && (a.meeting_id || '') !== filters.meeting) return false;

      // 4. حالة التكليف
      const b = classify(a);
      if (!filters.buckets.includes(b)) return false;

      // 5. المتأخر فقط
      if (filters.lateOnly && !isOverdue(a)) return false;

      // 6. له موعد تسليم
      if (filters.hasDeadline && !a.deadline) return false;

      // 7. مدى التاريخ
      if (filters.from || filters.to) {
        let d = '';
        if (filters.dateBy === 'meeting') d = String(a.meeting_date || '').slice(0, 10);
        else if (filters.dateBy === 'created') d = String(a.created_at || '').slice(0, 10);
        else d = String(a.deadline || '').slice(0, 10);

        if (!d) return false;
        const [lo, hi] = filters.from && filters.to && filters.from > filters.to
          ? [filters.to, filters.from] : [filters.from, filters.to];
        if (lo && d < lo) return false;
        if (hi && d > hi) return false;
      }

      return true;
    });
  }

  /* ─────────── التجميع للأفراد ─────────── */

  function aggregateAssignees(list) {
    const map = new Map();
    for (const a of list) {
      const name = ownerOf(a);
      const sec = isSector(a) && !filters.merge;
      if (!map.has(name)) {
        map.set(name, {
          name,
          isSector: sec,
          done: 0,
          late: 0,
          pending: 0,
          claim: 0,
          total: 0,
          onTimeDone: 0,
          lateDone: 0,
        });
      }
      const entry = map.get(name);
      const b = classify(a);
      entry[b]++;
      entry.total++;

      if (a.status === ASTATUS.done) {
        const doneDay = String(a.done_at || '').slice(0, 10);
        if (!a.deadline || (doneDay && doneDay <= a.deadline)) {
          entry.onTimeDone++;
        } else {
          entry.lateDone++;
        }
      }
    }

    const rows = [...map.values()].map((e) => ({
      ...e,
      rate: e.total > 0 ? Math.round((e.done / e.total) * 100) : 0,
    }));

    rows.sort((x, y) => {
      if (filters.sort === 'done') return (y.done - x.done) || (y.total - x.total) || compareText(x.name, y.name);
      if (filters.sort === 'late') return (y.late - x.late) || (y.total - x.total) || compareText(x.name, y.name);
      if (filters.sort === 'rate') return (y.rate - x.rate) || (y.done - x.done) || (y.total - x.total) || compareText(x.name, y.name);
      return (y.total - x.total) || (y.done - x.done) || compareText(x.name, y.name);
    });

    return rows;
  }

  function applyLimit(rows) {
    if (filters.limit === '5') return rows.slice(0, 5);
    if (filters.limit === '10') return rows.slice(0, 10);
    if (filters.limit === '20') return rows.slice(0, 20);
    return rows;
  }

  /* ─────────── إنشاء كارت الرسم البياني ─────────── */

  function createChartCard(title, icon, minHeight = 260) {
    const card = el('div', 'card-soft mb-3');
    const head = el('div', 'd-flex justify-content-between align-items-center mb-2');
    head.innerHTML = `
      <div class="d-flex align-items-center gap-2">
        <i class="bi ${icon} text-primary fs-5"></i>
        <span class="fw-bold fs-6">${esc(title)}</span>
      </div>
      <button type="button" class="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" title="تنزيل كصورة PNG">
        <i class="bi bi-download"></i>
        <span class="small d-none d-sm-inline">تنزيل كصورة</span>
      </button>
    `;
    const btnDownload = $('button', head);

    const wrapper = el('div', 'position-relative w-100');
    wrapper.style.minHeight = minHeight + 'px';
    wrapper.style.maxHeight = '1400px';

    const canvas = el('canvas');
    wrapper.append(canvas);
    card.append(head, wrapper);

    return { card, canvas, wrapper, btnDownload, title };
  }

  function countActiveFilters() {
    let n = 0;
    if (filters.who) n++;
    if (filters.kind && !filters.merge) n++;
    if (filters.meeting) n++;
    if (filters.buckets.length < 4) n++;
    if (filters.from || filters.to) n++;
    if (filters.lateOnly) n++;
    if (filters.hasDeadline) n++;
    if (filters.sort !== 'total') n++;
    if (filters.limit !== 'all') n++;
    if (!filters.merge) n++; // الدمج افتراضي، لو اتلغى يتحسب
    return n;
  }

  /* ─────────── حالة جدول البيانات (Data Table State) ─────────── */

  const tableSort = { col: 'deadline', asc: true };
  let tablePageCount = 1;
  const TABLE_PAGE_SIZE = 25;

  /* ─────────── دالة الرسم والتحديث الشامل (Render All) ─────────── */

  function renderAll() {
    // 1. تنظيف أي مخططات سابقة
    for (const c of activeCharts) {
      try { c.destroy(); } catch {}
    }
    activeCharts.length = 0;

    // 2. تصفية البيانات
    const panelFiltered = getPanelFilteredList();

    // البيانات الفعالة بعد تطبيق التصفية المتقاطعة (Cross-Filters)
    const effectiveList = hasCrossFilter()
      ? panelFiltered.filter(matchesCrossFilter)
      : panelFiltered;

    const activeCount = countActiveFilters();
    if (activeCount > 0) {
      activeCountBadge.textContent = `${activeCount} نشط`;
      activeCountBadge.classList.remove('d-none');
    } else {
      activeCountBadge.classList.add('d-none');
    }

    summaryCountText.textContent = `معروض ${effectiveList.length} من أصل ${allAssignments.length} تكليف`;

    // 3. شريط الرقاقات النشطة للتصفية المتقاطعة (Cross-Filter Chips Bar)
    if (hasCrossFilter()) {
      crossFilterBar.classList.remove('d-none');
      const chips = [];
      if (crossFilters.who) {
        chips.push(`
          <span class="badge text-bg-primary d-inline-flex align-items-center gap-1 py-1 px-2">
            <span>المكلَّف: ${esc(crossFilters.who)}</span>
            <button type="button" class="btn-close btn-close-white" style="font-size:0.6rem" aria-label="إلغاء" data-clear="who"></button>
          </span>
        `);
      }
      if (crossFilters.bucket) {
        const bObj = BUCKET_DEFS.find((x) => x.key === crossFilters.bucket);
        chips.push(`
          <span class="badge text-white d-inline-flex align-items-center gap-1 py-1 px-2" style="background-color:${bObj?.color || '#6d28d9'}">
            <span>الحالة: ${esc(bObj?.label || crossFilters.bucket)}</span>
            <button type="button" class="btn-close btn-close-white" style="font-size:0.6rem" aria-label="إلغاء" data-clear="bucket"></button>
          </span>
        `);
      }
      if (crossFilters.month) {
        chips.push(`
          <span class="badge text-white d-inline-flex align-items-center gap-1 py-1 px-2" style="background-color:#6366f1">
            <span>الشهر: ${esc(formatMonth(crossFilters.month))}</span>
            <button type="button" class="btn-close btn-close-white" style="font-size:0.6rem" aria-label="إلغاء" data-clear="month"></button>
          </span>
        `);
      }

      crossFilterBar.innerHTML = `
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            <span class="small fw-semibold text-secondary"><i class="bi bi-funnel-fill text-primary"></i> تصفية متقاطعة نشطة:</span>
            ${chips.join('')}
          </div>
          <button type="button" class="btn btn-outline-danger btn-sm py-1 px-2" id="btn-clear-all-cross">
            <i class="bi bi-x-circle me-1"></i> إلغاء التحديد
          </button>
        </div>
      `;

      $('#btn-clear-all-cross', crossFilterBar)?.addEventListener('click', clearCrossFilters);
      for (const btn of crossFilterBar.querySelectorAll('[data-clear]')) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const target = btn.dataset.clear;
          if (target === 'who') crossFilters.who = null;
          if (target === 'bucket') crossFilters.bucket = null;
          if (target === 'month') crossFilters.month = null;
          renderAll();
        });
      }
    } else {
      crossFilterBar.classList.add('d-none');
      crossFilterBar.replaceChildren();
    }

    // 4. تحديث مؤشرات الأداء الرئيسية (KPIs) بناءً على النتائج الفعالة
    const counts = { done: 0, late: 0, pending: 0, claim: 0 };
    for (const a of effectiveList) counts[classify(a)]++;

    const totalEffective = effectiveList.length;
    const doneRate = totalEffective > 0 ? Math.round((counts.done / totalEffective) * 100) : 0;

    kpiRow.innerHTML = `
      <div class="col-6 col-md-3">
        <div class="card-soft text-center p-2 h-100 d-flex flex-column justify-content-center">
          <div class="text-secondary small mb-1"><i class="bi bi-list-task text-primary me-1"></i> إجمالي التكليفات</div>
          <div class="fs-4 fw-bold text-dark">${totalEffective}</div>
          <div class="text-secondary" style="font-size: 0.75rem;">تكليف نشط</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card-soft text-center p-2 h-100 d-flex flex-column justify-content-center">
          <div class="text-secondary small mb-1"><i class="bi bi-check-circle-fill text-success me-1"></i> نسبة الإنجاز</div>
          <div class="fs-4 fw-bold text-success">${doneRate}%</div>
          <div class="text-secondary" style="font-size: 0.75rem;">${counts.done} منفذ</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card-soft text-center p-2 h-100 d-flex flex-column justify-content-center">
          <div class="text-secondary small mb-1"><i class="bi bi-exclamation-octagon-fill text-danger me-1"></i> متأخر</div>
          <div class="fs-4 fw-bold text-danger">${counts.late}</div>
          <div class="text-secondary" style="font-size: 0.75rem;">تجاوز موعده</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card-soft text-center p-2 h-100 d-flex flex-column justify-content-center">
          <div class="text-secondary small mb-1"><i class="bi bi-hourglass-split me-1" style="color: #8b5cf6;"></i> مستني اعتماد</div>
          <div class="fs-4 fw-bold" style="color: #8b5cf6;">${counts.claim}</div>
          <div class="text-secondary" style="font-size: 0.75rem;">بانتظار الموافقة</div>
        </div>
      </div>
    `;

    chartsSection.replaceChildren();

    // في حال عدم وجود نتائج
    if (totalEffective === 0) {
      emptyBanner.classList.remove('d-none');
      emptyBanner.innerHTML = `
        <i class="bi bi-funnel text-secondary fs-1 d-block mb-2"></i>
        <div class="fw-bold fs-6 mb-1">لا توجد تكليفات مطابقة للتصفية الحالية</div>
        <p class="text-secondary small mb-3">جرّب تخفيف الفلاتر أو إلغاء التحديد المتقاطع لعرض النتائج.</p>
        <div class="d-flex justify-content-center gap-2">
          ${hasCrossFilter() ? `
            <button type="button" class="btn btn-outline-secondary btn-sm px-3" id="empty-clear-cross-btn">
              <i class="bi bi-x-circle me-1"></i> إلغاء التحديد المتقاطع
            </button>
          ` : ''}
          <button type="button" class="btn btn-outline-primary btn-sm px-3" id="empty-reset-btn">
            <i class="bi bi-arrow-counterclockwise me-1"></i> مسح كل الفلاتر
          </button>
        </div>
      `;
      $('#empty-reset-btn', emptyBanner)?.addEventListener('click', resetFilters);
      $('#empty-clear-cross-btn', emptyBanner)?.addEventListener('click', clearCrossFilters);
      renderTable(effectiveList);
      return;
    }

    emptyBanner.classList.add('d-none');

    /* ═══════════════════════════════════════════════════════════════════════
       رسم أ: شريط أفقي مكدس لكل فرد/قطاع (منفذ / متأخر / معلق / مستني اعتماد)
       ═══════════════════════════════════════════════════════════════════════ */
    {
      // إذا كان هذا المخطط هو مصدر التحديد المتقاطع، نعرض قائمة الفلاتر العادية مع التعتيم
      const listForA = (crossFilters.activeSource === 'chartA') ? panelFiltered : effectiveList;
      const assigneesA = aggregateAssignees(listForA);
      const topAssignees = applyLimit(assigneesA);

      const item = createChartCard('توزيع الحالات حسب المكلَّف', 'bi-bar-chart-steps');
      const rowHeight = 36;
      item.wrapper.style.height = Math.max(260, topAssignees.length * rowHeight + 70) + 'px';

      const isDimmed = (pName, bKey) => {
        if (!hasCrossFilter()) return false;
        if (crossFilters.who && pName !== crossFilters.who) return true;
        if (crossFilters.bucket && bKey !== crossFilters.bucket) return true;
        return false;
      };

      const chartA = new window.Chart(item.canvas, {
        type: 'bar',
        data: {
          labels: topAssignees.map((a) => a.name),
          datasets: BUCKET_DEFS.map((b) => ({
            label: b.label,
            data: topAssignees.map((a) => a[b.key]),
            backgroundColor: topAssignees.map((a) => (isDimmed(a.name, b.key) ? hexToRgba(b.color, 0.22) : b.color)),
            borderRadius: 3,
            datalabels: {
              display: (ctx) => {
                const val = ctx.dataset.data[ctx.dataIndex];
                if (val <= 0) return false;
                const p = topAssignees[ctx.dataIndex];
                return !isDimmed(p.name, b.key);
              },
              color: '#ffffff',
              font: { family: "'Cairo', sans-serif", weight: 'bold', size: 10 },
              formatter: (v) => v,
            },
          })),
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          onClick: (evt, elements) => {
            if (!elements || elements.length === 0) {
              if (crossFilters.who || crossFilters.bucket) clearCrossFilters();
              return;
            }
            const elem = elements[0];
            const pName = topAssignees[elem.index].name;
            const bKey = BUCKET_DEFS[elem.datasetIndex].key;

            if (crossFilters.who === pName && crossFilters.bucket === bKey) {
              crossFilters.who = null;
              crossFilters.bucket = null;
              crossFilters.activeSource = null;
            } else {
              crossFilters.who = pName;
              crossFilters.bucket = bKey;
              crossFilters.activeSource = 'chartA';
            }
            renderAll();
          },
          onHover: (evt, elements) => {
            evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
          },
          scales: {
            x: {
              stacked: true,
              ticks: { precision: 0, font: { family: 'Cairo' } },
              grid: { color: 'rgba(0, 0, 0, 0.05)' },
            },
            y: {
              stacked: true,
              ticks: { font: { family: 'Cairo' }, autoSkip: false },
              grid: { display: false },
            },
          },
          plugins: {
            legend: {
              position: 'top',
              labels: { boxWidth: 10, font: { family: 'Cairo' } },
            },
            tooltip: {
              callbacks: {
                afterTitle: (items) => {
                  const idx = items[0].dataIndex;
                  const e = topAssignees[idx];
                  return `الإجمالي: ${e.total} تكليف`;
                },
              },
            },
          },
        },
      });

      activeCharts.push(chartA);
      item.btnDownload.addEventListener('click', () => downloadChartImage(chartA, item.title));
      chartsSection.append(item.card);
    }

    /* ═══════════════════════════════════════════════════════════════════════
       رسم ب: الدونات — التوزيع الإجمالي لحالات التكليفات
       ═══════════════════════════════════════════════════════════════════════ */
    {
      const listForB = (crossFilters.activeSource === 'chartB') ? panelFiltered : effectiveList;
      const countsB = { done: 0, late: 0, pending: 0, claim: 0 };
      for (const a of listForB) countsB[classify(a)]++;

      const item = createChartCard('التوزيع العام لحالات التكليفات', 'bi-pie-chart-fill', 260);
      item.wrapper.style.height = '260px';

      const isSliceDimmed = (bKey) => {
        if (!hasCrossFilter() || !crossFilters.bucket) return false;
        return crossFilters.bucket !== bKey;
      };

      const chartB = new window.Chart(item.canvas, {
        type: 'doughnut',
        data: {
          labels: BUCKET_DEFS.map((b) => b.label),
          datasets: [{
            data: BUCKET_DEFS.map((b) => countsB[b.key]),
            backgroundColor: BUCKET_DEFS.map((b) => (isSliceDimmed(b.key) ? hexToRgba(b.color, 0.22) : b.color)),
            borderWidth: 2,
            borderColor: '#ffffff',
            datalabels: {
              display: (ctx) => {
                const val = ctx.dataset.data[ctx.dataIndex];
                if (val <= 0) return false;
                const bKey = BUCKET_DEFS[ctx.dataIndex].key;
                return !isSliceDimmed(bKey);
              },
              color: '#ffffff',
              font: { family: "'Cairo', sans-serif", weight: 'bold', size: 11 },
              formatter: (val, ctx) => {
                const total = ctx.chart.data.datasets[0].data.reduce((x, y) => x + y, 0);
                const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                return `${val} (${pct}%)`;
              },
            },
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '62%',
          onClick: (evt, elements) => {
            if (!elements || elements.length === 0) {
              if (crossFilters.bucket) clearCrossFilters();
              return;
            }
            const bKey = BUCKET_DEFS[elements[0].index].key;
            if (crossFilters.bucket === bKey) {
              crossFilters.bucket = null;
              crossFilters.activeSource = null;
            } else {
              crossFilters.bucket = bKey;
              crossFilters.activeSource = 'chartB';
            }
            renderAll();
          },
          onHover: (evt, elements) => {
            evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
          },
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 10, padding: 12, font: { family: 'Cairo' } },
            },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const val = ctx.parsed || 0;
                  const total = countsB.done + countsB.late + countsB.pending + countsB.claim;
                  const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                  return ` ${ctx.label}: ${val} (${pct}%)`;
                },
              },
            },
          },
        },
      });

      activeCharts.push(chartB);
      item.btnDownload.addEventListener('click', () => downloadChartImage(chartB, item.title));
      chartsSection.append(item.card);
    }

    /* ═══════════════════════════════════════════════════════════════════════
       رسم ج: نسبة الإنجاز % لكل مكلَّف (أفقي، مرتب)
       ═══════════════════════════════════════════════════════════════════════ */
    {
      const listForC = (crossFilters.activeSource === 'chartC') ? panelFiltered : effectiveList;
      const assigneesC = aggregateAssignees(listForC);
      const topAssignees = applyLimit(assigneesC);

      const item = createChartCard('نسبة الإنجاز لكل مكلَّف (%)', 'bi-percent');
      const rowHeight = 32;
      item.wrapper.style.height = Math.max(240, topAssignees.length * rowHeight + 60) + 'px';

      const isRateDimmed = (pName) => {
        if (!hasCrossFilter() || !crossFilters.who) return false;
        return crossFilters.who !== pName;
      };

      const chartC = new window.Chart(item.canvas, {
        type: 'bar',
        data: {
          labels: topAssignees.map((a) => a.name),
          datasets: [{
            label: 'نسبة الإنجاز %',
            data: topAssignees.map((a) => a.rate),
            backgroundColor: topAssignees.map((a) => (isRateDimmed(a.name) ? hexToRgba('#6d28d9', 0.22) : '#6d28d9')),
            hoverBackgroundColor: '#5b21b6',
            borderRadius: 5,
            datalabels: {
              display: (ctx) => {
                const a = topAssignees[ctx.dataIndex];
                return !isRateDimmed(a.name);
              },
              color: '#ffffff',
              font: { family: "'Cairo', sans-serif", weight: 'bold', size: 10 },
              formatter: (v) => `${v}%`,
              anchor: 'center',
              align: 'center',
            },
          }],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          onClick: (evt, elements) => {
            if (!elements || elements.length === 0) {
              if (crossFilters.who) clearCrossFilters();
              return;
            }
            const pName = topAssignees[elements[0].index].name;
            if (crossFilters.who === pName) {
              crossFilters.who = null;
              crossFilters.activeSource = null;
            } else {
              crossFilters.who = pName;
              crossFilters.activeSource = 'chartC';
            }
            renderAll();
          },
          onHover: (evt, elements) => {
            evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
          },
          scales: {
            x: {
              min: 0,
              max: 100,
              ticks: {
                callback: (v) => `${v}%`,
                font: { family: 'Cairo' },
              },
              grid: { color: 'rgba(0, 0, 0, 0.05)' },
            },
            y: {
              ticks: { font: { family: 'Cairo' }, autoSkip: false },
              grid: { display: false },
            },
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const idx = ctx.dataIndex;
                  const e = topAssignees[idx];
                  return ` نسبة الإنجاز: ${e.rate}% (${e.done} منفذ من أصل ${e.total})`;
                },
              },
            },
          },
        },
      });

      activeCharts.push(chartC);
      item.btnDownload.addEventListener('click', () => downloadChartImage(chartC, item.title));
      chartsSection.append(item.card);
    }

    /* ═══════════════════════════════════════════════════════════════════════
       رسم د: التطور الزمني حسب الشهور (created vs done vs overdue)
       ═══════════════════════════════════════════════════════════════════════ */
    {
      const listForD = (crossFilters.activeSource === 'chartD') ? panelFiltered : effectiveList;
      const monthMap = new Map();
      for (const a of listForD) {
        const mKey = getMonthKey(a);
        if (!monthMap.has(mKey)) {
          monthMap.set(mKey, { key: mKey, total: 0, done: 0, overdue: 0 });
        }
        const entry = monthMap.get(mKey);
        entry.total++;
        if (a.status === ASTATUS.done) entry.done++;
        if (isOverdue(a)) entry.overdue++;
      }

      const monthKeys = [...monthMap.keys()].filter((k) => k !== 'غير محدد').sort();
      if (monthMap.has('غير محدد')) monthKeys.push('غير محدد');

      const monthData = monthKeys.map((k) => monthMap.get(k));
      const monthLabels = monthKeys.map((k) => (k === 'غير محدد' ? 'بلا تاريخ' : formatMonth(k)));

      const item = createChartCard('التطور الزمني للتكليفات حسب الشهور', 'bi-calendar-range', 280);
      item.wrapper.style.height = '280px';

      const isMonthDimmed = (mKey) => {
        if (!hasCrossFilter() || !crossFilters.month) return false;
        return crossFilters.month !== mKey;
      };

      const chartD = new window.Chart(item.canvas, {
        type: 'bar',
        data: {
          labels: monthLabels,
          datasets: [
            {
              label: 'الإجمالي',
              data: monthData.map((d) => d.total),
              backgroundColor: monthKeys.map((k) => (isMonthDimmed(k) ? hexToRgba('#6366f1', 0.22) : '#6366f1')),
              borderRadius: 4,
              datalabels: {
                display: (ctx) => {
                  const v = ctx.dataset.data[ctx.dataIndex];
                  if (v <= 0) return false;
                  return !isMonthDimmed(monthKeys[ctx.dataIndex]);
                },
                color: '#ffffff',
                font: { family: "'Cairo', sans-serif", weight: 'bold', size: 9 },
                formatter: (v) => v,
              },
            },
            {
              label: 'منفذ',
              data: monthData.map((d) => d.done),
              backgroundColor: monthKeys.map((k) => (isMonthDimmed(k) ? hexToRgba('#10b981', 0.22) : '#10b981')),
              borderRadius: 4,
              datalabels: {
                display: (ctx) => {
                  const v = ctx.dataset.data[ctx.dataIndex];
                  if (v <= 0) return false;
                  return !isMonthDimmed(monthKeys[ctx.dataIndex]);
                },
                color: '#ffffff',
                font: { family: "'Cairo', sans-serif", weight: 'bold', size: 9 },
                formatter: (v) => v,
              },
            },
            {
              label: 'متأخر',
              data: monthData.map((d) => d.overdue),
              backgroundColor: monthKeys.map((k) => (isMonthDimmed(k) ? hexToRgba('#ef4444', 0.22) : '#ef4444')),
              borderRadius: 4,
              datalabels: {
                display: (ctx) => {
                  const v = ctx.dataset.data[ctx.dataIndex];
                  if (v <= 0) return false;
                  return !isMonthDimmed(monthKeys[ctx.dataIndex]);
                },
                color: '#ffffff',
                font: { family: "'Cairo', sans-serif", weight: 'bold', size: 9 },
                formatter: (v) => v,
              },
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          onClick: (evt, elements) => {
            if (!elements || elements.length === 0) {
              if (crossFilters.month) clearCrossFilters();
              return;
            }
            const elem = elements[0];
            const mKey = monthKeys[elem.index];
            const dsIdx = elem.datasetIndex;
            const bKey = dsIdx === 1 ? 'done' : (dsIdx === 2 ? 'late' : null);

            if (crossFilters.month === mKey && (!bKey || crossFilters.bucket === bKey)) {
              crossFilters.month = null;
              if (bKey) crossFilters.bucket = null;
              crossFilters.activeSource = null;
            } else {
              crossFilters.month = mKey;
              if (bKey) crossFilters.bucket = bKey;
              crossFilters.activeSource = 'chartD';
            }
            renderAll();
          },
          onHover: (evt, elements) => {
            evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
          },
          scales: {
            x: {
              ticks: { font: { family: 'Cairo' } },
              grid: { display: false },
            },
            y: {
              ticks: { precision: 0, font: { family: 'Cairo' } },
              grid: { color: 'rgba(0, 0, 0, 0.05)' },
            },
          },
          plugins: {
            legend: {
              position: 'top',
              labels: { boxWidth: 10, font: { family: 'Cairo' } },
            },
          },
        },
      });

      activeCharts.push(chartD);
      item.btnDownload.addEventListener('click', () => downloadChartImage(chartD, item.title));
      chartsSection.append(item.card);
    }

    /* ═══════════════════════════════════════════════════════════════════════
       رسم هـ: التنفيذ في الميعاد مقابل المتأخر لكل مكلَّف
       ═══════════════════════════════════════════════════════════════════════ */
    {
      const listForE = (crossFilters.activeSource === 'chartE') ? panelFiltered : effectiveList;
      const assigneesE = aggregateAssignees(listForE);
      const completedAssignees = applyLimit(
        assigneesE.filter((a) => (a.onTimeDone + a.lateDone) > 0)
      );

      const item = createChartCard('التنفيذ في الميعاد مقابل المتأخر', 'bi-clock-history');

      if (!completedAssignees.length) {
        item.wrapper.innerHTML = `
          <div class="text-secondary small text-center py-4">
            لا توجد تكليفات مكتملة ضمن التصفية الحالية لعرض معدل الالتزام.
          </div>
        `;
        item.btnDownload.disabled = true;
      } else {
        const rowHeight = 34;
        item.wrapper.style.height = Math.max(220, completedAssignees.length * rowHeight + 60) + 'px';

        const isEDimmed = (pName) => {
          if (!hasCrossFilter() || !crossFilters.who) return false;
          return crossFilters.who !== pName;
        };

        const chartE = new window.Chart(item.canvas, {
          type: 'bar',
          data: {
            labels: completedAssignees.map((a) => a.name),
            datasets: [
              {
                label: 'منفذ في الميعاد',
                data: completedAssignees.map((a) => a.onTimeDone),
                backgroundColor: completedAssignees.map((a) => (isEDimmed(a.name) ? hexToRgba('#10b981', 0.22) : '#10b981')),
                borderRadius: 3,
                datalabels: {
                  display: (ctx) => {
                    const v = ctx.dataset.data[ctx.dataIndex];
                    if (v <= 0) return false;
                    return !isEDimmed(completedAssignees[ctx.dataIndex].name);
                  },
                  color: '#ffffff',
                  font: { family: "'Cairo', sans-serif", weight: 'bold', size: 10 },
                  formatter: (v) => v,
                },
              },
              {
                label: 'منفذ متأخر',
                data: completedAssignees.map((a) => a.lateDone),
                backgroundColor: completedAssignees.map((a) => (isEDimmed(a.name) ? hexToRgba('#f59e0b', 0.22) : '#f59e0b')),
                borderRadius: 3,
                datalabels: {
                  display: (ctx) => {
                    const v = ctx.dataset.data[ctx.dataIndex];
                    if (v <= 0) return false;
                    return !isEDimmed(completedAssignees[ctx.dataIndex].name);
                  },
                  color: '#ffffff',
                  font: { family: "'Cairo', sans-serif", weight: 'bold', size: 10 },
                  formatter: (v) => v,
                },
              },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            onClick: (evt, elements) => {
              if (!elements || elements.length === 0) {
                if (crossFilters.who) clearCrossFilters();
                return;
              }
              const pName = completedAssignees[elements[0].index].name;
              if (crossFilters.who === pName) {
                crossFilters.who = null;
                crossFilters.activeSource = null;
              } else {
                crossFilters.who = pName;
                crossFilters.activeSource = 'chartE';
              }
              renderAll();
            },
            onHover: (evt, elements) => {
              evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
            },
            scales: {
              x: {
                stacked: true,
                ticks: { precision: 0, font: { family: 'Cairo' } },
                grid: { color: 'rgba(0, 0, 0, 0.05)' },
              },
              y: {
                stacked: true,
                ticks: { font: { family: 'Cairo' }, autoSkip: false },
                grid: { display: false },
              },
            },
            plugins: {
              legend: {
                position: 'top',
                labels: { boxWidth: 10, font: { family: 'Cairo' } },
              },
              tooltip: {
                callbacks: {
                  afterTitle: (items) => {
                    const idx = items[0].dataIndex;
                    const e = completedAssignees[idx];
                    const doneSum = e.onTimeDone + e.lateDone;
                    const onTimePct = doneSum > 0 ? Math.round((e.onTimeDone / doneSum) * 100) : 0;
                    return `إجمالي المنفذ: ${doneSum} (نسبة الالتزام بالميعاد: ${onTimePct}%)`;
                  },
                },
              },
            },
          },
        });

        activeCharts.push(chartE);
        item.btnDownload.addEventListener('click', () => downloadChartImage(chartE, item.title));
      }

      chartsSection.append(item.card);
    }

    // 5. تحديث جدول البيانات تحت المخططات
    renderTable(effectiveList);
  }

  /* ═══════════════════════════════════════════════════════════════════════════
     جدول البيانات المفصلة (Data Table)
     ═══════════════════════════════════════════════════════════════════════════ */

  function exportToCsv(rows) {
    try {
      const headers = ['التكليف', 'المكلَّف', 'القطاع الأصلي', 'الاجتماع', 'تاريخ الاجتماع', 'موعد التسليم', 'الحالة', 'تاريخ التنفيذ'];
      const lines = [headers.map((h) => `"${h}"`).join(',')];

      for (const a of rows) {
        const owner = ownerOf(a);
        const secId = String(a.sector_id || '');
        const rawName = a.assignee_name || sectorNameById.get(secId) || '';
        const secLeader = a.sector_leader_name || (secId && leaderById.get(secId)) || (rawName && leaderByName.get(rawName));
        const origSector = isSector(a) ? sectorLabel(rawName, secLeader) : '';
        const b = classify(a);
        const stLabel = b === 'claim' ? 'مستني اعتماد' : (b === 'late' ? 'متأخر' : (a.status || ''));

        const r = [
          a.text || '',
          owner,
          origSector,
          a.meeting_title || '',
          a.meeting_date || '',
          a.deadline || '',
          stLabel,
          a.done_at ? String(a.done_at).slice(0, 10) : '',
        ];
        lines.push(r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','));
      }

      const csvContent = '\uFEFF' + lines.join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `assignments_analytics_${todayYmd()}.csv`;
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }, 200);
      toast('تم تصدير ملف CSV بنجاح', { type: 'success' });
    } catch (err) {
      console.error('CSV export error:', err);
      toast('حدث خطأ أثناء تصدير CSV', { type: 'error' });
    }
  }

  function renderTable(rows) {
    tableSection.replaceChildren();

    if (!rows.length) return;

    // ترتيب الصفوف
    const sorted = [...rows].sort((x, y) => {
      let cmp = 0;
      if (tableSort.col === 'text') {
        cmp = compareText(x.text || '', y.text || '');
      } else if (tableSort.col === 'who') {
        cmp = compareText(ownerOf(x), ownerOf(y));
      } else if (tableSort.col === 'meeting') {
        cmp = compareText(x.meeting_title || '', y.meeting_title || '');
      } else if (tableSort.col === 'deadline') {
        cmp = (x.deadline || '9999').localeCompare(y.deadline || '9999');
      } else if (tableSort.col === 'status') {
        cmp = compareText(classify(x), classify(y));
      } else if (tableSort.col === 'done_at') {
        cmp = (x.done_at || '').localeCompare(y.done_at || '');
      }
      return tableSort.asc ? cmp : -cmp;
    });

    const displayedCount = Math.min(sorted.length, tablePageCount * TABLE_PAGE_SIZE);
    const paged = sorted.slice(0, displayedCount);

    const card = el('div', 'card-soft');

    // رأس البطاقة
    const headerRow = el('div', 'd-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 pb-2 border-bottom');
    headerRow.innerHTML = `
      <div class="d-flex align-items-center gap-2">
        <i class="bi bi-table text-primary fs-5"></i>
        <h3 class="fs-6 fw-bold mb-0">جدول التكليفات المفصلة</h3>
        <span class="badge text-bg-light border text-secondary">${sorted.length} تكليف</span>
      </div>
      <div class="d-flex align-items-center gap-2">
        <button type="button" class="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1" id="btn-export-csv" title="تصدير كملف CSV">
          <i class="bi bi-filetype-csv"></i>
          <span>تصدير CSV</span>
        </button>
      </div>
    `;
    $('#btn-export-csv', headerRow).addEventListener('click', () => exportToCsv(sorted));
    card.append(headerRow);

    // 1. عرض بطاقات الموبايل (< 768px)
    const mobileCards = el('div', 'd-md-none');
    for (const a of paged) {
      const owner = ownerOf(a);
      const isSec = isSector(a);
      const b = classify(a);
      const due = dueInfo(a);

      let badgeHtml = '';
      if (b === 'claim') {
        badgeHtml = '<span class="badge text-white" style="background-color:#8b5cf6">مستني اعتماد</span>';
      } else if (b === 'done') {
        badgeHtml = '<span class="badge text-bg-success">منفذ</span>';
      } else if (b === 'late') {
        badgeHtml = '<span class="badge text-bg-danger">متأخر</span>';
      } else {
        badgeHtml = '<span class="badge text-bg-primary">معلق</span>';
      }

      let sectorTag = '';
      if (isSec) {
        const secId = String(a.sector_id || '');
        const rawName = a.assignee_name || sectorNameById.get(secId) || '';
        const secLeader = a.sector_leader_name || (secId && leaderById.get(secId)) || (rawName && leaderByName.get(rawName));
        const secLabel = sectorLabel(rawName, secLeader);
        sectorTag = filters.merge
          ? `<span class="badge text-bg-light border small text-secondary">${esc(secLabel)}</span>`
          : '<span class="badge text-bg-info text-white small">قطاع</span>';
      }

      const itemCard = el('div', 'card-soft border mb-2 p-2 bg-light');
      itemCard.innerHTML = `
        <div class="fw-bold mb-1 fs-6">${esc(a.text || 'بدون نص')}</div>
        <div class="d-flex justify-content-between align-items-center mb-1">
          <div class="small text-dark">
            <i class="bi bi-person me-1 text-secondary"></i>
            <span class="fw-semibold">${esc(owner)}</span>
            ${sectorTag}
          </div>
          <div>${badgeHtml}</div>
        </div>
        <div class="d-flex justify-content-between align-items-center text-secondary small pt-1 border-top">
          <span class="text-truncate" style="max-width: 55%;"><i class="bi bi-calendar3 me-1"></i>${esc(a.meeting_title || 'بدون اجتماع')}</span>
          <span class="${due.cls}"><i class="bi bi-clock me-1"></i>${a.deadline ? fmtDate(a.deadline) : 'بلا موعد'}</span>
        </div>
        ${a.done_at ? `<div class="text-success small mt-1" style="font-size:0.75rem;"><i class="bi bi-check2-circle me-1"></i>نُفذ: ${fmtDate(a.done_at)}</div>` : ''}
      `;
      mobileCards.append(itemCard);
    }
    card.append(mobileCards);

    // 2. عرض الجدول الحقيقي لشاشات الديسكتوب والتابلت (>= 768px)
    const desktopView = el('div', 'd-none d-md-block table-responsive');
    const table = el('table', 'table table-hover align-middle mb-0');

    const sortIcon = (col) => {
      if (tableSort.col !== col) return '<i class="bi bi-arrow-down-up opacity-25 ms-1"></i>';
      return tableSort.asc
        ? '<i class="bi bi-sort-up text-primary ms-1"></i>'
        : '<i class="bi bi-sort-down text-primary ms-1"></i>';
    };

    const thead = el('thead', 'table-light small');
    thead.innerHTML = `
      <tr>
        <th style="cursor:pointer;" data-col="text">التكليف ${sortIcon('text')}</th>
        <th style="cursor:pointer;" data-col="who">المكلَّف ${sortIcon('who')}</th>
        <th style="cursor:pointer;" data-col="meeting">الاجتماع ${sortIcon('meeting')}</th>
        <th style="cursor:pointer;" data-col="deadline">الموعد ${sortIcon('deadline')}</th>
        <th style="cursor:pointer;" data-col="status">الحالة ${sortIcon('status')}</th>
        <th style="cursor:pointer;" data-col="done_at">تاريخ التنفيذ ${sortIcon('done_at')}</th>
      </tr>
    `;

    for (const th of thead.querySelectorAll('[data-col]')) {
      th.addEventListener('click', () => {
        const col = th.dataset.col;
        if (tableSort.col === col) {
          tableSort.asc = !tableSort.asc;
        } else {
          tableSort.col = col;
          tableSort.asc = true;
        }
        renderTable(rows);
      });
    }

    const tbody = el('tbody', 'small');
    for (const a of paged) {
      const owner = ownerOf(a);
      const isSec = isSector(a);
      const b = classify(a);
      const due = dueInfo(a);

      let badgeHtml = '';
      if (b === 'claim') {
        badgeHtml = '<span class="badge text-white" style="background-color:#8b5cf6">مستني اعتماد</span>';
      } else if (b === 'done') {
        badgeHtml = '<span class="badge text-bg-success">منفذ</span>';
      } else if (b === 'late') {
        badgeHtml = '<span class="badge text-bg-danger">متأخر</span>';
      } else {
        badgeHtml = '<span class="badge text-bg-primary">معلق</span>';
      }

      let sectorTag = '';
      if (isSec) {
        const secId = String(a.sector_id || '');
        const rawName = a.assignee_name || sectorNameById.get(secId) || '';
        const secLeader = a.sector_leader_name || (secId && leaderById.get(secId)) || (rawName && leaderByName.get(rawName));
        const secLabel = sectorLabel(rawName, secLeader);
        sectorTag = filters.merge
          ? `<span class="badge text-bg-light border text-secondary ms-1">${esc(secLabel)}</span>`
          : '<span class="badge text-bg-info text-white ms-1">قطاع</span>';
      }

      const tr = el('tr');
      tr.innerHTML = `
        <td class="fw-semibold">${esc(a.text || '—')}</td>
        <td>${esc(owner)} ${sectorTag}</td>
        <td>
          <div>${esc(a.meeting_title || '—')}</div>
          ${a.meeting_date ? `<div class="text-secondary small" style="font-size:0.75rem;">${fmtDate(a.meeting_date)}</div>` : ''}
        </td>
        <td>
          <div>${a.deadline ? fmtDate(a.deadline) : '—'}</div>
          ${a.deadline ? `<div class="small ${due.cls}" style="font-size:0.75rem;">${esc(due.text)}</div>` : ''}
        </td>
        <td>${badgeHtml}</td>
        <td>${a.done_at ? fmtDate(a.done_at) : '<span class="text-secondary">—</span>'}</td>
      `;
      tbody.append(tr);
    }

    table.append(thead, tbody);
    desktopView.append(table);
    card.append(desktopView);

    // تذييل الصفحة وزر عرض المزيد
    const footer = el('div', 'd-flex justify-content-between align-items-center mt-3 pt-2 border-top');
    footer.innerHTML = `
      <span class="text-secondary small">معروض ${displayedCount} من أصل ${sorted.length} تكليف</span>
    `;

    if (displayedCount < sorted.length) {
      const remaining = sorted.length - displayedCount;
      const loadMoreBtn = el('button', 'btn btn-outline-primary btn-sm px-3', `عرض المزيد (${remaining} متبقي)`);
      loadMoreBtn.type = 'button';
      loadMoreBtn.addEventListener('click', () => {
        tablePageCount++;
        renderTable(rows);
      });
      footer.append(loadMoreBtn);
    }

    card.append(footer);
    tableSection.append(card);
  }

  // تهيئة المدخلات وتطبيق الحالة
  applyInputsToState();
  renderAll();

  container.replaceChildren(page);

  // دالة تنظيف المخططات عند مغادرة الشاشة
  return () => {
    for (const c of activeCharts) {
      try { c.destroy(); } catch {}
    }
    activeCharts.length = 0;
  };
}
