package store

import (
	"strings"
	"testing"
)

func TestParseAndMigrateBackup(t *testing.T) {
	t.Run("migrates unversioned v0 backup to v1", func(t *testing.T) {
		raw := []byte(`{"drives":[{"id":1,"name":"HDD-1"}],"media":[{"title":"230514 Clip.mp4"}]}`)
		p, srcVer, err := ParseAndMigrateBackup(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if srcVer != 0 || p.SchemaVersion != CurrentBackupVersion || p.App != "reindex" {
			t.Fatalf("got src=%d schema=%d app=%q", srcVer, p.SchemaVersion, p.App)
		}
		if len(p.Drives) != 1 || len(p.Media) != 1 || p.Media[0].Tags == nil {
			t.Fatalf("unexpected payload: %+v", p)
		}
	})

	t.Run("accepts current v1 backup", func(t *testing.T) {
		raw := []byte(`{"app":"reindex","schemaVersion":1,"artists":[{"id":1,"name":"IU"}]}`)
		p, srcVer, err := ParseAndMigrateBackup(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if srcVer != 1 || len(p.Artists) != 1 || p.Artists[0].Name != "IU" {
			t.Fatalf("unexpected payload: %+v", p)
		}
	})

	t.Run("rejects newer unsupported schema version", func(t *testing.T) {
		raw := []byte(`{"app":"reindex","schemaVersion":99,"media":[]}`)
		_, _, err := ParseAndMigrateBackup(raw)
		if err == nil || !strings.Contains(err.Error(), "newer than this app supports") {
			t.Fatalf("expected newer-version error, got %v", err)
		}
	})

	t.Run("rejects backup from another app", func(t *testing.T) {
		raw := []byte(`{"app":"watchlist","schemaVersion":1,"media":[]}`)
		_, _, err := ParseAndMigrateBackup(raw)
		if err == nil || !strings.Contains(err.Error(), "not reindex") {
			t.Fatalf("expected wrong-app error, got %v", err)
		}
	})

	t.Run("rejects arbitrary unrelated JSON", func(t *testing.T) {
		raw := []byte(`{"hello":"world"}`)
		_, _, err := ParseAndMigrateBackup(raw)
		if err == nil {
			t.Fatal("expected error for unrelated JSON")
		}
	})
}
