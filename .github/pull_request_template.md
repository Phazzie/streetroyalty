<!-- Keep the attribution lines at the top if your tool adds them. -->

## What changes for a person using the site

<!-- One or two sentences. "Nothing" is a fine answer for groundwork. -->

## Why

<!-- The plan item or debt this pays, with a link to its ticket. -->

## Acceptance checks

| Check | Met? | Where (file:line or test) |
| --- | --- | --- |
|  |  |  |

## Picture check

<!-- For "nothing changes" PRs: paste the summary line from scripts/visual-diff.mjs
(N of N page shots changed) and explain any changed page. Otherwise: screenshots. -->

## Self-critique

- [ ] lint, typecheck, tests and build pass on the latest commit
- [ ] Re-read the whole diff against the ticket
- [ ] No files outside the ticket's lane (or listed here with the reason)
- [ ] Database changes only add; nothing dropped or renamed
- [ ] No new raw colour codes or old colour names in components
- [ ] Server functions that change data check sign-in and scope by the signed-in user
- [ ] Not done, guessed, or left for later:
