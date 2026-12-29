package server

import (
	"encoding/csv"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"gitlab.com/acerodnel/reindex/internal/store"
)

func (s *Server) handleExportJSON(w http.ResponseWriter, r *http.Request, st store.Store) {
	boot, err := st.Bootstrap(r.Context())
	if err != nil {
		storeError(w, r, err)
		return
	}
	media, err := st.ListMedia(r.Context(), store.MediaFilter{})
	if err != nil {
		storeError(w, r, err)
		return
	}
	payload := store.BackupPayload{
		App:           "reindex",
		SchemaVersion: store.CurrentBackupVersion,
		ExportedAt:    time.Now().UTC(),
		Drives:        boot.Drives,
		MediaTypes:    boot.MediaTypes,
		Groups:        boot.Groups,
		Artists:       boot.Artists,
		Media:         media,
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", `attachment; filename="reindex-backup.json"`)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(payload)
}

func (s *Server) handleImportJSON(w http.ResponseWriter, r *http.Request, st store.Store) {
	mode := store.ImportMode(r.URL.Query().Get("mode"))
	if mode == "" {
		mode = store.ImportModeMerge
	}
	if mode != store.ImportModeMerge && mode != store.ImportModeReplace {
		writeError(w, http.StatusBadRequest, "mode must be merge or replace.")
		return
	}
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		if tooLarge(err) {
			writeError(w, http.StatusRequestEntityTooLarge, "Backup file is too large (max 10 MiB).")
		} else {
			writeError(w, http.StatusBadRequest, "Could not read backup file.")
		}
		return
	}
	payload, srcVersion, err := store.ParseAndMigrateBackup(raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := st.ImportBackup(r.Context(), payload, srcVersion, mode)
	if err != nil {
		storeError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleExportCSV(w http.ResponseWriter, r *http.Request, st store.Store) {
	media, err := st.ListMedia(r.Context(), store.MediaFilter{})
	if err != nil {
		storeError(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="reindex-media.csv"`)
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{
		"id", "title", "is_folder", "media_type", "drive", "date", "year", "end_year",
		"language", "path", "suggested_path", "groups", "artists", "tags", "notes",
	})
	for _, m := range media {
		yearStr := ""
		if m.Year != nil {
			yearStr = strconv.Itoa(*m.Year)
		}
		endYearStr := ""
		if m.EndYear != nil {
			endYearStr = strconv.Itoa(*m.EndYear)
		}
		groups := make([]string, len(m.Groups))
		for i, g := range m.Groups {
			groups[i] = g.Name
		}
		artists := make([]string, len(m.Artists))
		for i, a := range m.Artists {
			artists[i] = a.Name
		}
		_ = cw.Write([]string{
			strconv.FormatInt(m.ID, 10),
			csvSafe(m.Title),
			strconv.FormatBool(m.IsFolder),
			csvSafe(m.MediaTypeSlug),
			csvSafe(m.DriveName),
			m.MediaDate,
			yearStr,
			endYearStr,
			csvSafe(m.Language),
			csvSafe(m.Path),
			csvSafe(m.SuggestedPath),
			csvSafe(strings.Join(groups, "; ")),
			csvSafe(strings.Join(artists, "; ")),
			csvSafe(strings.Join(m.Tags, "; ")),
			csvSafe(m.Notes),
		})
	}
	cw.Flush()
}

// csvSafe neutralizes spreadsheet formula injection on exported CSV cells.
func csvSafe(s string) string {
	if s != "" && (s[0] == '=' || s[0] == '+' || s[0] == '-' || s[0] == '@') {
		return "'" + s
	}
	return s
}
