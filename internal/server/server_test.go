package server

import (
	"bytes"
	"encoding/base64"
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

func TestAppearanceAPI(t *testing.T) {
	cfg, err := LoadConfig(func(k string) string {
		if k == "LOGIN_PASS" {
			return "secret123"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}

	// Without store attached, GET /api/appearance returns 503.
	srv, err := New(cfg, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if rec := doJSON(t, srv, http.MethodGet, "/api/appearance", nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("GET /api/appearance without store: got %d, want 503", rec.Code)
	}

	srv.SetStore(newFakeStore())

	// GET /api/appearance is public even when LOGIN_PASS is set, returning defaults.
	rec := doJSON(t, srv, http.MethodGet, "/api/appearance", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/appearance unauthenticated: got %d, want 200", rec.Code)
	}
	var got store.Appearance
	if err := json.NewDecoder(rec.Body).Decode(&got); err != nil {
		t.Fatalf("decode appearance: %v", err)
	}
	if got.Mode != "default" || got.Color != nil || got.Icon != nil {
		t.Fatalf("default appearance = %+v, want {Mode:default Color:nil Icon:nil}", got)
	}

	// PUT /api/appearance requires authentication when LOGIN_PASS is set.
	if rec := doJSON(t, srv, http.MethodPut, "/api/appearance", map[string]any{"mode": "dark"}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("PUT /api/appearance unauthenticated: got %d, want 401", rec.Code)
	}

	// POST /api/appearance returns 405 with Allow: GET, PUT.
	postRec := doJSON(t, srv, http.MethodPost, "/api/appearance", map[string]any{"mode": "dark"})
	if postRec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /api/appearance: got %d, want 405", postRec.Code)
	}
	if allow := postRec.Header().Get("Allow"); allow != "GET, PUT" {
		t.Fatalf("Allow header = %q, want %q", allow, "GET, PUT")
	}

	// Sign in.
	login := doJSON(t, srv, http.MethodPost, "/api/login", map[string]string{"password": "secret123"})
	if login.Code != http.StatusNoContent {
		t.Fatalf("login: got %d, want 204", login.Code)
	}
	cookies := login.Result().Cookies()

	// Invalid payloads return 400.
	badSVG := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(`<svg><script>alert(1)</script></svg>`))
	badOnload := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(`<svg onload="alert(1)"/>`))
	badCases := []struct {
		name string
		body map[string]any
	}{
		{"bad mode", map[string]any{"mode": "neon"}},
		{"bad color short", map[string]any{"mode": "dark", "color": "#123"}},
		{"bad color invalid", map[string]any{"mode": "dark", "color": "#zzzzzz"}},
		{"script svg", map[string]any{"mode": "dark", "icon": badSVG}},
		{"onload svg", map[string]any{"mode": "dark", "icon": badOnload}},
	}
	for _, tc := range badCases {
		rec := doJSON(t, srv, http.MethodPut, "/api/appearance", tc.body, cookies...)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("PUT %s: got %d (%s), want 400", tc.name, rec.Code, rec.Body.String())
		}
	}

	// Valid PUT updates mode, hue, and icon and persists across GET.
	validSVG := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>`))
	putRec := doJSON(t, srv, http.MethodPut, "/api/appearance", map[string]any{
		"mode":  "dark",
		"color": "#7C3AED",
		"icon":  validSVG,
	}, cookies...)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT valid appearance: got %d %s, want 200", putRec.Code, putRec.Body.String())
	}
	var updated store.Appearance
	if err := json.NewDecoder(putRec.Body).Decode(&updated); err != nil {
		t.Fatalf("decode updated appearance: %v", err)
	}
	if updated.Mode != "dark" || updated.Color == nil || *updated.Color != "#7c3aed" || updated.Icon == nil || *updated.Icon != validSVG {
		t.Fatalf("updated appearance = %+v, unexpected", updated)
	}

	// Unauthenticated GET returns the persisted appearance.
	getRec := doJSON(t, srv, http.MethodGet, "/api/appearance", nil)
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET persisted appearance: got %d, want 200", getRec.Code)
	}
	var persisted store.Appearance
	if err := json.NewDecoder(getRec.Body).Decode(&persisted); err != nil {
		t.Fatalf("decode persisted appearance: %v", err)
	}
	if persisted.Mode != "dark" || persisted.Color == nil || *persisted.Color != "#7c3aed" || persisted.Icon == nil || *persisted.Icon != validSVG {
		t.Fatalf("persisted appearance = %+v, unexpected", persisted)
	}

	// Reset icon via empty string normalizes to null and persists.
	resetRec := doJSON(t, srv, http.MethodPut, "/api/appearance", map[string]any{
		"mode":  "default",
		"color": nil,
		"icon":  "",
	}, cookies...)
	if resetRec.Code != http.StatusOK {
		t.Fatalf("PUT reset icon: got %d %s, want 200", resetRec.Code, resetRec.Body.String())
	}
	var reset store.Appearance
	if err := json.NewDecoder(resetRec.Body).Decode(&reset); err != nil {
		t.Fatalf("decode reset appearance: %v", err)
	}
	if reset.Mode != "default" || reset.Color != nil || reset.Icon != nil {
		t.Fatalf("reset appearance = %+v, want {Mode:default Color:nil Icon:nil}", reset)
	}

	getAfterReset := doJSON(t, srv, http.MethodGet, "/api/appearance", nil)
	var afterReset store.Appearance
	if err := json.NewDecoder(getAfterReset.Body).Decode(&afterReset); err != nil {
		t.Fatalf("decode after reset: %v", err)
	}
	if afterReset.Mode != "default" || afterReset.Color != nil || afterReset.Icon != nil {
		t.Fatalf("after reset = %+v, want {Mode:default Color:nil Icon:nil}", afterReset)
	}
}

func TestArtistPhotosAndDuplicateNames(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// CSP permits external artist photos.
	health := doJSON(t, srv, http.MethodGet, "/healthz", nil)
	if csp := health.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "img-src 'self' data: https: http:") {
		t.Fatalf("CSP = %q, want img-src allowing https: and http:", csp)
	}

	// Reject unsupported photo URLs.
	bad := doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{
		"name":     "An Yujin",
		"photoUrl": "https://example.com/not-an-image.svg",
	})
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("invalid photoUrl: got %d, want 400", bad.Code)
	}

	// Two artists with the same name and alias but distinct photos succeed with unique IDs.
	r1 := doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{
		"name":     "An Yujin",
		"aliases":  "YUJIN",
		"photoUrl": "https://kprofiles.com/wp-content/uploads/2021/11/YUJIN-2.jpg",
		"notes":    "IVE",
	})
	if r1.Code != http.StatusCreated {
		t.Fatalf("create first artist: %d %s", r1.Code, r1.Body.String())
	}
	var a1 store.Artist
	_ = json.NewDecoder(r1.Body).Decode(&a1)

	r2 := doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{
		"name":     "An Yujin",
		"aliases":  "YUJIN",
		"photoUrl": "https://i.mydramalist.com/VXx6Ex_5c.jpg",
		"notes":    "Actress",
	})
	if r2.Code != http.StatusCreated {
		t.Fatalf("create second namesake artist: %d %s", r2.Code, r2.Body.String())
	}
	var a2 store.Artist
	_ = json.NewDecoder(r2.Body).Decode(&a2)

	if a1.ID == a2.ID || a1.PhotoURL == a2.PhotoURL {
		t.Fatalf("expected distinct namesake artists, got a1=%+v a2=%+v", a1, a2)
	}

	// Update photoUrl to a webp image.
	upd := doJSON(t, srv, http.MethodPut, "/api/artists/4", map[string]string{
		"name":     a2.Name,
		"aliases":  a2.Aliases,
		"photoUrl": "https://example.com/portrait.webp",
		"notes":    a2.Notes,
	})
	if upd.Code != http.StatusOK {
		t.Fatalf("update artist photoUrl: %d %s", upd.Code, upd.Body.String())
	}
	var updated store.Artist
	_ = json.NewDecoder(upd.Body).Decode(&updated)
	if updated.PhotoURL != "https://example.com/portrait.webp" {
		t.Fatalf("updated photoUrl = %q, want webp URL", updated.PhotoURL)
	}
}

func TestGroupDebutAndDisbandDates(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Reject disbandDate earlier than debutDate.
	bad := doJSON(t, srv, http.MethodPost, "/api/groups", map[string]string{
		"name":        "BadDates",
		"debutDate":   "2021-12-01",
		"disbandDate": "2020-01-01",
	})
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("disband before debut: got %d, want 400", bad.Code)
	}

	// YYMMDD dates normalize cleanly to YYYY-MM-DD.
	created := doJSON(t, srv, http.MethodPost, "/api/groups", map[string]string{
		"name":        "IZ*ONE",
		"debutDate":   "181029",
		"disbandDate": "210429",
	})
	if created.Code != http.StatusCreated {
		t.Fatalf("create group with dates: %d %s", created.Code, created.Body.String())
	}
	var g store.Group
	_ = json.NewDecoder(created.Body).Decode(&g)
	if g.DebutDate != "2018-10-29" || g.DisbandDate != "2021-04-29" {
		t.Fatalf("got debut=%q disband=%q, want 2018-10-29 / 2021-04-29", g.DebutDate, g.DisbandDate)
	}
}

func TestMediaLanguage(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Omitted language defaults to "int" and populates {language} in movie/series/variety templates.
	r1 := doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":       "NoLang.mp4",
		"mediaTypeId": 2,
		"year":        2024,
	})
	if r1.Code != http.StatusCreated {
		t.Fatalf("create default language media: %d %s", r1.Code, r1.Body.String())
	}
	var m1 store.Media
	_ = json.NewDecoder(r1.Body).Decode(&m1)
	if m1.Language != "int" || m1.SuggestedPath != "movies/int/2024/" {
		t.Fatalf("default language = %q suggestedPath = %q, want int / movies/int/2024/", m1.Language, m1.SuggestedPath)
	}

	// Uppercase 3-letter code normalizes to lowercase and appears in suggestedPath.
	r2 := doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":       "KoreanShow.mp4",
		"mediaTypeId": 2,
		"year":        2024,
		"language":    "KOR",
	})
	if r2.Code != http.StatusCreated {
		t.Fatalf("create kor media: %d %s", r2.Code, r2.Body.String())
	}
	var m2 store.Media
	_ = json.NewDecoder(r2.Body).Decode(&m2)
	if m2.Language != "kor" || m2.SuggestedPath != "movies/kor/2024/" {
		t.Fatalf("kor language = %q suggestedPath = %q, want kor / movies/kor/2024/", m2.Language, m2.SuggestedPath)
	}

	// Invalid language codes are rejected with 400.
	for _, badLang := range []string{"en", "english", "123"} {
		bad := doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
			"title":       "Bad_" + badLang + ".mp4",
			"mediaTypeId": 1,
			"language":    badLang,
		})
		if bad.Code != http.StatusBadRequest {
			t.Fatalf("invalid language %q: got %d, want 400", badLang, bad.Code)
		}
	}

	// Update language to eng.
	upd := doJSON(t, srv, http.MethodPut, "/api/media/3", map[string]any{
		"title":       m1.Title,
		"mediaTypeId": 1,
		"language":    "ENG",
	})
	if upd.Code != http.StatusOK {
		t.Fatalf("update language: %d %s", upd.Code, upd.Body.String())
	}
	var updated store.Media
	_ = json.NewDecoder(upd.Body).Decode(&updated)
	if updated.Language != "eng" {
		t.Fatalf("updated language = %q, want eng", updated.Language)
	}

	// Filter by language and reject invalid language filter.
	list := doJSON(t, srv, http.MethodGet, "/api/media?language=kor", nil)
	if list.Code != http.StatusOK {
		t.Fatalf("list language=kor: %d %s", list.Code, list.Body.String())
	}
	var filtered []store.Media
	_ = json.NewDecoder(list.Body).Decode(&filtered)
	if len(filtered) != 1 || filtered[0].ID != m2.ID {
		t.Fatalf("expected only m2 for language=kor, got %+v", filtered)
	}
	if badFilter := doJSON(t, srv, http.MethodGet, "/api/media?language=xx", nil); badFilter.Code != http.StatusBadRequest {
		t.Fatalf("invalid language filter: got %d, want 400", badFilter.Code)
	}

	// Bootstrap lists distinct languages and CSV export includes language.
	bootRec := doJSON(t, srv, http.MethodGet, "/api/bootstrap", nil)
	var boot store.Bootstrap
	_ = json.NewDecoder(bootRec.Body).Decode(&boot)
	if len(boot.Languages) != 2 || boot.Languages[0] != "eng" || boot.Languages[1] != "kor" {
		t.Fatalf("bootstrap languages = %v, want [eng kor]", boot.Languages)
	}
	csvRec := doJSON(t, srv, http.MethodGet, "/api/export.csv", nil)
	if !strings.Contains(csvRec.Body.String(), ",language,") || !strings.Contains(csvRec.Body.String(), ",kor,") {
		t.Fatalf("expected language column and value in CSV: %s", csvRec.Body.String())
	}
}

func TestDefaultDrive(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// First drive created becomes default automatically.
	r1 := doJSON(t, srv, http.MethodPost, "/api/drives", map[string]any{
		"name":     "aws",
		"rootPath": "s3://example-bucket/",
	})
	if r1.Code != http.StatusCreated {
		t.Fatalf("create first drive: %d %s", r1.Code, r1.Body.String())
	}
	var d1 store.Drive
	_ = json.NewDecoder(r1.Body).Decode(&d1)
	if !d1.IsDefault {
		t.Fatalf("first drive should default to IsDefault=true, got %+v", d1)
	}

	// Adding a second drive keeps the first as default.
	r2 := doJSON(t, srv, http.MethodPost, "/api/drives", map[string]any{
		"name": "nas",
	})
	if r2.Code != http.StatusCreated {
		t.Fatalf("create second drive: %d %s", r2.Code, r2.Body.String())
	}
	var d2 store.Drive
	_ = json.NewDecoder(r2.Body).Decode(&d2)
	if d2.IsDefault {
		t.Fatalf("second drive should not be default unless requested, got %+v", d2)
	}

	// Switching default to the second drive unsets the first.
	upd := doJSON(t, srv, http.MethodPut, "/api/drives/4", map[string]any{
		"name":      d2.Name,
		"isDefault": true,
	})
	if upd.Code != http.StatusOK {
		t.Fatalf("set second drive default: %d %s", upd.Code, upd.Body.String())
	}
	listRec := doJSON(t, srv, http.MethodGet, "/api/drives", nil)
	var drives []store.Drive
	_ = json.NewDecoder(listRec.Body).Decode(&drives)
	if len(drives) != 2 || drives[0].IsDefault || !drives[1].IsDefault {
		t.Fatalf("expected only second drive default, got %+v", drives)
	}

	// Deleting the default drive promotes the remaining single drive.
	if del := doJSON(t, srv, http.MethodDelete, "/api/drives/4", nil); del.Code != http.StatusNoContent {
		t.Fatalf("delete second drive: %d", del.Code)
	}
	listRec2 := doJSON(t, srv, http.MethodGet, "/api/drives", nil)
	drives = nil
	_ = json.NewDecoder(listRec2.Body).Decode(&drives)
	if len(drives) != 1 || !drives[0].IsDefault {
		t.Fatalf("expected sole remaining drive to be default, got %+v", drives)
	}
}

func TestGroupAndArtistLanguageAPI(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Reject invalid 2-letter language on group and artist.
	if rec := doJSON(t, srv, http.MethodPost, "/api/groups", map[string]string{"name": "BadGroup", "language": "kr"}); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid group language: got %d, want 400", rec.Code)
	}
	if rec := doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{"name": "BadArtist", "language": "en"}); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid artist language: got %d, want 400", rec.Code)
	}

	// Create group with language normalized to lowercase.
	gRec := doJSON(t, srv, http.MethodPost, "/api/groups", map[string]string{"name": "ITZY", "language": "KOR"})
	if gRec.Code != http.StatusCreated {
		t.Fatalf("create group: %d %s", gRec.Code, gRec.Body.String())
	}
	var group store.Group
	_ = json.NewDecoder(gRec.Body).Decode(&group)
	if group.Language != "kor" {
		t.Fatalf("group.Language = %q, want kor", group.Language)
	}

	// Create two artists in the same group: one inheriting (blank), one with an override.
	a1Rec := doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{"name": "Yeji"})
	if a1Rec.Code != http.StatusCreated {
		t.Fatalf("create Yeji: %d %s", a1Rec.Code, a1Rec.Body.String())
	}
	var yeji store.Artist
	_ = json.NewDecoder(a1Rec.Body).Decode(&yeji)
	if yeji.Language != "" {
		t.Fatalf("yeji.Language = %q, want empty", yeji.Language)
	}

	a2Rec := doJSON(t, srv, http.MethodPost, "/api/artists", map[string]string{"name": "Lia", "language": "ENG"})
	if a2Rec.Code != http.StatusCreated {
		t.Fatalf("create Lia: %d %s", a2Rec.Code, a2Rec.Body.String())
	}
	var lia store.Artist
	_ = json.NewDecoder(a2Rec.Body).Decode(&lia)
	if lia.Language != "eng" {
		t.Fatalf("lia.Language = %q, want eng", lia.Language)
	}

	// Link both to ITZY.
	for _, aid := range []int64{yeji.ID, lia.ID} {
		mRec := doJSON(t, srv, http.MethodPost, "/api/groups/3/memberships", map[string]any{"artistId": aid})
		if mRec.Code != http.StatusCreated {
			t.Fatalf("add membership %d: %d %s", aid, mRec.Code, mRec.Body.String())
		}
	}

	// Update Lia's language to jpn and verify group and Yeji remain unchanged.
	updLia := doJSON(t, srv, http.MethodPut, "/api/artists/5", map[string]string{"name": "Lia", "language": "JPN"})
	if updLia.Code != http.StatusOK {
		t.Fatalf("update Lia: %d %s", updLia.Code, updLia.Body.String())
	}
	bootRec := doJSON(t, srv, http.MethodGet, "/api/bootstrap", nil)
	var boot store.Bootstrap
	_ = json.NewDecoder(bootRec.Body).Decode(&boot)
	if len(boot.Groups) != 1 || boot.Groups[0].Language != "kor" {
		t.Fatalf("group language changed unexpectedly: %+v", boot.Groups)
	}
	if len(boot.Artists) != 2 || boot.Artists[0].Language != "" || boot.Artists[1].Language != "jpn" {
		t.Fatalf("expected Yeji=\"\" and Lia=\"jpn\", got %+v", boot.Artists)
	}

	// Updating group language does not modify existing media.
	medRec := doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":       "Existing Clip.mp4",
		"mediaTypeId": 1,
		"groupIds":    []int64{group.ID},
	})
	if medRec.Code != http.StatusCreated {
		t.Fatalf("create media: %d %s", medRec.Code, medRec.Body.String())
	}
	updGroup := doJSON(t, srv, http.MethodPut, "/api/groups/3", map[string]string{"name": "ITZY", "language": "jpn"})
	if updGroup.Code != http.StatusOK {
		t.Fatalf("update group: %d %s", updGroup.Code, updGroup.Body.String())
	}
	listRec := doJSON(t, srv, http.MethodGet, "/api/media", nil)
	var mediaList []store.Media
	_ = json.NewDecoder(listRec.Body).Decode(&mediaList)
	if len(mediaList) != 1 || mediaList[0].Language != "int" {
		t.Fatalf("existing media language should remain int, got %+v", mediaList)
	}
}

func TestMediaTypeOrderDefaultAndFolderTemplate(t *testing.T) {
	cfg, _ := LoadConfig(func(string) string { return "" })
	srv, err := New(cfg, newFakeStore(), nil)
	if err != nil {
		t.Fatal(err)
	}

	// Create a third media type with both file and folder path templates and mark it default.
	cr := doJSON(t, srv, http.MethodPost, "/api/media-types", map[string]any{
		"slug":               "music_programs",
		"label":              "Music Programs",
		"pathTemplate":       "{drive}/{media_type}/",
		"folderPathTemplate": "{drive}/{media_type}/{date}/",
		"isDefault":          true,
	})
	if cr.Code != http.StatusCreated {
		t.Fatalf("create media type: %d %s", cr.Code, cr.Body.String())
	}
	var mp store.MediaType
	_ = json.NewDecoder(cr.Body).Decode(&mp)
	if !mp.IsDefault || mp.FolderPathTemplate != "{drive}/{media_type}/{date}/" {
		t.Fatalf("unexpected created media type: %+v", mp)
	}

	// ListMediaTypes always returns the default media type first.
	listRec := doJSON(t, srv, http.MethodGet, "/api/media-types", nil)
	var types []store.MediaType
	_ = json.NewDecoder(listRec.Body).Decode(&types)
	if len(types) != 3 || types[0].ID != mp.ID || !types[0].IsDefault {
		t.Fatalf("expected default media type first, got %+v", types)
	}

	// Reorder endpoint updates sort order while keeping default first.
	reRec := doJSON(t, srv, http.MethodPut, "/api/media-types-order", map[string]any{
		"ids": []int64{mp.ID, 2, 1},
	})
	if reRec.Code != http.StatusOK {
		t.Fatalf("reorder media types: %d %s", reRec.Code, reRec.Body.String())
	}
	var reordered []store.MediaType
	_ = json.NewDecoder(reRec.Body).Decode(&reordered)
	if len(reordered) != 3 || reordered[0].ID != mp.ID || reordered[1].ID != 2 || reordered[2].ID != 1 {
		t.Fatalf("unexpected reordered media types: %+v", reordered)
	}

	// Reject invalid reorder payloads.
	for _, body := range []map[string]any{
		{"ids": []int64{}},
		{"ids": []int64{1, 1}},
		{"ids": []int64{-1}},
	} {
		bad := doJSON(t, srv, http.MethodPut, "/api/media-types-order", body)
		if bad.Code != http.StatusBadRequest {
			t.Fatalf("invalid reorder %+v: got %d, want 400", body, bad.Code)
		}
	}

	// Unknown ID in reorder returns 404.
	if nf := doJSON(t, srv, http.MethodPut, "/api/media-types-order", map[string]any{"ids": []int64{999}}); nf.Code != http.StatusNotFound {
		t.Fatalf("unknown reorder id: got %d, want 404", nf.Code)
	}

	// File media uses PathTemplate; Folder/Series media uses FolderPathTemplate with {date}.
	fileRec := doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":       "240514 Inkigayo.mp4",
		"isFolder":    false,
		"mediaTypeId": mp.ID,
		"mediaDate":   "240514",
	})
	if fileRec.Code != http.StatusCreated {
		t.Fatalf("create file media: %d %s", fileRec.Code, fileRec.Body.String())
	}
	var fileMed store.Media
	_ = json.NewDecoder(fileRec.Body).Decode(&fileMed)
	if fileMed.SuggestedPath != "music_programs/" {
		t.Fatalf("file suggestedPath = %q, want music_programs/", fileMed.SuggestedPath)
	}

	folderRec := doJSON(t, srv, http.MethodPost, "/api/media", map[string]any{
		"title":       "240514 Inkigayo Full",
		"isFolder":    true,
		"mediaTypeId": mp.ID,
		"mediaDate":   "240514",
	})
	if folderRec.Code != http.StatusCreated {
		t.Fatalf("create folder media: %d %s", folderRec.Code, folderRec.Body.String())
	}
	var folderMed store.Media
	_ = json.NewDecoder(folderRec.Body).Decode(&folderMed)
	if folderMed.SuggestedPath != "music_programs/2024-05-14/" {
		t.Fatalf("folder suggestedPath = %q, want music_programs/2024-05-14/", folderMed.SuggestedPath)
	}
}
