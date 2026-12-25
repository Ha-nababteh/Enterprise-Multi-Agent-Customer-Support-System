'use strict';

const $ = id => document.getElementById(id);
const app = document.querySelector('.app');
const POLL_MS = 1200;
const SLOW_MS = 20000;

const SUGGESTIONS = [
  ['Track an order', 'Where is ORD-1002?'],
  ['Request a refund', 'Refund my order ORD-1006'],
  ['Check the return window', 'How many days do I have to return an item?'],
  ['Ask in Arabic', 'وين طلبي ORD-1003؟'],
];
const INTENTS = { status: 'Order status', refund: 'Refund request', policy: 'Policy question', memory: 'Question about this conversation', general: 'General question' };
const DECISIONS = {
  approved: ['Refund approved', 'ok'], rejected: ['Refund rejected', 'bad'],
  already_refunded: ['Order was already refunded', 'warn'], needs_return_review: ['Needs a return review', 'warn'],
};

let current = null;            // thread id of the open case
let approval = null;           // pending approval of the open case
let openOrder = null;
let events = [];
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
    throw new Error('The server could not be reached. Check that it is running.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(response.status < 500 && typeof data?.detail === 'string' ? data.detail : 'Something went wrong while handling this. Try again.');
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
  const button = el('button', { className: 'btn', type: 'button', textContent: 'Try again' });
  const node = el('div', { className: 'msg error' }, el('div', { textContent: message }), button);
  button.onclick = () => { node.remove(); retry(); };
  $('chat').append(node);
  scrollDown();
}

function scrollDown() { $('scroll').scrollTop = $('scroll').scrollHeight; }

/* ---------- rendering ---------- */

function workingText() {
  if (Date.now() - busy.get(current) > SLOW_MS) return 'This is taking longer than usual. Still working…';
  const last = events.at(-1)?.kind;
  if (!liveTurnStarted()) return 'Checking the message…';
  return { supervisor: 'Looking up the details…', order_agent: 'Checking the order…', policy_agent: 'Writing the reply…', approval_decision: 'Recording the decision…' }[last] || 'Working…';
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
  if (approval) {
    $('approvalText').textContent = `${approval.order_id} is waiting for a decision before the customer gets an answer.`;
    $('approvalAmount').textContent = money(approval.amount);
  }
  $('yes').disabled = $('no').disabled = isBusy;

  const input = $('question');
  input.disabled = Boolean(approval);
  input.placeholder = approval ? 'Decide on the refund to continue…' : 'Write in English or Arabic…';
  $('send').disabled = isBusy || Boolean(approval) || !input.value.trim();

  const [label, tone] = isBusy ? ['Working', 'info'] : approval ? ['Needs review', 'warn'] : hasChat ? ['Answered', 'ok'] : ['Ready', ''];
  $('caseState').textContent = label;
  $('caseState').className = 'badge ' + tone;
  renderOrderActions();
}

function describe({ kind, detail }) {
  switch (kind) {
    case 'supervisor': return ['Supervisor', [INTENTS[detail.intent] || detail.intent, ['status', 'refund'].includes(detail.intent) && detail.order_id].filter(Boolean).join(', '), ''];
    case 'order_agent': return detail.found ? ['Order agent', `Found ${detail.order_id}`, ''] : ['Order agent', detail.order_id ? `${detail.order_id} does not exist` : 'No order number given', 'warn'];
    case 'policy_agent': return ['Policy agent', `Found ${detail.matches} relevant policy passages`, ''];
    case 'approval_decision': { const [text, tone] = DECISIONS[detail.decision] || [detail.decision, '']; return ['Human review', text, tone]; }
    case 'answer_agent': return ['Answer agent', 'Reply ready', 'ok'];
    case 'guardrail_blocked': return ['Guardrails', 'Message blocked as unsafe', 'bad'];
    case 'error': return ['Error', detail.error_type || 'The workflow failed', 'bad'];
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
    const time = i && event.kind !== 'approval_decision' ? `${seconds.toFixed(1)}s` : '';
    return step(...describe(event), time);
  })));

  if (busy.has(current)) {
    const live = step(liveTurnStarted() || approval ? 'Next step' : 'Guardrails', liveTurnStarted() || approval ? 'In progress' : 'Checking the message is safe', 'live');
    if ((liveTurnStarted() || approval) && nodes.length) nodes.at(-1).append(live);
    else nodes.push(el('div', { className: 'turn' }, live));
  } else if (approval && nodes.length) nodes.at(-1).append(step('Human review', 'Waiting for a decision', 'warn live'));

  // Newest turn first, so the current one is always in view.
  $('events').replaceChildren(...(nodes.length ? nodes.reverse() : [el('p', { className: 'muted', textContent: 'Send a message to see which agents handle it, step by step.' })]));
}

function renderFacts(facts) {
  const entries = Object.entries(facts);
  $('factsSection').hidden = !entries.length;
  $('facts').replaceChildren(...entries.flatMap(([key, value]) => {
    const name = { order_id: 'Order', favorite_programming_language: 'Preferred language', notification_preference: 'Notifications' }[key] || key.replaceAll('_', ' ');
    return [el('dt', { textContent: name[0].toUpperCase() + name.slice(1) }), el('dd', { textContent: value })];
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
  $('caseTitle').textContent = cases.find(item => item.id === current)?.title || 'New case';
}

/* ---------- data ---------- */

async function refreshTrace(id) {
  try {
    const [rows, memory] = await Promise.all([api('/api/events/' + enc(id)), api('/api/memory/' + enc(id))]);
    if (id !== current) return;
    events = rows;
    renderEvents();
    renderFacts(memory.facts);
    renderState();
  } catch { /* the trace is secondary; the chat reports real failures */ }
}

async function loadOrders() {
  try {
    const { orders } = await api('/api/orders');
    $('orders').replaceChildren(...orders.map(orderItem));
    renderOrderActions();
  } catch {
    $('orders').replaceChildren(el('li', { className: 'muted pad', textContent: 'Orders could not be loaded.' }));
  }
}

function orderItem(order) {
  const tone = order.refunded || order.status === 'Delivered' ? 'ok' : /delayed|lost/i.test(order.status) ? 'warn' : /cancel/i.test(order.status) ? 'bad' : 'info';
  const actions = el('div', { className: 'order-actions', hidden: openOrder !== order.id },
    el('button', { className: 'btn', type: 'button', textContent: 'Check status', onclick: () => send(`What is the status of ${order.id}?`) }),
    el('button', { className: 'btn', type: 'button', textContent: 'Request refund', onclick: () => send(`Refund my order ${order.id}`) }));
  const row = el('button', { className: 'order-row', type: 'button' },
    el('span', {}, el('span', { className: 'order-id', textContent: order.id }), el('span', { className: 'order-amount', textContent: money(order.amount) })),
    el('span', { className: 'badge ' + tone, textContent: order.status }));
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
  let ok = false;
  try { ok = (await api('/api/health')).ok; } catch { /* shown as offline */ }
  $('health').className = 'health ' + (ok ? 'ok' : 'bad');
  $('healthText').textContent = ok ? 'Server connected' : 'Server offline';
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
  renderFacts({});
  renderEvents();
  renderCases();
  renderState();
  closeDrawer();
}

async function openCase(id) {
  reset(id);
  try {
    const [messages, refunds] = await Promise.all([api('/api/history/' + enc(id)), api('/api/refund-requests/' + enc(id))]);
    if (id !== current) return;
    $('chat').replaceChildren();
    for (const message of messages) addMessage(message.role === 'user' ? 'user' : 'ai', message.content);
    approval = refunds.find(item => item.decision === 'pending') || null;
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

$('suggestions').append(...SUGGESTIONS.map(([title, text]) =>
  el('button', { type: 'button', onclick: () => send(text) }, el('b', { textContent: title }), el('span', { dir: 'auto', textContent: text }))));

let saved = null;
try { saved = localStorage.getItem('current'); } catch { /* storage is optional */ }
if (saved) openCase(saved); else reset(null);
loadOrders();
checkHealth();
setInterval(checkHealth, 30000);
