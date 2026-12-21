import { $, el } from './ui.js';
import { renderChat } from './views/assistant.js';
import { can } from './store.js';
import { currentPath, go } from './router.js';

let widgetEl = null;
let isOpen = false;

function initWidget() {
  if (widgetEl) return;
  widgetEl = el('div', 'ai-widget d-none');
  
  const header = el('div', 'ai-widget-header');
  const title = el('span', 'ai-widget-title', 'المساعد الذكي');
  
  const actions = el('div', 'ai-widget-actions');
  const expandBtn = el('button', 'btn btn-sm text-secondary', '<i class="bi bi-arrows-angle-expand"></i>');
  expandBtn.title = 'فتح كامل';
  expandBtn.type = 'button';
  expandBtn.onclick = () => {
    closeWidget();
    go('/more/assistant');
  };
  
  const minBtn = el('button', 'btn btn-sm text-secondary', '<i class="bi bi-dash-lg"></i>');
  minBtn.setAttribute('aria-label', 'تصغير');
  minBtn.type = 'button';
  minBtn.onclick = closeWidget;
  
  actions.append(expandBtn, minBtn);
  header.append(title, actions);
  
  const body = el('div', 'ai-widget-body');
  
  widgetEl.append(header, body);
  document.body.append(widgetEl);
}

export function isWidgetOpen() {
  return isOpen;
}

export function openWidget() {
  if (!can('p_manage_users')) return;
  if (currentPath() === '/more/assistant' || currentPath() === '/auth') return;
  
  initWidget();
  isOpen = true;
  widgetEl.classList.remove('d-none');
  
  const body = $('.ai-widget-body', widgetEl);
  renderChat(body);
  
  const fabIcon = $('#ai-fab i');
  if (fabIcon) fabIcon.className = 'bi bi-chevron-down';
}

export function closeWidget() {
  if (!widgetEl) return;
  isOpen = false;
  widgetEl.classList.add('d-none');
  
  const fabIcon = $('#ai-fab i');
  if (fabIcon) fabIcon.className = 'bi bi-stars';
}

export function toggleWidget() {
  if (isOpen) closeWidget();
  else openWidget();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isOpen) {
    closeWidget();
  }
});
