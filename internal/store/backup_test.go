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

	t.Run("migrates v1 backup to v2", func(t *testing.T) {
		raw := []byte(`{"app":"reindex","schemaVersion":1,"artists":[{"id":1,"name":"IU"}]}`)
		p, srcVer, err := ParseAndMigrateBackup(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if srcVer != 1 || p.SchemaVersion != CurrentBackupVersion || len(p.Artists) != 1 || p.Artists[0].Name != "IU" || p.Artists[0].PhotoURL != "" {
			t.Fatalf("unexpected payload: %+v", p)
		}
	})

	t.Run("migrates v2 backup to v3 and defaults missing media language to int", func(t *testing.T) {
		raw := []byte(`{"app":"reindex","schemaVersion":2,"artists":[{"id":1,"name":"An Yujin","aliases":"YUJIN","photoUrl":"https://example.com/a.jpg"},{"id":2,"name":"An Yujin","aliases":"YUJIN","photoUrl":"https://example.com/b.webp"}],"media":[{"title":"Legacy Clip.mp4"}]}`)
		p, srcVer, err := ParseAndMigrateBackup(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if srcVer != 2 || p.SchemaVersion != CurrentBackupVersion || len(p.Artists) != 2 || p.Artists[0].PhotoURL != "https://example.com/a.jpg" || p.Artists[1].PhotoURL != "https://example.com/b.webp" {
			t.Fatalf("unexpected payload: %+v", p)
		}
		if len(p.Media) != 1 || p.Media[0].Language != DefaultLanguage {
			t.Fatalf("expected migrated media language %q, got %+v", DefaultLanguage, p.Media)
		}
	})

	t.Run("migrates v3 backup to v4 preserving media language", func(t *testing.T) {
		raw := []byte(`{"app":"reindex","schemaVersion":3,"drives":[{"id":1,"name":"aws"}],"media":[{"title":"Show.mp4","language":"kor"}]}`)
		p, srcVer, err := ParseAndMigrateBackup(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if srcVer != 3 || p.SchemaVersion != CurrentBackupVersion || len(p.Media) != 1 || p.Media[0].Language != "kor" {
			t.Fatalf("unexpected payload: %+v", p)
		}
	})

	t.Run("accepts current v4 backup with default drive flag", func(t *testing.T) {
		raw := []byte(`{"app":"reindex","schemaVersion":4,"drives":[{"id":1,"name":"aws","isDefault":true}]}`)
		p, srcVer, err := ParseAndMigrateBackup(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if srcVer != 4 || p.SchemaVersion != CurrentBackupVersion || len(p.Drives) != 1 || !p.Drives[0].IsDefault {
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
