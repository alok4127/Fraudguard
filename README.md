# FraudGuard

FraudGuard is a synthetic payment risk console. Generate a scenario, inspect each payment's score and contributing rules, and record an analyst decision in its case history.

## Open in VS Code

Choose **File → Open Folder** and select the Fraudguard directory containing this README. On Windows, run `.\Start-FraudGuard.cmd` in the integrated terminal. The launcher opens the local console on port 8096. Use `admin` for both the username and password. The existing desktop copy includes a packaged application.

## Build a fresh clone on Windows

The Windows launcher keeps the active database in `%LOCALAPPDATA%\FraudGuard\fraudguard.mv.db`. On first use it copies the most recently modified ledger from `data/fraudguard.mv.db` or `data/fraudguard-live.mv.db`. Close the previous server before the first launch. Both originals are preserved. A fresh clone starts with synthetic demo payments.

After building, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\Test-FraudGuard.ps1` to exercise restart recovery on a temporary copy. The test starts a separate server on port 18096, records six payments, forcibly stops that test process, verifies the records after restart and writes six more.

Install Node.js 24 with npm, Java JDK 21 or newer and Maven 3.9. Set JAVA_HOME to the JDK and make Maven available on PATH. From the project root run:

```powershell
powershell -ExecutionPolicy Bypass -File .\Build-FraudGuard.ps1
.\Start-FraudGuard.cmd
```

Add `-IncludeLoad` to the test command to check role permissions, unauthenticated access, duplicate submissions, idempotency conflicts and 96 concurrent reads and writes across eight workers. These checks run on the isolated test ledger. The five-minute activity view shows ten-second intervals based on the server clock. With live simulation enabled, opening Overview or Risk monitor starts new activity within ten seconds. Older transactions remain in the longer ranges.

## Run the browser checks

After building, run `npm test --prefix frontend` for the chart bucket tests and `node Test-Browser.mjs` for the browser workflow. The browser check opens a temporary Chrome or Edge profile and starts a separate FraudGuard server with an in-memory ledger. It verifies live chart activity, the complete case investigation, threshold previews, mobile navigation, themes and offline recovery. Set `FG_BROWSER` to the browser executable if neither browser is installed at its standard Windows path.

## Source layout

| Location | Contents |
| --- | --- |
| frontend/src | React and TypeScript console, API calls, styles and workflows |
| backend/src/main/java/io/fraudguard | Spring Boot entry point, API, session access, ledger and scoring |
| backend/src/main/resources | Application configuration, benchmark fixtures and Flyway database migrations |
| datasets | Reproducible synthetic benchmark generator |
| Dockerfile and docker-compose.yml | Multi-stage build and PostgreSQL deployment |

## Docker deployment

Copy `.env.example` to `.env`, set a database password and three distinct application passwords of at least 12 characters. For local HTTP set COOKIE_SECURE=false. For an HTTPS deployment keep COOKIE_SECURE=true and forward traffic through a TLS reverse proxy to port 8080 on the host. Run `docker compose up --build -d` and check `docker compose logs app`. PostgreSQL keeps the ledger in the named volume.

## Try the workflow

Sign in, open Simulator and run Velocity spike. Select the final payment to inspect its signals and linked case. Claim the case, move it into review, record an outcome and close it. Analytics evaluates the weighted rules against 240 held-out synthetic samples following 560 calibration samples. All data and issuer decisions are simulated.

## GitHub

Publish the project root using Git or VS Code Source Control. The ignore file excludes local credentials, runtime databases, installed dependencies, logs and generated builds. Commit the lockfile, migrations and blank environment template with the source.
While Overview or Risk monitor is open, the server generates synthetic scenarios every ten seconds. The console listens for authenticated server-sent events at `/api/stream` and reconciles the ledger every five seconds by default. The connection indicator shows streaming, polling or offline status. The dashboard shows the timestamp of the last successful ledger snapshot and keeps that snapshot visible if a refresh fails. Set `FG_LIVE_DEMO=false` on the server to switch to manual simulation. Activity and risk distribution come from ledger records. Analytics compares thresholds using the held-out synthetic benchmark.
