// Command app serves the Reindex HTTP API and embedded web UI.
// Plain HTTP only: a reverse proxy terminates TLS.
package main

import (
	"cmp"
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"gitlab.com/acerodnel/reindex/internal/server"
	"gitlab.com/acerodnel/reindex/internal/store"
)

// version is the release; override at build time with -ldflags "-X main.version=1.2.3".
var version = "0.6.0"

// static is the embedded web UI; nil for a backend-only build (web.go sets it).
var static fs.FS

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
	if err := run(); err != nil {
		slog.Error("exit", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := server.LoadConfig(os.Getenv)
	if err != nil {
		return err
	}
	cfg.Version = version
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel})))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	app, err := server.New(cfg, nil, static)
	if err != nil {
		return err
	}
	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           app,
		ReadHeaderTimeout: 10 * time.Second,
	}

	errc := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", srv.Addr, "base_url", cfg.BaseURL, "version", version)
		errc <- srv.ListenAndServe()
	}()

	// The server is up before the database: /healthz answers 200 while we retry.
	dbDone := make(chan *store.PGStore, 1)
	go func() { dbDone <- connect(ctx, cfg.DatabaseURL, app) }()

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}

	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		return err
	}
	if err := <-errc; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	if st := <-dbDone; st != nil {
		st.Close()
	}
	return nil
}

// connect retries Postgres with exponential backoff, attaches it to the server,
// and waits for shutdown before returning the pool owner.
func connect(ctx context.Context, url string, app *server.Server) *store.PGStore {
	wait := time.Second
	for {
		var st *store.PGStore
		err := errors.New("DATABASE_URL is not set")
		if url != "" {
			octx, cancel := context.WithTimeout(ctx, 10*time.Second)
			st, err = store.Open(octx, url)
			cancel()
		}
		if err == nil {
			slog.Info("database ready")
			app.SetStore(st)
			<-ctx.Done()
			return st
		}
		slog.Warn("database not ready", "err", err, "retry_in", wait.String())
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(wait):
		}
		wait = min(wait*2, 30*time.Second)
	}
}

// healthcheck backs the image's HEALTHCHECK (distroless has no curl).
func healthcheck() int {
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + cmp.Or(os.Getenv("PORT"), "8080") + "/healthz")
	if err != nil {
		return 1
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
