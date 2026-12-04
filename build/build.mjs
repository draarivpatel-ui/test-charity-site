#!/usr/bin/env node
// Builds the published website from the hand-built pages in site/ and what the
// charity typed in its Google Sheet (content/sheet.json).
//
// Only elements marked with data-edit* attributes change; every other byte of
// every page is copied as it is. If anything breaks a rule, the build stops
// with exit code 1 before writing anything, so the last good website stays
// online. Usage:
//
//   node build/build.mjs [--out dist] [--today YYYY-MM-DD] [--check]
//
// Needs Node 20.19 or newer. The only outside code is parse5 (the HTML
// standard's parser), copied into build/vendor with its licence; nothing is
// installed at build time.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, copyFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname, extname, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { decodePage, readPage, checkMarkers, renderPage, leftoverMarkers } from './lib/html.mjs';
import { todayIn, longDate, shortDate } from './lib/dates.mjs';

const require = createRequire(import.meta.url);
const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i === -1 ? fallback : args[i + 1]; };
const CHECK_ONLY = args.includes('--check');
const warnings = [];
const OUT_NAME = opt('--out', 'dist');
const OUT = resolve(ROOT, OUT_NAME || 'dist');
const inputs = ['site', 'content', 'shared', 'build', '.github'].map((d) => join(ROOT, d));
const overlaps = (a, b) => {
  a = a.toLowerCase(); b = b.toLowerCase();
  return a === b || a.startsWith(b + sep) || b.startsWith(a + sep);
};
const entry = resolve(process.argv[1]);
if (realpathSync(entry) !== join(realpathSync(join(dirname(entry), '..')), 'build', 'build.mjs')) {
  fail([{ where: 'build', message: 'run the real build script in this repository, not a link.' }]);
}
if (!/^dist(?:-[a-z0-9-]+)?$/.test(OUT_NAME || '') || inputs.some((p) => overlaps(p, OUT))) {
  fail([{ where: '--out', message: 'Use a fresh folder named dist or dist- followed by a new name. Never use a source path.' }]);
}
if (!CHECK_ONLY && readdirSync(ROOT).some((n) => n.toLowerCase() === OUT_NAME.toLowerCase())) {
  fail([{ where: '--out', message: 'The output folder already exists. Pick a new name such as dist-next; nothing was replaced.' }]);
}
for (const dir of ['site', 'content', 'shared', 'build/lib', 'build/vendor']) plain(dir, 'directory');
const SiteRules = require(plain('shared/rules.js', 'file'));

let fields;
try { fields = readJson('site-fields.json'); } catch (e) { fail([{ where: 'site-fields.json', message: `could not be read (${e.message})` }]); }
if (fields.rules_version !== SiteRules.version) {
  fail([{ where: 'site-fields.json', message: `says rules_version "${fields.rules_version}" but shared/rules.js is "${SiteRules.version}". Update them together.` }]);
}
let TODAY;
try {
  if (!fields.timezone) throw new Error('Set a site time zone such as America/Chicago.');
  TODAY = opt('--today', todayIn(fields.timezone));
  if (SiteRules.parseDate(TODAY) !== TODAY) throw new Error('Use YYYY-MM-DD as the build date.');
} catch (e) { fail([{ where: 'Build date', message: e.message }]); }

// 1. Check what the sheet says, with the very same rules the sheet uses.
let sheet;
try { sheet = readJson('content/sheet.json'); }
catch (e) { fail([{ where: 'content/', message: `could not read the public content (${e.message})` }]); }
const result = SiteRules.check(sheet.tables || {}, fields, { today: TODAY });
warnings.push(...result.warnings);
if (result.errors.length) fail(result.errors);
const content = result.content;

// 2. Read every page and check every marker BEFORE using any sheet value.
const siteDir = join(ROOT, 'site');
const pages = [];
const copies = [];
const devErrors = [];
for (const file of listFiles(siteDir, devErrors)) {
  const rel = relative(siteDir, file).split(sep).join('/');
  if (extname(file).toLowerCase() === '.html') pages.push(rel);
  else copies.push(rel);
}
if (!pages.includes('index.html')) devErrors.push({ where: 'site/', message: 'has no index.html, so the website would have no home page.' });
const parsed = new Map();
const placed = new Map();
for (const rel of pages) {
  const decoded = decodePage(readFileSync(join(siteDir, rel)));
  if (decoded.error) { devErrors.push({ where: rel, message: decoded.error }); continue; }
  const page = readPage(decoded.text);
  devErrors.push(...checkMarkers(page, fields, rel, placed));
  parsed.set(rel, page);
}
if (devErrors.length) fail(devErrors);
const groups = [{ tab: fields.basics?.tab, prefix: 'basics', columns: fields.basics?.items || [] },
  ...(fields.lists || []).map((list) => ({ ...list, prefix: `list.${list.key}` }))];
for (const { tab, prefix, columns } of groups) for (const f of columns) {
  if (f.type === 'yesno') continue; // Approval switches are not page content.
  const count = placed.get(`${prefix}.${f.key}`) || 0;
  const where = `${tab}, "${f.label}"`;
  if (!count) devErrors.push({ where, message: 'has no placement in the website pages. Add a marker for this field.' });
  else if (f.placements !== undefined && f.placements !== count) {
    devErrors.push({ where, message: `expected ${f.placements} placements in the website pages, but found ${count}. Check the markers.` });
  }
}
if (devErrors.length) fail(devErrors);

// 3. Fill the markers in.
const types = Object.fromEntries((fields.basics?.items || []).map((i) => [`basics.${i.key}`, i.type]));
const listDefs = Object.fromEntries((fields.lists || []).map((l) => [l.key, l]));
const out = new Map();
for (const [rel, page] of parsed) {
  const ctx = {
    basics: content.basics, listItems: content.lists, lists: listDefs, types, today: TODAY, timezone: fields.timezone,
    longDate, shortDate, hrefFor: SiteRules.hrefFor,
    err: (message) => devErrors.push({ where: rel, message }),
  };
  const html = renderPage(page, ctx);
  for (const m of leftoverMarkers(html)) devErrors.push({ where: rel, message: `marker ${m} is still in the built page.` });
  out.set(rel, html);
}
if (devErrors.length) fail(devErrors);

if (CHECK_ONLY) {
  report();
  process.exit(0);
}

// Never replace or swap an existing folder, including a prior successful build.
let created = false;
try {
  mkdirSync(OUT);
  created = true;
  for (const rel of copies) {
    if (/(^|\/)\./.test(rel) || /\.md$/i.test(rel)) continue;
    if (/^status\.json$/i.test(rel)) throw new Error(`${rel} is reserved for the build.`);
    copyFileSync(join(siteDir, rel), target(rel));
  }
  for (const [rel, html] of out) writeFileSync(target(rel), html, 'utf8');
  writeFileSync(target('status.json'), JSON.stringify({
    content_version: hash(SiteRules.versionText(sheet.tables)),
    commit: process.env.GITHUB_SHA || null,
    built_for_date: TODAY,
  }, null, 2) + '\n');
  if (!existsSync(join(OUT, 'robots.txt'))) writeFileSync(target('robots.txt'), 'User-agent: *\nAllow: /\n');
} catch (e) {
  if (created) rmSync(OUT, { recursive: true, force: true });
  fail([{ where: OUT_NAME, message: e.message }]);
}
report();

function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function readJson(rel) { return JSON.parse(readFileSync(plain(rel, 'file'), 'utf8')); }
function target(rel) {
  const path = join(OUT, rel);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

function plain(rel, kind) {
  let current = ROOT;
  const parts = rel.split('/');
  for (const [i, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    const dir = i < parts.length - 1 || kind === 'directory';
    if (!stat || (dir ? !stat.isDirectory() : !stat.isFile()) || realpathSync(current) !== current) {
      fail([{ where: rel, message: `requires a plain ${dir ? 'directory' : 'file'} (no links): ${relative(ROOT, current)}.` }]);
    }
  }
  return current;
}

function listFiles(dir, errors) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) errors.push({ where: relative(ROOT, p), message: 'is a link to another file; copy the real file in instead.' });
    else if (name.startsWith('.')) continue;
    else if (st.isDirectory()) found.push(...listFiles(p, errors));
    else if (st.isFile()) found.push(p);
  }
  return found.sort();
}

// Every message is printed as one safe line: no line breaks or control
// characters, and never a line starting with "::" (a GitHub runner command).
function oneLine(s) {
  return String(s).slice(0, 500).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ');
}
function fail(errors) {
  const lines = errors.map((e) => `  - ${oneLine(`${e.where}: ${e.message}`)}`);
  console.error('THE WEBSITE WAS NOT UPDATED. The last good version stays online.');
  for (const l of lines) console.error(l);
  if (process.env.GITHUB_ACTIONS) {
    for (const e of errors) console.log(`::error title=Website not updated::${oneLine(`${e.where}: ${e.message}`).replace(/%/g, '%25')}`);
  }
  process.exit(1);
}

function report() {
  console.log(`Built ${pages.length} page(s) for ${TODAY}${CHECK_ONLY ? ' (check only, nothing written)' : ` into ${relative(ROOT, OUT)}`}.`);
  for (const w of warnings) console.log(`  note: ${oneLine(`${w.where}: ${w.message}`)}`);
}
