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

## Deploying to Vercel

The frontend (`apps/web`) is configured and ready for 1-click deployment on Vercel.

### Option 1: Deploy from Repository Root (Recommended)
`vercel.json` is configured at the root to automatically build and route `apps/web`:
1. Import this repository in [Vercel](https://vercel.com).
2. Leave the **Root Directory** as `./`.
3. Set the Framework Preset to **Vite**.
4. In **Environment Variables**, optionally set:
   - `VITE_API_URL`: URL of your deployed backend API (e.g. `https://api.yourdomain.com/api` or via proxy rewrites).
5. Click **Deploy**.

### Option 2: Deploy with Root Directory set to `apps/web`
If you configure Vercel's project settings to point directly to `apps/web`:
1. In Vercel Project Settings > General > Root Directory, select `apps/web`.
2. Vercel will use `apps/web/vercel.json` with standard SPA rewrites.
3. Add any environment variables as needed.

---

## Backend Deployment

The backend (`apps/api`) is a persistent Express server that runs SQL migrations and background queue jobs. It can be hosted on platforms such as Railway, Render, Fly.io, Supabase/Neon + Docker, or a VPS:

- **Docker Compose**: Pre-configured `compose.yaml` for PostgreSQL.
- **Environment**: Set `DATABASE_MODE=postgres`, `DATABASE_URL`, `POSTGRES_PASSWORD`, and `APP_ORIGIN` (set to your Vercel deployment URL).

---

## Git Setup

To push to Git:

```powershell
git add .
git commit -m "chore: prepare workspace for git push and vercel deployment"
git branch -M main
git remote add origin <YOUR_GITHUB_REPO_URL>
git push -u origin main
```
