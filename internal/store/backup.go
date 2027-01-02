package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// CurrentBackupVersion is incremented whenever the JSON backup shape changes.
// Older versions are upgraded step-by-step in ParseAndMigrateBackup.
const CurrentBackupVersion = 6

const maxBackupMedia = 50_000

// BackupPayload is the self-describing full backup format exported and imported by Reindex.
type BackupPayload struct {
	App           string      `json:"app"`
	SchemaVersion int         `json:"schemaVersion"`
	ExportedAt    time.Time   `json:"exportedAt"`
	Drives        []Drive     `json:"drives"`
	MediaTypes    []MediaType `json:"mediaTypes"`
	Groups        []Group     `json:"groups"`
	Artists       []Artist    `json:"artists"`
	Media         []Media     `json:"media"`
}

// ImportMode controls whether an import merges into existing rows or replaces all data.
type ImportMode string

const (
	ImportModeMerge   ImportMode = "merge"
	ImportModeReplace ImportMode = "replace"
)

// ImportCounts tracks per-collection import results.
type ImportCounts struct {
	Imported int `json:"imported"`
	Skipped  int `json:"skipped"`
	Invalid  int `json:"invalid,omitempty"`
}

// ImportResult reports what an import operation did.
type ImportResult struct {
	SourceVersion int          `json:"sourceVersion"`
	MigratedTo    int          `json:"migratedTo"`
	Mode          ImportMode   `json:"mode"`
	Drives        ImportCounts `json:"drives"`
	MediaTypes    ImportCounts `json:"mediaTypes"`
	Groups        ImportCounts `json:"groups"`
	Artists       ImportCounts `json:"artists"`
	Memberships   ImportCounts `json:"memberships"`
	Media         ImportCounts `json:"media"`
}

// ParseAndMigrateBackup decodes a JSON backup, validates its schema version,
// upgrades older versions to CurrentBackupVersion, and normalizes legacy/missing fields.
func ParseAndMigrateBackup(raw []byte) (BackupPayload, int, error) {
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return BackupPayload{}, 0, errors.New("invalid JSON backup file")
	}
	if len(envelope) == 0 {
		return BackupPayload{}, 0, errors.New("backup file is empty")
	}

	// Read optional app identifier and schemaVersion.
	if rawApp, ok := envelope["app"]; ok {
		var appName string
		if err := json.Unmarshal(rawApp, &appName); err == nil && appName != "" && !strings.EqualFold(appName, "reindex") {
			return BackupPayload{}, 0, fmt.Errorf("backup belongs to %q, not reindex", appName)
		}
	}

	srcVersion := 0
	if rawVer, ok := envelope["schemaVersion"]; ok {
		if err := json.Unmarshal(rawVer, &srcVersion); err != nil || srcVersion < 0 {
			return BackupPayload{}, 0, errors.New("invalid schemaVersion in backup")
		}
	}
	if srcVersion > CurrentBackupVersion {
		return BackupPayload{}, srcVersion, fmt.Errorf(
			"backup schema version %d is newer than this app supports (max %d); upgrade Reindex first",
			srcVersion, CurrentBackupVersion,
		)
	}

	// Step-by-step migration hooks on the raw envelope before decoding into CurrentBackupVersion.
	v := srcVersion
	for v < CurrentBackupVersion {
		var err error
		switch v {
		case 0:
			envelope, err = migrateV0ToV1(envelope)
		case 1:
			envelope, err = migrateV1ToV2(envelope)
		case 2:
			envelope, err = migrateV2ToV3(envelope)
		case 3:
			envelope, err = migrateV3ToV4(envelope)
		case 4:
			envelope, err = migrateV4ToV5(envelope)
		case 5:
			envelope, err = migrateV5ToV6(envelope)
		default:
			return BackupPayload{}, srcVersion, fmt.Errorf("no migration path from version %d", v)
		}
		if err != nil {
			return BackupPayload{}, srcVersion, err
		}
		v++
	}

	normalized, err := json.Marshal(envelope)
	if err != nil {
		return BackupPayload{}, srcVersion, err
	}
	var payload BackupPayload
	if err := json.Unmarshal(normalized, &payload); err != nil {
		return BackupPayload{}, srcVersion, fmt.Errorf("decode backup: %w", err)
	}
	if len(payload.Media) > maxBackupMedia {
		return BackupPayload{}, srcVersion, fmt.Errorf("backup exceeds limit of %d media entries", maxBackupMedia)
	}
	payload.App = "reindex"
	payload.SchemaVersion = CurrentBackupVersion
	if payload.Drives == nil {
		payload.Drives = []Drive{}
	}
	if payload.MediaTypes == nil {
		payload.MediaTypes = []MediaType{}
	}
	if payload.Groups == nil {
		payload.Groups = []Group{}
	}
	if payload.Artists == nil {
		payload.Artists = []Artist{}
	}
	if payload.Media == nil {
		payload.Media = []Media{}
	}
	for i := range payload.Groups {
		if payload.Groups[i].Memberships == nil {
			payload.Groups[i].Memberships = []Membership{}
		}
	}
	for i := range payload.Media {
		if payload.Media[i].Language == "" {
			payload.Media[i].Language = DefaultLanguage
		}
		if payload.Media[i].Groups == nil {
			payload.Media[i].Groups = []NamedRef{}
		}
		if payload.Media[i].Artists == nil {
			payload.Media[i].Artists = []NamedRef{}
		}
		if payload.Media[i].Tags == nil {
			payload.Media[i].Tags = []string{}
		}
	}
	return payload, srcVersion, nil
}

// migrateV0ToV1 upgrades unversioned v0 exports (the pre-schemaVersion shape) to v1.
func migrateV0ToV1(env map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	// Ensure at least one known Reindex collection key is present so arbitrary JSON is rejected.
	known := false
	for _, k := range []string{"drives", "mediaTypes", "groups", "artists", "media"} {
		if _, ok := env[k]; ok {
			known = true
			break
		}
	}
	if !known {
		return nil, errors.New("JSON does not look like a Reindex backup (missing catalog fields)")
	}
	env["app"] = json.RawMessage(`"reindex"`)
	env["schemaVersion"] = json.RawMessage(`1`)
	return env, nil
}

// migrateV1ToV2 upgrades v1 backups (before artist photoUrl and same-name artists) to v2.
func migrateV1ToV2(env map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	env["schemaVersion"] = json.RawMessage(`2`)
	return env, nil
}

// migrateV2ToV3 upgrades v2 backups (before media language) to v3.
func migrateV2ToV3(env map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	env["schemaVersion"] = json.RawMessage(`3`)
	return env, nil
}

// migrateV3ToV4 upgrades v3 backups (before default drive flag) to v4.
func migrateV3ToV4(env map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	env["schemaVersion"] = json.RawMessage(`4`)
	return env, nil
}

// migrateV4ToV5 upgrades v4 backups (before group and artist language defaults) to v5.
func migrateV4ToV5(env map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	env["schemaVersion"] = json.RawMessage(`5`)
	return env, nil
}

// migrateV5ToV6 upgrades v5 backups (before media type folder templates and default flag) to v6.
func migrateV5ToV6(env map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	env["schemaVersion"] = json.RawMessage(`6`)
	return env, nil
}
