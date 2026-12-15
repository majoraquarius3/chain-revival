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
