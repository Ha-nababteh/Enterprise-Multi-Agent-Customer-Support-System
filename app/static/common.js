'use strict';

// Shared by the customer page and the review desk. Each page defines renderPage().
const $ = id => document.getElementById(id);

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
  if (!response.ok) throw Object.assign(new Error(t(response.status === 409 ? 'conflict' : 'failed')), { status: response.status });
  return data;
}

function load(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage is optional */ }
}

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

// The customer's own messages sit on one side on both pages.
function messageNode({ role, content }) {
  return role === 'user'
    ? el('div', { className: 'msg user', dir: 'auto', textContent: content })
    : el('div', { className: 'msg ai', dir: 'auto' }, ...richText(content));
}

function scrollDown() { $('scroll').scrollTop = $('scroll').scrollHeight; }

const statusText = status => TEXT[lang].orderStatus[status] || status;

function orderBadge({ status, refunded }) {
  const tone = refunded || status === 'Delivered' ? 'ok' : /delayed|lost/i.test(status) ? 'warn' : /cancel/i.test(status) ? 'bad' : 'info';
  return el('span', { className: 'badge ' + tone, textContent: statusText(status) });
}

function orderSummary({ id, amount }) {
  return el('span', {}, el('span', { className: 'order-id', textContent: id }), el('span', { className: 'order-amount', textContent: money(amount) }));
}

function renderLanguage() {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = lang === 'ar' ? 'rtl' : 'ltr';
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = t(node.dataset.text);
  for (const node of document.querySelectorAll('[data-label]')) node.setAttribute('aria-label', t(node.dataset.label));
  for (const button of document.querySelectorAll('.lang-btn')) {
    button.textContent = t('otherLanguage');
    button.lang = lang === 'ar' ? 'en' : 'ar';
  }
  renderPage();
}

for (const button of document.querySelectorAll('.lang-btn')) button.onclick = () => {
  lang = lang === 'ar' ? 'en' : 'ar';
  store('lang', lang);
  renderLanguage();
};
for (const button of document.querySelectorAll('.theme-btn')) button.onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  store('theme', root.dataset.theme);
};
