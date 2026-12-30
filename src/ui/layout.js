// Page building blocks shared by the views.
import { h } from './dom.js';
import { go } from './state.js';

export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lg-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16a394"/><stop offset="1" stop-color="#0b5f59"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#lg-bg)"/><path d="M11 37 C17 37 19.5 13 26.5 13 C33.5 13 37 30 53 35.5 L53 37.5 L11 37.5 Z" fill="#fff" fill-opacity="0.2"/><path d="M11 37 C17 37 19.5 13 26.5 13 C33.5 13 37 30 53 35.5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><line x1="29.5" y1="17.5" x2="29.5" y2="36" stroke="#fdba74" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3.2 2.6"/><path d="M9 39.5 H55 C55 49 46 55.5 32 55.5 C18 55.5 9 49 9 39.5 Z" fill="#fff"/><path d="M37.5 47.5 C40.5 42.5 46 41.2 49.5 41.5 C49.6 45.5 46.5 50 39.5 49.2 Z" fill="#f97316"/><path d="M39.5 49.2 C42 46.5 44.5 44.8 47.5 43.4" fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round"/></svg>`;

/** A page: eyebrow + title + subtitle + actions, body, and a sticky footer with back/next. */
export function page({ eyebrow, title, sub, actions = null, back = null, next = null, hint = '' }, ...body) {
  return h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null, eyebrow ? h('div', { class: 'eyebrow' }, eyebrow) : null, h('h1', null, title), sub ? h('p', { class: 'sub' }, sub) : null),
      actions ? h('div', { class: 'page-actions' }, actions) : null),
    body,
    back || next ? h('div', { class: 'footer-bar' },
      h('div', null, back ? h('button', { class: 'btn', onclick: () => (typeof back.go === 'function' ? back.go() : go(back.go)) }, `← ${back.label}`) : null),
      h('div', { class: 'row-inline', style: { margin: 0 } }, hint ? h('span', { class: 'hint' }, hint) : null,
        next ? h('button', { class: 'btn primary big', disabled: !!next.disabled, onclick: () => (typeof next.go === 'function' ? next.go() : go(next.go)) }, `${next.label} →`) : null)) : null);
}

export function card({ title, lead = null, num = null, actions = null, cls = '' }, ...body) {
  return h('section', { class: `card ${cls}` },
    title || actions ? h('div', { class: 'card-head' },
      h('div', null, title ? h('h2', null, num ? h('span', { class: 'step-num' }, num) : null, title) : null, lead ? h('p', { class: 'lead' }, lead) : null),
      actions ? h('div', { class: 'row-inline', style: { margin: 0 } }, actions) : null) : null,
    body);
}

export function stat(value, label, cls = '') {
  return h('div', { class: `stat ${cls}` }, h('b', null, value), h('span', null, label));
}

export function callout(kind, ...body) {
  const ic = { warn: '!', error: '✕', info: 'i', ok: '✓' }[kind] || 'i';
  return h('div', { class: `callout ${kind}` }, h('span', { class: 'ic' }, ic), h('div', null, body));
}

export function statusDot(s) {
  return h('span', { class: `st ${s}`, 'aria-label': { ok: 'supported', warn: 'caution', bad: 'not supported', info: 'information' }[s] }, { ok: '✓', warn: '!', bad: '✕', info: 'i' }[s]);
}

export function tabs(list, current, onPick) {
  return h('div', { class: 'tabs', role: 'tablist' }, list.map(([k, label]) => h('button', { role: 'tab', 'aria-selected': current === k, class: `tab ${current === k ? 'on' : ''}`, onclick: () => onPick(k) }, label)));
}

export function seg(options, value, onPick) {
  return h('div', { class: 'seg', role: 'group' }, options.map(([v, label]) => h('button', { class: value === v ? 'on' : '', 'aria-pressed': value === v, onclick: () => onPick(v) }, label)));
}

export function empty(icon, text, ...extra) {
  return h('div', { class: 'card empty' }, h('div', { class: 'big-ico' }, icon), h('p', null, text), extra);
}

/** A modal window. onClose is called by the close button, Escape and the backdrop. */
export function modal({ title, sub = null, onClose, footer = null, wide = false, cls = '' }, ...body) {
  const back = h('div', { class: 'modal-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
    onclick: (e) => { if (e.target === back) onClose(); }, onkeydown: (e) => { if (e.key === 'Escape') onClose(); } },
  h('div', { class: `modal ${wide ? 'wide' : ''} ${cls}` },
    h('div', { class: 'modal-head' }, h('div', null, h('h2', null, title), sub ? h('p', { class: 'muted' }, sub) : null),
      h('button', { class: 'btn ghost small', 'aria-label': 'Close', onclick: onClose }, '✕')),
    h('div', { class: 'modal-body' }, body),
    footer ? h('div', { class: 'btn-row end modal-foot' }, footer) : null));
  return back;
}
