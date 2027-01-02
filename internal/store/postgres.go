package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const schema = `
CREATE TABLE IF NOT EXISTS drives (
    id         BIGSERIAL PRIMARY KEY,
    name       TEXT NOT NULL,
    root_path  TEXT NOT NULL DEFAULT '',
    notes      TEXT NOT NULL DEFAULT '',
    is_default BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE drives ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS drives_name_idx ON drives (lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS drives_single_default_idx ON drives (is_default) WHERE is_default;
UPDATE drives
SET is_default = true
WHERE NOT EXISTS (SELECT 1 FROM drives WHERE is_default)
  AND (SELECT count(*) FROM drives) = 1;

CREATE TABLE IF NOT EXISTS media_types (
    id                   BIGSERIAL PRIMARY KEY,
    slug                 TEXT NOT NULL,
    label                TEXT NOT NULL,
    path_template        TEXT NOT NULL,
    folder_path_template TEXT NOT NULL DEFAULT '',
    sort_order           INT NOT NULL DEFAULT 100,
    is_default           BOOLEAN NOT NULL DEFAULT false,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE media_types ADD COLUMN IF NOT EXISTS folder_path_template TEXT NOT NULL DEFAULT '';
ALTER TABLE media_types ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS media_types_slug_idx ON media_types (lower(slug));
CREATE UNIQUE INDEX IF NOT EXISTS media_types_single_default_idx ON media_types (is_default) WHERE is_default;
UPDATE media_types
SET path_template = '{drive}/{media_type}/{language}/{year}/'
WHERE slug IN ('variety', 'series', 'movies')
  AND path_template = '{drive}/{media_type}/{year}/';

CREATE TABLE IF NOT EXISTS groups (
    id           BIGSERIAL PRIMARY KEY,
    name         TEXT NOT NULL,
    path_name    TEXT NOT NULL DEFAULT '',
    aliases      TEXT NOT NULL DEFAULT '',
    debut_date   TEXT NOT NULL DEFAULT '',
    disband_date TEXT NOT NULL DEFAULT '',
    language     TEXT NOT NULL DEFAULT '',
    notes        TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE groups ADD COLUMN IF NOT EXISTS debut_date TEXT NOT NULL DEFAULT '';
ALTER TABLE groups ADD COLUMN IF NOT EXISTS disband_date TEXT NOT NULL DEFAULT '';
ALTER TABLE groups ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS groups_name_idx ON groups (lower(name));

CREATE TABLE IF NOT EXISTS artists (
    id         BIGSERIAL PRIMARY KEY,
    name       TEXT NOT NULL,
    aliases    TEXT NOT NULL DEFAULT '',
    photo_url  TEXT NOT NULL DEFAULT '',
    language   TEXT NOT NULL DEFAULT '',
    notes      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE artists ADD COLUMN IF NOT EXISTS photo_url TEXT NOT NULL DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT '';
DROP INDEX IF EXISTS artists_name_idx;
CREATE INDEX IF NOT EXISTS artists_name_lookup_idx ON artists (lower(name));

CREATE TABLE IF NOT EXISTS group_memberships (
    id         BIGSERIAL PRIMARY KEY,
    group_id   BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    artist_id  BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL DEFAULT '',
    end_date   TEXT NOT NULL DEFAULT '',
    notes      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS group_memberships_group_idx ON group_memberships (group_id);
CREATE INDEX IF NOT EXISTS group_memberships_artist_idx ON group_memberships (artist_id);

CREATE TABLE IF NOT EXISTS media (
    id               BIGSERIAL PRIMARY KEY,
    title            TEXT NOT NULL,
    normalized_title TEXT NOT NULL,
    is_folder        BOOLEAN NOT NULL DEFAULT false,
    media_type_id    BIGINT NOT NULL REFERENCES media_types(id) ON DELETE RESTRICT,
    drive_id         BIGINT REFERENCES drives(id) ON DELETE SET NULL,
    primary_group_id BIGINT REFERENCES groups(id) ON DELETE SET NULL,
    media_date       TEXT NOT NULL DEFAULT '',
    year             INT,
    end_year         INT,
    language         TEXT NOT NULL DEFAULT 'int',
    path             TEXT NOT NULL DEFAULT '',
    tags             TEXT[] NOT NULL DEFAULT '{}',
    notes            TEXT NOT NULL DEFAULT '',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE media ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'int';
CREATE UNIQUE INDEX IF NOT EXISTS media_exact_loc_idx
    ON media (COALESCE(drive_id, 0), lower(path), lower(title));
CREATE INDEX IF NOT EXISTS media_norm_title_idx ON media (normalized_title);
CREATE INDEX IF NOT EXISTS media_year_idx ON media (year);
CREATE INDEX IF NOT EXISTS media_language_idx ON media (language);
CREATE INDEX IF NOT EXISTS media_type_idx ON media (media_type_id);
CREATE INDEX IF NOT EXISTS media_drive_idx ON media (drive_id);

CREATE TABLE IF NOT EXISTS media_groups (
    media_id BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    group_id BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    position INT NOT NULL DEFAULT 0,
    PRIMARY KEY (media_id, group_id)
);
CREATE INDEX IF NOT EXISTS media_groups_group_idx ON media_groups (group_id);

CREATE TABLE IF NOT EXISTS media_artists (
    media_id  BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
    position  INT NOT NULL DEFAULT 0,
    PRIMARY KEY (media_id, artist_id)
);
CREATE INDEX IF NOT EXISTS media_artists_artist_idx ON media_artists (artist_id);

CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
`

var defaultMediaTypes = []MediaTypeInput{
	{Slug: "performance", Label: "Performance", PathTemplate: "{drive}/{media_type}/{group_or_artist}/{year}/", SortOrder: 10},
	{Slug: "concert", Label: "Concert", PathTemplate: "{drive}/{media_type}/{group_or_artist}/{year}/", SortOrder: 20},
	{Slug: "events", Label: "Events", PathTemplate: "{drive}/{media_type}/{year}/", SortOrder: 30},
	{Slug: "live", Label: "Live / Stream", PathTemplate: "{drive}/{media_type}/{group_or_artist}/{year}/", SortOrder: 40},
	{Slug: "behind", Label: "Behind the Scenes", PathTemplate: "{drive}/{media_type}/{group_or_artist}/{year}/", SortOrder: 50},
	{Slug: "guesting", Label: "Guesting", PathTemplate: "{drive}/{media_type}/{group_or_artist}/{year}/", SortOrder: 60},
	{Slug: "variety", Label: "Variety Show", PathTemplate: "{drive}/{media_type}/{language}/{year}/", SortOrder: 70},
	{Slug: "series", Label: "Series", PathTemplate: "{drive}/{media_type}/{language}/{year}/", SortOrder: 80},
	{Slug: "movies", Label: "Movies", PathTemplate: "{drive}/{media_type}/{language}/{year}/", SortOrder: 90},
	{Slug: "uncategorized", Label: "Uncategorized", PathTemplate: "{drive}/{media_type}/{year}/", SortOrder: 100},
}

// PGStore is the PostgreSQL implementation of Store.
type PGStore struct {
	pool *pgxpool.Pool
}

var _ Store = (*PGStore)(nil)

// Open connects to PostgreSQL, verifies connectivity, applies the schema, and
// seeds default media types on an empty database.
func Open(ctx context.Context, databaseURL string) (*PGStore, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, errors.New("invalid DATABASE_URL")
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	if _, err := pool.Exec(ctx, schema); err != nil {
		pool.Close()
		return nil, fmt.Errorf("apply schema: %w", err)
	}
	st := &PGStore{pool: pool}
	if err := st.seedDefaults(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("seed defaults: %w", err)
	}
	return st, nil
}

// Close releases the pool.
func (s *PGStore) Close() { s.pool.Close() }

// Ping verifies PostgreSQL connectivity (backs /readyz).
func (s *PGStore) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

func (s *PGStore) seedDefaults(ctx context.Context) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(7243091)`); err != nil {
		return err
	}
	var count int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM media_types`).Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		for _, mt := range defaultMediaTypes {
			if _, err := tx.Exec(ctx,
				`INSERT INTO media_types (slug, label, path_template, sort_order) VALUES ($1, $2, $3, $4)`,
				mt.Slug, mt.Label, mt.PathTemplate, mt.SortOrder,
			); err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}

func isUnique(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func isForeignKey(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}

func notFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// Bootstrap returns all reference collections for the UI.
func (s *PGStore) Bootstrap(ctx context.Context) (Bootstrap, error) {
	drives, err := s.ListDrives(ctx)
	if err != nil {
		return Bootstrap{}, err
	}
	types, err := s.ListMediaTypes(ctx)
	if err != nil {
		return Bootstrap{}, err
	}
	groups, err := s.ListGroups(ctx)
	if err != nil {
		return Bootstrap{}, err
	}
	artists, err := s.ListArtists(ctx)
	if err != nil {
		return Bootstrap{}, err
	}
	tags, err := s.listAllTags(ctx)
	if err != nil {
		return Bootstrap{}, err
	}
	languages, err := s.listAllLanguages(ctx)
	if err != nil {
		return Bootstrap{}, err
	}
	return Bootstrap{
		Drives:     drives,
		MediaTypes: types,
		Groups:     groups,
		Artists:    artists,
		Tags:       tags,
		Languages:  languages,
	}, nil
}

func (s *PGStore) listAllLanguages(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT language FROM media WHERE language <> '' ORDER BY language`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var l string
		if err := rows.Scan(&l); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func (s *PGStore) listAllTags(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT unnest(tags) AS t FROM media ORDER BY t`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			return nil, err
		}
		if t != "" {
			out = append(out, t)
		}
	}
	return out, rows.Err()
}

// --- Drives ---

// ListDrives returns all configured drives ordered by name.
func (s *PGStore) ListDrives(ctx context.Context) ([]Drive, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, name, root_path, notes, is_default, created_at FROM drives ORDER BY lower(name), id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Drive{}
	for rows.Next() {
		var d Drive
		if err := rows.Scan(&d.ID, &d.Name, &d.RootPath, &d.Notes, &d.IsDefault, &d.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// CreateDrive inserts a drive. The first drive created is automatically marked
// as the default; setting IsDefault clears any previous default atomically.
func (s *PGStore) CreateDrive(ctx context.Context, in DriveInput) (Drive, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Drive{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	isDefault := in.IsDefault
	if !isDefault {
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM drives`).Scan(&count); err != nil {
			return Drive{}, err
		}
		if count == 0 {
			isDefault = true
		}
	}
	if isDefault {
		if _, err := tx.Exec(ctx, `UPDATE drives SET is_default = false WHERE is_default`); err != nil {
			return Drive{}, err
		}
	}

	var d Drive
	err = tx.QueryRow(ctx,
		`INSERT INTO drives (name, root_path, notes, is_default) VALUES ($1, $2, $3, $4)
		 RETURNING id, name, root_path, notes, is_default, created_at`,
		in.Name, in.RootPath, in.Notes, isDefault,
	).Scan(&d.ID, &d.Name, &d.RootPath, &d.Notes, &d.IsDefault, &d.CreatedAt)
	if isUnique(err) {
		return Drive{}, ErrExists
	}
	if err != nil {
		return Drive{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Drive{}, err
	}
	return d, nil
}

// UpdateDrive updates a drive by ID, maintaining at most one default drive.
func (s *PGStore) UpdateDrive(ctx context.Context, id int64, in DriveInput) (Drive, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Drive{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if in.IsDefault {
		if _, err := tx.Exec(ctx, `UPDATE drives SET is_default = false WHERE is_default AND id <> $1`, id); err != nil {
			return Drive{}, err
		}
	}

	var d Drive
	err = tx.QueryRow(ctx,
		`UPDATE drives SET name = $2, root_path = $3, notes = $4, is_default = $5 WHERE id = $1
		 RETURNING id, name, root_path, notes, is_default, created_at`,
		id, in.Name, in.RootPath, in.Notes, in.IsDefault,
	).Scan(&d.ID, &d.Name, &d.RootPath, &d.Notes, &d.IsDefault, &d.CreatedAt)
	if isUnique(err) {
		return Drive{}, ErrExists
	}
	if err != nil {
		return Drive{}, notFound(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Drive{}, err
	}
	return d, nil
}

// DeleteDrive removes a drive (media referencing it have drive_id set to NULL).
// If exactly one drive remains without a default, it is promoted to default.
func (s *PGStore) DeleteDrive(ctx context.Context, id int64) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tag, err := tx.Exec(ctx, `DELETE FROM drives WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if _, err := tx.Exec(ctx,
		`UPDATE drives SET is_default = true
		 WHERE NOT EXISTS (SELECT 1 FROM drives WHERE is_default)
		   AND (SELECT count(*) FROM drives) = 1`,
	); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// --- Media Types ---

// ListMediaTypes returns all media types ordered with the default first,
// then by sort_order, label, and ID.
func (s *PGStore) ListMediaTypes(ctx context.Context) ([]MediaType, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, slug, label, path_template, folder_path_template, sort_order, is_default, created_at
		 FROM media_types ORDER BY is_default DESC, sort_order, lower(label), id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MediaType{}
	for rows.Next() {
		var mt MediaType
		if err := rows.Scan(&mt.ID, &mt.Slug, &mt.Label, &mt.PathTemplate, &mt.FolderPathTemplate, &mt.SortOrder, &mt.IsDefault, &mt.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, mt)
	}
	return out, rows.Err()
}

// CreateMediaType inserts a media type, appending to the end when SortOrder is 0
// and clearing any previous default atomically when IsDefault is true.
func (s *PGStore) CreateMediaType(ctx context.Context, in MediaTypeInput) (MediaType, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return MediaType{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	sortOrder := in.SortOrder
	if sortOrder <= 0 {
		if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(sort_order), 0) + 10 FROM media_types`).Scan(&sortOrder); err != nil {
			return MediaType{}, err
		}
	}
	if in.IsDefault {
		if _, err := tx.Exec(ctx, `UPDATE media_types SET is_default = false WHERE is_default`); err != nil {
			return MediaType{}, err
		}
	}

	var mt MediaType
	err = tx.QueryRow(ctx,
		`INSERT INTO media_types (slug, label, path_template, folder_path_template, sort_order, is_default)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 RETURNING id, slug, label, path_template, folder_path_template, sort_order, is_default, created_at`,
		in.Slug, in.Label, in.PathTemplate, in.FolderPathTemplate, sortOrder, in.IsDefault,
	).Scan(&mt.ID, &mt.Slug, &mt.Label, &mt.PathTemplate, &mt.FolderPathTemplate, &mt.SortOrder, &mt.IsDefault, &mt.CreatedAt)
	if isUnique(err) {
		return MediaType{}, ErrExists
	}
	if err != nil {
		return MediaType{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return MediaType{}, err
	}
	return mt, nil
}

// UpdateMediaType updates a media type by ID, maintaining at most one default media type.
func (s *PGStore) UpdateMediaType(ctx context.Context, id int64, in MediaTypeInput) (MediaType, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return MediaType{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if in.IsDefault {
		if _, err := tx.Exec(ctx, `UPDATE media_types SET is_default = false WHERE is_default AND id <> $1`, id); err != nil {
			return MediaType{}, err
		}
	}

	var mt MediaType
	err = tx.QueryRow(ctx,
		`UPDATE media_types
		 SET slug = $2, label = $3, path_template = $4, folder_path_template = $5,
		     sort_order = CASE WHEN $6 > 0 THEN $6 ELSE sort_order END,
		     is_default = $7
		 WHERE id = $1
		 RETURNING id, slug, label, path_template, folder_path_template, sort_order, is_default, created_at`,
		id, in.Slug, in.Label, in.PathTemplate, in.FolderPathTemplate, in.SortOrder, in.IsDefault,
	).Scan(&mt.ID, &mt.Slug, &mt.Label, &mt.PathTemplate, &mt.FolderPathTemplate, &mt.SortOrder, &mt.IsDefault, &mt.CreatedAt)
	if isUnique(err) {
		return MediaType{}, ErrExists
	}
	if err != nil {
		return MediaType{}, notFound(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return MediaType{}, err
	}
	return mt, nil
}

// ReorderMediaTypes updates sort_order for the provided media type IDs in order
// inside a single transaction and returns the resulting ordered list.
func (s *PGStore) ReorderMediaTypes(ctx context.Context, ids []int64) ([]MediaType, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	for i, id := range ids {
		tag, err := tx.Exec(ctx, `UPDATE media_types SET sort_order = $2 WHERE id = $1`, id, (i+1)*10)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() == 0 {
			return nil, ErrNotFound
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return s.ListMediaTypes(ctx)
}

// DeleteMediaType deletes a media type unless media entries still reference it.
func (s *PGStore) DeleteMediaType(ctx context.Context, id int64) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM media_types WHERE id = $1`, id)
	if isForeignKey(err) {
		return ErrInUse
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Artists ---

// ListArtists returns all artists ordered by name.
func (s *PGStore) ListArtists(ctx context.Context) ([]Artist, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, name, aliases, photo_url, language, notes, created_at FROM artists ORDER BY lower(name), id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Artist{}
	for rows.Next() {
		var a Artist
		if err := rows.Scan(&a.ID, &a.Name, &a.Aliases, &a.PhotoURL, &a.Language, &a.Notes, &a.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// CreateArtist inserts an artist.
func (s *PGStore) CreateArtist(ctx context.Context, in ArtistInput) (Artist, error) {
	var a Artist
	err := s.pool.QueryRow(ctx,
		`INSERT INTO artists (name, aliases, photo_url, language, notes) VALUES ($1, $2, $3, $4, $5)
		 RETURNING id, name, aliases, photo_url, language, notes, created_at`,
		in.Name, in.Aliases, in.PhotoURL, in.Language, in.Notes,
	).Scan(&a.ID, &a.Name, &a.Aliases, &a.PhotoURL, &a.Language, &a.Notes, &a.CreatedAt)
	if isUnique(err) {
		return Artist{}, ErrExists
	}
	return a, err
}

// UpdateArtist updates an artist by ID.
func (s *PGStore) UpdateArtist(ctx context.Context, id int64, in ArtistInput) (Artist, error) {
	var a Artist
	err := s.pool.QueryRow(ctx,
		`UPDATE artists SET name = $2, aliases = $3, photo_url = $4, language = $5, notes = $6 WHERE id = $1
		 RETURNING id, name, aliases, photo_url, language, notes, created_at`,
		id, in.Name, in.Aliases, in.PhotoURL, in.Language, in.Notes,
	).Scan(&a.ID, &a.Name, &a.Aliases, &a.PhotoURL, &a.Language, &a.Notes, &a.CreatedAt)
	if isUnique(err) {
		return Artist{}, ErrExists
	}
	return a, notFound(err)
}

// DeleteArtist deletes an artist (cascading membership and media_artists links).
func (s *PGStore) DeleteArtist(ctx context.Context, id int64) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM artists WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Groups & Memberships ---

// ListGroups returns all groups with their membership histories.
func (s *PGStore) ListGroups(ctx context.Context) ([]Group, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, name, path_name, aliases, debut_date, disband_date, language, notes, created_at FROM groups ORDER BY lower(name), id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Group{}
	byID := map[int64]int{}
	for rows.Next() {
		var g Group
		g.Memberships = []Membership{}
		if err := rows.Scan(&g.ID, &g.Name, &g.PathName, &g.Aliases, &g.DebutDate, &g.DisbandDate, &g.Language, &g.Notes, &g.CreatedAt); err != nil {
			return nil, err
		}
		byID[g.ID] = len(out)
		out = append(out, g)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	mrows, err := s.pool.Query(ctx,
		`SELECT m.id, m.group_id, m.artist_id, a.name, m.start_date, m.end_date, m.notes, m.created_at
		 FROM group_memberships m
		 JOIN artists a ON a.id = m.artist_id
		 ORDER BY lower(a.name), m.start_date, m.id`)
	if err != nil {
		return nil, err
	}
	defer mrows.Close()
	for mrows.Next() {
		var m Membership
		if err := mrows.Scan(&m.ID, &m.GroupID, &m.ArtistID, &m.ArtistName, &m.StartDate, &m.EndDate, &m.Notes, &m.CreatedAt); err != nil {
			return nil, err
		}
		if idx, ok := byID[m.GroupID]; ok {
			out[idx].Memberships = append(out[idx].Memberships, m)
		}
	}
	return out, mrows.Err()
}

// CreateGroup inserts a group.
func (s *PGStore) CreateGroup(ctx context.Context, in GroupInput) (Group, error) {
	var g Group
	g.Memberships = []Membership{}
	err := s.pool.QueryRow(ctx,
		`INSERT INTO groups (name, path_name, aliases, debut_date, disband_date, language, notes) VALUES ($1, $2, $3, $4, $5, $6, $7)
		 RETURNING id, name, path_name, aliases, debut_date, disband_date, language, notes, created_at`,
		in.Name, in.PathName, in.Aliases, in.DebutDate, in.DisbandDate, in.Language, in.Notes,
	).Scan(&g.ID, &g.Name, &g.PathName, &g.Aliases, &g.DebutDate, &g.DisbandDate, &g.Language, &g.Notes, &g.CreatedAt)
	if isUnique(err) {
		return Group{}, ErrExists
	}
	return g, err
}

// UpdateGroup updates a group by ID.
func (s *PGStore) UpdateGroup(ctx context.Context, id int64, in GroupInput) (Group, error) {
	var g Group
	err := s.pool.QueryRow(ctx,
		`UPDATE groups SET name = $2, path_name = $3, aliases = $4, debut_date = $5, disband_date = $6, language = $7, notes = $8 WHERE id = $1
		 RETURNING id, name, path_name, aliases, debut_date, disband_date, language, notes, created_at`,
		id, in.Name, in.PathName, in.Aliases, in.DebutDate, in.DisbandDate, in.Language, in.Notes,
	).Scan(&g.ID, &g.Name, &g.PathName, &g.Aliases, &g.DebutDate, &g.DisbandDate, &g.Language, &g.Notes, &g.CreatedAt)
	if isUnique(err) {
		return Group{}, ErrExists
	}
	if err != nil {
		return Group{}, notFound(err)
	}
	g.Memberships = []Membership{}
	mrows, err := s.pool.Query(ctx,
		`SELECT m.id, m.group_id, m.artist_id, a.name, m.start_date, m.end_date, m.notes, m.created_at
		 FROM group_memberships m
		 JOIN artists a ON a.id = m.artist_id
		 WHERE m.group_id = $1
		 ORDER BY lower(a.name), m.start_date, m.id`, id)
	if err != nil {
		return Group{}, err
	}
	defer mrows.Close()
	for mrows.Next() {
		var m Membership
		if err := mrows.Scan(&m.ID, &m.GroupID, &m.ArtistID, &m.ArtistName, &m.StartDate, &m.EndDate, &m.Notes, &m.CreatedAt); err != nil {
			return Group{}, err
		}
		g.Memberships = append(g.Memberships, m)
	}
	return g, mrows.Err()
}

// DeleteGroup deletes a group (cascading memberships and media_groups; primary_group_id set NULL).
func (s *PGStore) DeleteGroup(ctx context.Context, id int64) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM groups WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// AddMembership adds a membership period linking an artist to a group.
func (s *PGStore) AddMembership(ctx context.Context, groupID int64, in MembershipInput) (Membership, error) {
	var m Membership
	err := s.pool.QueryRow(ctx,
		`WITH ins AS (
			INSERT INTO group_memberships (group_id, artist_id, start_date, end_date, notes)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING id, group_id, artist_id, start_date, end_date, notes, created_at
		)
		SELECT ins.id, ins.group_id, ins.artist_id, a.name, ins.start_date, ins.end_date, ins.notes, ins.created_at
		FROM ins JOIN artists a ON a.id = ins.artist_id`,
		groupID, in.ArtistID, in.StartDate, in.EndDate, in.Notes,
	).Scan(&m.ID, &m.GroupID, &m.ArtistID, &m.ArtistName, &m.StartDate, &m.EndDate, &m.Notes, &m.CreatedAt)
	if isForeignKey(err) {
		return Membership{}, ErrNotFound
	}
	return m, err
}

// UpdateMembership edits an existing membership period.
func (s *PGStore) UpdateMembership(ctx context.Context, id int64, in MembershipInput) (Membership, error) {
	var m Membership
	err := s.pool.QueryRow(ctx,
		`WITH upd AS (
			UPDATE group_memberships
			SET artist_id = $2, start_date = $3, end_date = $4, notes = $5
			WHERE id = $1
			RETURNING id, group_id, artist_id, start_date, end_date, notes, created_at
		)
		SELECT upd.id, upd.group_id, upd.artist_id, a.name, upd.start_date, upd.end_date, upd.notes, upd.created_at
		FROM upd JOIN artists a ON a.id = upd.artist_id`,
		id, in.ArtistID, in.StartDate, in.EndDate, in.Notes,
	).Scan(&m.ID, &m.GroupID, &m.ArtistID, &m.ArtistName, &m.StartDate, &m.EndDate, &m.Notes, &m.CreatedAt)
	if isForeignKey(err) {
		return Membership{}, ErrValidation
	}
	return m, notFound(err)
}

// DeleteMembership removes one membership period.
func (s *PGStore) DeleteMembership(ctx context.Context, id int64) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM group_memberships WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Media ---

// ListMedia returns filtered, sorted media entries enriched with groups, artists,
// suggested paths, and repeat counts.
func (s *PGStore) ListMedia(ctx context.Context, f MediaFilter) ([]Media, error) {
	var conds []string
	var args []any
	arg := func(v any) string {
		args = append(args, v)
		return "$" + strconv.Itoa(len(args))
	}

	if q := strings.TrimSpace(f.Query); q != "" {
		p := arg("%" + strings.ToLower(q) + "%")
		conds = append(conds, fmt.Sprintf(`(
			lower(m.title) LIKE %s
			OR lower(m.path) LIKE %s
			OR lower(m.notes) LIKE %s
			OR lower(m.language) LIKE %s
			OR EXISTS (SELECT 1 FROM media_groups mg JOIN groups g ON g.id = mg.group_id WHERE mg.media_id = m.id AND (lower(g.name) LIKE %s OR lower(g.aliases) LIKE %s))
			OR EXISTS (SELECT 1 FROM media_artists ma JOIN artists a ON a.id = ma.artist_id WHERE ma.media_id = m.id AND (lower(a.name) LIKE %s OR lower(a.aliases) LIKE %s))
			OR EXISTS (SELECT 1 FROM unnest(m.tags) t WHERE lower(t) LIKE %s)
		)`, p, p, p, p, p, p, p, p, p))
	}
	if f.NoDrive {
		conds = append(conds, `m.drive_id IS NULL`)
	} else if f.DriveID != nil {
		conds = append(conds, `m.drive_id = `+arg(*f.DriveID))
	}
	if f.MediaTypeID != nil {
		conds = append(conds, `m.media_type_id = `+arg(*f.MediaTypeID))
	}
	if f.GroupID != nil {
		conds = append(conds, `EXISTS (SELECT 1 FROM media_groups mg WHERE mg.media_id = m.id AND mg.group_id = `+arg(*f.GroupID)+`)`)
	}
	if f.ArtistID != nil {
		conds = append(conds, `EXISTS (SELECT 1 FROM media_artists ma WHERE ma.media_id = m.id AND ma.artist_id = `+arg(*f.ArtistID)+`)`)
	}
	if tag := strings.TrimSpace(strings.ToLower(f.Tag)); tag != "" {
		conds = append(conds, arg(tag)+` = ANY(m.tags)`)
	}
	if lang := strings.TrimSpace(strings.ToLower(f.Language)); lang != "" {
		conds = append(conds, `m.language = `+arg(lang))
	}
	if f.Year != nil {
		conds = append(conds, `m.year = `+arg(*f.Year))
	}
	if f.YearFrom != nil {
		conds = append(conds, `m.year >= `+arg(*f.YearFrom))
	}
	if f.YearTo != nil {
		conds = append(conds, `m.year <= `+arg(*f.YearTo))
	}
	if f.DuplicatesOnly {
		conds = append(conds, `dup.cnt > 1`)
	}

	where := ""
	if len(conds) > 0 {
		where = "WHERE " + strings.Join(conds, " AND ")
	}

	dir := "ASC"
	if f.Desc {
		dir = "DESC"
	}
	orderBy := "m.created_at DESC, m.id DESC"
	switch f.SortBy {
	case "title":
		orderBy = fmt.Sprintf("lower(m.title) %s, m.id %s", dir, dir)
	case "date":
		if f.Desc {
			orderBy = "COALESCE(NULLIF(m.media_date, ''), CASE WHEN m.year IS NOT NULL THEN m.year::text || '-00-00' ELSE '' END) DESC, lower(m.title) ASC"
		} else {
			orderBy = "COALESCE(NULLIF(m.media_date, ''), CASE WHEN m.year IS NOT NULL THEN m.year::text || '-99-99' ELSE '9999-99-99' END) ASC, lower(m.title) ASC"
		}
	case "path":
		orderBy = fmt.Sprintf("lower(m.path) %s, lower(m.title) ASC", dir)
	}

	query := fmt.Sprintf(`
		WITH dup AS (
			SELECT normalized_title, count(*)::int AS cnt
			FROM media
			GROUP BY normalized_title
		)
		SELECT m.id, m.title, m.is_folder, m.media_type_id, mt.slug, mt.label, mt.path_template, mt.folder_path_template,
		       m.drive_id, COALESCE(d.name, ''), COALESCE(d.root_path, ''),
		       m.primary_group_id, m.media_date, m.year, m.end_year, m.language, m.path, m.tags, m.notes,
		       m.created_at, m.updated_at, dup.cnt
		FROM media m
		JOIN media_types mt ON mt.id = m.media_type_id
		LEFT JOIN drives d ON d.id = m.drive_id
		JOIN dup ON dup.normalized_title = m.normalized_title
		%s
		ORDER BY %s
	`, where, orderBy)

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type rowMeta struct {
		pathTemplate       string
		folderPathTemplate string
		driveSeg           string
	}
	items := []Media{}
	metas := []rowMeta{}
	ids := []int64{}
	idxByID := map[int64]int{}

	for rows.Next() {
		var m Media
		var tmpl, folderTmpl, driveRoot string
		if err := rows.Scan(
			&m.ID, &m.Title, &m.IsFolder, &m.MediaTypeID, &m.MediaTypeSlug, &m.MediaTypeLabel, &tmpl, &folderTmpl,
			&m.DriveID, &m.DriveName, &driveRoot,
			&m.PrimaryGroupID, &m.MediaDate, &m.Year, &m.EndYear, &m.Language, &m.Path, &m.Tags, &m.Notes,
			&m.CreatedAt, &m.UpdatedAt, &m.DuplicateCount,
		); err != nil {
			return nil, err
		}
		if m.Language == "" {
			m.Language = DefaultLanguage
		}
		if m.Tags == nil {
			m.Tags = []string{}
		}
		m.Groups = []NamedRef{}
		m.Artists = []NamedRef{}
		driveSeg := m.DriveName
		if strings.TrimSpace(driveRoot) != "" {
			driveSeg = strings.TrimSpace(driveRoot)
		}
		idxByID[m.ID] = len(items)
		items = append(items, m)
		metas = append(metas, rowMeta{pathTemplate: tmpl, folderPathTemplate: folderTmpl, driveSeg: driveSeg})
		ids = append(ids, m.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return items, nil
	}

	groupPathSeg := map[int64]string{}
	grows, err := s.pool.Query(ctx,
		`SELECT mg.media_id, g.id, g.name, g.path_name
		 FROM media_groups mg
		 JOIN groups g ON g.id = mg.group_id
		 WHERE mg.media_id = ANY($1)
		 ORDER BY mg.media_id, mg.position, lower(g.name)`, ids)
	if err != nil {
		return nil, err
	}
	defer grows.Close()
	for grows.Next() {
		var mediaID, gid int64
		var name, pathName string
		if err := grows.Scan(&mediaID, &gid, &name, &pathName); err != nil {
			return nil, err
		}
		seg := name
		if strings.TrimSpace(pathName) != "" {
			seg = strings.TrimSpace(pathName)
		}
		groupPathSeg[gid] = seg
		if idx, ok := idxByID[mediaID]; ok {
			items[idx].Groups = append(items[idx].Groups, NamedRef{ID: gid, Name: name})
		}
	}
	if err := grows.Err(); err != nil {
		return nil, err
	}

	arows, err := s.pool.Query(ctx,
		`SELECT ma.media_id, a.id, a.name
		 FROM media_artists ma
		 JOIN artists a ON a.id = ma.artist_id
		 WHERE ma.media_id = ANY($1)
		 ORDER BY ma.media_id, ma.position, lower(a.name)`, ids)
	if err != nil {
		return nil, err
	}
	defer arows.Close()
	for arows.Next() {
		var mediaID, aid int64
		var name string
		if err := arows.Scan(&mediaID, &aid, &name); err != nil {
			return nil, err
		}
		if idx, ok := idxByID[mediaID]; ok {
			items[idx].Artists = append(items[idx].Artists, NamedRef{ID: aid, Name: name})
		}
	}
	if err := arows.Err(); err != nil {
		return nil, err
	}

	out := make([]Media, 0, len(items))
	for i := range items {
		m := &items[i]
		groupSeg := ""
		switch {
		case m.PrimaryGroupID != nil:
			groupSeg = groupPathSeg[*m.PrimaryGroupID]
		case len(m.Groups) == 1:
			groupSeg = groupPathSeg[m.Groups[0].ID]
		case len(m.Groups) > 1:
			groupSeg = "various"
		}
		artistSeg := ""
		if len(m.Artists) > 0 {
			artistSeg = m.Artists[0].Name
		}
		effTmpl := metas[i].pathTemplate
		if m.IsFolder && strings.TrimSpace(metas[i].folderPathTemplate) != "" {
			effTmpl = strings.TrimSpace(metas[i].folderPathTemplate)
		}
		m.SuggestedPath = SuggestPath(effTmpl, metas[i].driveSeg, m.MediaTypeSlug, m.Language, groupSeg, artistSeg, m.MediaDate, m.Year)
		m.PathDiffers = m.SuggestedPath != "" && !strings.EqualFold(CleanPath(m.Path), m.SuggestedPath)
		if f.PathDiffers && !m.PathDiffers {
			continue
		}
		out = append(out, *m)
	}
	return out, nil
}

// FindDuplicates returns existing entries matching title's normalized form.
func (s *PGStore) FindDuplicates(ctx context.Context, title string, excludeID int64) ([]MediaDuplicate, error) {
	norm := NormalizeTitle(title)
	if norm == "" {
		return []MediaDuplicate{}, nil
	}
	rows, err := s.pool.Query(ctx,
		`SELECT m.id, m.title, COALESCE(d.name, ''), mt.label, m.media_date, m.year, m.path
		 FROM media m
		 JOIN media_types mt ON mt.id = m.media_type_id
		 LEFT JOIN drives d ON d.id = m.drive_id
		 WHERE m.normalized_title = $1 AND m.id <> $2
		 ORDER BY m.created_at DESC, m.id DESC
		 LIMIT 20`, norm, excludeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MediaDuplicate{}
	for rows.Next() {
		var d MediaDuplicate
		if err := rows.Scan(&d.ID, &d.Title, &d.DriveName, &d.MediaTypeLabel, &d.MediaDate, &d.Year, &d.Path); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *PGStore) getMediaByID(ctx context.Context, id int64) (Media, error) {
	all, err := s.ListMedia(ctx, MediaFilter{})
	if err != nil {
		return Media{}, err
	}
	idx := slices.IndexFunc(all, func(m Media) bool { return m.ID == id })
	if idx < 0 {
		return Media{}, ErrNotFound
	}
	return all[idx], nil
}

// CreateMedia inserts a media entry along with its group and artist tags atomically.
func (s *PGStore) CreateMedia(ctx context.Context, in MediaInput) (Media, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Media{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var id int64
	err = tx.QueryRow(ctx,
		`INSERT INTO media (
			title, normalized_title, is_folder, media_type_id, drive_id, primary_group_id,
			media_date, year, end_year, language, path, tags, notes
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		RETURNING id`,
		in.Title, NormalizeTitle(in.Title), in.IsFolder, in.MediaTypeID, in.DriveID, in.PrimaryGroupID,
		in.MediaDate, in.Year, in.EndYear, in.Language, in.Path, in.Tags, in.Notes,
	).Scan(&id)
	if isUnique(err) {
		return Media{}, ErrExists
	}
	if isForeignKey(err) {
		return Media{}, ErrValidation
	}
	if err != nil {
		return Media{}, err
	}
	if err := replaceMediaLinks(ctx, tx, id, in.GroupIDs, in.ArtistIDs); err != nil {
		return Media{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Media{}, err
	}
	return s.getMediaByID(ctx, id)
}

// UpdateMedia updates a media entry and replaces its group/artist links atomically.
func (s *PGStore) UpdateMedia(ctx context.Context, id int64, in MediaInput) (Media, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Media{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tag, err := tx.Exec(ctx,
		`UPDATE media
		 SET title = $2, normalized_title = $3, is_folder = $4, media_type_id = $5,
		     drive_id = $6, primary_group_id = $7, media_date = $8, year = $9, end_year = $10,
		     language = $11, path = $12, tags = $13, notes = $14, updated_at = now()
		 WHERE id = $1`,
		id, in.Title, NormalizeTitle(in.Title), in.IsFolder, in.MediaTypeID,
		in.DriveID, in.PrimaryGroupID, in.MediaDate, in.Year, in.EndYear,
		in.Language, in.Path, in.Tags, in.Notes,
	)
	if isUnique(err) {
		return Media{}, ErrExists
	}
	if isForeignKey(err) {
		return Media{}, ErrValidation
	}
	if err != nil {
		return Media{}, err
	}
	if tag.RowsAffected() == 0 {
		return Media{}, ErrNotFound
	}
	if err := replaceMediaLinks(ctx, tx, id, in.GroupIDs, in.ArtistIDs); err != nil {
		return Media{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Media{}, err
	}
	return s.getMediaByID(ctx, id)
}

func replaceMediaLinks(ctx context.Context, tx pgx.Tx, mediaID int64, groupIDs, artistIDs []int64) error {
	if _, err := tx.Exec(ctx, `DELETE FROM media_groups WHERE media_id = $1`, mediaID); err != nil {
		return err
	}
	for pos, gid := range groupIDs {
		if _, err := tx.Exec(ctx,
			`INSERT INTO media_groups (media_id, group_id, position) VALUES ($1, $2, $3)`,
			mediaID, gid, pos,
		); err != nil {
			if isForeignKey(err) {
				return ErrValidation
			}
			return err
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM media_artists WHERE media_id = $1`, mediaID); err != nil {
		return err
	}
	for pos, aid := range artistIDs {
		if _, err := tx.Exec(ctx,
			`INSERT INTO media_artists (media_id, artist_id, position) VALUES ($1, $2, $3)`,
			mediaID, aid, pos,
		); err != nil {
			if isForeignKey(err) {
				return ErrValidation
			}
			return err
		}
	}
	return nil
}

// DeleteMedia deletes a media entry by ID.
func (s *PGStore) DeleteMedia(ctx context.Context, id int64) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM media WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// --- App Settings ---

const appearanceSettingKey = "appearance"

// GetAppearance returns the persisted app-wide appearance or defaults if unset.
func (s *PGStore) GetAppearance(ctx context.Context) (Appearance, error) {
	var raw string
	err := s.pool.QueryRow(ctx, `SELECT value FROM app_settings WHERE key = $1`, appearanceSettingKey).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultAppearance(), nil
	}
	if err != nil {
		return Appearance{}, err
	}
	var a Appearance
	if err := json.Unmarshal([]byte(raw), &a); err != nil {
		return Appearance{}, fmt.Errorf("decode appearance setting: %w", err)
	}
	if a.Mode == "" {
		a.Mode = DefaultAppearance().Mode
	}
	return a, nil
}

// SetAppearance persists the app-wide appearance as JSON in app_settings.
func (s *PGStore) SetAppearance(ctx context.Context, a Appearance) error {
	raw, err := json.Marshal(a)
	if err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx,
		`INSERT INTO app_settings (key, value) VALUES ($1, $2)
		 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
		appearanceSettingKey, string(raw),
	)
	return err
}
