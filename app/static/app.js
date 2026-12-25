'use strict';

const $ = id => document.getElementById(id);
const app = document.querySelector('.app');
const POLL_MS = 1200;
const SLOW_MS = 20000;

const DECISION_TONES = { approved: 'ok', rejected: 'bad', already_refunded: 'warn', needs_return_review: 'warn' };

let current = null;            // thread id of the open case
let approval = null;           // pending approval of the open case
let openOrder = null;
let events = [];
let orders = null;             // null until loaded
let facts = {};
let online = null;             // null until the first health check
const busy = new Map();        // thread id -> start time of the running request

/* ---------- helpers ---------- */

// Text always goes in as text nodes, so replies can never inject markup.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const money = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
const enc = encodeURIComponent;

// crypto.randomUUID is missing on plain-http pages other than localhost.
function newId() {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

async function api(path, body) {
  let response;
  try {
    response = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error(t('unreachable'));
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(t(response.status === 409 ? 'conflict' : 'failed'));
  return data;
}

function loadCases() {
  try { return JSON.parse(localStorage.getItem('cases')) || []; } catch { return []; }
}
function store(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage is optional */ }
}

/* ---------- messages ---------- */

function inline(text) {
  return text.split(/(\*\*[^*]+\*\*)/).filter(Boolean)
    .map(part => /^\*\*[^*]+\*\*$/.test(part) ? el('strong', { textContent: part.slice(2, -2) }) : part);
}

// Paragraphs, bold and simple lists: all the models use in short replies.
function richText(text) {
  const out = [];
  let list = null;
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)/);
    if (item) {
      const tag = item[1] ? 'OL' : 'UL';
      if (list?.tagName !== tag) out.push(list = el(tag.toLowerCase(), item[1] ? { start: +item[1] } : {}));
      list.append(el('li', {}, ...inline(item[2])));
    } else if (line.trim()) {
      list = null;
      out.push(el('p', {}, ...inline(line.replace(/^#+\s*/, ''))));
    }
  }
  return out;
}

function addMessage(role, text) {
  const node = role === 'user'
    ? el('div', { className: 'msg user', dir: 'auto', textContent: text })
    : el('div', { className: 'msg ai', dir: 'auto' }, ...richText(text));
  $('chat').append(node);
  scrollDown();
}

function addError(message, retry) {
  const button = el('button', { className: 'btn', type: 'button', textContent: t('tryAgain') });
  const node = el('div', { className: 'msg error' }, el('div', { textContent: message }), button);
  button.onclick = () => { node.remove(); retry(); };
  $('chat').append(node);
  scrollDown();
}

function scrollDown() { $('scroll').scrollTop = $('scroll').scrollHeight; }

/* ---------- rendering ---------- */

// Drawn only when the approval or language changes, so polling never resets its scroll.
const SUPPORTED = ['delayed', 'lost', 'processing'];  // the policies allow a refund or cancellation request
let drawnPolicies = null;
function renderPolicies() {
  const key = approval && approval.request_id + lang;
  if (key === drawnPolicies) return;
  drawnPolicies = key;
  const policies = approval?.policies || [];
  $('policySection').hidden = !policies.length;
  $('policies').replaceChildren(...policies.map(policy => {
    const arabic = lang === 'ar' && policy.text_ar;
    return el('div', { className: 'policy', lang: arabic ? 'ar' : 'en', dir: arabic ? 'rtl' : 'ltr' },
      el('h4', { textContent: arabic ? policy.title_ar : policy.title }), el('p', { textContent: arabic ? policy.text_ar : policy.text }));
  }));
  const guidance = approval?.guidance;
  $('guidance').hidden = !guidance;
  if (guidance) {
    const supported = SUPPORTED.includes(guidance);
    $('guidanceBadge').textContent = t(supported ? 'guidanceSupported' : 'guidanceCheck');
    $('guidanceBadge').className = 'badge ' + (supported ? 'ok' : 'review');
    $('guidanceText').textContent = t('guidance_' + guidance);
  }
  $('policies').scrollTop = 0;
}

function workingText() {
  if (Date.now() - busy.get(current) > SLOW_MS) return t('slow');
  const last = events.at(-1)?.kind;
  if (!liveTurnStarted()) return t('checkingMessage');
  return t(TEXT[lang]['after_' + last] ? 'after_' + last : 'workingOn');
}

// Older turns stay in the trace, so only count events newer than this request.
let eventsBefore = 0;
const liveTurnStarted = () => events.length > eventsBefore;

function renderState() {
  const isBusy = busy.has(current);
  const hasChat = $('chat').childElementCount > 0;
  $('welcome').hidden = hasChat || isBusy;

  let working = $('working');
  if (isBusy) {
    if (!working) {
      working = el('div', { id: 'working', className: 'working' }, el('span', { className: 'spinner' }), el('span'));
      $('chat').append(working);
      scrollDown();
    }
    const text = workingText();
    if (working.lastChild.textContent !== text) working.lastChild.textContent = text;
  } else working?.remove();

  $('approval').hidden = !approval;
  renderPolicies();
  if (approval) {
    const status = approval.order_status;
    $('approvalText').textContent = t(status ? 'approvalText' : 'approvalTextShort', { id: approval.order_id, status: TEXT[lang].orderStatus[status] || status });
    $('approvalAmount').textContent = money(approval.amount);
  }
  $('yes').disabled = $('no').disabled = isBusy;

  const input = $('question');
  input.disabled = Boolean(approval);
  input.dir = input.value ? 'auto' : '';  // the placeholder follows the interface direction
  input.placeholder = t(approval ? 'placeholderReview' : 'placeholder');
  $('send').disabled = isBusy || Boolean(approval) || !input.value.trim();

  const [label, tone] = isBusy ? ['working', 'info'] : approval ? ['needsReview', 'warn'] : hasChat ? ['answered', 'ok'] : ['ready', ''];
  $('caseState').textContent = t(label);
  $('caseState').className = 'badge ' + tone;
  renderOrderActions();
}

function describe({ kind, detail }) {
  switch (kind) {
    case 'supervisor': return [t('supervisor'), [t('intent_' + detail.intent), ['status', 'refund'].includes(detail.intent) && detail.order_id].filter(Boolean).join(lang === 'ar' ? '، ' : ', '), ''];
    case 'order_agent': return [t('orderAgent'), t(detail.found ? 'orderFound' : detail.order_id ? 'orderMissing' : 'orderNone', { id: detail.order_id }), detail.found ? '' : 'warn'];
    case 'policy_agent': return [t('policyAgent'), t('passages', { n: detail.matches }), ''];
    case 'approval_decision': return [t('humanReview'), t('decision_' + detail.decision), DECISION_TONES[detail.decision]];
    case 'answer_agent': return [t('answerAgent'), t('replyReady'), 'ok'];
    case 'guardrail_blocked': return [t('guardrails'), t('blocked'), 'bad'];
    case 'error': return [t('error'), t('workflowFailed'), 'bad'];
    default: return [kind.replaceAll('_', ' '), '', ''];
  }
}

function step(title, text, tone, time = '') {
  return el('div', { className: 'step ' + tone },
    el('div', { className: 'step-head' }, el('span', { textContent: title }), el('time', { textContent: time })),
    el('p', { textContent: text }));
}

function renderEvents() {
  const turns = [];
  for (const event of events) {
    if (!turns.length || event.kind === 'supervisor' || event.kind === 'guardrail_blocked') turns.push([]);
    turns.at(-1).push(event);
  }
  const nodes = turns.map(turn => el('div', { className: 'turn' }, ...turn.map((event, i) => {
    const seconds = i ? (new Date(event.created_at) - new Date(turn[i - 1].created_at)) / 1000 : 0;
    // The gap before a decision is the reviewer's time, not the agent's.
    const time = i && event.kind !== 'approval_decision' ? t('seconds', { n: seconds.toFixed(1) }) : '';
    return step(...describe(event), time);
  })));

  if (busy.has(current)) {
    const live = step(t(liveTurnStarted() || approval ? 'nextStep' : 'guardrails'), t(liveTurnStarted() || approval ? 'inProgress' : 'checkingSafe'), 'live');
    if ((liveTurnStarted() || approval) && nodes.length) nodes.at(-1).append(live);
    else nodes.push(el('div', { className: 'turn' }, live));
  } else if (approval && nodes.length) nodes.at(-1).append(step(t('humanReview'), t('waiting'), 'warn live'));

  // Newest turn first, so the current one is always in view.
  $('events').replaceChildren(...(nodes.length ? nodes.reverse() : [el('p', { className: 'muted', textContent: t('traceEmpty') })]));
}

function renderFacts() {
  const entries = Object.entries(facts);
  $('factsSection').hidden = !entries.length;
  $('facts').replaceChildren(...entries.flatMap(([key, value]) => {
    return [el('dt', { textContent: t('fact_' + key) }), el('dd', {}, el('bdi', { textContent: value }))];
  }));
}

function renderCases() {
  const cases = loadCases();
  $('casesSection').hidden = !cases.length;
  $('cases').replaceChildren(...cases.map(item => {
    const button = el('button', { type: 'button', dir: 'auto', textContent: item.title, title: item.title, onclick: () => openCase(item.id) });
    button.setAttribute('aria-current', item.id === current);
    return el('li', {}, button);
  }));
  $('caseTitle').textContent = cases.find(item => item.id === current)?.title || t('newCase');
}

/* ---------- data ---------- */

async function refreshTrace(id) {
  try {
    const [rows, memory] = await Promise.all([api('/api/events/' + enc(id)), api('/api/memory/' + enc(id))]);
    if (id !== current) return;
    events = rows;
    renderEvents();
    facts = memory.facts;
    renderFacts();
    renderState();
  } catch { /* the trace is secondary; the chat reports real failures */ }
}

async function loadOrders() {
  try { ({ orders } = await api('/api/orders')); } catch { orders = []; }
  renderOrders();
}

function renderOrders() {
  if (!orders) return;
  $('orders').replaceChildren(...(orders.length ? orders.map(orderItem) : [el('li', { className: 'muted pad', textContent: t('ordersFailed') })]));
  renderOrderActions();
}

function orderItem(order) {
  const tone = order.refunded || order.status === 'Delivered' ? 'ok' : /delayed|lost/i.test(order.status) ? 'warn' : /cancel/i.test(order.status) ? 'bad' : 'info';
  const actions = el('div', { className: 'order-actions', hidden: openOrder !== order.id },
    el('button', { className: 'btn', type: 'button', textContent: t('checkStatus'), onclick: () => send(t('askStatus', { id: order.id })) }),
    el('button', { className: 'btn', type: 'button', textContent: t('requestRefund'), onclick: () => send(t('askRefund', { id: order.id })) }));
  const row = el('button', { className: 'order-row', type: 'button' },
    el('span', {}, el('span', { className: 'order-id', textContent: order.id }), el('span', { className: 'order-amount', textContent: money(order.amount) })),
    el('span', { className: 'badge ' + tone, textContent: TEXT[lang].orderStatus[order.status] || order.status }));
  row.setAttribute('aria-expanded', openOrder === order.id);
  row.onclick = () => {
    const open = actions.hidden;
    for (const other of document.querySelectorAll('.order-actions')) other.hidden = true;
    for (const other of document.querySelectorAll('.order-row')) other.setAttribute('aria-expanded', false);
    actions.hidden = !open;
    row.setAttribute('aria-expanded', open);
    openOrder = open ? order.id : null;
  };
  return el('li', {}, row, actions);
}

function renderOrderActions() {
  const blocked = busy.has(current) || Boolean(approval);
  for (const button of document.querySelectorAll('.order-actions .btn')) button.disabled = blocked;
}

async function checkHealth() {
  try { online = (await api('/api/health')).ok; } catch { online = false; }
  renderHealth();
}

function renderHealth() {
  $('health').className = 'health ' + (online === null ? '' : online ? 'ok' : 'bad');
  $('healthText').textContent = t(online === null ? 'connecting' : online ? 'connected' : 'offline');
}

function renderLanguage() {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('appName');
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = t(node.dataset.text);
  for (const node of document.querySelectorAll('[data-label]')) node.setAttribute('aria-label', t(node.dataset.label));
  $('lang').textContent = t('otherLanguage');
  $('lang').lang = lang === 'ar' ? 'en' : 'ar';
  $('suggestions').replaceChildren(...TEXT[lang].suggestions.map(([title, text]) =>
    el('button', { type: 'button', onclick: () => send(text) }, el('b', { textContent: title }), el('span', { textContent: text }))));
  renderOrders();
  renderHealth();
  renderCases();
  renderFacts();
  renderEvents();
  renderState();
}

/* ---------- actions ---------- */

// Runs a request for one case. The user may open another case meanwhile, so
// results are only drawn if that case is still the open one.
async function run(id, request, retry) {
  busy.set(id, Date.now());
  eventsBefore = events.length;
  renderState();
  renderEvents();
  const timer = setInterval(() => { if (id === current) refreshTrace(id); }, POLL_MS);
  let result, error;
  try { result = await request(); } catch (e) { error = e; }
  clearInterval(timer);
  busy.delete(id);
  if (id !== current) return;
  if (error) {
    addError(error.message, retry);
  } else {
    approval = result.status === 'approval_required' ? result.approval : null;
    if (!approval) addMessage('ai', result.answer);
  }
  renderState();
  if (approval) { scrollDown(); $('approvalTitle').scrollIntoView({ block: 'nearest' }); }
  else if (matchMedia('(min-width: 781px)').matches) $('question').focus();
  refreshTrace(id);
}

function send(text, isRetry = false) {
  text = text.trim();
  if (!text || busy.has(current) || approval) return;
  closeDrawer();
  if (!current) {
    current = newId();
    store('cases', JSON.stringify([{ id: current, title: text.slice(0, 60) }, ...loadCases()].slice(0, 8)));
    store('current', current);
    renderCases();
  }
  if (!isRetry) addMessage('user', text);
  const id = current;
  run(id, () => api('/api/chat', { question: text, thread_id: id }), () => send(text, true));
}

async function decide(approved) {
  const id = current;
  if (!approval || busy.has(id)) return;
  await run(id, () => api('/api/approve', { thread_id: id, approved }), () => decide(approved));
  loadOrders();
}

function reset(id) {
  current = id;
  approval = null;
  events = [];
  eventsBefore = 0;
  store('current', id || '');
  $('chat').replaceChildren();
  facts = {};
  renderFacts();
  renderEvents();
  renderCases();
  renderState();
  closeDrawer();
}

async function openCase(id) {
  reset(id);
  try {
    const [messages, pending] = await Promise.all([api('/api/history/' + enc(id)), api('/api/approval/' + enc(id))]);
    if (id !== current) return;
    $('chat').replaceChildren();
    for (const message of messages) addMessage(message.role === 'user' ? 'user' : 'ai', message.content);
    approval = pending.approval;
    renderState();
    scrollDown();
    refreshTrace(id);
  } catch (error) {
    if (id === current) { addError(error.message, () => openCase(id)); renderState(); }
  }
}

function resize() {
  const input = $('question');
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

let drawerOpener = null;
function closeDrawer() {
  if (!app.dataset.drawer) return;
  delete app.dataset.drawer;
  drawerOpener?.focus();
}

/* ---------- wiring ---------- */

$('form').addEventListener('submit', event => {
  event.preventDefault();
  if ($('send').disabled) return;
  const text = $('question').value;
  $('question').value = '';
  resize();
  send(text);
});
$('question').addEventListener('input', () => { resize(); renderState(); });
$('question').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('form').requestSubmit(); }
});
$('yes').onclick = () => decide(true);
$('no').onclick = () => decide(false);
$('new').onclick = () => { reset(null); $('question').focus(); };
$('lang').onclick = () => {
  lang = lang === 'ar' ? 'en' : 'ar';
  store('lang', lang);
  renderLanguage();
};
$('theme').onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  store('theme', root.dataset.theme);
};
for (const button of document.querySelectorAll('[data-open]')) button.onclick = () => {
  drawerOpener = button;
  app.dataset.drawer = button.dataset.open;
  $(button.dataset.open).querySelector('.drawer-close').focus();
};
for (const button of document.querySelectorAll('[data-close]')) button.onclick = closeDrawer;
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeDrawer(); });

let saved = null;
try { saved = localStorage.getItem('current'); } catch { /* storage is optional */ }
renderLanguage();
if (saved) openCase(saved); else reset(null);
loadOrders();
checkHealth();
setInterval(checkHealth, 30000);
