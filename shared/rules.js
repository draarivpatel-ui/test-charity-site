/*
 * The one set of rules for what a volunteer may type into the website sheet.
 *
 * The same file runs in two places:
 *   1. In the charity's standalone Apps Script project, before anything is sent,
 *      so the volunteer sees problems in the "Website status" tab right away.
 *   2. In the GitHub build, again, so nothing that breaks these rules is ever
 *      published even if the sheet side is bypassed.
 *
 * Plain JavaScript with no imports: Apps Script cannot load modules, Node can
 * load this with require() or import.
 *
 * check(tables, fields, options) -> { content, errors, warnings, published, elapsed }
 *   tables:  { "Basics": [[header...], [row...], ...], "Events": [...], ... }
 *            exactly what the sheet holds, one array of rows per tab.
 *   fields:  the site's site-fields.json (which rows and tabs exist, their types).
 *   options: { today, sources } (the site-local day and optional Sheets cell source problems).
 * Errors block new content. The public snapshot contains only approved values.
 *
 * VERSION must equal "rules_version" in site-fields.json. The sheet script and
 * the build both refuse to run when they differ, so an old copy in Google can
 * never send what a newer build refuses (or the other way round).
 * google-side/Rules.gs is generated from this file by tools/make-google-files.mjs.
 */
var SiteRules = (function () {
  'use strict';

  var VERSION = '2026-12-04.r4';
  var SCAN_ROWS = 200; // rows read per list tab; more than this is an error that names the fix

  var LIMITS = { text: 200, paragraphs: 1200, url: 500, phone: 30, email: 120, date: 40 };

  function str(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  }

  // ---- single values -------------------------------------------------------

  var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function realDate(y, m, d) {
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return y + '-' + pad(m) + '-' + pad(d);
  }

  function parseDate(raw) {
    var s = String(raw).trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1');
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m) return realDate(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/.exec(s);
    if (m) return realDate(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
    s = s.replace(/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s+/, '');
    m = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
    if (m) {
      for (var i = 0; i < 12; i++) {
        if (MONTHS[i] === m[1] || (m[1].length >= 3 && MONTHS[i].indexOf(m[1]) === 0)) return realDate(+m[3], i + 1, +m[2]);
      }
    }
    return null;
  }

  function phoneDigits(s) { return String(s).replace(/\D/g, ''); }

  // Anything that looks like a web page tag is refused: it is never what a
  // volunteer means to type, and refusing it keeps the rule simple to explain.
  var TAG = /<\s*[a-z!\/?]/i;

  // Returns { value } or { error } for one typed value of a given type.
  function checkValue(type, raw, label, opts) {
    var v = str(raw);
    var limit = (opts && opts.max) || LIMITS[type] || LIMITS.text;
    if (v.length > limit) return { error: 'is ' + v.length + ' letters long. The most that fits is ' + limit + '. Please shorten it.' +
      (type === 'date' ? ' Type the date like 12/31/2026.' : '') };
    var quote = '"' + (v.length > 80 ? v.slice(0, 77) + '...' : v) + '"';
    if (v === '') return { value: '' };
    if (/\b(?:drive\.google\.com\/|docs\.google\.com\/(?:file\/d\/|open\?|uc\?))/i.test(v)) {
      return { error: 'contains a private Drive link. Use a public website address instead.' };
    }
    if (type === 'date') {
      var iso = parseDate(v);
      if (!iso) return { error: quote + ' is not a date the website understands. Type it like 12/31/2026.' };
      return { value: iso };
    }
    if (TAG.test(v)) return { error: 'contains a < sign followed by letters, which websites treat as code. Please remove the < and > signs.' };
    if (type === 'text' && v.indexOf('\n') !== -1) return { error: 'should be one line. Please remove the line breaks.' };
    if (type === 'phone') {
      var d = phoneDigits(v);
      if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
      if (d.length !== 10) return { error: quote + ' does not look like a phone number. It needs 10 digits, like (713) 555-0100.' };
      return { value: '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) };
    }
    if (type === 'email') {
      // One bare mailbox: no ?, #, &, %, / or = (they would add headers or
      // recipients to a mailto: link), a dotted domain.
      if (!/^[A-Za-z0-9._+\-']+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/.test(v) || /\.\.|^\.|\.@|@\.|@-|-\./.test(v)) return { error: quote + ' does not look like an email address, like info@example.org.' };
      return { value: v.toLowerCase() };
    }
    if (type === 'url') {
      if (/^www\./i.test(v)) v = 'https://' + v;
      if (!/^https:\/\/[a-z0-9.\-]+\.[a-z]{2,}(:\d+)?(\/[^\s<>"]*)?$/i.test(v)) {
        if (/^http:\/\//i.test(v)) return { error: quote + ' starts with http:// . Please use the https:// address (copy it from the address bar).' };
        return { error: quote + ' is not a full web address. Copy it from the address bar; it must start with https://' };
      }
      var hosts = opts && opts.hosts;
      if (hosts && hosts.length) {
        var host = /^https:\/\/([^\/:?#]+)/i.exec(v)[1].toLowerCase();
        var okHost = false;
        for (var h = 0; h < hosts.length; h++) if (host === String(hosts[h]).toLowerCase()) okHost = true;
        if (!okHost) return { error: quote + ' is not on this website\'s list of allowed sites for this link. Check the address, or ask the website admin to add it.' };
      }
      var addresses = opts && opts.addresses;
      if (addresses && addresses.length && addresses.indexOf(v) === -1) {
        return { error: quote + ' is not one of this website\'s approved addresses for this link. Check it, or ask the website admin to add it.' };
      }
      return { value: v };
    }
    return { value: v };
  }

  // The link a checked email or phone value becomes.
  function hrefFor(type, value) {
    if (!value) return '';
    if (type === 'phone') return 'tel:+1' + phoneDigits(value).slice(-10);
    if (type === 'email') {
      var at = value.lastIndexOf('@');
      return 'mailto:' + encodeURIComponent(value.slice(0, at)) + '@' + value.slice(at + 1);
    }
    return value;
  }

  // ---- whole sheet ---------------------------------------------------------

  function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  function check(tables, fields, options) {
    options = options || {};
    var today = options.today || '';
    var errors = [];
    var warnings = [];
    var content = { basics: {}, lists: {} };
    var published = {};
    var elapsed = 0;
    var expired = [];
    function err(where, msg) { errors.push({ where: where, message: msg }); }
    function warn(where, message) { warnings.push({ where: where, message: message }); }
    function tab(name) {
      if (has(tables, name)) return tables[name];
      err(name + ' tab', 'is missing from the sheet. Ask the website admin to restore it from version history.');
      return null;
    }
    function source(name, row, col) { return options.sources?.[name]?.[row]?.[col]; }
    function notLiteral(name, row, col, where) {
      var problem = source(name, row, col);
      if (problem) err(where, problem);
      return Boolean(problem);
    }
    function show(name, row, col, where) {
      if (notLiteral(name, row, col, where)) return false;
      var flag = tables[name][row][col];
      if (flag !== '' && flag !== undefined && flag !== 'Yes' && flag !== 'No') {
        warn(where, 'The row is not shown. Pick Yes or No from the dropdown.');
      }
      return flag === 'Yes';
    }
    function value(name, row, col, where, field) {
      if (notLiteral(name, row, col, where)) return undefined;
      var res = checkValue(field.type, tables[name][row][col], field.label, field);
      if (res.error) err(where, res.error);
      else if (field.required && res.value === '') err(where, 'is empty. The website needs this, so please fill it in.');
      else return res.value;
    }

    if (fields.basics) {
      var basics = fields.basics;
      var rows = tab(basics.tab);
      var out = published[basics.tab] = [['Item', 'What the website says']];
      var labelRow = function (label) { return rows.findIndex(function (r, i) { return i > 0 && norm(r[0]) === norm(label); }); };
      var place = function (label, r) { return basics.tab + ', "' + label + '"' + (r > 0 ? ' (row ' + (r + 1) + ')' : ''); };
      var grouped = new Set();
      if (rows) (basics.optional || []).forEach(function (block) {
        var r = labelRow(block.show);
        var visible = r > 0 && show(basics.tab, r, 1, place(block.show, r));
        if (visible && notLiteral(basics.tab, r, 0, place(block.show, r) + ', label')) visible = false;
        var primary = basics.items.find(function (f) { return f.key === block.keys[0]; });
        var main = primary && labelRow(primary.label);
        if (visible && main > 0 && !source(basics.tab, main, 1) && !str(rows[main][1])) visible = false;
        if (visible && block.until) {
          var date = basics.items.find(function (f) { return f.key === block.until; });
          var d = date && labelRow(date.label);
          var check = d > 0 && !source(basics.tab, d, 1) && checkValue('date', rows[d][1], date.label, date);
          if (check && check.value && check.value < today) {
            elapsed++;
            visible = false;
            var values = block.keys.map(function (key) {
              var f = basics.items.find(function (item) { return item.key === key; });
              var i = f ? labelRow(f.label) : -1;
              if (i < 0 || source(basics.tab, i, 1)) return null;
              return checkValue(f.type, rows[i][1], f.label, f).value ?? str(rows[i][1]);
            });
            expired.push({ key: block.keys[0], text: canonical([check.value, values]), where: place(date.label, d),
              message: 'The ' + (primary?.label || 'item').toLowerCase() + ' is not showing because this date has passed. Set a new date.' });
          }
        }
        block.keys.forEach(function (key) { if (!visible) grouped.add(key); });
        if (visible) out.push([block.show, 'Yes']);
      });
      if (rows) basics.items.forEach(function (f) {
        if (grouped.has(f.key)) return;
        var r = labelRow(f.label);
        var where = place(f.label, r);
        if (f.approval === 'donate' || f.key === 'donate') {
          var nonempty = function (list) { return Array.isArray(list) && list.length && list.every(function (s) { return typeof s === 'string' && s.length; }); };
          if (f.type !== 'url' || !nonempty(f.hosts) || !nonempty(f.addresses)) { err(where, 'the admin must set approved hosts and exact donation addresses in site-fields.json.'); return; }
        }
        if (r < 0) { err(where, 'this row is missing. Ask the website admin to restore it.'); return; }
        if (notLiteral(basics.tab, r, 0, where + ', label')) return;
        var v = value(basics.tab, r, 1, where, f);
        if (v !== undefined) { content.basics[f.key] = v; out.push([f.label, v]); }
      });
    }

    (fields.lists || []).forEach(function (list) {
      var name = list.tab;
      var rows = tab(name);
      var out = content.lists[list.key] = [];
      var pub = published[name] = [list.columns.map(function (c) { return c.label; })];
      if (!rows) return;
      var scan = list.scan_rows || SCAN_ROWS;
      var head = (rows[0] || []).map(norm);
      var cols = list.columns.map(function (c) { return head.indexOf(norm(c.label)); });
      var flag = list.columns.findIndex(function (c) { return c.type === 'yesno'; });
      if (flag < 0) { err(name + ' tab', 'the admin must declare its Show on website column.'); return; }
      cols.forEach(function (c, j) {
        if (c < 0) err(name + ' tab', 'the column "' + list.columns[j].label + '" is missing. Ask the website admin to restore it.');
      });
      if (cols.includes(-1)) return;
      if (cols.map(function (c, j) { return notLiteral(name, 0, c, name + ' tab, "' + list.columns[j].label + '" heading'); }).some(Boolean)) return;
      var date = list.columns.findIndex(function (c) { return c.key === list.dateKey; });
      var past = 0;
      for (var r = 1; r < Math.min(rows.length, scan + 1); r++) {
        var where = name + ', row ' + (r + 1) + ', "';
        if (!show(name, r, cols[flag], where + list.columns[flag].label + '"')) continue;
        var dv = date >= 0 && !source(name, r, cols[date]) && checkValue('date', rows[r][cols[date]], '', list.columns[date]).value;
        if (dv && dv < today) { past++; continue; }
        var item = {};
        var n = errors.length;
        var cells = list.columns.map(function (c, j) {
          if (j === flag) return 'Yes';
          return item[c.key] = value(name, r, cols[j], where + c.label + '"', c);
        });
        if (errors.length !== n) continue;
        if (list.max && out.length >= list.max) { err(name + ' tab', 'has more rows than fit. The website has room for ' + list.max + '. Set "Show on website" to No on some.'); break; }
        out.push(item);
        pub.push(cells);
      }
      elapsed += past;
      if (past) warn(name + ' tab', past + ' past row(s) are no longer shown on the website.');
      if (date >= 0) {
        out.sort(function (a, b) { return a[list.dateKey].localeCompare(b[list.dateKey]); });
        var sorted = pub.slice(1).sort(function (a, b) { return a[date].localeCompare(b[date]); });
        published[name] = [pub[0]].concat(sorted);
      }
    });

    return { content: content, errors: errors, warnings: warnings, published: published, elapsed: elapsed, expired: expired };
  }

  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }

  // JSON with keys sorted, so the same content always gives the same text
  // (used for "has anything changed" and for the version the build publishes).
  function canonical(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    var keys = Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
  }

  // The text whose SHA-256 is the content version: the build writes it to
  // status.json and the sheet script compares it with what it sent.
  function versionText(tables) { return canonical({ tables: tables || {} }); }

  return {
    version: VERSION, scanRows: SCAN_ROWS, check: check, checkValue: checkValue, parseDate: parseDate,
    hrefFor: hrefFor, canonical: canonical, versionText: versionText, norm: norm
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SiteRules;
