# DevOS — AI-Powered Developer Operating System

DevOS brings AI-assisted project planning, task management, team collaboration,
GitHub insights, delivery forecasting, and repository deployment audits into one
developer workspace.

Project owners can optionally publish a shareable portfolio page at `/p/<slug>`.
Projects remain private by default. Published pages show only project details,
owner-selected technologies, and milestone titles/statuses; owner display names
and linked GitHub repository links require separate opt-ins. Tasks, team details,
invitations, and due dates are not exposed.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Read-only MCP tools

DevOS exposes an authenticated, stateless Streamable HTTP MCP endpoint at `/api/mcp`.
Each request must include the signed-in Supabase session cookie or a Supabase access
token in `Authorization: Bearer <access-token>`. The authenticated user is resolved
server-side; tool arguments never accept a user ID. Project data and filesystem access
are checked against project ownership or membership for every call.

The initial tool set reads project files, project/task/member data, and the connected
GitHub account's accessible repositories, branches, recent commits, and pull requests.
It does not write files, modify database records, or push Git changes.

Filesystem tools are disabled unless `DEVOS_MCP_FILESYSTEM_ROOT` and
`DEVOS_MCP_PROJECT_PATHS` are configured. The latter is a JSON object mapping
Prisma project IDs to directories relative to that root, for example:

```env
DEVOS_MCP_FILESYSTEM_ROOT=C:\DevOS\workspaces
DEVOS_MCP_PROJECT_PATHS={"<project-id>":"my-project"}
```

Only UTF-8 text files up to 256 KiB are readable. Sensitive paths and detected
credential-like contents are blocked. GitHub tools additionally require the user to
connect GitHub in DevOS and grant repository read scope. Repository tools expose
repositories accessible to that authenticated GitHub account; no project-to-repository
mapping is required. External MCP clients using GitHub tools must forward the
authenticated DevOS session cookies so the existing per-user GitHub OAuth token can be used.

The AI Mentor uses the same local Ollama/Qwen3 backend and authenticated
read-only MCP registry. For DevOS-specific questions, it first resolves
projects visible to the signed-in user, then asks the model to select only the
relevant database, filesystem, or GitHub reads. Tool calls are re-authorized by
the registry, limited per answer, and never permit writes. Filesystem and
GitHub questions require the mappings and connected account described above;
unavailable sources are reported instead of replaced with invented data.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## DevOS runtime and production configuration

The web application uses Next.js, React, TypeScript, Supabase Auth, Prisma, and PostgreSQL. The AI service is a separate FastAPI process that uses the local Ollama `qwen3:1.7b` model. The web server calls the AI service; the browser must not call Ollama directly.

Required web environment variables are `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `DATABASE_URL`. Invitation email delivery also uses `DEVOS_APP_URL`, `BREVO_API_KEY`, and the configured Brevo sender values. Set `DEVOS_AI_BACKEND_URL` to the private AI service URL and set the same strong, randomly generated `DEVOS_AI_SERVICE_TOKEN` in both the web application and AI service. Do not expose the AI service publicly. In production, the web app refuses to call the agent when its token is missing, and the agent rejects unauthenticated application requests. The `/health` endpoint is an unauthenticated liveness check and must remain private-network-only if the service is deployed on a reachable network. Existing deployments may continue using the legacy names `DEVHUB_APP_URL`, `DevHub_AI_BACKEND_URL`, `DEVHUB_AI_SERVICE_TOKEN`, `DEVHUB_MCP_FILESYSTEM_ROOT`, and `DEVHUB_MCP_PROJECT_PATHS`; use `DEVOS_*` names for new configuration.

For local development on Windows, start Ollama with the `qwen3:1.7b` model available, then run `.\ai-agent\run-local.ps1` from the repository root. The script starts FastAPI bound to loopback and explicitly enables development-mode authentication bypass for that local process only. Stop any existing process using port 8001 before running it. Set `DEVOS_AI_BACKEND_URL=http://127.0.0.1:8001` for the web app. `/health` checks that FastAPI is alive; the authenticated `/health/ollama` endpoint checks that Ollama is reachable and the configured model is installed. In production, set the same strong `DEVOS_AI_SERVICE_TOKEN` in both services and keep the AI service on private networking. Set the optional `DEVOS_OLLAMA_BASE_URL` in the FastAPI process environment to select an Ollama API endpoint; Python does not automatically load the web app's `.env` file. If unset, the agent uses `OLLAMA_HOST` or the Ollama local default.

Apply Prisma migrations with `npx prisma migrate deploy` only after confirming the target database and taking the deployment's normal backup. Do not use database reset commands in production. The repository does not currently include Docker or Compose deployment files; deploy the web app, PostgreSQL, and AI agent as separately configured services with private service-to-service networking. Configure the production Supabase auth redirect/callback URLs for the actual HTTPS domain in the Supabase project settings.
