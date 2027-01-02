package server

import (
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"gitlab.com/acerodnel/reindex/internal/store"
)

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request, st store.Store) {
	b, err := st.Bootstrap(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

// --- Appearance ---

func (s *Server) handleGetAppearance(w http.ResponseWriter, r *http.Request) {
	st, ok := s.currentStore()
	if !ok {
		writeError(w, http.StatusServiceUnavailable, "Database not ready yet. Try again shortly.")
		return
	}
	a, err := st.GetAppearance(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, a)
}

func (s *Server) handleUpdateAppearance(w http.ResponseWriter, r *http.Request, st store.Store) {
	var in store.Appearance
	if !readJSON(w, r, &in) {
		return
	}
	clean, err := in.Validate()
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := st.SetAppearance(r.Context(), clean); err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, clean)
}

// --- Drives ---

func (s *Server) handleListDrives(w http.ResponseWriter, r *http.Request, st store.Store) {
	items, err := st.ListDrives(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateDrive(w http.ResponseWriter, r *http.Request, st store.Store) {
	var in store.DriveInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.CreateDrive(r.Context(), in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateDrive(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.DriveInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.UpdateDrive(r.Context(), id, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteDrive(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	if err := st.DeleteDrive(r.Context(), id); err != nil {
		storeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Media Types ---

func (s *Server) handleListMediaTypes(w http.ResponseWriter, r *http.Request, st store.Store) {
	items, err := st.ListMediaTypes(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateMediaType(w http.ResponseWriter, r *http.Request, st store.Store) {
	var in store.MediaTypeInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.CreateMediaType(r.Context(), in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateMediaType(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.MediaTypeInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.UpdateMediaType(r.Context(), id, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleReorderMediaTypes(w http.ResponseWriter, r *http.Request, st store.Store) {
	var body struct {
		IDs []int64 `json:"ids"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if len(body.IDs) == 0 {
		writeError(w, http.StatusBadRequest, "ids must be a non-empty list")
		return
	}
	seen := make(map[int64]struct{}, len(body.IDs))
	for _, id := range body.IDs {
		if id <= 0 {
			writeError(w, http.StatusBadRequest, "ids must contain positive integers")
			return
		}
		if _, dup := seen[id]; dup {
			writeError(w, http.StatusBadRequest, "ids must not contain duplicates")
			return
		}
		seen[id] = struct{}{}
	}
	items, err := st.ReorderMediaTypes(r.Context(), body.IDs)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleDeleteMediaType(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	if err := st.DeleteMediaType(r.Context(), id); err != nil {
		storeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Groups & Memberships ---

func (s *Server) handleListGroups(w http.ResponseWriter, r *http.Request, st store.Store) {
	items, err := st.ListGroups(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateGroup(w http.ResponseWriter, r *http.Request, st store.Store) {
	var in store.GroupInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.CreateGroup(r.Context(), in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateGroup(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.GroupInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.UpdateGroup(r.Context(), id, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteGroup(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	if err := st.DeleteGroup(r.Context(), id); err != nil {
		storeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAddMembership(w http.ResponseWriter, r *http.Request, st store.Store) {
	groupID, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.MembershipInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.AddMembership(r.Context(), groupID, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateMembership(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.MembershipInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.UpdateMembership(r.Context(), id, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteMembership(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	if err := st.DeleteMembership(r.Context(), id); err != nil {
		storeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Artists ---

func (s *Server) handleListArtists(w http.ResponseWriter, r *http.Request, st store.Store) {
	items, err := st.ListArtists(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateArtist(w http.ResponseWriter, r *http.Request, st store.Store) {
	var in store.ArtistInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.CreateArtist(r.Context(), in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateArtist(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.ArtistInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.UpdateArtist(r.Context(), id, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteArtist(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	if err := st.DeleteArtist(r.Context(), id); err != nil {
		storeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Media ---

func parseOptionalInt64(raw string) (*int64, bool) {
	if raw == "" {
		return nil, true
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return nil, false
	}
	return &v, true
}

func parseOptionalInt(raw string) (*int, bool) {
	if raw == "" {
		return nil, true
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < 1900 || v > 2100 {
		return nil, false
	}
	return &v, true
}

func (s *Server) handleListMedia(w http.ResponseWriter, r *http.Request, st store.Store) {
	q := r.URL.Query()
	var f store.MediaFilter
	f.Query = q.Get("q")
	if utf8.RuneCountInString(f.Query) > store.MaxQuery {
		writeError(w, http.StatusBadRequest, "q is too long (max 200).")
		return
	}
	if d := q.Get("driveId"); d == "none" {
		f.NoDrive = true
	} else {
		v, ok := parseOptionalInt64(d)
		if !ok {
			writeError(w, http.StatusBadRequest, "invalid driveId")
			return
		}
		f.DriveID = v
	}
	var ok bool
	if f.MediaTypeID, ok = parseOptionalInt64(q.Get("mediaTypeId")); !ok {
		writeError(w, http.StatusBadRequest, "invalid mediaTypeId")
		return
	}
	if f.GroupID, ok = parseOptionalInt64(q.Get("groupId")); !ok {
		writeError(w, http.StatusBadRequest, "invalid groupId")
		return
	}
	if f.ArtistID, ok = parseOptionalInt64(q.Get("artistId")); !ok {
		writeError(w, http.StatusBadRequest, "invalid artistId")
		return
	}
	f.Tag = q.Get("tag")
	if rawLang := strings.TrimSpace(q.Get("language")); rawLang != "" {
		lang, err := store.NormalizeLanguage(rawLang)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid language")
			return
		}
		f.Language = lang
	}
	if f.Year, ok = parseOptionalInt(q.Get("year")); !ok {
		writeError(w, http.StatusBadRequest, "invalid year")
		return
	}
	if f.YearFrom, ok = parseOptionalInt(q.Get("yearFrom")); !ok {
		writeError(w, http.StatusBadRequest, "invalid yearFrom")
		return
	}
	if f.YearTo, ok = parseOptionalInt(q.Get("yearTo")); !ok {
		writeError(w, http.StatusBadRequest, "invalid yearTo")
		return
	}
	f.DuplicatesOnly = q.Get("duplicatesOnly") == "true"
	f.PathDiffers = q.Get("pathDiffers") == "true"

	switch v := q.Get("sortBy"); v {
	case "", "title", "date", "path":
		f.SortBy = v
	default:
		writeError(w, http.StatusBadRequest, "sortBy must be title, date, or path.")
		return
	}
	switch q.Get("order") {
	case "", "asc":
	case "desc":
		f.Desc = true
	default:
		writeError(w, http.StatusBadRequest, "order must be asc or desc.")
		return
	}

	items, err := st.ListMedia(r.Context(), f)
	if err != nil {
		storeError(w, r, err)
		return
	}
	if items == nil {
		items = []store.Media{}
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleFindDuplicates(w http.ResponseWriter, r *http.Request, st store.Store) {
	title := r.URL.Query().Get("title")
	var excludeID int64
	if raw := r.URL.Query().Get("excludeId"); raw != "" {
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || v < 0 {
			writeError(w, http.StatusBadRequest, "invalid excludeId")
			return
		}
		excludeID = v
	}
	matches, err := st.FindDuplicates(r.Context(), title, excludeID)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, matches)
}

func (s *Server) handleCreateMedia(w http.ResponseWriter, r *http.Request, st store.Store) {
	var in store.MediaInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.CreateMedia(r.Context(), in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateMedia(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	var in store.MediaInput
	if !readJSON(w, r, &in) {
		return
	}
	if err := in.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := st.UpdateMedia(r.Context(), id, in)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteMedia(w http.ResponseWriter, r *http.Request, st store.Store) {
	id, ok := parsePathID(w, r)
	if !ok {
		return
	}
	if err := st.DeleteMedia(r.Context(), id); err != nil {
		storeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
