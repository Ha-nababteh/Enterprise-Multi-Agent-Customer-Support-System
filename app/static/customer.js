'use strict';

const POLL_MS = 3000;
const SLOW_MS = 20000;

let current = null;    // conversation id
let review = null;     // refund a person is looking at: { order_id, amount }
let startedAt = 0;     // when the running request began, 0 if none
let customer = null;   // the signed-in customer, or null for a guest
let orders = [];
let afterSignIn = '';  // question to answer once the customer has signed in
let loginError = '';

function renderPage() {
  document.title = t('appName');
  $('suggestions').replaceChildren(...TEXT[lang].suggestions.map(([title, text]) =>
    el('button', { type: 'button', onclick: () => send(text) }, el('b', { textContent: title }), el('span', { textContent: text }))));
  $('ordersSection').hidden = !orders.length;
  $('orders').replaceChildren(...orders.map(order => el('li', {},
    el('button', { type: 'button', className: 'order-row', onclick: () => send(t('askStatus', { id: order.id })) }, orderSummary(order), orderBadge(order)))));
  $('account').textContent = t(customer ? 'signOut' : 'signIn');
  $('customerName').hidden = !customer;
  $('customerName').textContent = customer ? (lang === 'ar' ? customer.name_ar : customer.name) : '';
  $('loginError').hidden = !loginError;
  $('loginError').textContent = loginError && t(loginError);
  render();
}

function render() {
  const input = $('question');
  $('welcome').hidden = $('chat').childElementCount > 0;
  $('working').hidden = !startedAt;
  $('workingText').textContent = t(Date.now() - startedAt > SLOW_MS ? 'slow' : 'typing');
  $('review').hidden = !review;
  if (review) $('reviewText').textContent = t('reviewText', { id: review.order_id, amount: `\u2066${money(review.amount)}\u2069` });
  input.disabled = Boolean(review);
  input.dir = input.value ? 'auto' : '';  // the placeholder follows the interface direction
  input.placeholder = t(review ? 'placeholderReview' : 'placeholder');
  $('send').disabled = Boolean(startedAt || review) || !input.value.trim();
}

function addMessage(role, content) {
  $('chat').append(messageNode({ role, content }));
  render();
  scrollDown();
}

function addSignIn(question) {
  $('chat').append(el('div', {}, el('button', { type: 'button', className: 'btn btn-primary', textContent: t('signIn'), onclick: () => openLogin(question) })));
  scrollDown();
}

function addError(message, retry) {
  const button = el('button', { className: 'btn', type: 'button', textContent: t('tryAgain') });
  const node = el('div', { className: 'msg error', role: 'alert' }, el('div', { textContent: message }), button);
  button.onclick = () => { node.remove(); retry(); };
  $('chat').append(node);
  render();
  scrollDown();
}

async function send(text, isRetry = false) {
  text = text.trim();
  if (!text || startedAt || review) return;
  if (!current) store('current', current = newId());
  const id = current;
  startedAt = Date.now();
  if (!isRetry) addMessage('user', text);
  render();
  scrollDown();
  const slow = setTimeout(render, SLOW_MS + 50);
  let result, error;
  try { result = await api('/api/chat', { question: text, thread_id: id }); } catch (e) { error = e; }
  clearTimeout(slow);
  if (id !== current) return;  // a new chat was started meanwhile
  startedAt = 0;
  if (error?.status === 409) return open(id);
  if (error?.status === 404) return newChat();
  if (error) return addError(error.message, () => send(text, true));
  review = result.review || null;
  if (!review) addMessage('assistant', result.answer);
  if (result.sign_in) addSignIn(text);
  render();
  scrollDown();
  if (!review && matchMedia('(min-width: 781px)').matches) $('question').focus();
}

// Draws the stored conversation. Also picks up the answer once a reviewer has decided.
async function open(id) {
  const data = await api('/api/conversation/' + enc(id));
  if (id !== current) return;
  // Right after a decision the reply can still be on its way, so keep the notice until it is stored.
  const last = data.messages.at(-1);
  if (review && !data.review && last?.role !== 'assistant') return;
  review = data.review;
  $('chat').replaceChildren(...data.messages.map(messageNode));
  render();
  scrollDown();
}

function resize() {
  const input = $('question');
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

$('form').addEventListener('submit', event => {
  event.preventDefault();
  if ($('send').disabled) return;
  const text = $('question').value;
  $('question').value = '';
  resize();
  send(text);
});
$('question').addEventListener('input', () => { resize(); render(); });
$('question').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('form').requestSubmit(); }
});
function newChat() {
  current = review = null;
  startedAt = 0;
  store('current', '');
  $('chat').replaceChildren();
  render();
  $('question').focus();
}
$('new').onclick = () => { newChat(); loadAccount(); };

/* ---------- account ---------- */

async function loadAccount() {
  try { ({ customer, orders } = await api('/api/me')); } catch { /* the chat reports real failures */ }
  renderPage();
}

function openLogin(question = '') {
  afterSignIn = question;
  loginError = '';
  renderPage();
  $('login').showModal();
}

$('account').onclick = async () => {
  if (!customer) return openLogin();
  try { await api('/api/logout', {}); } catch (error) { return addError(error.message, () => $('account').click()); }
  customer = null;
  orders = [];
  newChat();
  renderPage();
};
$('closeLogin').onclick = () => $('login').close();
$('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('signIn').disabled = true;
  try {
    await api('/api/login', { email: $('email').value, password: $('password').value });
    $('password').value = '';
    $('login').close();
    await loadAccount();
    for (const button of document.querySelectorAll('#chat .btn-primary')) button.parentElement.remove();
    if (afterSignIn) send(afterSignIn);
  } catch (error) {
    loginError = { 401: 'wrongLogin', 429: 'tooMany', 503: 'noDemoPassword' }[error.status] || (error.status ? 'failed' : 'unreachable');
    renderPage();
    $('password').select();
  }
  $('signIn').disabled = false;
});

setInterval(() => { if (review && !startedAt) open(current).catch(() => { /* try again on the next tick */ }); }, POLL_MS);

renderLanguage();
loadAccount();
current = load('current') || null;
if (current) {
  const id = current;
  const restore = () => open(id).catch(error => {
    if (id !== current) return;
    if (error.status === 404) newChat(); else addError(error.message, restore);
  });
  restore();
}
