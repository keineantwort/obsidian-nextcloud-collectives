Closes #

## What changed

<!-- Short summary of the change. -->

## Tests

<!-- Which automated tests cover it; what was tested by hand (desktop, mobile). npm run build, lint, test and test:int are green. -->

## Manual acceptance

<!--
Binding for changes with a visible or operable effect in Obsidian (AGENTS.md, section "Manual acceptance").
Ports follow from the number <pr> of this pull request, the test case folder from the issue number <issue>.
The preview comment on this pull request is authoritative; for a pull request from the factory fork, which gets no
comment, the log and summary of the Preview run are.
For changes without a visible effect (internals, CI, documentation), delete the two links and write one sentence why
no test case is needed.
-->

- Preview: https://192.168.6.138:<10000+pr> (Obsidian in the browser), http://192.168.6.138:<11000+pr> (Nextcloud)
- Nextcloud: `alice` / `local-alice-pw`, admin `admin` / `local-admin-pw` (throwaway, `scripts/dev-nextcloud/.env.example`)
- Guide: `tests/acceptance/onc-<issue>/guide.en.md` · `tests/acceptance/onc-<issue>/guide.de.md`

## Open points

<!-- Anything left open or not verified. -->
