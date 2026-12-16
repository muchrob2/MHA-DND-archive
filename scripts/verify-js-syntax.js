#!/usr/bin/env node
// Parse-check every page's JavaScript.
//
// This check was impossible before the page logic was extracted out of the
// HTML: a syntax error inside a <script> block is invisible to any tool that
// isn't a browser, so a typo could reach production and simply break the page
// on load. Now that each page's code is a real .js file, parsing it is trivial
// and cheap -- so it runs on every deploy.
//
// It parses; it does not execute. Nothing here touches Firestore or the DOM.
//
//   node scripts/verify-js-syntax.js

const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');

// Every .js the site actually ships, excluding this tooling directory.
function collect(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'scripts') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = collect(repoRoot).sort();
if (!files.length) {
  console.error('FAIL — no .js files found; has the layout changed?');
  process.exit(1);
}

let bad = 0;
for (const file of files) {
  const rel = path.relative(repoRoot, file);
  const src = fs.readFileSync(file, 'utf8');
  try {
    // new Function parses without running. Page scripts are classic scripts,
    // which is exactly the grammar this validates against.
    new Function(src);
    console.log(`PASS — ${rel} (${src.length.toLocaleString()} chars)`);
  } catch (e) {
    bad++;
    console.log(`FAIL — ${rel}: ${e.message}`);
  }
}

/* ── Scripts that share a page must not redeclare each other's globals ──

   Every file can parse on its own and a page can still die on load. Classic
   scripts on one page share one global scope, and a top-level let / const /
   class may not reuse a name another script already declared there. The
   browser rejects the whole second file with a SyntaxError — Chrome says
   "Identifier 'x' has already been declared", Safari "Can't create duplicate
   variable that shadows a global property" — and nothing in it runs.

   That is what left the Story page stuck on "Loading the story…" in every
   browser: campaign.js gained a global function currentCampaignId(), and
   campaigns.js already had `let currentCampaignId` for the open module.
   Each file passed the check above.

   Top-level declarations are read at column 0, which is how every page
   script here is written. Two `function` or `var` declarations of one name
   are legal (the later one wins), so only a clash involving let, const or
   class is reported. */
const LEXICAL = new Set(['let', 'const', 'class']);
const topLevel = (src) => {
  const out = new Map();
  for (const m of src.matchAll(/^(?:async\s+)?(let|const|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    if (!out.has(m[2])) out.set(m[2], m[1].replace('*', ''));
  }
  return out;
};

const pages = fs.readdirSync(repoRoot).filter(f => f.endsWith('.html'))
  .concat(fs.readdirSync(path.join(repoRoot, 'CLASS-1A'))
    .filter(f => f.endsWith('.html')).map(f => 'CLASS-1A/' + f));

const clashes = [];
for (const page of pages) {
  const dir = path.dirname(page);
  const html = fs.readFileSync(path.join(repoRoot, page), 'utf8');
  const declared = new Map();   // name -> [file, kind]
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+\.js)"/g)) {
    const rel = path.join(dir, m[1]);
    const full = path.join(repoRoot, rel);
    if (!fs.existsSync(full)) continue;   // CDN scripts and the like
    for (const [name, kind] of topLevel(fs.readFileSync(full, 'utf8'))) {
      const prior = declared.get(name);
      if (!prior) { declared.set(name, [rel, kind]); continue; }
      if (LEXICAL.has(kind) || LEXICAL.has(prior[1])) {
        clashes.push(`${page}: ${name} is ${prior[1]} in ${prior[0]} and ${kind} in ${rel}`);
      }
    }
  }
}
if (clashes.length) {
  bad++;
  console.log('FAIL — scripts on one page redeclare a global, so the browser refuses to run the later file:\n        '
    + clashes.join('\n        ') + '\n        → rename one of them');
} else {
  console.log(`PASS — no page loads two scripts that redeclare a global (${pages.length} pages)`);
}

console.log(bad ? `>>> ${bad} check(s) failed` : `>>> all ${files.length} shipped .js files parse, and no page's scripts collide`);
process.exit(bad ? 1 : 0);
