# Chain Revival releases from Major's GitHub

The existing Fly app `chain-revival-ax0q1g` serves the website, browser game,
and Node server. This process targets that app in place. It does not need a new
Fly app, a DNS change, a new Supabase project, or a relink in the Fly dashboard.
Leave Fly's **Deploy on push** off. Do not delete the old repository or releases.

## One-time setup

1. Review and merge the tested release branch into `main` on
   `majoraquarius3/chain-revival`. Enable GitHub Actions there if disabled.
   GitHub detects manual workflows from the default branch.
2. In **Actions → Build and deploy to Fly → Run workflow**, leave **deploy**
   unchecked. From this one revision, the workflow builds the Godot browser
   bundle, runs the existing tests, and verifies the bundle is inside a Docker
   image built from the production Dockerfile. No Fly token is used for this run.
3. In the repo's **Settings → Environments**, create `production` and restrict
   deployments to `main`. Use a required reviewer if your repository supports
   it. Create an [app-scoped deploy token](https://fly.io/docs/security/tokens/#app-scoped-deploy-tokens)
   with a reasonable expiration, using a Fly account authorized on the app:

   ```powershell
   fly tokens create deploy -a chain-revival-ax0q1g --name github-actions --expiry 720h
   ```

   Put the token directly into the `production` environment secret
   `FLY_API_TOKEN`. Never put it in a commit or a chat message. Set a rotation
   date before it expires. Fly's existing application secrets stay where they are.

## Deploy

Run **Build and deploy to Fly** on `main` again, this time with **deploy**
checked, when no one is mid-match. The Live Games page omits private matches;
use a planned maintenance window rather than relying on an empty public list.
Once deployed, open Play Now in a signed-out browser, start guest Survival on
A-town and confirm the second wave arrives. Confirm signed-in rooms separately.

Build & Sign Windows is a separate manual workflow. In Major's repo it needs
`SUPABASE_SERVICE_ROLE_KEY` configured securely for its release job. Run it only
when ready to publish: it creates a public GitHub release and updates the live
download/update feed. Pick an unused, strictly newer version. Check Update Now
from an existing Windows install, not just a fresh ZIP.

## Preferred: one-click combined release

Open a PR for the approved change and merge into Major's `main`. In **Actions →
Release Chain Revival (Windows + Fly) → Run workflow**, select `main`, enter a
new version (e.g. `0.22.16-beta`), and check **publish** when ready for a live
rollout. Leave publish unchecked for a build-only rehearsal. Workflow-related
PRs also run the build-only checks automatically with version `0.0.0-ci`.

The combined action checks version/tag/feed and Fly credentials before any
production changes, exports Windows (currently unsigned) and browser packages
from the same commit and stamps the same version, tests the server and verifies
the Docker image, then deploys the current Fly app. It verifies the public
release marker and browser readiness before publishing the ZIP and advancing
Supabase's existing `site_settings` update feed. No SQL migrations are run.
The old separate workflows remain available for targeted recovery; do not queue
another release while one is active. The new workflow uses the existing
`production` environment's `FLY_API_TOKEN` and repo/environment
`SUPABASE_SERVICE_ROLE_KEY`. Rotate an expired Fly token if preflight fails;
no values need to be put in the repository.

If a run fails, read the failed job: a build-only failure cannot publish; a Fly
failure cannot promote the Windows updater. If Fly is healthy but publication
fails, re-run the failed job(s) for the same workflow, version and SHA. It
checks the live release marker again, refuses older advertised versions or
tags belonging to another commit, and verifies the existing downloadable ZIP
rather than overwriting it. Exact already-promoted metadata is a no-op. A ZIP
from an older manual release without the combined release manifest cannot be
reused: choose a new version. A published Fly deployment cannot be rolled back
atomically with a Windows release; verify the reported state before announcing.
As before, conduct a real Windows updater and guest browser smoke test after
rollout, plus a signed-in Survival completion if testing Discord/score changes.
