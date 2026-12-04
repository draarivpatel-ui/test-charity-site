> This repository is a rehearsal. "Test Charity" is made up, not a real organisation, and every name, address and phone number in it is an example.

# Website of Test Charity

Owned by Test Charity. Built as plain HTML and CSS. Volunteers change it from a Google Sheet owned by the
charity; this file is for whoever looks after the technical side, now or years from now.

## How it fits together

```
Google Sheet (owned by the charity)
   |  every 15 minutes, a script in the charity's Google account (script.google.com,
   |  "website sync") checks the sheet and, if it is fine and differs from main, commits:
   v
content/sheet.json     only what the website shows (Basics rows, shown list rows; no Drive links)
content/rebuild.json   the date for which a publish was requested
   |  each commit to main starts .github/workflows/publish.yml
   v
build/build.mjs: site/*.html with data-edit markers -> fresh dist/ -> GitHub Pages
```

- `site/` holds the real pages. Only elements with `data-edit...` attributes are filled from the sheet; every
  other byte is published exactly as written. Edit the design here directly. Pages must be UTF-8.
- `site-fields.json` lists what the sheet may change, including exact approved donation addresses and their
  hosts, the time zone, and `rules_version`. Every list row and optional block needs an exact literal Yes.
  Signup and announcement links do not use the donation list. Check their destinations yourself.
  Every editable field needs a page marker. Set `placements` on a field to require an exact count across
  the templates. Text and link markers count separately; approval controls and visibility tests do not
  count, except `data-edit-until` which places the date as an expiry rule.
- `shared/rules.js` is the list of rules for what may be typed. The sheet script runs a generated copy
  (`Rules.gs`). If you change the rules, raise `VERSION` in it AND `rules_version` in `site-fields.json`, then
  paste the new `Rules.gs` (made by `tools/make-google-files.mjs` in the kit) into the script. Until you do, the
  sheet script stops and says so in the status tab; the website keeps the last good version.
- `build/build.mjs` (Node 20.19 or newer) refuses to publish if any rule is broken or any marker is wrong, so the
  last good site stays online. It reads pages with parse5, the HTML standard's parser, copied into
  `build/vendor/` with its licence (see `build/vendor/README.md`); nothing is installed when it runs.
- The live `status.json` reports the commit, input hash and build date. The protected **Website status**
  only reports LIVE for the matching commit and hash. **Change log** is also protected. The Git commit
  history is the record of last resort if either tab is untrusted or the log is incomplete. If protection
  had to be repaired, the Sheet tells you which older log entries to check against history.

## Common jobs

- **Build locally:** `node build/build.mjs`, then open `dist/index.html`. If `dist` already exists,
  use a fresh name such as `node build/build.mjs --out dist-next`. No prior output is replaced.
- **Check without building:** `node build/build.mjs --check`.
- **The sheet side is broken and the site needs a change today:** in the sync script's Script properties set
  `PAUSED` to `yes`. Follow part 6 in the admin guide and verify the new **PAUSED** run and the tab protections
  before editing. Edit `content/sheet.json`, verify the deployed commit and actual page, then make the same
  change in the Sheet before resuming.
- **Replace a stock image:** use part 7 in the administrator's guide. Replace the prepared image under `site/`
  and update its description and dimensions in the HTML in the same commit. No Sheet change is needed.
- **Rebuild now:** Actions tab, "Publish website", Run workflow (on `main`; other branches are never published).
- **The sync token stopped working:** an organisation owner makes a new fine-grained token (this repository only;
  Contents read and write, Actions read only; no expiration if allowed) and pastes it as `GITHUB_TOKEN` in the
  sync script's Project Settings, Script properties.
- **Moving away from the sheet:** the content is `content/sheet.json`; any Git-based editor (for example Pages
  CMS, adult users only) or a developer can take over from there.

## Things to know

- This repository is public. Never put private information in it or in the sheet. Removing something from the
  sheet removes it from the website, not from this repository's history.
- The Sheet never accepts photos. Any photo previously on this site can remain in public Git history.
  Keep the repository under GitHub's recommended 1 GB.
- `nightly.yml` is only a backup. GitHub switches scheduled workflows off after 60 days without activity in a
  public repository. If neither the schedule nor the Sheet timer rebuilds after expiry, manually run
  Publish website on `main` and check the actual page.
- The deploy job rechecks `main` after Pages setup. If it skips a stale run, compare the live `status.json`
  `commit` to `main`. If the latest tip isn't deployed or building, manually run Publish website on `main`.
