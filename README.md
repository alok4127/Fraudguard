# FraudGuard

Investigate a simulated payment from its first risk signal to a recorded analyst decision. The console shows which rules fired and how much each contributed.

In the default $8,900 example, amount (+35), velocity (+30), device (+15) and a new beneficiary (+12) add up to 92. The default rules send 43–79 for review and decline at 80 or above. The analyst still investigates the resulting case. The guided demo uses these default weights and keeps all actions in memory.

[Reconstruct the sample score](https://alokramtekeportfolio.vercel.app/demos/fraudguard/) · [Watch the recorded demo](https://alokramtekeportfolio.vercel.app/assets/demos/fraudguard.webm) · [Full-size screenshot](https://alokramtekeportfolio.vercel.app/assets/demos/fraudguard.webp) · [Portfolio](https://alokramtekeportfolio.vercel.app/#fraudguard) · [Automated checks](https://github.com/alok4127/Fraudguard/actions/workflows/ci.yml)

[![FraudGuard payment activity, risk distribution and review queue](https://alokramtekeportfolio.vercel.app/assets/demos/fraudguard.webp)](https://alokramtekeportfolio.vercel.app/assets/demos/fraudguard.webm)

## Explore the implementation

In the recording, an $8,900 simulated payment scores 92 out of 100. Open its transaction details to inspect amount, velocity and device signals, then follow the linked investigation.

The risk engine selects a review threshold using F1 on 560 synthetic calibration examples. It reports precision, recall and false positives on 240 separate examples. These measurements describe the synthetic dataset only.

```mermaid
flowchart TD
    A[Synthetic payment] --> B[Evaluate six risk rules]
    B --> C[Weighted score]
    C --> D[Payment decision]
    D -->|Flagged| E[Analyst case]
    E --> F[Decision history]
```

[Scoring rules](backend/src/main/java/io/fraudguard/Risk.java) · [Boundary tests](backend/src/test/java/io/fraudguard/RiskBoundaryTest.java) · [Browser workflow](Test-Browser.mjs)

## Recovered Windows desktop demo

Run `Start-FraudGuard.cmd` and use http://127.0.0.1:8097/. Enter `admin` for username, password and authenticator code. This static value is only a demo prompt. It provides no additional security. Only use synthetic data. The shortcut uses a separate session cookie and a separate local ledger. The older instance on port 8096 uses different credentials and will not show changes from this copy.

The desktop build compiles the editable console in `frontend` and packages it from `frontend/dist` into `backend/target/desktop/fraudguard-1.0.0.jar`. The older static snapshot and older JARs remain on disk for recovery. The launcher can also use a newer staged desktop JAR while the earlier one is open. Run `Test-FraudGuard.ps1 -IncludeLoad` to verify restart and encrypted recovery using temporary records, or `Test-DesktopLogin.ps1` for login checks. The readiness check performs a write in an isolated transaction and always rolls it back.

## Build a fresh clone on Windows

The Windows launcher keeps the active database in `%LOCALAPPDATA%\FraudGuard-DesktopDemo\fraudguard.mv.db`. On first use it copies the most recently modified ledger from `data/fraudguard.mv.db` or `data/fraudguard-live.mv.db`. Close the previous server before the first launch. Both originals are preserved. A fresh clone starts with synthetic demo payments.

After building, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\Test-FraudGuard.ps1` to exercise restart recovery on a temporary copy. The test starts a separate server on port 18096, records six payments, forcibly stops that test process, verifies the records after restart and writes six more.

Install Node.js 24 with npm, Java JDK 21 or newer and Maven 3.9. Set JAVA_HOME to the JDK and make Maven available on PATH. From the project root run:

```powershell
powershell -ExecutionPolicy Bypass -File .\Build-FraudGuard.ps1
.\Start-FraudGuard.cmd
```

For the Windows demo, open http://127.0.0.1:8097 and sign in with `admin` for all three fields on the local instance only. Run `./Test-FraudGuard.ps1` for restart checks. Add `-IncludeLoad` to the test command to check role permissions, unauthenticated access, duplicate submissions, idempotency conflicts and 96 concurrent reads and writes across eight workers. These checks run on the isolated test ledger. The five-minute activity view shows ten-second intervals based on the server clock. With live simulation enabled, opening Overview or Risk monitor starts new activity within ten seconds. Older transactions remain in the longer ranges.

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

## How the live feed works

While Overview or Risk monitor is open, the server generates synthetic scenarios every ten seconds. The console listens for authenticated server-sent events at `/api/stream` and reconciles the ledger every five seconds by default. The connection indicator shows streaming, polling or offline status. The dashboard shows the timestamp of the last successful ledger snapshot and keeps that snapshot visible if a refresh fails. Set `FG_LIVE_DEMO=false` on the server to switch to manual simulation. Activity and risk distribution come from ledger records. Analytics compares thresholds using the held-out synthetic benchmark.

### PostgreSQL backups

Set `FG_PG_DUMP_PATH` to the absolute path of a trusted, executable `pg_dump` binary if it is installed outside `/usr/bin/pg_dump`. Windows installations must set this variable. Local H2 backups do not use it.
