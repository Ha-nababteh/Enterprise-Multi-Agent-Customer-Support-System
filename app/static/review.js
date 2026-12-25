'use strict';

const POLL_MS = 3000;
const DECISION_TONES = { approved: 'ok', rejected: 'bad', already_refunded: 'warn', needs_return_review: 'warn' };
const app = $('desk');

let signedIn = null;   // null until the first check, so a reload does not flash the sign-in form
let loginError = '';
let desk = { pending: [], conversations: [], orders: [] };
let selected = null;   // conversation id
let detail = null;     // { approval, messages, events, facts } of the open conversation
let deciding = false;
let notice = '';
let approval = null;

/* ---------- lists ---------- */

function renderLists() {
  const { pending, conversations, orders } = desk;
  document.title = (pending.length ? `(${pending.length}) ` : '') + t('deskName');
  $('count').textContent = pending.length;
  $('count').className = 'badge ' + (pending.length ? 'warn' : '');
  $('pending').replaceChildren(...(pending.length ? pending.map(item => listButton(item.thread_id,
    orderSummary({ id: item.order_id, amount: item.amount }),
    orderBadge(item))) : [el('li', { className: 'muted pad', textContent: t('noWaiting') })]));
  $('conversations').replaceChildren(...conversations.map(item => listButton(item.thread_id, el('span', { className: 'clip', dir: 'auto', textContent: item.title || '…' }))));
  $('orders').replaceChildren(...orders.map(order => el('li', { className: 'order-row' },
    orderSummary(order), orderBadge(order))));
}

function listButton(id, ...content) {
  const button = el('button', { type: 'button', className: 'order-row', onclick: () => { closeDrawer(); select(id); } }, ...content);
  button.setAttribute('aria-current', id === selected);
  return el('li', {}, button);
}

/* ---------- open conversation ---------- */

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

function describe({ kind, detail }) {
  switch (kind) {
    case 'supervisor': return [t('supervisor'), [t('intent_' + detail.intent), ['status', 'refund'].includes(detail.intent) && detail.order_id].filter(Boolean).join(lang === 'ar' ? '، ' : ', '), ''];
    case 'order_agent': return [t('orderAgent'), t(detail.signed_in === false ? 'orderSignedOut' : detail.found ? 'orderFound' : detail.order_id ? 'orderMissing' : 'orderNone', { id: detail.order_id }), detail.found ? '' : 'warn'];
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
  for (const event of detail?.events || []) {
    if (!turns.length || event.kind === 'supervisor' || event.kind === 'guardrail_blocked') turns.push([]);
    turns.at(-1).push(event);
  }
  const nodes = turns.map(turn => el('div', { className: 'turn' }, ...turn.map((event, i) => {
    const seconds = i ? (new Date(event.created_at) - new Date(turn[i - 1].created_at)) / 1000 : 0;
    // The gap before a decision is the reviewer's time, not the agent's.
    const time = i && event.kind !== 'approval_decision' ? t('seconds', { n: seconds.toFixed(1) }) : '';
    return step(...describe(event), time);
  })));
  if (approval && nodes.length) nodes.at(-1).append(step(t('humanReview'), t('waiting'), 'warn live'));
  // Newest turn first, so the current one is always in view.
  $('events').replaceChildren(...(nodes.length ? nodes.reverse() : [el('p', { className: 'muted', textContent: t('traceEmpty') })]));
}

function renderFacts() {
  const entries = Object.entries(detail?.facts || {});
  $('factsSection').hidden = !detail;
  const customer = detail?.customer;
  const who = customer ? (lang === 'ar' ? customer.name_ar : customer.name) : t('guest');
  $('facts').replaceChildren(el('dt', { textContent: t('customerLabel') }), el('dd', { textContent: who }), ...entries.flatMap(([key, value]) =>
    [el('dt', { textContent: t('fact_' + key) }), el('dd', {}, el('bdi', { textContent: value }))]));
}

function renderCase() {
  approval = detail?.approval || null;
  $('pick').hidden = Boolean(detail);
  $('chat').replaceChildren(...(detail?.messages || []).map(messageNode));
  $('caseTitle').textContent = detail?.messages.find(m => m.role === 'user')?.content || t('deskName');
  $('caseState').hidden = !detail;
  $('caseState').textContent = t(approval ? 'needsDecision' : 'closed');
  $('caseState').className = 'badge ' + (approval ? 'warn' : '');
  $('approval').hidden = !approval;
  if (approval) {
    $('approvalText').textContent = t('approvalText', { id: approval.order_id, status: statusText(approval.order_status) });
    $('approvalAmount').textContent = money(approval.amount);
  }
  renderPolicies();
  renderFacts();
  renderEvents();
  renderControls();
}

function renderControls() {
  $('yes').disabled = $('no').disabled = deciding;
  $('notice').hidden = !notice;
  $('notice').textContent = notice && t(notice);
}

function renderPage() {
  $('login').hidden = signedIn !== false;
  $('desk').hidden = !signedIn;
  $('loginError').textContent = loginError && t(loginError);
  $('loginError').hidden = !loginError;
  if (!signedIn) { document.title = t('deskName'); return; }
  renderLists();
  renderCase();
}

/* ---------- data ---------- */

function signOutLocally(message = '') {
  signedIn = false;
  loginError = message;
  selected = detail = approval = null;
  desk = { pending: [], conversations: [], orders: [] };
  renderPage();
}

const deskKey = value => JSON.stringify([value, selected]);
let drawnDesk = '';
let drawnCase = '';

async function refresh() {
  const id = selected;
  try {
    const [lists, open] = await Promise.all([api('/api/review/desk'), id ? api('/api/review/case/' + enc(id)) : null]);
    if (notice === 'offline') { notice = ''; renderControls(); }
    if (!signedIn) { signedIn = true; loginError = ''; drawnDesk = drawnCase = ''; desk = lists; renderPage(); }
    desk = lists;
    if (deskKey(lists) !== drawnDesk) { drawnDesk = deskKey(lists); renderLists(); }
    if (id !== selected) return;
    const key = JSON.stringify([id, open]);
    if (key !== drawnCase) { drawnCase = key; detail = open; renderCase(); scrollDown(); }
  } catch (error) {
    if (error.status === 401) { signOutLocally(signedIn ? 'signInAgain' : loginError); return; }
    if (signedIn === null) return signOutLocally('unreachable');
    if (signedIn) { notice = 'offline'; renderControls(); }
  }
}

function select(id) {
  selected = id;
  detail = null;
  notice = '';
  renderCase();
  return refresh();
}

async function decide(approved) {
  if (!approval || deciding) return;
  deciding = true;
  notice = '';
  renderControls();
  try { await api('/api/approve', { thread_id: selected, approved }); } catch (error) {
    if (error.status === 401) { deciding = false; return signOutLocally('signInAgain'); }
    notice = error.status === 409 ? 'conflict' : error.status ? 'failed' : 'offline';
  }
  deciding = false;
  renderControls();
  await refresh();
}

/* ---------- wiring ---------- */

let drawerOpener = null;
function closeDrawer() {
  if (!app.dataset.drawer) return;
  delete app.dataset.drawer;
  drawerOpener?.focus();
}
for (const button of document.querySelectorAll('[data-open]')) button.onclick = () => {
  drawerOpener = button;
  app.dataset.drawer = button.dataset.open;
  $(button.dataset.open).querySelector('.drawer-close').focus();
};
for (const button of document.querySelectorAll('[data-close]')) button.onclick = closeDrawer;
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeDrawer(); });

$('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('signIn').disabled = true;
  try {
    await api('/api/review/login', { password: $('password').value });
    $('password').value = '';
    loginError = '';
    await refresh();
  } catch (error) {
    loginError = { 401: 'wrongPassword', 429: 'tooMany', 503: 'noPassword' }[error.status] || (error.status ? 'failed' : 'unreachable');
    renderPage();
    $('password').select();
  }
  $('signIn').disabled = false;
});
$('signOut').onclick = async () => {
  try { await api('/api/review/logout', {}); } catch { notice = 'offline'; return renderControls(); }
  signOutLocally();
};
$('yes').onclick = () => decide(true);
$('no').onclick = () => decide(false);

renderLanguage();
refresh();
setInterval(() => { if (signedIn && !deciding) refresh(); }, POLL_MS);
