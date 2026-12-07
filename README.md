# Saksham sites monorepo

Independent Astro applications managed with Bun workspaces and Turborepo. Each
application retains its own routes, Astro integrations, Cloudflare Worker,
environment, and deployment ownership.

## Applications and deployments

| Workspace | Previous repository | Cloudflare Worker | Production URL |
| --- | --- | --- | --- |
| `apps/portfolio` | `saksham801/portfolio` | `saksham` | <https://sakshampy.in/> |
| `apps/docs` | `saksham801/docs` | `docs` | <https://sakshampy.in/docs/> |
| `apps/blogs` | `saksham801/blogs` | `blogs` | <https://sakshampy.in/blogs/> |
| `apps/report` | — | `report` | Not recorded |

The canonical public host is `https://sakshampy.in`. The Blogs Worker custom
domain is a permanent-redirect compatibility host; `/blogs/*` and `/docs/*`
must be dispatched by the existing Cloudflare Microfrontend Router. This
repository currently contains no Router Worker or service bindings, so those
production routes still require Cloudflare configuration.

Each app has a typed `cloudflare.config.ts` for Cloudflare CLI commands and
keeps its Wrangler config for the active Astro build/deployment path. The
`cf` migration is staged but not deployed: `cf build` currently fails because
the Astro Cloudflare adapter does not emit the Build Output required by
`cf deploy`. Do not switch deployment commands until this succeeds. Production
credentials and custom-domain/account settings remain managed by Cloudflare
and are not stored here. `cf` requires Node.js 22.18+; Bun remains the package
manager. To have pushes to the monorepo deploy these
Workers automatically, connect each existing Worker to this same GitHub
repository and configure its own root, build/deploy commands, production
branch, and path filters. The full dashboard procedure and exact settings are
in [DEVELOPMENT.md](./DEVELOPMENT.md#cloudflare-workers-builds-from-the-monorepo).

For an explicitly manual deployment, the app-specific scripts are:

```bash
bunx turbo build --filter=portfolio
bun --cwd apps/portfolio run deploy
bunx turbo build --filter=docs
bun --cwd apps/docs run deploy
bunx turbo build --filter=blogs
bun --cwd apps/blogs run deploy
bunx turbo build --filter=report
bun --cwd apps/report run deploy
```

The build command must finish before the deploy script; deploy uses the
Astro-generated Wrangler configuration without rebuilding. These deploy
scripts perform real deployments. Run the build and a Wrangler dry run from
the selected app first; see
[DEVELOPMENT.md](./DEVELOPMENT.md#cloudflare-cli-builds-and-production-deployment).

The Git remote `origin` points to
`git@github.com:saksham801/saksham-monorepo.git`. A push only triggers a
Cloudflare Worker if that Worker is connected to this monorepo in Cloudflare
Workers Builds and its configured production branch/path filters match the
changed files. The three old GitHub repositories are not updated by the
monorepo push.

## Install and develop

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the complete guide to repository
layout, editing application code/content, environment variables, local
development, validation, Cloudflare dry runs, and deployment safety.

GitHub Actions Discord notifications, website monitoring, Renovate, and
dependency review setup are documented in
[docs/devops/discord-control-centre.md](./docs/devops/discord-control-centre.md).

```bash
bun install
bun run dev
bun run build
```

The equivalent Turbo commands are:

```bash
bunx turbo dev
bunx turbo build
bunx turbo lint
bunx turbo typecheck
bunx turbo check
```

Turbo caches build/check results locally in `.turbo/cache`; the optional
shared Vercel Remote Cache setup for this workstation and GitHub Actions is
documented in [DEVELOPMENT.md](./DEVELOPMENT.md#shared-turbo-remote-cache-vercel).

Run one app at a time with Turbo filters:

```bash
bunx turbo dev --filter=portfolio
bunx turbo build --filter=portfolio
bunx turbo build --filter=docs
bunx turbo build --filter=blogs
```

Astro development servers use their normal port fallback when all apps run
together. Use app-specific `dev` scripts when a fixed port is needed.

## Shared packages

`@saksham/ui` owns the color and typography tokens taken from the blogs theme
and the reusable `FormattedDate` Astro primitive. Apps consume the tokens while
keeping their own navigation, layouts, and content components. Docs retains its
Starlight-based sidebar, table of contents, pagination, mobile navigation, and
Pagefind search; Portfolio retains its own project, tools, experience, and
contact sections. The UI package is a workspace dependency, so Turbo rebuilds
dependent apps when it changes. No utility or config package was added without
a demonstrated need.

## Environment

Portfolio's OpenStatus integration uses `OPENSTATUS_API_KEY` as a Cloudflare
secret and `OPENSTATUS_MONITOR_ID` as a Worker variable. The secret value is
never committed. `apps/portfolio/.dev.vars.example` lists the names for local
development; copy it to `.dev.vars` and fill in local-only values. Blogs and
Docs had no application env-file names in their checked-in configuration.

## CI and rollback

Pull-request and `main` branch checks run lint, Astro type checks, and builds.
They do not deploy. Cloudflare Workers Builds can perform production deployment
separately for each connected Worker. See [MIGRATION.md](./MIGRATION.md) for the
source commits, backup location, history procedure, validation, and rollback
steps.
