#!/usr/bin/env node
// Regression check for the update notes (updates.json + updates.html/js).
//
// The notes are hand-written prose about releases that really happened, and
// the whole value of them is that the second half of that sentence stays
// true. So:
//   1. Every entry's version, build, date and commit are checked against the
//      actual git history — the deploy stamps version.json as
//      1.0.<commit count>, so an entry's version is checkable, not a claim.
//   2. Newest first, no duplicates, no gaps in the shape.
//   3. Every tag is one the file declares, so the filter row can never offer
//      a tag nothing carries or miss one that something does.
//   4. The page escapes what it prints and reads the file it says it reads.
//   5. The dashboard links to it, since a page nothing links to is a page
//      nobody opens.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(repoRoot, p), 'utf8');
const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();

/* "This stamp is correct" has to mean the same thing here as it does in
   restamp-updates.js, or the two disagree about which entries need placing
   and both behave oddly. It means: the SHA resolves, it is ON this branch,
   and the build, date and version it implies are the ones recorded.

   ⚠ The ancestor test is the half that is easy to leave out, and leaving it
   out is subtle rather than harmless: a squash-merged branch's commits still
   resolve in any clone that still has the branch, with their old counts
   intact, so a stranded entry reads as perfectly fine locally and fails only
   on CI, where the branch was never fetched. A local squash-merge rehearsal
   is what found that. A commit that is not an ancestor of HEAD did not ship
   the release, whoever still has it. */
const isAncestor = (sha) => {
  try { execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: repoRoot, stdio: 'ignore' }); return true; }
  catch { return false; }
};
function stampIsCorrect(u) {
  let sha;
  try { sha = git('rev-parse', '--short', u.commit); } catch { return false; }
  if (!sha.startsWith(u.commit) && !u.commit.startsWith(sha)) return false;
  if (!isAncestor(u.commit)) return false;
  return Number(git('rev-list', '--count', u.commit)) === u.build
    && git('log', '-1', '--format=%ad', '--date=short', u.commit) === u.date
    && u.version === `1.0.${u.build}`;
}

let failures = 0;
function check(label, cond, detail) {
  if (cond) { console.log('PASS — ' + label); return; }
  failures++;
  console.error('FAIL — ' + label + (detail ? '\n        ' + detail : ''));
}

const doc = JSON.parse(read('updates.json'));
const updates = doc.updates || [];

/* ── 1. the shape ── */
{
  check('there are update notes to read', updates.length >= 5, updates.length + ' entries');
  check('the file declares the tags it uses', Array.isArray(doc.tags) && doc.tags.length >= 3);

  const bad = updates.filter(u =>
    !u.version || !Number.isInteger(u.build) || !u.date || !u.commit || !u.title
    || !Array.isArray(u.items) || !u.items.length || !Array.isArray(u.tags) || !u.tags.length);
  check('every entry has a version, a build, a date, a commit, a title, tags and at least one line',
    bad.length === 0, bad.map(u => u.version || '(no version)').join(', '));

  const versions = updates.map(u => u.version);
  check('no two entries claim the same release', new Set(versions).size === versions.length,
    versions.filter((v, i) => versions.indexOf(v) !== i).join(', '));

  const builds = updates.map(u => u.build);
  check('they are newest first', builds.every((b, i) => i === 0 || b < builds[i - 1]),
    builds.join(' '));

  const strayTag = updates.flatMap(u => u.tags.filter(t => !doc.tags.includes(t)));
  check('every tag on an entry is one the file declares',
    strayTag.length === 0, [...new Set(strayTag)].join(', '));
  const unusedTag = doc.tags.filter(t => !updates.some(u => u.tags.includes(t)));
  check('and every declared tag is carried by something',
    unusedTag.length === 0, unusedTag.join(', '));

  const longLine = updates.flatMap(u => u.items.filter(i => i.length > 320));
  check('each line is a summary rather than a commit message',
    longLine.length === 0, longLine.map(l => l.slice(0, 60) + '…').join('\n        '));
  const emptyLine = updates.flatMap(u => u.items.filter(i => i.trim().length < 15));
  check('and none of them is empty', emptyLine.length === 0, JSON.stringify(emptyLine));
}

/* ── 2. against the history ──
   A squash merge invalidates a stamp the moment it lands: the commits the
   note was written against become one, so its SHA stops existing and the
   commit count drops. Nothing on the branch can prevent that, so this check
   used to fail on main one commit after a PR that was green — every single
   time a PR carried a note. And because the deploy job needs this one, the
   deploy was skipped with it, so the notes only reached the site on the
   follow-up commit that repaired them by hand.

   So the question is no longer "is every stamp correct right now". It is "is
   every stamp either correct, or exactly placeable" — because the deploy
   re-stamps the notes into the artifact before publishing them (pages.yml,
   which has always done the same to version.json), so what the reader gets
   is the placed stamp either way.

   The placing is not reimplemented here. restamp-updates.js is asked to
   resolve a copy, and the invariants below are then checked against what it
   produced, so there is one implementation of "which commit shipped this"
   and this file cannot drift from the thing the deploy runs. */
{
  /* Resolve only when something actually needs it: on a branch, and on a
     clean main, every stamp is already correct and no child process runs. */
  const stale = updates.filter(u => !stampIsCorrect(u));
  let resolved = updates;
  let placing = null;
  if (stale.length) {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mha-updates-')), 'resolved.json');
    placing = spawnSync(process.execPath,
      [path.join(repoRoot, 'scripts/restamp-updates.js'), '--write', '--out', out],
      { cwd: repoRoot, encoding: 'utf8' });
    check('every squash-stranded entry can be placed on a commit that really shipped it',
      placing.status === 0,
      (placing.stderr || placing.stdout || '').trim().split('\n').join('\n        ')
      + '\n        → an entry nothing can be matched to is a real failure: give it a'
      + '\n          "pr" field, or fix its commit by hand.');
    if (placing.status === 0) {
      resolved = JSON.parse(fs.readFileSync(out, 'utf8')).updates || [];
      console.log('     note — ' + stale.length + ' entr' + (stale.length === 1 ? 'y was' : 'ies were')
        + ' stranded by a squash merge and will be re-stamped by the deploy.'
        + '\n            `node scripts/restamp-updates.js --write` tidies the committed copy.');
    }
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }

  const wrong = [];
  for (const u of resolved) {
    let sha, build, date;
    try {
      sha = git('rev-parse', '--short', u.commit);
      build = Number(git('rev-list', '--count', u.commit));
      date = git('log', '-1', '--format=%ad', '--date=short', u.commit);
    } catch {
      wrong.push(`${u.version}: commit ${u.commit} is not in this repository`);
      continue;
    }
    if (!u.commit.startsWith(sha) && !sha.startsWith(u.commit)) wrong.push(`${u.version}: commit ${u.commit} resolves to ${sha}`);
    else if (!isAncestor(u.commit)) wrong.push(`${u.version}: commit ${u.commit} is not on this branch, so it shipped nothing`);
    if (build !== u.build) wrong.push(`${u.version}: build says ${u.build}, git says ${build}`);
    if (`1.0.${build}` !== u.version) wrong.push(`${u.version}: the deploy would have stamped 1.0.${build}`);
    if (date !== u.date) wrong.push(`${u.version}: date says ${u.date}, commit is ${date}`);
  }
  check('every entry matches the commit that shipped it, once placed',
    wrong.length === 0,
    wrong.join('\n        ')
    + (wrong.length
      ? '\n        → these survived the placing above, so they are wrong in a way a '
        + 'squash\n          merge does not explain. Check the entry by hand.'
      : ''));

  // The newest entry should be the tip, or the notes are behind the code.
  // Also on the placed view: a stranded stamp counts the branch commits a
  // squash threw away, so it can read as *ahead* of main, which is the second
  // way this section used to go red on a merge rather than on a mistake.
  const head = Number(git('rev-list', '--count', 'HEAD'));
  const newest = resolved.reduce((m, u) => Math.max(m, u.build), 0);
  check('the newest entry is no newer than HEAD',
    newest <= head, `newest 1.0.${newest}, HEAD is 1.0.${head}`);
  /* Deliberately not a check that the notes are up to date. A changelog
     falling a few commits behind is normal, and failing the suite for it
     would turn every unrelated commit red and make the obligation somebody
     else's problem. The page says it instead: if the running build is newer
     than the newest note, it says so at the top, which is information rather
     than an error. */
  const updJs = read('updates.js');
  check('the page tells the reader when the running build is newer than the newest note',
    /Number\(v\.build\) > Number\(top\.build\)/.test(updJs) && /upd-ahead/.test(updJs)
      && /These notes stop at/.test(updJs),
    'it compares the stamped build with the newest entry and says so');
}

/* ── 3. the page ── */
{
  const js = read('updates.js');
  const html = read('updates.html');
  check('the page reads the notes file', /fetch\('updates\.json'/.test(js));
  check('and shows the running version from version.json', /fetch\('version\.json'/.test(js));
  check('every field it prints is escaped',
    (js.match(/escHtml\(/g) || []).length >= 8, (js.match(/escHtml\(/g) || []).length + ' calls');
  check('a line of notes is never written into the page unescaped',
    /items \|\| \[\]\)\.map\(i => `<li>\$\{escHtml\(i\)\}/.test(js));
  check('it loads no Firebase — the notes are a static file',
    !/firebasejs/.test(html) && !/auth\.js/.test(html));
  check('a failed load says so rather than showing an empty page',
    /load-error-banner/.test(js) && /load-error-banner/.test(html));

  for (const id of [...js.matchAll(/getElementById\('([^'${]+)'\)/g)].map(m => m[1])) {
    check(`#${id} exists in the page`, html.includes(`id="${id}"`));
  }
  const css = read('css/pages/updates.css');
  for (const sel of ['.upd-card', '.upd-items', '.upd-tag', '.upd-chip', '#upd-filters']) {
    check(`${sel} is styled`, css.includes(sel));
  }
}

/* ── 4. the notes are the DM's ──
   This section used to assert the opposite: that the pad carried the same
   notes, because "the dashboard header is a thing the DM looks at and the
   players never see it". True of the header, false of the notes. A release
   line here names a chapter the table has not reached and a faction it has
   not met — the notes are a changelog of the campaign as much as of the
   toolkit, so every player-facing route into them is now closed, and these
   checks are what stop one being reopened by accident. */
{
  const pad = read('heropad.js');
  check('the heropad no longer registers an Updates app',
    !/id: 'updates'/.test(pad),
    'a changelog with unreleased chapters in it does not belong in a pocket');
  check('and fetches the notes nowhere',
    !/updates\.json'/.test(pad.replace(/\/\*[\s\S]*?\*\//g, '')),
    'only the comment explaining the removal may mention the file');
  check('the removal is explained where the app used to be',
    /UPDATES — removed, deliberately/.test(pad),
    'so the next person does not helpfully add it back');
  check('but the recaps app stays — a recap is what the table already played',
    /id: 'recaps'/.test(pad) && /function renderRecapsApp/.test(pad));
  check("and still withholds the DM's \u201cnext time\u201d line",
    !/r\.next/.test(pad.slice(pad.indexOf('function renderRecapsApp'),
      pad.indexOf('function renderRecapsApp') + 2000)));
}

/* ── 4b. and the page itself only opens for the DM ── */
{
  const html = read('updates.html');
  check('updates.html bounces anyone who is not the DM',
    /sessionStorage\.getItem\('mha-role'\) !== 'dm'/.test(html)
      && /location\.replace\('index\.html'\)/.test(html));
  check('the gate is synchronous and in the head, so nothing paints first',
    html.indexOf("mha-role") < html.indexOf('</head>')
      && !/defer[^>]*dm-role|async/.test(html.slice(0, html.indexOf('</head>'))));
  check('and it fails closed when storage is refused',
    /catch \(e\) \{\s*location\.replace\('index\.html'\);/.test(html));

  const index = read('index.html');
  const dmStart = index.indexOf('<div id="dm-only">');
  const dmEnd = index.indexOf('<!-- /dm-only');
  const tile = index.indexOf('href="updates.html"', index.indexOf('<main>'));
  check('the dashboard tile sits inside the DM block',
    dmStart !== -1 && tile > dmStart && tile < dmEnd,
    `dm-only ${dmStart}-${dmEnd}, tile at ${tile}`);

  const hub = read('scripts/build-hub.js');
  const refSection = hub.slice(hub.indexOf("section: 'Reference'"));
  check('and the hub table does not put it back in Reference',
    !refSection.includes("updates.html"),
    'build-hub.js is the source of the tile grid; index.html is generated');

  const idx = read('index.js');
  check('the version badge is only shown to the DM',
    /function isDmView/.test(idx) && /versionLoaded && isDmView\(\)/.test(idx),
    'the badge is a link straight into the notes');
  check('and the unread count is not even fetched on a player device',
    /if \(!isDmView\(\)\) return;/.test(idx));

  // The "Updated 2h ago" line reads GitHub's latest commit, and that response
  // includes the commit message — the notes in another form. It used to run
  // for everyone on load.
  const dmLoads = (idx.match(/function startDmOnlyLoads\(\) \{[\s\S]*?\n  \}/) || [''])[0];
  check('the latest-commit fetch (which carries the commit message) only runs for the DM',
    /refreshLastUpdated\(\);/.test(dmLoads)
      && (idx.match(/refreshLastUpdated\(\);/g) || []).length === 1,
    'it must be called from startDmOnlyLoads and nowhere else');
  check('and switching to a player hides a line already drawn for the DM',
    /role === 'player'\) \{[\s\S]{0,200}last-updated'\)\.classList\.add\('hidden'\)/.test(idx));
}

/* ── 5. the unread dot, and marking them read ── */
{
  const idx = read('index.js');
  const upd = read('updates.js');
  check('the dashboard checks whether there is anything unread',
    /mha-updates-seen/.test(idx) && /has-unread/.test(idx));
  check('it reads the notes once rather than twice',
    (idx.match(/fetch\('updates\.json'/g) || []).length === 1);
  check('a first visit sets the mark and shows no dot',
    /if \(!seen\) \{[\s\S]{0,160}return;/.test(idx));
  check('the dot is driven by the notes moving, not by a deploy',
    /newest <= seen/.test(idx),
    'a deploy with nothing written up yet is not news');
  check('reading the page is what clears it',
    /mha-updates-seen/.test(upd) && /localStorage\.setItem\('mha-updates-seen'/.test(upd));
  check('and storage being blocked keeps the dot rather than throwing',
    /catch \{ \/\* a browser with storage blocked/.test(upd));
  check('the dot is styled', /\.version-badge\.has-unread/.test(read('css/pages/index.css')));
}

/* ── 6. adding the next entry ──
   The helper exists so the four git lookups an entry needs are not done by
   hand; it refuses the two mistakes that would get past a careless author. */
{
  const add = read('scripts/add-update.js');
  check('there is a script to add an entry', fs.existsSync(path.join(repoRoot, 'scripts/add-update.js')));
  check('it reads the version, build, date and commit out of git',
    /rev-list', '--count'/.test(add) && /rev-parse', '--short'/.test(add) && /--date=short/.test(add));
  check('it refuses a tag the file does not declare', /unknown tag\(s\)/.test(add));
  check('and refuses a second entry for a release that already has one',
    /already has an entry/.test(add));
  check('and writes nothing without --write', /DRY RUN — nothing written/.test(add));
}

/* ── 7. a squash merge does not turn main red ──
   Section 2 now trusts restamp-updates.js to place a stranded entry, and the
   deploy trusts it to stamp the artifact. Both of those are worth nothing if
   it cannot actually place one, or if it silently accepts an entry it has no
   business guessing at. So this drives it, for real, over fixtures — which
   is what --file and --out exist for. */
{
  const restamp = path.join(repoRoot, 'scripts/restamp-updates.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mha-restamp-test-'));
  const run = (doc, args = []) => {
    const inFile = path.join(dir, 'in-' + Math.random().toString(36).slice(2) + '.json');
    const outFile = inFile.replace('in-', 'out-');
    fs.writeFileSync(inFile, JSON.stringify(doc, null, 2));
    const r = spawnSync(process.execPath, [restamp, '--file', inFile, '--write', '--out', outFile, ...args],
      { cwd: repoRoot, encoding: 'utf8' });
    return {
      status: r.status,
      output: (r.stdout || '') + (r.stderr || ''),
      doc: fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null,
    };
  };

  /* A real entry from this repo's own notes, stranded the way a squash merge
     strands one: the SHA it was written against no longer exists, and the
     count it recorded is the branch's rather than main's. Its PR number is
     untouched, because that is the thing that survives a squash.

     ⚠ The baseline cannot just be the newest entry, for two reasons, both of
     which this got wrong first time round and a local squash-merge rehearsal
     caught. On main one commit after a merge, the newest entry is the one the
     squash just stranded, so the fixture would be built out of bogus values.
     And on a branch, the newest entry is a note whose PR has not been merged
     yet, so nothing in the history carries its "(#N)" and it is genuinely
     unplaceable — which would have failed every single PR that added a note,
     in a test about not failing on notes.

     So: an entry that is correctly stamped AND whose PR number appears in the
     history as a squash subject. That is the only kind this can place, which
     makes it the only honest baseline. */
  const mergedPrs = new Set(
    git('log', '--format=%s', 'HEAD').split('\n')
      .map(subject => subject.match(/\(#(\d+)\)\s*$/))
      .filter(Boolean).map(m => Number(m[1])));
  const live = updates.find(u => u.pr && mergedPrs.has(u.pr) && stampIsCorrect(u));
  check('a merged, correctly stamped note exists to test the placing against',
    !!live, 'needs an entry whose "(#N)" is in the log — the signal a squash leaves behind');

  if (live) {
    const strand = (over = {}) => ({
      tags: doc.tags,
      updates: [{ ...live, commit: 'deadbee', build: live.build + 7, version: '1.0.' + (live.build + 7), ...over }],
    });

    const placed = run(strand());
    const back = placed.doc && placed.doc.updates[0];
    check('a squash-stranded entry is placed back on the commit that shipped it',
      placed.status === 0 && back && back.commit === live.commit && back.build === live.build
        && back.version === live.version && back.date === live.date,
      placed.output.trim());
    check('and it says which signal placed it, rather than placing it quietly',
      /its PR number \(#\d+\)/.test(placed.output), placed.output.trim());

    // The guess it must refuse: no PR number, and a title no commit carries.
    const nothingToMatch = run(strand({ pr: undefined, title: 'A release that never happened anywhere' }));
    check('an entry nothing in the history matches is refused, not guessed at',
      nothingToMatch.status !== 0 && /CANNOT PLACE/.test(nothingToMatch.output),
      nothingToMatch.output.trim());

    // And the input is never touched when --out is given, or using it inside
    // the verifier would rewrite the repo's notes as a side effect of testing.
    const inFile = path.join(dir, 'untouched.json');
    const before = JSON.stringify(strand(), null, 2);
    fs.writeFileSync(inFile, before);
    spawnSync(process.execPath, [restamp, '--file', inFile, '--write', '--out', path.join(dir, 'elsewhere.json')],
      { cwd: repoRoot, encoding: 'utf8' });
    check('--out leaves the document it read alone', fs.readFileSync(inFile, 'utf8') === before);
  }

  // An unchanged document still produces the file a caller asked for; section
  // 2 reads it unconditionally and would otherwise fall over on a clean run.
  // Same baseline as above, and for the same reason.
  const clean = run({ tags: doc.tags, updates: [live || updates[0]] });
  check('--out writes the resolved document even when nothing changed',
    clean.status === 0 && !!clean.doc, clean.output.trim());

  fs.rmSync(dir, { recursive: true, force: true });

  /* And the deploy has to actually do it, or the live notes stay stranded
     however well the script works. */
  const wf = read('.github/workflows/pages.yml');
  check('the deploy stamps the notes into the artifact',
    /restamp-updates\.js --write/.test(wf));
  check('and does it before the artifact is uploaded',
    wf.indexOf('restamp-updates.js --write') < wf.indexOf('upload-pages-artifact'),
    'stamping after the upload would publish the stranded copy');
  check('and verifies them afterwards, so a bad note stops the deploy',
    /restamp-updates\.js --write[\s\S]{0,120}verify-updates\.js/.test(wf));
  check('the deploy still checks out the whole history',
    /fetch-depth: 0/.test(wf), 'placing an entry reads the full git log');
}

/* ── 4. somebody can find it ── */
{
  const index = read('index.html');
  check('the dashboard links to the notes', index.includes('href="updates.html"'));
  check('and the version badge is one of the ways in',
    /<a class="version-badge[^>]*href="updates\.html"/.test(index),
    'the badge is the most natural place to click for "what changed"');
}

console.log(failures ? `\n>>> update notes FAILED (${failures})` : '\n>>> update notes OK');
process.exit(failures ? 1 : 0);
