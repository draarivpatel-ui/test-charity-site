// Reads a hand-built page and rebuilds only its marked parts.
//
// Where tags start and end is decided by parse5 (vendored in build/vendor), a
// parser that follows the HTML standard, the same rules a browser uses. parse5
// reports where each tag sits in the original text. The build then copies the
// original text and replaces only the marked spans, so every byte that is not
// marked stays exactly as written. parse5 is never used to write HTML.
//
// Two passes: checkMarkers() looks at every marker against site-fields.json
// before any sheet data is used; renderPage() then fills them in.

import { parse as parseHtml } from '../vendor/parse5/index.js';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

// Elements whose contents may be replaced by escaped text. Script, style,
// textarea, iframe, select, svg, math and the like are not here on purpose:
// HTML escaping does not make text safe inside them.
const TEXT_OK = new Set(['a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'button', 'caption',
  'cite', 'code', 'data', 'dd', 'del', 'dfn', 'div', 'dt', 'em', 'figcaption', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'i', 'ins', 'kbd', 'label', 'legend', 'li', 'main', 'mark', 'nav', 'p', 'pre', 'q', 's', 'samp', 'section',
  'small', 'span', 'strong', 'sub', 'summary', 'sup', 'td', 'th', 'time', 'title', 'u', 'var']);
const PARAGRAPH_HOLDERS = new Set(['article', 'aside', 'blockquote', 'dd', 'div', 'footer', 'header', 'li', 'main', 'section', 'td']);
const LIST_HOLDERS = new Set(['article', 'aside', 'div', 'dl', 'footer', 'header', 'main', 'nav', 'ol', 'section', 'tbody', 'ul']);
// Markers are refused inside these (and anywhere outside the HTML namespace).
const NO_MARKERS_INSIDE = new Set(['script', 'style', 'template', 'noscript', 'textarea', 'iframe', 'object', 'select', 'title']);

const KNOWN = new Set(['data-edit', 'data-edit-format', 'data-edit-href', 'data-edit-if', 'data-edit-until',
  'data-edit-list', 'data-edit-limit', 'data-edit-item', 'data-edit-empty', 'data-edit-field', 'data-edit-field-href',
  'data-edit-if-field', 'data-edit-field-date', 'data-edit-date-style', 'data-edit-timezone']);
const CONTENT_MARKERS = ['data-edit', 'data-edit-field', 'data-edit-field-date'];

export const escText = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Pages must be UTF-8. Returns { text } or { error }. A byte order mark is kept.
export function decodePage(buf) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    return { error: 'is not valid UTF-8 text. Save it as UTF-8 (the kit supports no other encoding).' };
  }
  return { text };
}

export function readPage(src) {
  const duplicates = [];
  const doc = parseHtml(src, { sourceCodeLocationInfo: true, onParseError(e) {
    if (e.code === 'duplicate-attribute') duplicates.push(e.startOffset);
  } });
  return { src, doc, duplicates };
}

function attrsOf(el) { return el.attrs || []; }
export function getAttr(el, name) {
  const a = attrsOf(el).find((x) => x.name === name);
  return a ? a.value : undefined;
}
const markerNames = (el) => attrsOf(el).filter((a) => a.name.startsWith('data-edit')).map((a) => a.name);
const isEl = (n) => n && n.tagName !== undefined;

function* elements(node, ancestors = []) {
  for (const c of node.childNodes || []) {
    if (isEl(c)) {
      yield [c, ancestors];
      yield* elements(c, [...ancestors, c]);
      if (c.content) yield* elements(c.content, [...ancestors, c]); // <template> contents
    }
  }
}

// ---------------------------------------------------------------------------
// Pass 1: every marker is checked against site-fields.json before any sheet
// value is used. Returns a list of { where, message }.

export function checkMarkers(page, fields, rel, placed) {
  const { doc, duplicates } = page;
  const errors = [];
  const bad = (el, msg) => errors.push({ where: rel, message: `<${el.tagName}${el.sourceCodeLocation ? ` on line ${el.sourceCodeLocation.startLine}` : ''}>: ${msg}` });
  const basics = Object.assign(Object.create(null), Object.fromEntries((fields.basics?.items || []).map((i) => [`basics.${i.key}`, i])));
  const lists = new Map((fields.lists || []).map((l) => [l.key, l]));
  const count = (key) => placed.set(key, (placed.get(key) || 0) + 1);

  // Markers hidden in text the parser does not read as tags would be published
  // silently: refuse them in <noscript> (script and style text is ignored).
  const scanText = (node, inside) => {
    for (const c of node.childNodes || []) {
      if (c.nodeName === '#text' && inside && /data-edit/i.test(c.value)) errors.push({ where: rel, message: `a data-edit marker inside <${inside}> is never filled in. Move it out.` });
      if (isEl(c)) scanText(c, c.tagName === 'noscript' ? 'noscript' : inside);
    }
  };
  scanText(doc, null);

  for (const [el, ancestors] of elements(doc)) {
    if (el.tagName === 'meta' && el.namespaceURI === HTML_NS && !ancestors.some((a) => a.tagName === 'template')) {
      const http = getAttr(el, 'http-equiv')?.trim().toLowerCase() === 'content-type';
      const content = http ? /(?:^|;)\s*charset\s*=\s*['"]?([^;'"\s]+)/i.exec(getAttr(el, 'content') || '')?.[1] : undefined;
      for (const charset of [getAttr(el, 'charset'), content]) {
        if (charset !== undefined && !/^utf-?8$/i.test(charset.trim())) bad(el, `declares the encoding "${charset}". Pages must be UTF-8.`);
      }
    }
    const clock = el.tagName === 'script' && /(?:^|\/)js\/past-events\.js$/.test(getAttr(el, 'src') || '');
    if (clock && getAttr(el, 'data-edit-timezone') === undefined) bad(el, 'add data-edit-timezone so the event script uses the site time zone.');
    const names = markerNames(el);
    if (!names.length) continue;
    const loc = el.sourceCodeLocation;
    if (el.namespaceURI !== HTML_NS) { bad(el, 'markers are only allowed on HTML elements (not inside svg or math).'); continue; }
    const blocked = ancestors.find((a) => NO_MARKERS_INSIDE.has(a.tagName) || a.namespaceURI !== HTML_NS);
    if (blocked) { bad(el, `markers are not allowed inside <${blocked.tagName}>.`); continue; }
    if (!loc || !loc.startTag) { bad(el, 'this marked element is not where the page text puts it (the browser moves it). Fix the HTML around it.'); continue; }
    if (!VOID.has(el.tagName) && !loc.endTag) { bad(el, `the element marked ${names.join(' ')} has no closing tag </${el.tagName}>. Add one; the build will not guess where it ends.`); continue; }
    // A repeated attribute is dropped by the parser but would stay in the page.
    if (duplicates.some((at) => at >= loc.startTag.startOffset && at < loc.startTag.endOffset)) {
      bad(el, 'an attribute is written twice in this marked tag.'); continue;
    }
    for (const n of names) if (!KNOWN.has(n)) bad(el, `"${n}" is not a marker the kit knows. Check its spelling.`);
    if (names.includes('data-edit-timezone') && (!clock || names.length !== 1)) bad(el, 'data-edit-timezone is only for the past-events.js script tag.');

    const listAncestor = [...ancestors].reverse().find((a) => getAttr(a, 'data-edit-list') !== undefined);
    const listDef = listAncestor ? lists.get(getAttr(listAncestor, 'data-edit-list')) : null;
    const inItem = ancestors.some((a) => getAttr(a, 'data-edit-item') !== undefined) || getAttr(el, 'data-edit-item') !== undefined;
    const col = (k) => listDef && listDef.columns.find((c) => c.key === k);

    // Content markers own everything inside them: nothing inside may be marked.
    const owns = CONTENT_MARKERS.filter((n) => getAttr(el, n) !== undefined);
    if (owns.length > 1) bad(el, `${owns.join(' and ')} cannot be on the same element.`);
    if (owns.length && getAttr(el, 'data-edit-list') !== undefined) bad(el, 'a list cannot also be filled with text.');
    if (owns.length) {
      for (const [inner] of elements(el)) if (markerNames(inner).length) { bad(inner, `is marked inside an element whose contents are replaced (${owns[0]}).`); }
    }

    const text = getAttr(el, 'data-edit');
    if (text !== undefined) {
      count(text);
      const def = basics[text];
      if (!def) bad(el, `data-edit="${text}" is not a field in site-fields.json (write basics.<key>).`);
      else if (def.type === 'paragraphs') {
        if (getAttr(el, 'data-edit-format') !== 'paragraphs') bad(el, `data-edit="${text}" holds paragraphs: add data-edit-format="paragraphs" on a block such as <div>.`);
        else if (!PARAGRAPH_HOLDERS.has(el.tagName)) bad(el, 'data-edit-format="paragraphs" must be on a block such as <div> or <section>.');
      } else if (!TEXT_OK.has(el.tagName)) bad(el, `text markers are not allowed on <${el.tagName}>.`);
    }
    const fmt = getAttr(el, 'data-edit-format');
    if (fmt !== undefined && (fmt !== 'paragraphs' || text === undefined || basics[text]?.type !== 'paragraphs')) bad(el, 'data-edit-format="paragraphs" goes only with data-edit on a paragraphs field.');

    if (names.includes('data-edit-href') && names.includes('data-edit-field-href')) {
      bad(el, 'data-edit-href and data-edit-field-href cannot be on the same link.');
    }
    for (const [name, isField] of [['data-edit-href', false], ['data-edit-field-href', true]]) {
      const k = getAttr(el, name);
      if (k === undefined) continue;
      if (el.tagName !== 'a') bad(el, `${name} is only allowed on <a>.`);
      const type = isField ? col(k)?.type : basics[k]?.type;
      if (isField && !inItem) bad(el, `${name} must be inside a data-edit-item.`);
      else if (!['url', 'phone', 'email'].includes(type)) bad(el, `${name}="${k}" points at a field of type "${type}"; links must be url, phone or email fields.`);
      else count(isField ? `list.${listDef.key}.${k}` : k);
    }
    const cond = getAttr(el, 'data-edit-if');
    if (cond !== undefined && !basics[cond]) bad(el, `data-edit-if="${cond}" is not a field in site-fields.json.`);
    const until = getAttr(el, 'data-edit-until');
    if (until !== undefined) {
      if (basics[until]?.type !== 'date') bad(el, `data-edit-until="${until}" must name a date field in site-fields.json.`);
      else count(until);
    }

    for (const [name, needType] of [['data-edit-field', null], ['data-edit-if-field', null], ['data-edit-field-date', 'date']]) {
      const k = getAttr(el, name);
      if (k === undefined) continue;
      if (!inItem || !listDef) { bad(el, `${name} must be inside a data-edit-item.`); continue; }
      const c = col(k);
      if (!c) bad(el, `${name}="${k}" is not a column of the "${listDef.key}" list in site-fields.json.`);
      else if (needType && c.type !== needType) bad(el, `${name}="${k}" must name a date column.`);
      else if (c.type === 'yesno') bad(el, `${name}="${k}" is a Yes or No column and cannot be used in a marker.`);
      else if (name !== 'data-edit-if-field') {
        if (!TEXT_OK.has(el.tagName)) bad(el, `text markers are not allowed on <${el.tagName}>.`);
        else count(`list.${listDef.key}.${k}`);
      }
    }
    const style = getAttr(el, 'data-edit-date-style');
    if (style !== undefined && (style !== 'short' || getAttr(el, 'data-edit-field-date') === undefined)) bad(el, 'data-edit-date-style="short" goes only with data-edit-field-date.');

    const listKey = getAttr(el, 'data-edit-list');
    if (listKey !== undefined) {
      if (!lists.has(listKey)) bad(el, `data-edit-list="${listKey}" is not a list in site-fields.json.`);
      if (listAncestor) bad(el, 'a list inside another list is not supported.');
      if (!LIST_HOLDERS.has(el.tagName)) bad(el, `a list is not allowed on <${el.tagName}>.`);
      const kids = (el.childNodes || []).filter(isEl);
      const items = kids.filter((k) => getAttr(k, 'data-edit-item') !== undefined);
      const empties = kids.filter((k) => getAttr(k, 'data-edit-empty') !== undefined);
      if (items.length !== 1) bad(el, `a list needs exactly one direct child marked data-edit-item (found ${items.length}).`);
      if (empties.length > 1) bad(el, 'a list may have only one data-edit-empty child.');
      if (items.some((k) => empties.includes(k))) bad(el, 'the data-edit-item and data-edit-empty must be different elements.');
      for (const it of items) for (const n of ['data-edit-if', 'data-edit-until', 'data-edit-if-field', ...CONTENT_MARKERS]) if (getAttr(it, n) !== undefined) bad(it, `${n} cannot be on the data-edit-item itself; put it on an element inside.`);
    } else if (getAttr(el, 'data-edit-limit') !== undefined) bad(el, 'data-edit-limit goes only with data-edit-list.');
    const limit = getAttr(el, 'data-edit-limit');
    if (limit !== undefined && !/^[1-9][0-9]?$/.test(limit)) bad(el, 'data-edit-limit must be a whole number from 1 to 99.');
    for (const n of ['data-edit-item', 'data-edit-empty']) {
      if (getAttr(el, n) === undefined) continue;
      const parent = ancestors[ancestors.length - 1];
      if (!parent || getAttr(parent, 'data-edit-list') === undefined) bad(el, `${n} must be a direct child of the element marked data-edit-list.`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Pass 2: fill the markers in. Only marked spans of the original text change.
//
export function renderPage(page, ctx) {
  const { src, doc } = page;
  return region(doc, 0, src.length, null);

  function region(parent, start, end, item) {
    // The outermost marked elements inside parent, in page order.
    const targets = [];
    const collect = (node) => {
      for (const c of node.childNodes || []) {
        if (!isEl(c)) continue;
        if (markerNames(c).length) targets.push(c);
        else collect(c);
      }
    };
    collect(parent);
    let out = '';
    let pos = start;
    for (const el of targets) {
      const loc = el.sourceCodeLocation;
      const s = loc.startOffset;
      const e = loc.endOffset;
      if (s < pos || e > end) { ctx.err(`a marked <${el.tagName}> is out of order in the page; fix the HTML around line ${loc.startLine}`); return src.slice(start, end); }
      out += src.slice(pos, s) + (element(el, item) ?? '');
      pos = e;
    }
    return out + src.slice(pos, end);
  }

  function value(key, item, isField) {
    if (isField) return item ? item[key] : undefined;
    return ctx.basics[key.replace(/^basics\./, '')];
  }

  function element(el, item) {
    const loc = el.sourceCodeLocation;
    // Shown only if filled in / until a date.
    const cond = getAttr(el, 'data-edit-if');
    if (cond !== undefined && !value(cond, item, false)) return null;
    const condField = getAttr(el, 'data-edit-if-field');
    if (condField !== undefined && !value(condField, item, true)) return null;
    const until = getAttr(el, 'data-edit-until');
    if (until !== undefined) { const d = value(until, item, false); if (d && d < ctx.today) return null; }

    const sets = new Map(); // attribute name -> new value (null removes)
    for (const n of markerNames(el)) sets.set(n, null);
    if (sets.has('data-edit-timezone')) sets.set('data-tz', ctx.timezone);
    for (const [name, isField] of [['data-edit-href', false], ['data-edit-field-href', true]]) {
      const k = getAttr(el, name);
      if (k === undefined) continue;
      const type = isField ? ctx.lists[item.__list].columns.find((c) => c.key === k).type : ctx.types[k];
      const href = ctx.hrefFor(type, value(k, item, isField));
      sets.set('href', href || null);
      if (!href) sets.set('tabindex', null);
    }
    let inner = null;
    const text = getAttr(el, 'data-edit') ?? getAttr(el, 'data-edit-field');
    if (text !== undefined) {
      const v = value(text, item, getAttr(el, 'data-edit') === undefined);
      inner = getAttr(el, 'data-edit-format') === 'paragraphs' ? paragraphs(el, v) : escText(v ?? '');
    }
    const dateKey = getAttr(el, 'data-edit-field-date');
    if (dateKey !== undefined) {
      const v = value(dateKey, item, true);
      if (el.tagName === 'time') {
        if (!v) {
          ctx.err(`<time> on line ${loc.startLine}: field "${dateKey}" is blank. Add data-edit-if-field="${dateKey}" to hide this optional date when blank.`);
          return null;
        }
        sets.set('datetime', v);
      }
      inner = v ? escText(getAttr(el, 'data-edit-date-style') === 'short' ? ctx.shortDate(v) : ctx.longDate(v)) : '';
    }
    if (getAttr(el, 'data-edit-item') !== undefined && item && item.__date) sets.set('data-event-date', item.__date);

    const start = startTag(el, sets);
    if (VOID.has(el.tagName)) return start;
    const cs = loc.startTag.endOffset;
    const ce = loc.endTag.startOffset;
    if (inner === null) inner = getAttr(el, 'data-edit-list') !== undefined ? list(el, cs, ce) : region(el, cs, ce, item);
    return start + inner + src.slice(ce, loc.endTag.endOffset);
  }

  // The original start tag with marker attributes removed and changed
  // attributes rewritten in place; untouched attributes keep their exact text.
  function startTag(el, sets) {
    const loc = el.sourceCodeLocation;
    const tagStart = loc.startTag.startOffset;
    const edits = [];
    let lastEnd = tagStart + 1 + el.tagName.length;
    for (const a of attrsOf(el)) {
      const al = loc.attrs[a.name];
      if (!al) continue;
      lastEnd = Math.max(lastEnd, al.endOffset);
      if (!sets.has(a.name)) continue;
      const v = sets.get(a.name);
      sets.delete(a.name);
      if (v === null) {
        let s = al.startOffset;
        while (s > tagStart && /\s/.test(src[s - 1])) s--;
        edits.push([s, al.endOffset, '']);
      } else edits.push([al.startOffset, al.endOffset, `${a.name}="${escAttr(v)}"`]);
    }
    const added = [...sets].filter(([, v]) => v !== null).map(([n, v]) => ` ${n}="${escAttr(v)}"`).join('');
    if (added) edits.push([lastEnd, lastEnd, added]);
    edits.sort((x, y) => x[0] - y[0]);
    let out = '';
    let pos = tagStart;
    for (const [s, e, t] of edits) { out += src.slice(pos, s) + t; pos = e; }
    return out + src.slice(pos, loc.startTag.endOffset);
  }

  // One <p> per line, each reusing the first existing <p ...> start tag.
  function paragraphs(el, v) {
    const loc = el.sourceCodeLocation;
    const cs = loc.startTag.endOffset;
    const ce = loc.endTag.startOffset;
    const inner = src.slice(cs, ce);
    const firstP = (el.childNodes || []).find((c) => c.tagName === 'p' && c.sourceCodeLocation);
    const pStart = firstP ? src.slice(firstP.sourceCodeLocation.startTag.startOffset, firstP.sourceCodeLocation.startTag.endOffset) : '<p>';
    const lead = /^\s*/.exec(inner)[0];
    const tail = inner.length > lead.length ? /\s*$/.exec(inner)[0] : '';
    const paras = String(v ?? '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
    return paras.map((p) => `${lead}${pStart}${escText(p)}</p>`).join('') + tail;
  }

  function list(el, cs, ce) {
    const def = ctx.lists[getAttr(el, 'data-edit-list')];
    let items = ctx.listItems[def.key] || [];
    const limit = getAttr(el, 'data-edit-limit');
    if (limit !== undefined) items = items.slice(0, Number(limit));
    const kids = (el.childNodes || []).filter(isEl);
    const template = kids.find((k) => getAttr(k, 'data-edit-item') !== undefined);
    const empty = kids.find((k) => getAttr(k, 'data-edit-empty') !== undefined);
    const wsBefore = (node) => {
      const s = node.sourceCodeLocation.startOffset;
      let i = s;
      while (i > cs && /[ \t\r\n]/.test(src[i - 1])) i--;
      return [i, s];
    };
    const pieces = []; // [start, end, replacement] within the list's contents
    const [ti, ts] = wsBefore(template);
    const indent = src.slice(ti, ts);
    if (items.length) {
      const copies = items.map((it) => element(template, { ...it, __list: def.key, __date: def.dateKey ? it[def.dateKey] : undefined }));
      pieces.push([ts, template.sourceCodeLocation.endOffset, copies.join(indent)]);
      if (empty) pieces.push([empty.sourceCodeLocation.startOffset, empty.sourceCodeLocation.endOffset, '']);
    } else {
      pieces.push([ts, template.sourceCodeLocation.endOffset, '']);
      if (empty) pieces.push([empty.sourceCodeLocation.startOffset, empty.sourceCodeLocation.endOffset, element(empty, null) ?? '']);
    }
    // Everything else in the list (fixed items, comments) is copied, with its
    // own markers filled in.
    pieces.sort((a, b) => a[0] - b[0]);
    let out = '';
    let pos = cs;
    for (const [s, e, t] of pieces) {
      out += regionSkipping(el, pos, s, [template, empty]) + t;
      pos = e;
    }
    return out + regionSkipping(el, pos, ce, [template, empty]);
  }

  function regionSkipping(parent, start, end, skip) {
    const fake = { childNodes: (parent.childNodes || []).filter((c) => !skip.includes(c) && (!c.sourceCodeLocation || (c.sourceCodeLocation.startOffset >= start && c.sourceCodeLocation.endOffset <= end))) };
    return region(fake, start, end, null);
  }
}

// After rendering: no marker may be left in the published page.
export function leftoverMarkers(html) {
  const found = [];
  for (const [el] of elements(parseHtml(html))) for (const n of markerNames(el)) found.push(`${n}="${getAttr(el, n)}" on <${el.tagName}>`);
  return found;
}
