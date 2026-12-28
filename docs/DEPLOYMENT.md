# Deployment

> **PatchDesk is not deployed anywhere.** This is a plan with instructions. No Google Cloud resource has been created, and no `gcloud` command below has been run. See [What has been tested](#what-has-been-tested).

For the developer who sets up the first deployment. Written 2026-12-28 against the official documentation of that date.

## Layout

| Part      | Runs on                                               | Why                                         |
| --------- | ----------------------------------------------------- | ------------------------------------------- |
| Dashboard | Cloud Run service                                     | A stateless container that serves HTTPS     |
| Database  | Cloud SQL for PostgreSQL 17                           | Supports pgvector 0.8.7, the version we use |
| Worker    | One Compute Engine VM with Docker, no service account | It must start containers                    |

**The worker cannot run on Cloud Run.** It needs a Docker engine to isolate each run, and [Cloud Run does not support privileged containers](https://docs.cloud.google.com/run/docs/container-contract). Running the agent without those containers would remove the security boundary, so the worker gets its own VM.

The worker calls the dashboard over HTTPS. Nothing connects to the worker, and it has no database access.

## Before you start

You need:

- A Google Cloud project used only for PatchDesk, with billing on, and permission to administer it.
- `gcloud`, Docker, Node 24, pnpm 10, and the [Cloud SQL Auth Proxy](https://docs.cloud.google.com/sql/docs/postgres/connect-auth-proxy).
- An Anthropic API key. Use one key for the dashboard and another for the worker, so that you can revoke either.
- `patchdesk-demo-target` on GitHub, public (draft pull requests in private repositories need a paid plan).

Real ticket text will be stored in Google Cloud and sent to Anthropic. Check that your team accepts this: [Data sent to model providers](ARCHITECTURE.md#data-sent-to-model-providers).

Run the commands in Bash, from the repository root, in one session:

```bash
export PROJECT=your-project-id REGION=us-central1 ZONE=us-central1-a
export INSTANCE=patchdesk-db
export CONNECTION="$PROJECT:$REGION:$INSTANCE"   # at most 71 characters
export IMAGE="$REGION-docker.pkg.dev/$PROJECT/patchdesk/web:$(git rev-parse --short HEAD)"

gcloud config set project "$PROJECT"
gcloud services enable run.googleapis.com sqladmin.googleapis.com \
  secretmanager.googleapis.com artifactregistry.googleapis.com \
  compute.googleapis.com iap.googleapis.com
```

## 1. Database

Pass `--edition=enterprise`. Without it, PostgreSQL 16 and later use the more expensive Enterprise Plus edition.

```bash
gcloud sql instances create "$INSTANCE" --database-version=POSTGRES_17 \
  --edition=enterprise --cpu=1 --memory=3840MB --region="$REGION" \
  --backup-start-time=03:00 --enable-point-in-time-recovery --deletion-protection
gcloud sql databases create patchdesk --instance="$INSTANCE"
DB_PASSWORD="$(openssl rand -hex 24)"
gcloud sql users create patchdesk --instance="$INSTANCE" --password="$DB_PASSWORD"
```

The first migration runs `CREATE EXTENSION vector`, which needs the `cloudsqlsuperuser` role. If it is refused, run the migrations as the `postgres` user.

Leave the authorized networks empty. The dashboard and the proxy both connect through Cloud SQL's own authenticated path.

In a second terminal, open a tunnel. Port 5434 avoids the local development database on 5433.

```bash
cloud-sql-proxy --port 5434 PROJECT:REGION:patchdesk-db
```

Back in the first terminal, apply the migrations and load the knowledge documents:

```bash
export DATABASE_URL="postgresql://patchdesk:$DB_PASSWORD@127.0.0.1:5434/patchdesk"
pnpm install
pnpm db:deploy
EMBEDDING_PROVIDER=local pnpm knowledge:ingest
unset DATABASE_URL
```

Do not run `pnpm db:seed` here. It adds demo tickets with fixture triage.

## 2. Secrets

Store each value in Secret Manager. Only the dashboard's own service account may read them.

```bash
gcloud iam service-accounts create patchdesk-web
export WEB_SA="patchdesk-web@$PROJECT.iam.gserviceaccount.com"
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$WEB_SA" --role=roles/cloudsql.client

add_secret() {  # reads the value from standard input
  gcloud secrets create "$1" --replication-policy=automatic --data-file=-
  gcloud secrets add-iam-policy-binding "$1" \
    --member="serviceAccount:$WEB_SA" --role=roles/secretmanager.secretAccessor
}

printf '%s' "postgresql://patchdesk:$DB_PASSWORD@localhost/patchdesk?host=/cloudsql/$CONNECTION" \
  | add_secret database-url
openssl rand -hex 32 | tr -d '\n' | add_secret auth-secret
openssl rand -hex 32 | tr -d '\n' | add_secret mcp-token
openssl rand -hex 32 | tr -d '\n' | add_secret worker-token
read -rs KEY && printf '%s' "$KEY" | add_secret anthropic-key-web; unset KEY
```

The last line waits for you to paste the dashboard's Anthropic key, so the key stays out of your shell history.

| Setting                                             | Dashboard | Worker VM        |
| --------------------------------------------------- | --------- | ---------------- |
| `DATABASE_URL`, `AUTH_SECRET`, `AUTH_GITHUB_SECRET` | yes       | **never**        |
| `ANTHROPIC_API_KEY`                                 | own key   | own key          |
| `PATCHDESK_MCP_TOKEN`, `PATCHDESK_WORKER_TOKEN`     | yes       | yes, same values |
| `PATCHDESK_GITHUB_TOKEN`                            | **never** | yes              |

## 3. Dashboard

### Build and deploy

```bash
gcloud artifacts repositories create patchdesk --repository-format=docker --location="$REGION"
gcloud auth configure-docker "$REGION-docker.pkg.dev"
docker build --platform linux/amd64 -f apps/web/Dockerfile -t "$IMAGE" .
docker push "$IMAGE"

gcloud run deploy patchdesk --image="$IMAGE" --region="$REGION" \
  --service-account="$WEB_SA" --add-cloudsql-instances="$CONNECTION" \
  --execution-environment=gen2 --memory=1Gi --max-instances=2 --no-invoker-iam-check \
  --set-env-vars="PATCHDESK_DEVELOPER_LOGINS=your-github-login,PATCHDESK_TRIAGE_ADAPTER=claude,PATCHDESK_RETRIEVER=semantic,EMBEDDING_PROVIDER=local" \
  --set-secrets="DATABASE_URL=database-url:1,AUTH_SECRET=auth-secret:1,PATCHDESK_MCP_TOKEN=mcp-token:1,PATCHDESK_WORKER_TOKEN=worker-token:1,ANTHROPIC_API_KEY=anthropic-key-web:1"
```

- `--no-invoker-iam-check` makes the address public. GitHub sign-in and the worker need that. PatchDesk itself checks every request: without a session or token, the API answers 401.
- Never set `PATCHDESK_FIXTURE_MODE`. The production image refuses it and answers with errors.
- The image contains the default embedding model. If you change `EMBEDDING_MODEL`, change `apps/web/Dockerfile` too, and ingest again.

### Turn on GitHub sign-in

1. Get the address: `export URL="$(gcloud run services describe patchdesk --region="$REGION" --format='value(status.url)')"; echo "$URL"`
2. In GitHub, create an OAuth app. Set its callback to that address followed by `/api/auth/callback/github`.
3. Add its ID and secret, and set `AUTH_URL`:

```bash
read -rs KEY && printf '%s' "$KEY" | add_secret github-oauth-secret; unset KEY
gcloud run services update patchdesk --region="$REGION" \
  --update-env-vars="AUTH_URL=$URL,AUTH_GITHUB_ID=your-client-id" \
  --update-secrets="AUTH_GITHUB_SECRET=github-oauth-secret:1"
```

**Set `AUTH_URL`; `AUTH_TRUST_HOST=true` is not enough.** In our test, with only `AUTH_TRUST_HOST`, the return from GitHub was handled as `https://localhost`. If you add a custom domain, update `AUTH_URL` and the OAuth app together, and always open PatchDesk at that address.

### Check it

```bash
MCP_TOKEN="$(gcloud secrets versions access 1 --secret=mcp-token)"
curl -s -o /dev/null -w '%{http_code}\n' "$URL/signin"        # 200
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/tickets"   # 401
curl -s -H "Authorization: Bearer $MCP_TOKEN" "$URL/api/tickets"   # {"tickets":[]}
curl -s -H "Authorization: Bearer $MCP_TOKEN" \
  "$URL/api/resolved-tickets?query=duplicate%20tasks&limit=1"      # one result, "semantic"
```

Then sign in with an allowed account, and confirm that an account not on the list is refused. Create a ticket, reload, and check that it is still there with its triage result.

## 4. Worker VM

### Create the VM

The VM has no service account, no public address, and its own network. The agent's code therefore finds no Google credentials and no neighbouring machines. **Do not attach a service account later:** the dependency-install container has network access and could request that account's token.

```bash
gcloud compute networks create patchdesk-worker --subnet-mode=custom
gcloud compute networks subnets create patchdesk-worker --network=patchdesk-worker \
  --region="$REGION" --range=10.20.0.0/24
gcloud compute routers create patchdesk-worker --network=patchdesk-worker --region="$REGION"
gcloud compute routers nats create patchdesk-worker --router=patchdesk-worker \
  --router-region="$REGION" --nat-all-subnet-ip-ranges --auto-allocate-nat-external-ips
# Only Google's identity-aware proxy may open SSH connections.
gcloud compute firewall-rules create patchdesk-worker-iap --network=patchdesk-worker \
  --direction=INGRESS --action=allow --rules=tcp:22 --source-ranges=35.235.240.0/20

gcloud compute instances create patchdesk-worker --zone="$ZONE" \
  --machine-type=e2-standard-2 --boot-disk-size=50GB \
  --image-family=debian-13 --image-project=debian-cloud \
  --subnet=patchdesk-worker --no-address --no-service-account --no-scopes \
  --shielded-secure-boot
```

Connecting needs the roles `roles/iap.tunnelResourceAccessor` and `roles/compute.instanceAdmin.v1`. Never put a secret in the VM's metadata, because containers on the VM can read it.

### Copy the code

```bash
git archive --format=tar.gz -o /tmp/patchdesk.tar.gz HEAD
gcloud compute scp /tmp/patchdesk.tar.gz patchdesk-worker:/tmp/ --zone="$ZONE" --tunnel-through-iap
gcloud compute ssh patchdesk-worker --zone="$ZONE" --tunnel-through-iap
```

### Install (on the VM)

1. Install Docker Engine from [Docker's Debian repository](https://docs.docker.com/engine/install/debian/). The worker refuses Docker older than version 28, because older versions leave the VM reachable from the agent's network.
2. Create the worker's user, and install the code, the target repository, and the images:

```bash
sudo apt-get install -y git python3
sudo useradd --system --create-home --home-dir /srv/patchdesk --shell /usr/sbin/nologin patchdesk
sudo usermod -aG docker patchdesk
sudo install -d -o patchdesk -g patchdesk /srv/patchdesk/app /srv/patchdesk/runs
sudo -u patchdesk tar -xzf /tmp/patchdesk.tar.gz -C /srv/patchdesk/app
sudo -u patchdesk git clone https://github.com/OWNER/patchdesk-demo-target.git /srv/patchdesk/patchdesk-demo-target
sudo docker build -f /srv/patchdesk/app/worker/agent/Dockerfile -t patchdesk-agent:local /srv/patchdesk/app
sudo docker pull node:24-bookworm-slim
```

The worker refuses to run as root, but membership of the `docker` group gives this user root-level power over the VM. That is why the VM does nothing else.

3. Create the settings file, readable only by root, and fill it in:

```bash
sudo install -d -m 700 /etc/patchdesk
sudo install -m 600 /dev/null /etc/patchdesk/worker.env
sudo nano /etc/patchdesk/worker.env
```

```ini
PATCHDESK_API_URL=https://the-dashboard-address
PATCHDESK_WORKER_TOKEN=
PATCHDESK_MCP_TOKEN=
PATCHDESK_RUNNER=claude
ANTHROPIC_API_KEY=
PATCHDESK_TARGET_REPO_PATH=/srv/patchdesk/patchdesk-demo-target
PATCHDESK_RUNS_DIR=/srv/patchdesk/runs
PATCHDESK_GITHUB_REPO=OWNER/patchdesk-demo-target
PATCHDESK_GITHUB_TOKEN=
```

Read the two PatchDesk tokens on your own machine with `gcloud secrets versions access 1 --secret=worker-token` (and `mcp-token`). The GitHub token must be fine-grained, limited to the demo repository, with only **Contents** and **Pull requests** write access. In that repository, add a ruleset that protects `main` from direct pushes.

4. Create the service in `/etc/systemd/system/patchdesk-worker.service`:

```ini
[Unit]
Description=PatchDesk worker
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
User=patchdesk
WorkingDirectory=/srv/patchdesk/app/worker
EnvironmentFile=/etc/patchdesk/worker.env
ExecStart=/usr/bin/python3 -m patchdesk_worker
Restart=always
RestartSec=10
# Exit code 2 means a wrong setting or a rejected token. Restarting would not help.
RestartPreventExitStatus=2

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now patchdesk-worker
sudo journalctl -u patchdesk-worker -f    # expect: "polling https://... (runner: claude-code-docker)"
```

### Check it

Create a ticket for a seeded bug, approve it, and watch the run. A successful run ends with a **draft** pull request. Anything else ends in `review_required`, `needs_information`, or `failed`, with a reason.

This will be the first time these parts work together with a real model and a real GitHub repository, so read the diff and the run's logs closely.

## Updating

- **Dashboard:** set `IMAGE` for the new commit, build, and push. If there are new migrations, back up first (`gcloud sql backups create --instance="$INSTANCE"`) and run `pnpm db:deploy` through the tunnel. Then run `gcloud run services update patchdesk --region="$REGION" --image="$IMAGE"`. Migrations must also work with the version that is still running.
- **Worker:** wait until no run is active, then `sudo systemctl stop patchdesk-worker`. Replace the code, rebuild the agent image, and start the service. If a run is interrupted, its lease expires and it is queued again, with at most two attempts.
- **Target repository:** the worker uses its local copy. After changes on GitHub, run `sudo -u patchdesk git -C /srv/patchdesk/patchdesk-demo-target pull --ff-only`.
- **Secrets:** add a version with `gcloud secrets versions add`, then point the service at the new version number with `--update-secrets`. Change the worker and MCP tokens in both places; between the two changes the worker is refused and stops, so start it again afterwards.

## Undoing a change

- **Dashboard:** `gcloud run services update-traffic patchdesk --region="$REGION" --to-revisions=REVISION=100`. List revisions with `gcloud run revisions list --service=patchdesk --region="$REGION"`. This does not undo a migration.
- **Database:** `gcloud sql backups list --instance="$INSTANCE"`, then `gcloud sql backups restore BACKUP_ID --restore-instance="$INSTANCE"`. **This replaces all current data.** Restore to a new instance first if you are unsure. Practise a restore once before you rely on it.
- **Stop all agent work:** stop the worker service. The dashboard keeps working, and approved runs wait in the queue.
- **Suspected leak:** stop the worker, then revoke the Anthropic key and the GitHub token at their providers, and replace the PatchDesk tokens.

## Monitoring

No monitoring exists yet. Set these up first:

| Watch for            | How                                                                           | Suggested alert               |
| -------------------- | ----------------------------------------------------------------------------- | ----------------------------- |
| Dashboard down       | Uptime check on `/signin`. It does not test the database.                     | 2 failures in a row           |
| Dashboard errors     | Cloud Run 5xx responses, and `[api] unhandled` in its logs                    | Any in 5 minutes              |
| Failed triage        | `[triage]` with `ok=false` in its logs                                        | 3 in an hour                  |
| Failed sign-in setup | `[auth][error]` in its logs                                                   | Any after a deployment        |
| Worker stopped       | The first query below. Its own logs stay on the VM (`journalctl`).            | A run waiting over 20 minutes |
| Spending             | A Google Cloud budget, and a spend limit in the Anthropic console             | 50% and 90% of the limit      |
| Disk space on the VM | `df -h /`. Finished runs stay in `/srv/patchdesk/runs` until you remove them. | Over 80% used                 |

Logs contain ticket IDs, but not ticket text.

Queries to run through the tunnel. They only read data:

```sql
-- Runs that nobody is working on. One run at a time can take 20 minutes or more.
SELECT "id", "state", "queuedAt", "heartbeatAt" FROM "AgentRun"
WHERE ("state" = 'queued' AND "queuedAt" < now() - interval '20 minutes')
   OR ("state" = 'running' AND "leaseExpiresAt" < now());

-- Results, tokens, and reported cost by day. A missing cost is unknown, not zero.
SELECT date_trunc('day', "finishedAt") AS day, "state", count(*) AS runs,
       sum("inputTokens" + "outputTokens") AS tokens, sum("costUsd") AS reported_cost,
       count(*) FILTER (WHERE "costUsd" IS NULL) AS cost_unknown
FROM "AgentRun" WHERE "finishedAt" IS NOT NULL GROUP BY 1, 2 ORDER BY 1 DESC, 2;
```

## Cost

The database, the VM, and the VM's network gateway cost money all the time, not only during runs. The worker also asks for work every 3 seconds, so Cloud Run rarely gets to stop its last instance. Check current prices in the [pricing calculator](https://cloud.google.com/products/calculator). Stopping the VM when you are not using it saves the most without losing data.

Each run also costs up to about $3 in model use, and each Claude triage costs a little.

## What has been tested

| Part                                                                                            | Status on 2026-12-28                                  |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Dashboard image: starts in production mode, runs as a non-root user, contains no `.env`         | tested locally                                        |
| Database over a `/cloudsql/...` socket, migrations, ingestion, semantic search without internet | tested locally with the pgvector 0.8.7 container      |
| 401 without credentials, both service tokens, refusal of fixture mode                           | tested locally                                        |
| GitHub sign-in: the addresses sent to GitHub are correct with `AUTH_URL`                        | tested locally; a real sign-in has never been done    |
| Worker on Linux with isolated containers                                                        | tested in a Linux container, with a mock model        |
| Worker start command and service file, on Debian 13                                             | tested in a Debian 13 container, without a real run   |
| Monitoring queries                                                                              | run against the real schema                           |
| Every `gcloud` command, Cloud SQL, Cloud Run, and the VM                                        | **not tested**; taken from the official documentation |
| Real Claude runs and real draft pull requests                                                   | **not tested**                                        |
