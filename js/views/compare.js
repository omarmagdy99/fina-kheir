import { el, esc, toastError } from '../ui.js';
import { setTitle, setBack } from '../shell.js';
import { go } from '../router.js';
import { meetingView } from './meeting.js';

export async function compareView(container, params) {
  setTitle('مقارنة اجتماعين');
  setBack(() => go(`/meetings/${params.id}`));
  
  const layout = el('div', 'compare-layout');
  
  const pane1 = el('div', 'compare-pane');
  const pane2 = el('div', 'compare-pane');
  
  layout.append(pane1, pane2);
  container.replaceChildren(layout);
  
  async function renderPane(pane, meetingId, isSecond) {
    const header = el('div', 'compare-header');
    
    const title = el('div', 'compare-title');
    title.textContent = 'جاري التحميل...';
    
    const actions = el('div', 'compare-actions');
    const toggle = el('button', 'btn btn-sm btn-light border px-2');
    toggle.innerHTML = '<i class="bi bi-arrows-angle-expand"></i>';
    toggle.setAttribute('aria-label', 'تكبير');
    toggle.addEventListener('click', () => {
      const isExpanded = pane.classList.contains('expanded');
      const other = isSecond ? pane1 : pane2;
      
      if (isExpanded) {
        pane.classList.remove('expanded');
        other.classList.remove('collapsed');
        toggle.innerHTML = '<i class="bi bi-arrows-angle-expand"></i>';
        toggle.setAttribute('aria-label', 'تكبير');
      } else {
        pane.classList.add('expanded');
        other.classList.add('collapsed');
        toggle.innerHTML = '<i class="bi bi-arrows-angle-contract"></i>';
        toggle.setAttribute('aria-label', 'تصغير');
      }
    });
    actions.append(toggle);
    
    if (isSecond) {
      const close = el('button', 'btn btn-sm btn-light border px-2 ms-1 text-danger');
      close.innerHTML = '<i class="bi bi-x-lg"></i>';
      close.setAttribute('aria-label', 'إغلاق المقارنة');
      close.addEventListener('click', () => go(`/meetings/${params.id}`));
      actions.append(close);
    }
    
    header.append(title, actions);
    
    const content = el('div', 'compare-content');
    content.innerHTML = '<div class="loading"><div class="spinner-border text-primary"></div><div class="loading-text">جاري التحميل...</div></div>';
    
    pane.append(header, content);
    
    try {
      await meetingView(content, { id: meetingId }, {
        embedded: true,
        onTitle: (t) => { title.textContent = t || 'المحضر'; }
      });
    } catch (err) {
      toastError(err);
      content.innerHTML = `<div class="p-4 text-center text-danger"><i class="bi bi-exclamation-triangle fs-1 d-block mb-2"></i>خطأ في التحميل: ${esc(err.message || 'حاول تاني')}</div>`;
      title.textContent = 'خطأ';
    }
  }

  // Load both panes in parallel without crashing if one fails
  await Promise.allSettled([
    renderPane(pane1, params.id, false),
    renderPane(pane2, params.otherId, true)
  ]);
}
