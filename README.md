# Talentor Agent OS

An independent recruitment workspace for Singapore across all industries and job categories. Built with React + Vite, TypeScript + Express, PostgreSQL migrations and a persistent SQL worker.

## Architecture

- **`apps/web`**: React 19 + Vite single-page application with responsive glass design system.
- **`apps/api`**: Node.js + Express backend with PostgreSQL (or embedded PGlite), automated SQL migrations, and background worker queue.

---

## Local Development

Node.js 22+ and npm are required.

```powershell
# 1. Environment configuration
Copy-Item .env.example .env

# 2. Install dependencies
npm.cmd install

# 3. Start development servers (frontend + backend)
npm.cmd run dev
```

- **Frontend**: http://127.0.0.1:5173
- **Backend API**: http://127.0.0.1:4100/api

On first start, set up your administrator account in the dashboard using the one-time token generated in `.data/setup-token.txt`.

### Available Scripts

- `npm run dev` - Run both API and Web concurrently in development mode.
- `npm run build` - Build both API and Web packages.
- `npm run build:web` - Build the Vite web application bundle.
- `npm run build:api` - Compile the Express TypeScript backend.
- `npm run typecheck` - Run TypeScript typechecks across all workspaces.
- `npm run worker` - Run the background queue worker.

---

## Hosted setup

Vercel serves the frontend and same-origin API proxy. You must separately host the persistent backend, PostgreSQL and private resume storage. Set server-side `TALENTOR_BACKEND_ORIGIN` in Vercel and deploy from repository root. Leave `VITE_API_URL` unset. Full steps and diagnostics: [Deployment guide](docs/DEPLOYMENT.md). Your local account and records are not automatically copied to a hosted database.

## Recruitment workflow

Recruitment includes a public source dropdown for Greenhouse, Lever and Ashby. Imports preserve links, validate Singapore locations and deduplicate. Search Mandates connects client briefs, sourcing, human assessments and restricted client review. See [Search guide](docs/SEARCH_GUIDE.md) and [Sheets guide](docs/GOOGLE_SHEETS.md).

## Checks

Run `npm test`, `npm run typecheck`, `npm run build`, and `npm run test:ui`. Browser tests need Playwright Chromium: `npx playwright install chromium`. All test data is isolated and synthetic.

## Git Setup

To push to Git:

```powershell
git add .
git commit -m "chore: prepare workspace for git push and vercel deployment"
git branch -M main
git remote add origin <YOUR_GITHUB_REPO_URL>
git push -u origin main
```


Automatic discovery: see [the discovery guide](docs/DISCOVERY.md) for the toggle, scheduled board scans, review approvals and always-running worker requirements.
