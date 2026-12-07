# reindex

A self-hosted web catalog for archiving and reindexing media across drives.

Track where videos and series folders live, filter by drive, media type, group, artist, year, or content tags, and get live suggested archive paths as you catalog:
- **Configurable Drives & Media Types**: customize folder path templates (e.g. `{drive}/{media_type}/{group_or_artist}/{year}/` or `{drive}/movies/{year}/`, plus `guesting` and `uncategorized`), while keeping every entry's path freely editable.
- **Groups, Standalone Artists & Membership History**: manage groups with date/year-bounded member stints (`YYYY`, `YYMMDD`, or `YYYY-MM-DD`). Adding one or more groups to a media entry automatically tags members active on that date/year; remove absent members or create solo/guest artists inline right from the form.
- **Smart `YYMMDD` Detection**: detects `YYMMDD` dates in media titles automatically, or lets you enter a date or start year (for multi-year series) manually.
- **Repeat Detection**: live warning when adding/editing a title that matches an existing entry (case-insensitive, ignoring common video extensions), an exact-location guard (`drive + path + title`), and a one-click **Duplicates only** filter.
- **Backup, Restore & Migration**: download a versioned full JSON backup (drives, media types, groups, member history, artists, media) or CSV table, and import/restore JSON backups in **Merge** or **Replace all** mode with automatic forward schema migration.

## Self-hosting

### Requirements
- Docker with the Compose plugin, on `linux/amd64` or `linux/arm64`.
- Optional: a reverse proxy in front for HTTPS. The app serves plain HTTP on port `8080`; set `BASE_URL` to the public URL.

### Quick start
> **Create `.env` from `.env.example` and set `POSTGRES_PASSWORD` before the first start** (and `LOGIN_PASS` whenever others can reach the app). Compose refuses to start without `POSTGRES_PASSWORD`.

```bash
mkdir reindex && cd reindex
curl -fsSLO https://raw.githubusercontent.com/AceRodnel14/reindex/main/docker-compose.yml
curl -fsSL -o .env https://raw.githubusercontent.com/AceRodnel14/reindex/main/.env.example
# edit .env now: set POSTGRES_PASSWORD (letters and digits only), and optionally BASE_URL and LOGIN_PASS
docker compose pull
docker compose up -d
```

Open `http://<host>:8080`. Check readiness with `curl -f http://<host>:8080/readyz`.

### Configuration
| Variable | Default | Description |
| :- | :- | :- |
| `PORT` | `8080` | HTTP listen port inside the container |
| `BASE_URL` | `http://localhost:8080` | Public URL users see (through the proxy). The login cookie is `Secure` when it starts with `https://` |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `LOGIN_PASS` | empty | Optional single password for the UI and API. Empty means no login |
| `DATABASE_URL` | built by Compose | PostgreSQL connection URL (required outside Compose) |
| `POSTGRES_USER` | `reindex` | PostgreSQL user (Compose) |
| `POSTGRES_PASSWORD` | empty (required) | PostgreSQL password (Compose; use letters and digits only) |
| `POSTGRES_DB` | `reindex` | PostgreSQL database name (Compose) |
| `IMAGE` | `eacer/reindex:latest` | Image (and tag) Compose runs |
| `APP_BIND` / `APP_PORT` | `0.0.0.0` / `8080` | Host address and port to publish on |

### Data and backups
Data lives in the PostgreSQL named volume `pg-data`. Back up with `pg_dump`, or download a full JSON/CSV export from the UI:
```bash
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-reindex}" "${POSTGRES_DB:-reindex}" > reindex-backup.sql
```

### Upgrading
`latest` is the latest stable image and what Compose uses by default; `main` follows the default branch. Release tags `vX.Y` and `vX.Y.Z` are pushed when a release is tagged: pin `IMAGE` to `vX.Y` for patch updates only, then `docker compose pull && docker compose up -d`.

### Health endpoints
- `/healthz`: the process is up (liveness).
- `/readyz`: PostgreSQL is reachable (readiness). Answers `503` while `DATABASE_URL` is empty or the database is still starting; the app keeps retrying in the background.

## Development
```bash
cp .env.example .env        # set POSTGRES_PASSWORD
docker compose up --build   # full stack (app + Postgres)
npm --prefix web install
npm --prefix web run build
go test ./cmd/... ./internal/...
npm --prefix web run lint && npm --prefix web run typecheck && npm --prefix web test
```
`./manual_cicd_lint.sh` runs the CI lint/test jobs locally in throwaway containers (`--list`, `--only`, `--skip`).

---
_Developed with assistance from AI (Gemini 4 Neon in Antigravity)._
