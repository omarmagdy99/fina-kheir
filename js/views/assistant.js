import { el, $, $$, esc, setBusy, toast, toastError, emptyState, copyText } from '../ui.js';
import { api, ApiError } from '../api.js';
import { renderMarkdown } from '../md.js';
import { setTitle } from '../shell.js';
import { can } from '../store.js';
import { go } from '../router.js';

let chatHistory = [];
try {
  const stored = sessionStorage.getItem('ai_chat_history');
  if (stored) chatHistory = JSON.parse(stored);
} catch (e) {}

function saveHistory() {
  try {
    sessionStorage.setItem('ai_chat_history', JSON.stringify(chatHistory));
  } catch (e) {}
}

function clearHistory() {
  chatHistory = [];
  saveHistory();
}

let activeTab = 'chat'; // 'chat' or 'rewrite'
let seq = 0; // For ignoring stale responses

export function assistantView(container) {
  setTitle('المساعد الذكي');
  
  if (!can('p_manage_users')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'المساعد الذكي للإدارة بس.'
    }));
    return;
  }
  
  const page = el('div');
  
  const qmark = location.hash.indexOf('?');
  let fromPath = null;
  if (qmark !== -1) {
    const qs = new URLSearchParams(location.hash.slice(qmark + 1));
    const from = qs.get('from');
    if (from && from.startsWith('/')) {
      fromPath = from;
    }
  }

  if (fromPath) {
    /* ⚠️ `el` بتاخد HTML كنص في الوسيط التالت — مش عنصر */
    const backRow = el('button', 'row-tap mb-3', `
      <i class="bi bi-arrow-right row-icon"></i>
      <span class="row-main"><span class="row-title">رجوع</span></span>
    `);
    backRow.type = 'button';
    backRow.addEventListener('click', () => go(fromPath));
    page.append(backRow);
  }

  // Tabs
  const tabs = el('ul', 'nav nav-pills nav-justified mb-3');
  const chatTab = el('li', 'nav-item');
  const chatLink = el('button', `nav-link ${activeTab === 'chat' ? 'active' : ''}`, 'محادثة');
  chatLink.type = 'button';
  chatTab.append(chatLink);
  
  const rewriteTab = el('li', 'nav-item');
  const rewriteLink = el('button', `nav-link ${activeTab === 'rewrite' ? 'active' : ''}`, 'تصليح نص');
  rewriteLink.type = 'button';
  rewriteTab.append(rewriteLink);
  
  tabs.append(chatTab, rewriteTab);
  page.append(tabs);
  
  const content = el('div');
  page.append(content);
  
  const renderTab = () => {
    chatLink.className = `nav-link ${activeTab === 'chat' ? 'active' : ''}`;
    rewriteLink.className = `nav-link ${activeTab === 'rewrite' ? 'active' : ''}`;
    content.replaceChildren();
    if (activeTab === 'chat') renderChat(content);
    else renderRewrite(content);
  };
  
  chatLink.addEventListener('click', () => { activeTab = 'chat'; renderTab(); });
  rewriteLink.addEventListener('click', () => { activeTab = 'rewrite'; renderTab(); });
  
  container.replaceChildren(page);
  renderTab();
}

let chatWrapper = null;
let drawMessagesFn = null;

export function renderChat(container) {
  if (!chatWrapper) {
    const wrapper = el('div', 'chat-container');
    chatWrapper = wrapper;
    
    const topBar = el('div', 'd-flex justify-content-between align-items-center mb-3');
    const usageText = el('div', 'dropdown d-inline-block');
    const clearBtn = el('button', 'btn btn-sm btn-outline-danger', 'محادثة جديدة');
    clearBtn.type = 'button';
    
    topBar.append(usageText, clearBtn);
    wrapper.append(topBar);
    
    const msgsContainer = el('div', 'd-flex flex-column mb-3');
    wrapper.append(msgsContainer);
    
    // Empty State
    const renderEmpty = () => {
      const empty = emptyState({
        icon: 'bi-stars',
        title: 'إزاي أقدر أساعدك؟',
        text: 'تقدر تسألني عن أي حاجة في التطبيق أو تطلب مني أنفذ أوامر.'
      });
      
      const prompts = el('div', 'd-flex flex-column gap-2 mt-4 px-3');
      const examples = [
        'إيه اللي اتقال في آخر اجتماع؟',
        'إزاي أضيف تكليف؟',
        'اعمل اجتماع يوم الخميس الجاي'
      ];
      for (const ex of examples) {
        const btn = el('button', 'btn btn-light border text-start rounded-pill px-3 py-2 text-truncate');
        btn.type = 'button';
        btn.textContent = ex;
        btn.addEventListener('click', () => {
          composerInput.value = ex;
          composerInput.focus();
        });
        prompts.append(btn);
      }
      empty.append(prompts);
      return empty;
    };

    const scrollToBottom = () => {
      setTimeout(() => {
        if (wrapper.closest('.ai-widget')) {
          msgsContainer.scrollTo({ top: msgsContainer.scrollHeight, behavior: 'smooth' });
        } else {
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        }
      }, 50);
    };

    const drawMessages = () => {
      msgsContainer.replaceChildren();
      if (!chatHistory.length) {
        msgsContainer.append(renderEmpty());
        return;
      }
      
      for (const msg of chatHistory) {
        if (msg.role === 'user') {
          const b = el('div', 'chat-bubble chat-bubble-user');
          b.textContent = msg.text;
          msgsContainer.append(b);
        } else {
          const b = el('div', 'chat-bubble chat-bubble-ai');
          if (msg.error) {
            b.textContent = msg.text;
            b.classList.add('border-danger', 'text-danger');
            const errIcon = el('i', 'bi bi-exclamation-triangle-fill me-2');
            b.prepend(errIcon);
            // if it has retry text, add a retry button
            if (msg.retryText) {
              const retryBtn = el('button', 'btn btn-sm btn-outline-danger mt-2 d-block', 'إعادة المحاولة');
              retryBtn.addEventListener('click', () => {
                /* بنشيل رسالة الخطأ ورسالة المستخدم اللي قبلها — sendMsg هتضيفها تاني */
                const i = chatHistory.indexOf(msg);
                const from = (i > 0 && chatHistory[i - 1].role === 'user') ? i - 1 : i;
                chatHistory.splice(from, i - from + 1);
                saveHistory();
                drawMessages();
                sendMsg(msg.retryText);
              });
              b.append(retryBtn);
            }
          } else {
            b.appendChild(renderMarkdown(msg.text));
          }
          
          msgsContainer.append(b);
          
          if (msg.proposals && msg.proposals.length) {
            for (const p of msg.proposals) {
              msgsContainer.append(renderProposal(p, msg));
            }
          }
        }
      }
      
      // Scroll to bottom
      scrollToBottom();
    };
    drawMessagesFn = drawMessages;
    
    clearBtn.addEventListener('click', () => {
      clearHistory();
      usageText.replaceChildren();
      drawMessages();
    });

    const renderProposal = (p, msg) => {
      const card = el('div', `chat-proposal-card ${p.done ? 'success-state' : ''}`);
      const title = el('div', 'chat-proposal-title');
      title.innerHTML = `<i class="bi bi-magic me-1"></i> ${esc(p.summary)}`;
      
      const body = el('div', 'chat-proposal-body');
      const fields = [];
      const keys = {
        title: 'العنوان', date: 'التاريخ', deadline: 'الموعد',
        text: 'النص', status: 'الحالة'
      };
      for (const k in p.payload) {
        if (k === 'meeting_id' || k === 'item_id') continue;
        if (k === 'assignee_ids') {
          const n = Array.isArray(p.payload[k]) ? p.payload[k].length : 0;
          fields.push(`المكلَّفين: ${n}`);
        } else if (keys[k]) {
          fields.push(`${keys[k]}: ${esc(String(p.payload[k]))}`);
        }
      }
      body.innerHTML = fields.join('<br>');
      
      const acts = el('div', 'chat-proposal-actions');
      if (p.ignored) {
        card.classList.add('opacity-50');
        acts.innerHTML = `<span class="badge text-bg-secondary"><i class="bi bi-x-circle"></i> اتجاهل</span>`;
      } else if (p.done) {
        acts.innerHTML = `<span class="badge text-bg-success"><i class="bi bi-check-circle"></i> تم التنفيذ</span>`;
        /* createMeeting بترجّع { meeting } والباقي بيحمل meeting_id في الحمولة */
        const mid = p.result?.meeting?.id || p.result?.meeting_id || p.payload?.meeting_id
          || (p.action === 'updateMeeting' ? p.payload?.id : '');
        if (mid) {
          const link = el('a', 'btn btn-sm btn-outline-success ms-2', 'افتح الاجتماع');
          link.href = `#/meetings/${mid}`;
          acts.append(link);
        }
      } else {
        const btnOk = el('button', 'btn btn-sm btn-primary', 'تأكيد');
        const btnIgn = el('button', 'btn btn-sm btn-light border', 'تجاهل');
        btnOk.type = btnIgn.type = 'button';
        
        btnIgn.addEventListener('click', () => {
          p.ignored = true;
          saveHistory();
          drawMessages();
        });
        
        btnOk.addEventListener('click', async () => {
          setBusy(btnOk, true, 'جاري...');
          try {
            const res = await api.runProposal(p.action, p.payload);
            p.done = true;
            p.result = res;
            chatHistory.push({ role: 'model', text: `(تم تنفيذ: ${p.summary})`, isNote: true });
            saveHistory();
            toast('تم التنفيذ بنجاح', { type: 'success' });
            drawMessages();
          } catch (e) {
            setBusy(btnOk, false);
            if (e.code === 'CONFLICT' || e.code === 409 || e.message?.includes('تغيرت')) {
               toast('البيانات اتغيرت من ساعة ما المساعد قراها. اسأله تاني.', { type: 'error', delay: 5000 });
            } else {
               toastError(e);
            }
          }
        });
        acts.append(btnOk, btnIgn);
      }
      
      card.append(title, body, acts);
      return card;
    };
    
    // Composer
    const composer = el('div', 'chat-composer');
    const composerInput = el('textarea', 'form-control');
    composerInput.placeholder = 'اسأل المساعد...';
    composerInput.rows = 1;
    
    const sendBtn = el('button', 'chat-send-btn');
    sendBtn.innerHTML = '<i class="bi bi-send-fill"></i>';
    sendBtn.type = 'button';
    
    composer.append(composerInput, sendBtn);
    wrapper.append(composer);
    
    const resizeInput = () => {
      composerInput.style.height = 'auto';
      composerInput.style.height = Math.min(composerInput.scrollHeight, 120) + 'px';
    };
    composerInput.addEventListener('input', resizeInput);
    
    const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    composerInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !isTouch) {
        e.preventDefault();
        doSend();
      }
    });
    
    sendBtn.addEventListener('click', doSend);
    
    let typingEl = null;
    const showTyping = () => {
      if (typingEl) return;
      typingEl = el('div', 'typing-indicator');
      typingEl.innerHTML = '<div class="typing-dot"></div><div class="typing-dot"></div><div class="typing-dot"></div>';
      msgsContainer.append(typingEl);
      scrollToBottom();
    };
    const hideTyping = () => {
      if (typingEl) { typingEl.remove(); typingEl = null; }
    };
    
    async function doSend() {
      const txt = composerInput.value.trim();
      if (!txt) return;
      sendMsg(txt);
    }

    async function sendMsg(txt) {
      composerInput.value = '';
      resizeInput();
      
      chatHistory.push({ role: 'user', text: txt });
      saveHistory();
      drawMessages();
      
      sendBtn.disabled = true;
      composerInput.disabled = true;
      showTyping();
      
      const curSeq = ++seq;
      
      /* ملاحظات «تم التنفيذ» بتتلزق في آخر رد للمساعد عشان النموذج يعرف
         إن الاقتراح اتنفذ، من غير ما يبقى فيه رسالتين ورا بعض لنفس الدور */
      const merged = [];
      for (const m of chatHistory) {
        if (m.error) continue;
        const last = merged[merged.length - 1];
        if (m.isNote && last && last.role === 'model') last.text += '\n' + m.text;
        else merged.push({ role: m.role, text: m.text });
      }
      const toSend = merged.slice(-20);

      try {
        const res = await api.aiChat(toSend);
        if (curSeq !== seq) return; // Stale
        
        if (res.usage) {
          if (!res.usage.today || !res.usage.today.calls) {
            usageText.textContent = `فاضل لك ${res.usage.limit - res.usage.used} رسالة النهارده`;
          } else {
            const today = res.usage.today;
            const workersCalls = today.calls.filter(c => c.provider === 'workersai').reduce((s, c) => s + c.calls, 0);
            const otherCalls = today.calls.filter(c => c.provider !== 'workersai').reduce((s, c) => s + c.calls, 0);
            
            const btn = el('button', 'btn btn-sm btn-link text-secondary text-decoration-none dropdown-toggle p-0 fw-semibold');
            btn.type = 'button';
            btn.setAttribute('data-bs-toggle', 'dropdown');
            btn.innerHTML = `فاضل لك ${res.usage.limit - res.usage.used} رسالة &middot; Cloudflare: ${workersCalls} نداء`;
            
            const menu = el('ul', 'dropdown-menu dropdown-menu-end p-2 text-end shadow-sm');
            menu.style.minWidth = '240px';
            
            for (const c of today.calls) {
              const li = el('li', 'd-flex justify-content-between align-items-center mb-1 small');
              let pName = c.provider === 'workersai' ? 'Cloudflare' : (c.provider.charAt(0).toUpperCase() + c.provider.slice(1));
              let shortModel = c.model.split('/').pop();
              let titleAttr = `${c.provider} ${c.model}`;
              li.innerHTML = `<span title="${esc(titleAttr)}">${esc(pName)} &middot; ${esc(shortModel)}</span><span class="badge bg-secondary rounded-pill">${c.calls}</span>`;
              menu.append(li);
            }
            
            if (today.workersai && today.workersai.limit > 0) {
              const hasAccountInfo = typeof today.workersai.account !== 'undefined';
              const accountKnown = hasAccountInfo && typeof today.workersai.account === 'number';
              
              const unitsToShow = accountKnown ? today.workersai.account : today.workersai.units;
              const perc = Math.min(100, (unitsToShow / today.workersai.limit) * 100);
              const isWarn = perc >= 80;
              
              const li = el('li', 'mt-2 pt-2 border-top small');
              let html = `
                <div class="d-flex justify-content-between mb-1 text-muted">
                  <span>Cloudflare (${accountKnown ? 'الحساب كله' : (today.workersai.unknown ? 'الحساب كله: مش متاح' : 'التطبيق ده')})</span>
                  <span>${Math.round(unitsToShow)} من ${today.workersai.limit}</span>
                </div>
                <div class="progress" style="height: 4px;">
                  <div class="progress-bar ${isWarn ? 'bg-danger' : 'bg-primary'}" style="width: ${perc}%"></div>
                </div>
              `;
              
              if (accountKnown) {
                html += `<div class="d-flex justify-content-between mt-1 text-muted" style="font-size: 0.85em;"><span>التطبيق ده</span><span>${Math.round(today.workersai.units)}</span></div>`;
                if (today.workersai.stale) {
                  html += `<div class="mt-1 text-warning" style="font-size: 0.8em;"><i class="bi bi-clock-history"></i> الأرقام مش متحدثة دلوقتي</div>`;
                }
              } else if (today.workersai.unknown) {
                html += `<div class="mt-1 text-warning" style="font-size: 0.8em;"><i class="bi bi-exclamation-triangle"></i> التوكن مش موجود (بنحسب التطبيق ده بس)</div>`;
              }
              
              li.innerHTML = html;
              menu.append(li);
            }
            
            usageText.replaceChildren(btn, menu);
          }
        }
        
        chatHistory.push({
          role: 'model',
          text: res.reply || '',
          proposals: res.proposals || []
        });
        saveHistory();
      } catch (e) {
        if (curSeq !== seq) return;
        
        let friendly = '';
        if (e.code === 'AI_NOT_CONFIGURED') friendly = 'المساعد لسه ماتظبّطش على السيرفر (مفتاح Groq أو Workers AI)';
        else if (e.code === 'AI_DISABLED') friendly = 'المدير قافل المساعد';
        else if (e.code === 'AI_LIMIT') friendly = 'خلصت رسايل النهارده — جرّب بكرة';
        else if (e.code === 'AI_UPSTREAM') friendly = `مشكلة في السيرفر: ${e.message}`;
        else friendly = e.message || 'حصل خطأ في الاتصال بالمساعد';
        
        chatHistory.push({
          role: 'model',
          text: friendly,
          error: true,
          retryText: txt
        });
        saveHistory();
      } finally {
        if (curSeq === seq) {
          hideTyping();
          sendBtn.disabled = false;
          composerInput.disabled = false;
          composerInput.focus();
          drawMessages();
        }
      }
    }
  }
  
  container.append(chatWrapper);
  if (drawMessagesFn) drawMessagesFn();
}

function renderRewrite(container) {
  const wrapper = el('div');
  
  const ta = el('textarea', 'form-control mb-3');
  ta.rows = 8;
  ta.placeholder = 'الزق نص المحضر هنا عشان يتصلّح ويتنسّق...';
  ta.style.fontSize = '16px';
  ta.maxLength = 8000;
  
  const count = el('div', 'text-secondary small mb-2 text-start ltr');
  count.textContent = '0 / 8000';
  ta.addEventListener('input', () => {
    count.textContent = `${ta.value.length} / 8000`;
  });
  
  const btn = el('button', 'btn btn-primary w-100 mb-4', 'صلّح النص');
  btn.type = 'button';
  
  const resBox = el('div', 'd-none');
  const resLabel = el('div', 'fw-semibold mb-2', 'النتيجة:');
  const resBody = el('div', 'card-soft mb-3');
  resBody.style.whiteSpace = 'pre-wrap';
  
  const acts = el('div', 'd-flex gap-2');
  const copyBtn = el('button', 'btn btn-light border flex-fill', '<i class="bi bi-copy"></i> نسخ');
  const replaceBtn = el('button', 'btn btn-light border flex-fill', 'استبدل النص الأصلي بالنتيجة');
  acts.append(copyBtn, replaceBtn);
  
  resBox.append(resLabel, resBody, acts);
  wrapper.append(ta, count, btn, resBox);
  
  btn.addEventListener('click', async () => {
    const txt = ta.value.trim();
    if (!txt) return toast('الزق النص الأول', { type: 'warn' });
    if (txt.length > 8000) return toast('النص طويل أوي (أقصى حاجة 8000 حرف)', { type: 'warn' });
    
    setBusy(btn, true, 'جاري التصليح...');
    try {
      const r = await api.aiRewrite(txt);
      resBody.textContent = r.text;
      resBox.classList.remove('d-none');
      toast('تم التصليح', { type: 'success' });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(btn, false);
    }
  });
  
  copyBtn.addEventListener('click', () => {
    copyText(resBody.textContent, 'اتنسخ النتيجة');
  });
  
  replaceBtn.addEventListener('click', () => {
    ta.value = resBody.textContent;
    count.textContent = `${ta.value.length} / 8000`;
    resBox.classList.add('d-none');
    toast('تم الاستبدال', { type: 'success' });
  });
  
  container.append(wrapper);
}
