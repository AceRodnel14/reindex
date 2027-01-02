package store

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

// ImportBackup restores or merges a migrated BackupPayload inside one Postgres transaction.
func (s *PGStore) ImportBackup(ctx context.Context, payload BackupPayload, sourceVersion int, mode ImportMode) (ImportResult, error) {
	if mode != ImportModeMerge && mode != ImportModeReplace {
		return ImportResult{}, errors.New("import mode must be merge or replace")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return ImportResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if mode == ImportModeReplace {
		for _, stmt := range []string{
			`DELETE FROM media`,
			`DELETE FROM group_memberships`,
			`DELETE FROM groups`,
			`DELETE FROM artists`,
			`DELETE FROM drives`,
			`DELETE FROM media_types`,
		} {
			if _, err := tx.Exec(ctx, stmt); err != nil {
				return ImportResult{}, err
			}
		}
		if len(payload.MediaTypes) == 0 {
			for _, mt := range defaultMediaTypes {
				if _, err := tx.Exec(ctx,
					`INSERT INTO media_types (slug, label, path_template, sort_order) VALUES ($1, $2, $3, $4)`,
					mt.Slug, mt.Label, mt.PathTemplate, mt.SortOrder,
				); err != nil {
					return ImportResult{}, err
				}
			}
		}
	}

	res := ImportResult{
		SourceVersion: sourceVersion,
		MigratedTo:    CurrentBackupVersion,
		Mode:          mode,
	}

	driveByName, err := loadNameMap(ctx, tx, `SELECT id, lower(name) FROM drives`)
	if err != nil {
		return ImportResult{}, err
	}
	typeBySlug, err := loadNameMap(ctx, tx, `SELECT id, lower(slug) FROM media_types`)
	if err != nil {
		return ImportResult{}, err
	}
	artistByKey, artistByName, err := loadArtistMaps(ctx, tx)
	if err != nil {
		return ImportResult{}, err
	}
	groupByName, err := loadNameMap(ctx, tx, `SELECT id, lower(name) FROM groups`)
	if err != nil {
		return ImportResult{}, err
	}

	oldDriveID := map[int64]int64{}
	oldTypeID := map[int64]int64{}
	oldArtistID := map[int64]int64{}
	oldGroupID := map[int64]int64{}

	// 1. Drives
	for _, d := range payload.Drives {
		in := DriveInput{Name: d.Name, RootPath: d.RootPath, Notes: d.Notes, IsDefault: d.IsDefault}
		if err := in.Validate(); err != nil {
			res.Drives.Invalid++
			continue
		}
		key := strings.ToLower(in.Name)
		if existing, ok := driveByName[key]; ok {
			if d.ID > 0 {
				oldDriveID[d.ID] = existing
			}
			res.Drives.Skipped++
			continue
		}
		if in.IsDefault {
			if _, err := tx.Exec(ctx, `UPDATE drives SET is_default = false WHERE is_default`); err != nil {
				return ImportResult{}, err
			}
		}
		var id int64
		if err := tx.QueryRow(ctx,
			`INSERT INTO drives (name, root_path, notes, is_default) VALUES ($1, $2, $3, $4) RETURNING id`,
			in.Name, in.RootPath, in.Notes, in.IsDefault,
		).Scan(&id); err != nil {
			return ImportResult{}, err
		}
		driveByName[key] = id
		if d.ID > 0 {
			oldDriveID[d.ID] = id
		}
		res.Drives.Imported++
	}
	if _, err := tx.Exec(ctx,
		`UPDATE drives SET is_default = true
		 WHERE NOT EXISTS (SELECT 1 FROM drives WHERE is_default)
		   AND (SELECT count(*) FROM drives) = 1`,
	); err != nil {
		return ImportResult{}, err
	}

	// 2. Media Types
	for _, mt := range payload.MediaTypes {
		in := MediaTypeInput{
			Slug:               mt.Slug,
			Label:              mt.Label,
			PathTemplate:       mt.PathTemplate,
			FolderPathTemplate: mt.FolderPathTemplate,
			SortOrder:          mt.SortOrder,
			IsDefault:          mt.IsDefault,
		}
		if err := in.Validate(); err != nil {
			res.MediaTypes.Invalid++
			continue
		}
		key := strings.ToLower(in.Slug)
		if existing, ok := typeBySlug[key]; ok {
			if mt.ID > 0 {
				oldTypeID[mt.ID] = existing
			}
			res.MediaTypes.Skipped++
			continue
		}
		if in.IsDefault {
			if _, err := tx.Exec(ctx, `UPDATE media_types SET is_default = false WHERE is_default`); err != nil {
				return ImportResult{}, err
			}
		}
		sortOrder := in.SortOrder
		if sortOrder <= 0 {
			sortOrder = 100
		}
		var id int64
		if err := tx.QueryRow(ctx,
			`INSERT INTO media_types (slug, label, path_template, folder_path_template, sort_order, is_default)
			 VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
			in.Slug, in.Label, in.PathTemplate, in.FolderPathTemplate, sortOrder, in.IsDefault,
		).Scan(&id); err != nil {
			return ImportResult{}, err
		}
		typeBySlug[key] = id
		if mt.ID > 0 {
			oldTypeID[mt.ID] = id
		}
		res.MediaTypes.Imported++
	}

	// 3. Artists
	insertArtist := func(in ArtistInput, oldID int64) (int64, error) {
		var id int64
		if err := tx.QueryRow(ctx,
			`INSERT INTO artists (name, aliases, photo_url, language, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
			in.Name, in.Aliases, in.PhotoURL, in.Language, in.Notes,
		).Scan(&id); err != nil {
			return 0, err
		}
		key := makeArtistKey(in.Name, in.Aliases, in.PhotoURL, in.Language, in.Notes)
		artistByKey[key] = id
		nameKey := strings.ToLower(in.Name)
		if _, exists := artistByName[nameKey]; !exists {
			artistByName[nameKey] = id
		}
		if oldID > 0 {
			oldArtistID[oldID] = id
		}
		return id, nil
	}

	ensureArtistByName := func(name string, oldID int64) (int64, bool, error) {
		in := ArtistInput{Name: name}
		if err := in.Validate(); err != nil {
			return 0, false, err
		}
		nameKey := strings.ToLower(in.Name)
		if existing, ok := artistByName[nameKey]; ok {
			if oldID > 0 {
				oldArtistID[oldID] = existing
			}
			return existing, false, nil
		}
		id, err := insertArtist(in, oldID)
		if err != nil {
			return 0, false, err
		}
		return id, true, nil
	}

	for _, a := range payload.Artists {
		in := ArtistInput{Name: a.Name, Aliases: a.Aliases, PhotoURL: a.PhotoURL, Language: a.Language, Notes: a.Notes}
		if err := in.Validate(); err != nil {
			res.Artists.Invalid++
			continue
		}
		key := makeArtistKey(in.Name, in.Aliases, in.PhotoURL, in.Language, in.Notes)
		if mode == ImportModeMerge {
			if existing, ok := artistByKey[key]; ok {
				if a.ID > 0 {
					oldArtistID[a.ID] = existing
				}
				res.Artists.Skipped++
				continue
			}
		}
		if _, err := insertArtist(in, a.ID); err != nil {
			return ImportResult{}, err
		}
		res.Artists.Imported++
	}

	// 4. Groups
	ensureGroup := func(name, pathName, aliases, debutDate, disbandDate, language, notes string, oldID int64) (int64, bool, error) {
		in := GroupInput{Name: name, PathName: pathName, Aliases: aliases, DebutDate: debutDate, DisbandDate: disbandDate, Language: language, Notes: notes}
		if err := in.Validate(); err != nil {
			return 0, false, err
		}
		key := strings.ToLower(in.Name)
		if existing, ok := groupByName[key]; ok {
			if oldID > 0 {
				oldGroupID[oldID] = existing
			}
			return existing, false, nil
		}
		var id int64
		if err := tx.QueryRow(ctx,
			`INSERT INTO groups (name, path_name, aliases, debut_date, disband_date, language, notes) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
			in.Name, in.PathName, in.Aliases, in.DebutDate, in.DisbandDate, in.Language, in.Notes,
		).Scan(&id); err != nil {
			return 0, false, err
		}
		groupByName[key] = id
		if oldID > 0 {
			oldGroupID[oldID] = id
		}
		return id, true, nil
	}

	for _, g := range payload.Groups {
		_, created, err := ensureGroup(g.Name, g.PathName, g.Aliases, g.DebutDate, g.DisbandDate, g.Language, g.Notes, g.ID)
		if err != nil {
			res.Groups.Invalid++
			continue
		}
		if created {
			res.Groups.Imported++
		} else {
			res.Groups.Skipped++
		}
	}

	// 5. Group Memberships
	for _, g := range payload.Groups {
		gid := groupByName[strings.ToLower(strings.TrimSpace(g.Name))]
		if gid == 0 && g.ID > 0 {
			gid = oldGroupID[g.ID]
		}
		if gid == 0 {
			continue
		}
		for _, m := range g.Memberships {
			aid := int64(0)
			if m.ArtistID > 0 {
				aid = oldArtistID[m.ArtistID]
			}
			if aid == 0 && strings.TrimSpace(m.ArtistName) != "" {
				var created bool
				aid, created, err = ensureArtistByName(m.ArtistName, m.ArtistID)
				if err != nil {
					res.Memberships.Invalid++
					continue
				}
				if created {
					res.Artists.Imported++
				}
			}
			in := MembershipInput{ArtistID: aid, StartDate: m.StartDate, EndDate: m.EndDate, Notes: m.Notes}
			if err := in.Validate(); err != nil {
				res.Memberships.Invalid++
				continue
			}
			var exists bool
			if err := tx.QueryRow(ctx,
				`SELECT EXISTS(
					SELECT 1 FROM group_memberships
					WHERE group_id = $1 AND artist_id = $2 AND start_date = $3 AND end_date = $4
				)`, gid, in.ArtistID, in.StartDate, in.EndDate,
			).Scan(&exists); err != nil {
				return ImportResult{}, err
			}
			if exists {
				res.Memberships.Skipped++
				continue
			}
			if _, err := tx.Exec(ctx,
				`INSERT INTO group_memberships (group_id, artist_id, start_date, end_date, notes)
				 VALUES ($1, $2, $3, $4, $5)`,
				gid, in.ArtistID, in.StartDate, in.EndDate, in.Notes,
			); err != nil {
				return ImportResult{}, err
			}
			res.Memberships.Imported++
		}
	}

	// Pick fallback media type (uncategorized, else first available) for legacy/partial imports.
	fallbackTypeID := typeBySlug["uncategorized"]
	if fallbackTypeID == 0 {
		for _, id := range typeBySlug {
			fallbackTypeID = id
			break
		}
	}
	if fallbackTypeID == 0 {
		var id int64
		if err := tx.QueryRow(ctx,
			`INSERT INTO media_types (slug, label, path_template, sort_order)
			 VALUES ('uncategorized', 'Uncategorized', '{drive}/{media_type}/{year}/', 100) RETURNING id`,
		).Scan(&id); err != nil {
			return ImportResult{}, err
		}
		typeBySlug["uncategorized"] = id
		fallbackTypeID = id
	}

	// 6. Media entries
	for _, m := range payload.Media {
		mtID := int64(0)
		if slug := strings.ToLower(strings.TrimSpace(m.MediaTypeSlug)); slug != "" {
			mtID = typeBySlug[slug]
		}
		if mtID == 0 && m.MediaTypeID > 0 {
			mtID = oldTypeID[m.MediaTypeID]
		}
		if mtID == 0 {
			mtID = fallbackTypeID
		}

		var drvID *int64
		if name := strings.TrimSpace(m.DriveName); name != "" {
			if existing, ok := driveByName[strings.ToLower(name)]; ok {
				v := existing
				drvID = &v
			} else {
				din := DriveInput{Name: name}
				if din.Validate() == nil {
					var id int64
					if err := tx.QueryRow(ctx,
						`INSERT INTO drives (name, root_path, notes) VALUES ($1, '', '') RETURNING id`,
						din.Name,
					).Scan(&id); err != nil {
						return ImportResult{}, err
					}
					driveByName[strings.ToLower(din.Name)] = id
					res.Drives.Imported++
					drvID = &id
				}
			}
		} else if m.DriveID != nil {
			if mapped := oldDriveID[*m.DriveID]; mapped > 0 {
				v := mapped
				drvID = &v
			}
		}

		groupIDs := make([]int64, 0, len(m.Groups))
		for _, gref := range m.Groups {
			gid := int64(0)
			if strings.TrimSpace(gref.Name) != "" {
				var created bool
				gid, created, err = ensureGroup(gref.Name, "", "", "", "", "", "", gref.ID)
				if err != nil {
					continue
				}
				if created {
					res.Groups.Imported++
				}
			} else if gref.ID > 0 {
				gid = oldGroupID[gref.ID]
			}
			if gid > 0 {
				groupIDs = append(groupIDs, gid)
			}
		}

		var primaryGID *int64
		if m.PrimaryGroupID != nil {
			if mapped := oldGroupID[*m.PrimaryGroupID]; mapped > 0 {
				v := mapped
				primaryGID = &v
			}
		}

		artistIDs := make([]int64, 0, len(m.Artists))
		for _, aref := range m.Artists {
			aid := int64(0)
			if aref.ID > 0 {
				aid = oldArtistID[aref.ID]
			}
			if aid == 0 && strings.TrimSpace(aref.Name) != "" {
				var created bool
				aid, created, err = ensureArtistByName(aref.Name, aref.ID)
				if err != nil {
					continue
				}
				if created {
					res.Artists.Imported++
				}
			}
			if aid > 0 {
				artistIDs = append(artistIDs, aid)
			}
		}

		in := MediaInput{
			Title:          m.Title,
			IsFolder:       m.IsFolder,
			MediaTypeID:    mtID,
			DriveID:        drvID,
			PrimaryGroupID: primaryGID,
			MediaDate:      m.MediaDate,
			Year:           m.Year,
			EndYear:        m.EndYear,
			Language:       m.Language,
			Path:           m.Path,
			GroupIDs:       groupIDs,
			ArtistIDs:      artistIDs,
			Tags:           m.Tags,
			Notes:          m.Notes,
		}
		if err := in.Validate(); err != nil {
			res.Media.Invalid++
			continue
		}

		var mediaID int64
		err = tx.QueryRow(ctx,
			`INSERT INTO media (
				title, normalized_title, is_folder, media_type_id, drive_id, primary_group_id,
				media_date, year, end_year, language, path, tags, notes
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
			ON CONFLICT (COALESCE(drive_id, 0), lower(path), lower(title)) DO NOTHING
			RETURNING id`,
			in.Title, NormalizeTitle(in.Title), in.IsFolder, in.MediaTypeID, in.DriveID, in.PrimaryGroupID,
			in.MediaDate, in.Year, in.EndYear, in.Language, in.Path, in.Tags, in.Notes,
		).Scan(&mediaID)
		if errors.Is(err, pgx.ErrNoRows) {
			res.Media.Skipped++
			continue
		}
		if err != nil {
			return ImportResult{}, err
		}
		if err := replaceMediaLinks(ctx, tx, mediaID, in.GroupIDs, in.ArtistIDs); err != nil {
			return ImportResult{}, err
		}
		res.Media.Imported++
	}

	if err := tx.Commit(ctx); err != nil {
		return ImportResult{}, err
	}
	return res, nil
}

func loadNameMap(ctx context.Context, tx pgx.Tx, query string) (map[string]int64, error) {
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var id int64
		var key string
		if err := rows.Scan(&id, &key); err != nil {
			return nil, err
		}
		out[key] = id
	}
	return out, rows.Err()
}

type artistKey struct {
	name     string
	aliases  string
	photoURL string
	language string
	notes    string
}

func makeArtistKey(name, aliases, photoURL, language, notes string) artistKey {
	return artistKey{
		name:     strings.ToLower(strings.TrimSpace(name)),
		aliases:  strings.ToLower(strings.TrimSpace(aliases)),
		photoURL: strings.TrimSpace(photoURL),
		language: strings.ToLower(strings.TrimSpace(language)),
		notes:    strings.ToLower(strings.TrimSpace(notes)),
	}
}

func loadArtistMaps(ctx context.Context, tx pgx.Tx) (map[artistKey]int64, map[string]int64, error) {
	rows, err := tx.Query(ctx, `SELECT id, name, aliases, photo_url, language, notes FROM artists ORDER BY id`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	byKey := map[artistKey]int64{}
	byName := map[string]int64{}
	for rows.Next() {
		var id int64
		var name, aliases, photoURL, language, notes string
		if err := rows.Scan(&id, &name, &aliases, &photoURL, &language, &notes); err != nil {
			return nil, nil, err
		}
		key := makeArtistKey(name, aliases, photoURL, language, notes)
		if _, ok := byKey[key]; !ok {
			byKey[key] = id
		}
		nameKey := strings.ToLower(strings.TrimSpace(name))
		if _, ok := byName[nameKey]; !ok {
			byName[nameKey] = id
		}
	}
	return byKey, byName, rows.Err()
}
