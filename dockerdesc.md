> Source code, full documentation and issues: https://github.com/AceRodnel14/reindex

A self-hosted web catalog for archiving and reindexing media across drives — with configurable path templates, group membership history, inline artist creation, `YYMMDD` date detection, and duplicate checking.

## Quick start
Create `.env` from `.env.example` and set `POSTGRES_PASSWORD` (letters and digits only) before the first start.

```yaml
services:
  app:
    image: eacer/reindex:latest
    restart: unless-stopped
    env_file:
      - path: .env
        required: false
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-reindex}:${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB:-reindex}?sslmode=disable
    ports:
      - "${APP_BIND:-0.0.0.0}:${APP_PORT:-8080}:8080"
    depends_on:
      - db

  db:
    image: postgres:18.6-alpine3.24
    restart: unless-stopped
    environment:
      POSTGRES_USER: ${POSTGRES_USER:-reindex}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB:-reindex}
    volumes:
      - pg-data:/var/lib/postgresql

volumes:
  pg-data:
```

## Configuration
- `PORT` (`8080`), `BASE_URL` (`http://localhost:8080`), `LOG_LEVEL` (`info`)
- `LOGIN_PASS` (optional single password; empty disables login)
- `POSTGRES_USER`, `POSTGRES_PASSWORD` (required), `POSTGRES_DB`
- Persistent data lives in the PostgreSQL volume (`pg-data`); `/data` is reserved for container data.

## Tags and architectures
- Tags: `latest` (default), `vX.Y`, `vX.Y.Z`, `main`
- Architectures: `linux/amd64`, `linux/arm64`
