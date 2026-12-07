# Discord DevOps Control Centre

The GitHub Actions integrations in this repository send repository events and
website incident transitions to one Discord channel. They do not deploy
applications or change Cloudflare settings.

## Setup

1. Create a Discord incoming webhook for the channel that should receive
   notifications.
2. In the GitHub repository, open **Settings > Secrets and variables >
   Actions > New repository secret**.
3. Add `DISCORD_WEBHOOK_URL` with the webhook URL. Keep it in the Actions
   secret; never add it to a workflow file, repository variable, or log.
4. Ensure GitHub Actions are enabled and the default branch is `main`.
5. Install or enable the Renovate GitHub App for the repository so the
   scheduled configuration can create pull requests.

The workflows need only the declared read permissions plus the built-in
artifact access for health-state persistence. A missing or malformed webhook
fails the notification step with a sanitized error.

## Notifications

`.github/workflows/discord-events.yml` reports pull request lifecycle events,
reviews, review comments, issue lifecycle and comments, pushes to `main`,
published releases, CI status on `main`, failures in other workflows, and
GitHub deployment status changes. Fork pull requests do not run the PR event
job because repository secrets are unavailable to them. Discord mentions are
disabled in webhook payloads.

GitHub Actions do not currently deploy the Cloudflare Workers in this
repository. Deployment messages are sent only when GitHub receives
`deployment_status` events from an existing deployment integration. To enable
them, configure each existing Cloudflare Workers Build integration to publish
GitHub deployment statuses and use its actual app/environment names. The
notification workflow checks out trusted code from `main`; while this PR is
under review, its initial pull-request event may be skipped because the
notification script is not on `main` yet. This change does not create
deployment workflows or alter production settings.
Notifications include the environment, commit, and deployment URL when those
values are present in the GitHub event.

## Website monitoring

`.github/workflows/website-health.yml` checks
`https://sakshampy.in`, `https://demo.sakshampy.in`, and
`https://blogs.sakshampy.in` every 10 minutes and can also be run manually
with **Actions > Website health > Run workflow**. It follows redirects,
accepts final HTTP 2xx/3xx responses,
uses a 10-second per-request timeout, and retries transient failures twice.
Discord alerts are emitted only when a website changes from healthy to
unhealthy or back to healthy; each message includes HTTP status (or timeout /
network failure) and elapsed response time.

The latest incident state is stored as a GitHub Actions artifact for 30 days.
The next run loads the newest available state artifact to avoid repeated
alerts. The state model is a per-service JSON object and can be moved to
Cloudflare KV or D1 without changing the transition logic.

## Dependency updates

`renovate.json` schedules daily Renovate updates, groups patch/minor and
framework updates by workspace, includes GitHub Actions dependencies, and
limits concurrent and hourly pull requests. Vulnerability alerts are enabled.
Auto-merge is disabled; dependency changes remain reviewable pull requests.
If GitHub Dependabot version updates are enabled in repository settings, turn
those version updates off before enabling Renovate to avoid duplicate update
pull requests. Keep Dependabot security alerts enabled if desired.

`.github/workflows/dependency-review.yml` checks pull request dependency
changes and fails on high or critical vulnerability advisories. On private
repositories, GitHub may require an eligible Advanced Security entitlement
for dependency review.

## Troubleshooting

- **No Discord messages:** verify the repository secret name and webhook
  validity, and confirm the workflows are enabled.
- **Repeated monitor baseline:** the first successful run after state expires
  has no prior incident artifact. Subsequent runs persist state for 30 days.
- **Deployment messages missing:** verify the Cloudflare integration emits
  GitHub `deployment_status` events; no deployment workflow is defined here.
- **Dependency review unavailable:** check whether dependency review is
  supported for the repository visibility and GitHub plan.
- **Inspect failures:** review the run logs in **Actions**. Workflow code does
  not print the webhook URL or response body.
