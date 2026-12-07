package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"gitlab.com/acerodnel/reindex/internal/store"
)

func init() {
	kdfIterations = 1000
}

func doJSON(t *testing.T, h http.Handler, method, target string, body any, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, target, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestHealthAndReadyz(t *testing.T) {
	cfg, err := LoadConfig(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	srv, err := New(cfg, nil, fstest.MapFS{"index.html": {Data: []byte("ok")}})
	if err != nil {
		t.Fatal(err)
	}

	if rec := doJSON(t, srv, http.MethodGet, "/healthz", nil); rec.Code != http.StatusOK {
		t.Fatalf("healthz: got %d, want 200", rec.Code)
	}
	if rec := doJSON(t, srv, http.MethodGet, "/readyz", nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("readyz without store: got %d, want 503", rec.Code)
	}
	if rec := doJSON(t, srv, http.MethodGet, "/api/bootstrap", nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("api without store: got %d, want 503", rec.Code)
	}

	srv.SetStore(newFakeStore())
	if rec := doJSON(t, srv, http.MethodGet, "/readyz", nil); rec.Code != http.StatusOK {
		t.Fatalf("readyz with store: got %d, want 200", rec.Code)
	}
	if rec := doJSON(t, srv, http.MethodPost, "/api/info", nil); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /api/info: got %d, want 405", rec.Code)
	}
	if rec := doJSON(t, srv, http.MethodGet, "/api/unknown", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("GET /api/unknown: got %d, want 404", rec.Code)
	}
}

func TestOptionalPasswordAuth(t *testing.T) {
	cfg, err := LoadConfig(func(k string) string {
		if k == "LOGIN_PASS" {
			return "secret123"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Protected API rejects without cookie
	if rec := doJSON(t, srv, http.MethodGet, "/api/bootstrap", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated bootstrap: got %d, want 401", rec.Code)
	}
	// Wrong password rejected
	if rec := doJSON(t, srv, http.MethodPost, "/api/login", map[string]string{"password": "wrong"}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong password: got %d, want 401", rec.Code)
	}
	// Right password sets cookie
	login := doJSON(t, srv, http.MethodPost, "/api/login", map[string]string{"password": "secret123"})
	if login.Code != http.StatusNoContent {
		t.Fatalf("login: got %d, want 204", login.Code)
	}
	cookies := login.Result().Cookies()
	if len(cookies) == 0 {
		t.Fatal("expected session cookie")
	}
	if rec := doJSON(t, srv, http.MethodGet, "/api/bootstrap", nil, cookies...); rec.Code != http.StatusOK {
		t.Fatalf("authenticated bootstrap: got %d, want 200", rec.Code)
	}
}

func TestArchivalWorkflowAndDuplicates(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	fs := newFakeStore()
	srv, err := New(cfg, fs, nil)
	if err != nil {
		t.Fatal(err)
	}

	// Create drive, group, artists, and membership with YYMMDD start date
	rec := doJSON(t, srv, http.MethodPost, "/api/drives", map[string]string{"name": "HDD-01"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create drive: %d %s", rec.Code, rec.Body.String())
	}
	var drive store.Drive
	_ = json.NewDecoder(rec.Body).Decode(&drive)

	rec = doJSON(t, srv, http.MethodPost, "/api/groups", map[string]string{"name": "TWICE"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create group: %d", rec.Code)
	}
	var group store.Group
	_ = json.NewDecoder(rec.Body).Decode(&group)

	rec = doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{"name": "Nayeon"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create artist: %d", rec.Code)
	}
	var artist store.Artist
	_ = json.NewDecoder(rec.Body).Decode(&artist)

	rec = doJSON(t, srv, http.MethodPost, "/api/groups/4/memberships", map[string]any{
		"artistId":  artist.ID,
		"startDate": "151020",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("add membership: %d %s", rec.Code, rec.Body.String())
	}
	var mem store.Membership
	_ = json.NewDecoder(rec.Body).Decode(&mem)
	if mem.StartDate != "2015-10-20" {
		t.Fatalf("normalized startDate = %q, want 2015-10-20", mem.StartDate)
	}

	// Create first media entry using YYMMDD date
	rec = doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":          "230514 TWICE Ready To Be.mp4",
		"mediaTypeId":    1,
		"driveId":        drive.ID,
		"primaryGroupId": group.ID,
		"mediaDate":      "230514",
		"path":           "HDD-01/performance/TWICE/2023/",
		"groupIds":       []int64{group.ID},
		"artistIds":      []int64{artist.ID},
		"tags":           []string{"Performance", "Talk"},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create media: %d %s", rec.Code, rec.Body.String())
	}
	var m1 store.Media
	_ = json.NewDecoder(rec.Body).Decode(&m1)
	if m1.SuggestedPath != "HDD-01/performance/TWICE/2023/" || m1.PathDiffers {
		t.Fatalf("unexpected suggested path: %q differs=%v", m1.SuggestedPath, m1.PathDiffers)
	}
	if m1.MediaDate != "2023-05-14" || m1.Year == nil || *m1.Year != 2023 {
		t.Fatalf("unexpected date/year: %q %v", m1.MediaDate, m1.Year)
	}

	// Exact same drive + path + title is rejected with 409
	rec = doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":       "230514 TWICE Ready To Be.mp4",
		"mediaTypeId": 1,
		"driveId":     drive.ID,
		"path":        "HDD-01/performance/TWICE/2023/",
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("exact duplicate: got %d, want 409", rec.Code)
	}

	// Live repeat check matches .mkv variant with same normalized title
	rec = doJSON(t, srv, http.MethodGet, "/api/duplicates?title=230514%20TWICE%20Ready%20To%20Be.mkv", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("duplicates: got %d", rec.Code)
	}
	var dups []store.MediaDuplicate
	_ = json.NewDecoder(rec.Body).Decode(&dups)
	if len(dups) != 1 || dups[0].ID != m1.ID {
		t.Fatalf("expected 1 duplicate matching m1, got %+v", dups)
	}

	// CSV export works
	rec = doJSON(t, srv, http.MethodGet, "/api/export.csv", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "230514 TWICE Ready To Be.mp4") {
		t.Fatalf("export csv: %d %s", rec.Code, rec.Body.String())
	}

	// JSON full backup export includes schemaVersion and imports cleanly
	exp := doJSON(t, srv, http.MethodGet, "/api/export.json", nil)
	if exp.Code != http.StatusOK {
		t.Fatalf("export json: %d", exp.Code)
	}
	var backup store.BackupPayload
	if err := json.Unmarshal(exp.Body.Bytes(), &backup); err != nil {
		t.Fatalf("decode backup: %v", err)
	}
	if backup.App != "reindex" || backup.SchemaVersion != store.CurrentBackupVersion {
		t.Fatalf("unexpected backup header: app=%q ver=%d", backup.App, backup.SchemaVersion)
	}

	// Re-import exported JSON in merge mode
	impReq := httptest.NewRequest(http.MethodPost, "/api/import.json?mode=merge", bytes.NewReader(exp.Body.Bytes()))
	impReq.Header.Set("Content-Type", "application/json")
	impRec := httptest.NewRecorder()
	srv.ServeHTTP(impRec, impReq)
	if impRec.Code != http.StatusOK {
		t.Fatalf("import json: %d %s", impRec.Code, impRec.Body.String())
	}
	var impRes store.ImportResult
	if err := json.NewDecoder(impRec.Body).Decode(&impRes); err != nil {
		t.Fatalf("decode import result: %v", err)
	}
	if impRes.SourceVersion != store.CurrentBackupVersion || impRes.Drives.Skipped != 1 {
		t.Fatalf("unexpected import result: %+v", impRes)
	}
}
