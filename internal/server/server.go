// Package server holds the Reindex HTTP API and embedded SPA handler.
package server

import (
	"context"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"sync/atomic"
	"time"

	"gitlab.com/acerodnel/reindex/internal/store"
)

// Server wires HTTP routes, optional password auth, and the backing store.
type Server struct {
	cfg     Config
	auth    *auth
	limiter *limiter
	st      atomic.Pointer[storeBox]
	handler http.Handler
}

type storeBox struct{ s store.Store }

// New builds the HTTP server. st may be nil until SetStore attaches Postgres.
func New(cfg Config, st store.Store, static fs.FS) (*Server, error) {
	a, err := newAuth(cfg)
	if err != nil {
		return nil, err
	}
	s := &Server{
		cfg:     cfg,
		auth:    a,
		limiter: newLimiter(maxFails, failWindow),
	}
	if st != nil {
		s.SetStore(st)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("ok"))
	})
	mux.HandleFunc("GET /readyz", s.handleReadyz)
	mux.HandleFunc("GET /api/info", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"base_url": cfg.BaseURL, "version": cfg.Version})
	})
	mux.HandleFunc("/api/info", methodNotAllowed(http.MethodGet))

	// Session / optional password login
	mux.HandleFunc("GET /api/session", s.handleSession)
	mux.HandleFunc("/api/session", methodNotAllowed(http.MethodGet))
	mux.HandleFunc("POST /api/login", s.handleLogin)
	mux.HandleFunc("/api/login", methodNotAllowed(http.MethodPost))
	mux.HandleFunc("POST /api/logout", s.handleLogout)
	mux.HandleFunc("/api/logout", methodNotAllowed(http.MethodPost))

	// Protected API routes
	prot := s.protect

	// Appearance (GET is public so login screen and favicon load before sign-in)
	mux.HandleFunc("GET /api/appearance", s.handleGetAppearance)
	mux.HandleFunc("PUT /api/appearance", prot(s.handleUpdateAppearance))
	mux.HandleFunc("/api/appearance", methodNotAllowed("GET, PUT"))

	mux.HandleFunc("GET /api/bootstrap", prot(s.handleBootstrap))
	mux.HandleFunc("/api/bootstrap", methodNotAllowed(http.MethodGet))

	mux.HandleFunc("GET /api/drives", prot(s.handleListDrives))
	mux.HandleFunc("POST /api/drives", prot(s.handleCreateDrive))
	mux.HandleFunc("/api/drives", methodNotAllowed("GET, POST"))
	mux.HandleFunc("PUT /api/drives/{id}", prot(s.handleUpdateDrive))
	mux.HandleFunc("DELETE /api/drives/{id}", prot(s.handleDeleteDrive))
	mux.HandleFunc("/api/drives/{id}", methodNotAllowed("PUT, DELETE"))

	mux.HandleFunc("GET /api/media-types", prot(s.handleListMediaTypes))
	mux.HandleFunc("POST /api/media-types", prot(s.handleCreateMediaType))
	mux.HandleFunc("/api/media-types", methodNotAllowed("GET, POST"))
	mux.HandleFunc("PUT /api/media-types-order", prot(s.handleReorderMediaTypes))
	mux.HandleFunc("/api/media-types-order", methodNotAllowed(http.MethodPut))
	mux.HandleFunc("PUT /api/media-types/{id}", prot(s.handleUpdateMediaType))
	mux.HandleFunc("DELETE /api/media-types/{id}", prot(s.handleDeleteMediaType))
	mux.HandleFunc("/api/media-types/{id}", methodNotAllowed("PUT, DELETE"))

	mux.HandleFunc("GET /api/groups", prot(s.handleListGroups))
	mux.HandleFunc("POST /api/groups", prot(s.handleCreateGroup))
	mux.HandleFunc("/api/groups", methodNotAllowed("GET, POST"))
	mux.HandleFunc("PUT /api/groups/{id}", prot(s.handleUpdateGroup))
	mux.HandleFunc("DELETE /api/groups/{id}", prot(s.handleDeleteGroup))
	mux.HandleFunc("/api/groups/{id}", methodNotAllowed("PUT, DELETE"))
	mux.HandleFunc("POST /api/groups/{id}/memberships", prot(s.handleAddMembership))
	mux.HandleFunc("/api/groups/{id}/memberships", methodNotAllowed(http.MethodPost))

	mux.HandleFunc("PUT /api/memberships/{id}", prot(s.handleUpdateMembership))
	mux.HandleFunc("DELETE /api/memberships/{id}", prot(s.handleDeleteMembership))
	mux.HandleFunc("/api/memberships/{id}", methodNotAllowed("PUT, DELETE"))

	mux.HandleFunc("GET /api/artists", prot(s.handleListArtists))
	mux.HandleFunc("POST /api/artists", prot(s.handleCreateArtist))
	mux.HandleFunc("/api/artists", methodNotAllowed("GET, POST"))
	mux.HandleFunc("PUT /api/artists/{id}", prot(s.handleUpdateArtist))
	mux.HandleFunc("DELETE /api/artists/{id}", prot(s.handleDeleteArtist))
	mux.HandleFunc("/api/artists/{id}", methodNotAllowed("PUT, DELETE"))

	mux.HandleFunc("GET /api/duplicates", prot(s.handleFindDuplicates))
	mux.HandleFunc("/api/duplicates", methodNotAllowed(http.MethodGet))
	mux.HandleFunc("GET /api/media", prot(s.handleListMedia))
	mux.HandleFunc("POST /api/media", prot(s.handleCreateMedia))
	mux.HandleFunc("/api/media", methodNotAllowed("GET, POST"))
	mux.HandleFunc("PUT /api/media/{id}", prot(s.handleUpdateMedia))
	mux.HandleFunc("DELETE /api/media/{id}", prot(s.handleDeleteMedia))
	mux.HandleFunc("/api/media/{id}", methodNotAllowed("PUT, DELETE"))

	mux.HandleFunc("GET /api/export.json", prot(s.handleExportJSON))
	mux.HandleFunc("/api/export.json", methodNotAllowed(http.MethodGet))
	mux.HandleFunc("GET /api/export.csv", prot(s.handleExportCSV))
	mux.HandleFunc("/api/export.csv", methodNotAllowed(http.MethodGet))
	mux.HandleFunc("POST /api/import.json", prot(s.handleImportJSON))
	mux.HandleFunc("/api/import.json", methodNotAllowed(http.MethodPost))

	mux.HandleFunc("/api/", http.NotFound)
	if static != nil {
		mux.Handle("/", spa(static))
	}

	s.handler = securityHeaders(sameOrigin(cfg.BaseURL, limitBody(mux)))
	return s, nil
}

// ServeHTTP delegates to the wrapped middleware chain.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.handler.ServeHTTP(w, r)
}

// SetStore attaches the ready store once Postgres connects.
func (s *Server) SetStore(st store.Store) {
	if st == nil {
		s.st.Store(nil)
		return
	}
	s.st.Store(&storeBox{s: st})
}

func (s *Server) currentStore() (store.Store, bool) {
	box := s.st.Load()
	if box == nil || box.s == nil {
		return nil, false
	}
	return box.s, true
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	st, ok := s.currentStore()
	if !ok {
		writeError(w, http.StatusServiceUnavailable, "database not ready")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := st.Ping(ctx); err != nil {
		writeError(w, http.StatusServiceUnavailable, "database unreachable")
		return
	}
	_, _ = w.Write([]byte("ok"))
}

func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"login_required": s.auth != nil,
		"authenticated":  s.auth == nil || s.auth.valid(r),
		"version":        s.cfg.Version,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeError(w, http.StatusNotFound, "Login is not enabled.")
		return
	}
	peer := clientHost(r)
	if !s.limiter.take(peer) {
		w.Header().Set("Retry-After", "900")
		writeError(w, http.StatusTooManyRequests, "Too many attempts. Try again later.")
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if !s.auth.checkPassword(body.Password) {
		slog.Info("login failed")
		writeError(w, http.StatusUnauthorized, "Wrong password.")
		return
	}
	s.limiter.release(peer)
	s.auth.setCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleLogout(w http.ResponseWriter, _ *http.Request) {
	if s.auth != nil {
		s.auth.clearCookie(w)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) protect(fn func(http.ResponseWriter, *http.Request, store.Store)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.auth != nil && !s.auth.valid(r) {
			writeError(w, http.StatusUnauthorized, "Login required.")
			return
		}
		st, ok := s.currentStore()
		if !ok {
			writeError(w, http.StatusServiceUnavailable, "Database not ready yet. Try again shortly.")
			return
		}
		fn(w, r, st)
	}
}

func spa(static fs.FS) http.Handler {
	files := http.FileServerFS(static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name == "" {
			name = "."
		}
		if _, err := fs.Stat(static, name); err != nil {
			r = r.Clone(r.Context())
			r.URL.Path = "/"
		}
		files.ServeHTTP(w, r)
	})
}

func methodNotAllowed(allow string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Allow", allow)
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed.")
	}
}
