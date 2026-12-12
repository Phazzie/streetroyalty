<!-- Keep any attribution lines your tool adds where it puts them (top and end). -->

## What changes for a person using the site

<!-- One or two sentences. "Nothing" is a fine answer for groundwork. -->

Visible change: <!-- none / what changes -->

## Why

<!-- The plan item or debt this pays, with a link to its ticket. -->

## Acceptance checks

| Check | Met? | Where (file:line or test) |
| --- | --- | --- |
|  |  |  |

## Picture check

<!-- For "Visible change: none" PRs: paste the summary line from scripts/visual-diff.mjs
("N of 28 page shots changed (28 expected)") and explain any changed page. Fewer shots than
expected is a failed run. Otherwise: screenshots. -->

## Self-critique

- [ ] lint, typecheck, tests and build pass on the latest commit
- [ ] Re-read the whole diff against the ticket
- [ ] No files outside the ticket's lane (or listed here with the reason)
- [ ] Database changes only add; nothing dropped or renamed
- [ ] No new raw colour codes or old colour names in components
- [ ] No new `data-visual-mask` (or the reason it is needed)
- [ ] Server functions that change data check sign-in and scope by the signed-in user
- [ ] Not done, guessed, or left for later:
