package server

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"gitlab.com/acerodnel/reindex/internal/store"
)

type fakeStore struct {
	mu          sync.Mutex
	pingErr     error
	nextID      int64
	drives      []store.Drive
	mediaTypes  []store.MediaType
	groups      []store.Group
	artists     []store.Artist
	memberships []store.Membership
	media       []fakeMedia
	appearance  *store.Appearance
}

type fakeMedia struct {
	id             int64
	title          string
	normTitle      string
	isFolder       bool
	mediaTypeID    int64
	driveID        *int64
	primaryGroupID *int64
	mediaDate      string
	year           *int
	endYear        *int
	language       string
	path           string
	groupIDs       []int64
	artistIDs      []int64
	tags           []string
	notes          string
	createdAt      time.Time
	updatedAt      time.Time
}

func newFakeStore() *fakeStore {
	f := &fakeStore{nextID: 1}
	_, _ = f.CreateMediaType(context.Background(), store.MediaTypeInput{
		Slug: "performance", Label: "Performance", PathTemplate: "{drive}/{media_type}/{group_or_artist}/{year}/", SortOrder: 10,
	})
	_, _ = f.CreateMediaType(context.Background(), store.MediaTypeInput{
		Slug: "movies", Label: "Movies", PathTemplate: "{drive}/{media_type}/{language}/{year}/", SortOrder: 20,
	})
	return f
}

func (f *fakeStore) alloc() int64 {
	id := f.nextID
	f.nextID++
	return id
}

func (f *fakeStore) Ping(_ context.Context) error { return f.pingErr }

func cloneAppearance(a store.Appearance) store.Appearance {
	out := store.Appearance{Mode: a.Mode}
	if a.Color != nil {
		c := *a.Color
		out.Color = &c
	}
	if a.Icon != nil {
		i := *a.Icon
		out.Icon = &i
	}
	return out
}

func (f *fakeStore) GetAppearance(_ context.Context) (store.Appearance, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.appearance == nil {
		return store.DefaultAppearance(), nil
	}
	return cloneAppearance(*f.appearance), nil
}

func (f *fakeStore) SetAppearance(_ context.Context, a store.Appearance) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := cloneAppearance(a)
	f.appearance = &cp
	return nil
}

func (f *fakeStore) Bootstrap(ctx context.Context) (store.Bootstrap, error) {
	drives, _ := f.ListDrives(ctx)
	types, _ := f.ListMediaTypes(ctx)
	groups, _ := f.ListGroups(ctx)
	artists, _ := f.ListArtists(ctx)
	f.mu.Lock()
	defer f.mu.Unlock()
	tagSet := map[string]struct{}{}
	langSet := map[string]struct{}{}
	for _, m := range f.media {
		for _, t := range m.tags {
			tagSet[t] = struct{}{}
		}
		if m.language != "" {
			langSet[m.language] = struct{}{}
		}
	}
	tags := make([]string, 0, len(tagSet))
	for t := range tagSet {
		tags = append(tags, t)
	}
	slices.Sort(tags)
	languages := make([]string, 0, len(langSet))
	for l := range langSet {
		languages = append(languages, l)
	}
	slices.Sort(languages)
	return store.Bootstrap{Drives: drives, MediaTypes: types, Groups: groups, Artists: artists, Tags: tags, Languages: languages}, nil
}

func (f *fakeStore) ListDrives(_ context.Context) ([]store.Drive, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.drives), nil
}

func (f *fakeStore) CreateDrive(_ context.Context, in store.DriveInput) (store.Drive, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, d := range f.drives {
		if strings.EqualFold(d.Name, in.Name) {
			return store.Drive{}, store.ErrExists
		}
	}
	isDefault := in.IsDefault || len(f.drives) == 0
	if isDefault {
		for i := range f.drives {
			f.drives[i].IsDefault = false
		}
	}
	d := store.Drive{ID: f.alloc(), Name: in.Name, RootPath: in.RootPath, Notes: in.Notes, IsDefault: isDefault, CreatedAt: time.Now()}
	f.drives = append(f.drives, d)
	return d, nil
}

func (f *fakeStore) UpdateDrive(_ context.Context, id int64, in store.DriveInput) (store.Drive, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := -1
	for i, d := range f.drives {
		if d.ID != id && strings.EqualFold(d.Name, in.Name) {
			return store.Drive{}, store.ErrExists
		}
		if d.ID == id {
			idx = i
		}
	}
	if idx < 0 {
		return store.Drive{}, store.ErrNotFound
	}
	if in.IsDefault {
		for i := range f.drives {
			f.drives[i].IsDefault = false
		}
	}
	f.drives[idx].Name = in.Name
	f.drives[idx].RootPath = in.RootPath
	f.drives[idx].Notes = in.Notes
	f.drives[idx].IsDefault = in.IsDefault
	return f.drives[idx], nil
}

func (f *fakeStore) DeleteDrive(_ context.Context, id int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := slices.IndexFunc(f.drives, func(d store.Drive) bool { return d.ID == id })
	if idx < 0 {
		return store.ErrNotFound
	}
	f.drives = slices.Delete(f.drives, idx, idx+1)
	if len(f.drives) == 1 && !f.drives[0].IsDefault {
		f.drives[0].IsDefault = true
	}
	return nil
}

func (f *fakeStore) ListMediaTypes(_ context.Context) ([]store.MediaType, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := slices.Clone(f.mediaTypes)
	slices.SortFunc(out, func(a, b store.MediaType) int {
		if a.IsDefault != b.IsDefault {
			if a.IsDefault {
				return -1
			}
			return 1
		}
		if a.SortOrder != b.SortOrder {
			return a.SortOrder - b.SortOrder
		}
		if c := strings.Compare(strings.ToLower(a.Label), strings.ToLower(b.Label)); c != 0 {
			return c
		}
		if a.ID < b.ID {
			return -1
		}
		if a.ID > b.ID {
			return 1
		}
		return 0
	})
	return out, nil
}

func (f *fakeStore) CreateMediaType(_ context.Context, in store.MediaTypeInput) (store.MediaType, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	maxOrder := 0
	for _, mt := range f.mediaTypes {
		if strings.EqualFold(mt.Slug, in.Slug) {
			return store.MediaType{}, store.ErrExists
		}
		if mt.SortOrder > maxOrder {
			maxOrder = mt.SortOrder
		}
	}
	sortOrder := in.SortOrder
	if sortOrder <= 0 {
		sortOrder = maxOrder + 10
	}
	if in.IsDefault {
		for i := range f.mediaTypes {
			f.mediaTypes[i].IsDefault = false
		}
	}
	mt := store.MediaType{
		ID:                 f.alloc(),
		Slug:               in.Slug,
		Label:              in.Label,
		PathTemplate:       in.PathTemplate,
		FolderPathTemplate: in.FolderPathTemplate,
		SortOrder:          sortOrder,
		IsDefault:          in.IsDefault,
		CreatedAt:          time.Now(),
	}
	f.mediaTypes = append(f.mediaTypes, mt)
	return mt, nil
}

func (f *fakeStore) UpdateMediaType(_ context.Context, id int64, in store.MediaTypeInput) (store.MediaType, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := -1
	for i, mt := range f.mediaTypes {
		if mt.ID != id && strings.EqualFold(mt.Slug, in.Slug) {
			return store.MediaType{}, store.ErrExists
		}
		if mt.ID == id {
			idx = i
		}
	}
	if idx < 0 {
		return store.MediaType{}, store.ErrNotFound
	}
	if in.IsDefault {
		for i := range f.mediaTypes {
			f.mediaTypes[i].IsDefault = false
		}
	}
	f.mediaTypes[idx].Slug = in.Slug
	f.mediaTypes[idx].Label = in.Label
	f.mediaTypes[idx].PathTemplate = in.PathTemplate
	f.mediaTypes[idx].FolderPathTemplate = in.FolderPathTemplate
	if in.SortOrder > 0 {
		f.mediaTypes[idx].SortOrder = in.SortOrder
	}
	f.mediaTypes[idx].IsDefault = in.IsDefault
	return f.mediaTypes[idx], nil
}

func (f *fakeStore) ReorderMediaTypes(ctx context.Context, ids []int64) ([]store.MediaType, error) {
	f.mu.Lock()
	for _, id := range ids {
		if !slices.ContainsFunc(f.mediaTypes, func(mt store.MediaType) bool { return mt.ID == id }) {
			f.mu.Unlock()
			return nil, store.ErrNotFound
		}
	}
	for pos, id := range ids {
		for i := range f.mediaTypes {
			if f.mediaTypes[i].ID == id {
				f.mediaTypes[i].SortOrder = (pos + 1) * 10
				break
			}
		}
	}
	f.mu.Unlock()
	return f.ListMediaTypes(ctx)
}

func (f *fakeStore) DeleteMediaType(_ context.Context, id int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, m := range f.media {
		if m.mediaTypeID == id {
			return store.ErrInUse
		}
	}
	idx := slices.IndexFunc(f.mediaTypes, func(mt store.MediaType) bool { return mt.ID == id })
	if idx < 0 {
		return store.ErrNotFound
	}
	f.mediaTypes = slices.Delete(f.mediaTypes, idx, idx+1)
	return nil
}

func (f *fakeStore) ListArtists(_ context.Context) ([]store.Artist, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.artists), nil
}

func (f *fakeStore) CreateArtist(_ context.Context, in store.ArtistInput) (store.Artist, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	a := store.Artist{ID: f.alloc(), Name: in.Name, Aliases: in.Aliases, PhotoURL: in.PhotoURL, Language: in.Language, Notes: in.Notes, CreatedAt: time.Now()}
	f.artists = append(f.artists, a)
	return a, nil
}

func (f *fakeStore) UpdateArtist(_ context.Context, id int64, in store.ArtistInput) (store.Artist, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, a := range f.artists {
		if a.ID == id {
			f.artists[i].Name = in.Name
			f.artists[i].Aliases = in.Aliases
			f.artists[i].PhotoURL = in.PhotoURL
			f.artists[i].Language = in.Language
			f.artists[i].Notes = in.Notes
			return f.artists[i], nil
		}
	}
	return store.Artist{}, store.ErrNotFound
}

func (f *fakeStore) DeleteArtist(_ context.Context, id int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := slices.IndexFunc(f.artists, func(a store.Artist) bool { return a.ID == id })
	if idx < 0 {
		return store.ErrNotFound
	}
	f.artists = slices.Delete(f.artists, idx, idx+1)
	return nil
}

func (f *fakeStore) ListGroups(_ context.Context) ([]store.Group, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]store.Group, len(f.groups))
	for i, g := range f.groups {
		g.Memberships = []store.Membership{}
		for _, m := range f.memberships {
			if m.GroupID == g.ID {
				g.Memberships = append(g.Memberships, m)
			}
		}
		out[i] = g
	}
	return out, nil
}

func (f *fakeStore) CreateGroup(_ context.Context, in store.GroupInput) (store.Group, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, g := range f.groups {
		if strings.EqualFold(g.Name, in.Name) {
			return store.Group{}, store.ErrExists
		}
	}
	g := store.Group{ID: f.alloc(), Name: in.Name, PathName: in.PathName, Aliases: in.Aliases, DebutDate: in.DebutDate, DisbandDate: in.DisbandDate, Language: in.Language, Notes: in.Notes, Memberships: []store.Membership{}, CreatedAt: time.Now()}
	f.groups = append(f.groups, g)
	return g, nil
}

func (f *fakeStore) UpdateGroup(_ context.Context, id int64, in store.GroupInput) (store.Group, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, g := range f.groups {
		if g.ID == id {
			f.groups[i].Name = in.Name
			f.groups[i].PathName = in.PathName
			f.groups[i].Aliases = in.Aliases
			f.groups[i].DebutDate = in.DebutDate
			f.groups[i].DisbandDate = in.DisbandDate
			f.groups[i].Language = in.Language
			f.groups[i].Notes = in.Notes
			return f.groups[i], nil
		}
	}
	return store.Group{}, store.ErrNotFound
}

func (f *fakeStore) DeleteGroup(_ context.Context, id int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := slices.IndexFunc(f.groups, func(g store.Group) bool { return g.ID == id })
	if idx < 0 {
		return store.ErrNotFound
	}
	f.groups = slices.Delete(f.groups, idx, idx+1)
	return nil
}

func (f *fakeStore) AddMembership(_ context.Context, groupID int64, in store.MembershipInput) (store.Membership, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !slices.ContainsFunc(f.groups, func(g store.Group) bool { return g.ID == groupID }) {
		return store.Membership{}, store.ErrNotFound
	}
	aIdx := slices.IndexFunc(f.artists, func(a store.Artist) bool { return a.ID == in.ArtistID })
	if aIdx < 0 {
		return store.Membership{}, store.ErrNotFound
	}
	m := store.Membership{
		ID: f.alloc(), GroupID: groupID, ArtistID: in.ArtistID, ArtistName: f.artists[aIdx].Name,
		StartDate: in.StartDate, EndDate: in.EndDate, Notes: in.Notes, CreatedAt: time.Now(),
	}
	f.memberships = append(f.memberships, m)
	return m, nil
}

func (f *fakeStore) UpdateMembership(_ context.Context, id int64, in store.MembershipInput) (store.Membership, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, m := range f.memberships {
		if m.ID == id {
			f.memberships[i].ArtistID = in.ArtistID
			f.memberships[i].StartDate = in.StartDate
			f.memberships[i].EndDate = in.EndDate
			f.memberships[i].Notes = in.Notes
			return f.memberships[i], nil
		}
	}
	return store.Membership{}, store.ErrNotFound
}

func (f *fakeStore) DeleteMembership(_ context.Context, id int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := slices.IndexFunc(f.memberships, func(m store.Membership) bool { return m.ID == id })
	if idx < 0 {
		return store.ErrNotFound
	}
	f.memberships = slices.Delete(f.memberships, idx, idx+1)
	return nil
}

func (f *fakeStore) materialize(fm fakeMedia) store.Media {
	var mt store.MediaType
	for _, t := range f.mediaTypes {
		if t.ID == fm.mediaTypeID {
			mt = t
			break
		}
	}
	var driveName, driveSeg string
	if fm.driveID != nil {
		for _, d := range f.drives {
			if d.ID == *fm.driveID {
				driveName = d.Name
				driveSeg = d.PathSegment()
				break
			}
		}
	}
	groups := make([]store.NamedRef, 0, len(fm.groupIDs))
	groupSegs := map[int64]string{}
	for _, gid := range fm.groupIDs {
		for _, g := range f.groups {
			if g.ID == gid {
				groups = append(groups, store.NamedRef{ID: g.ID, Name: g.Name})
				groupSegs[g.ID] = g.PathSegment()
			}
		}
	}
	artists := make([]store.NamedRef, 0, len(fm.artistIDs))
	for _, aid := range fm.artistIDs {
		for _, a := range f.artists {
			if a.ID == aid {
				artists = append(artists, store.NamedRef{ID: a.ID, Name: a.Name})
			}
		}
	}
	var groupSeg, artistSeg string
	switch {
	case fm.primaryGroupID != nil:
		groupSeg = groupSegs[*fm.primaryGroupID]
	case len(groups) == 1:
		groupSeg = groupSegs[groups[0].ID]
	case len(groups) > 1:
		groupSeg = "various"
	}
	if len(artists) > 0 {
		artistSeg = artists[0].Name
	}
	suggested := store.SuggestPath(mt.EffectiveTemplate(fm.isFolder), driveSeg, mt.Slug, fm.language, groupSeg, artistSeg, fm.mediaDate, fm.year)
	dupCount := 0
	for _, other := range f.media {
		if other.normTitle == fm.normTitle {
			dupCount++
		}
	}
	return store.Media{
		ID: fm.id, Title: fm.title, IsFolder: fm.isFolder,
		MediaTypeID: fm.mediaTypeID, MediaTypeSlug: mt.Slug, MediaTypeLabel: mt.Label,
		DriveID: fm.driveID, DriveName: driveName, PrimaryGroupID: fm.primaryGroupID,
		MediaDate: fm.mediaDate, Year: fm.year, EndYear: fm.endYear, Language: fm.language,
		Path: fm.path, SuggestedPath: suggested,
		PathDiffers:    suggested != "" && !strings.EqualFold(store.CleanPath(fm.path), suggested),
		DuplicateCount: dupCount, Groups: groups, Artists: artists,
		Tags: slices.Clone(fm.tags), Notes: fm.notes, CreatedAt: fm.createdAt, UpdatedAt: fm.updatedAt,
	}
}

func (f *fakeStore) ListMedia(_ context.Context, flt store.MediaFilter) ([]store.Media, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []store.Media{}
	for _, fm := range f.media {
		m := f.materialize(fm)
		if flt.DuplicatesOnly && m.DuplicateCount <= 1 {
			continue
		}
		if flt.PathDiffers && !m.PathDiffers {
			continue
		}
		if flt.Language != "" && !strings.EqualFold(m.Language, flt.Language) {
			continue
		}
		if flt.Query != "" && !strings.Contains(strings.ToLower(m.Title+" "+m.Path+" "+m.Language), strings.ToLower(flt.Query)) {
			continue
		}
		out = append(out, m)
	}
	return out, nil
}

func (f *fakeStore) FindDuplicates(_ context.Context, title string, excludeID int64) ([]store.MediaDuplicate, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	norm := store.NormalizeTitle(title)
	out := []store.MediaDuplicate{}
	for _, fm := range f.media {
		if fm.id == excludeID || fm.normTitle != norm {
			continue
		}
		m := f.materialize(fm)
		out = append(out, store.MediaDuplicate{
			ID: m.ID, Title: m.Title, DriveName: m.DriveName, MediaTypeLabel: m.MediaTypeLabel,
			MediaDate: m.MediaDate, Year: m.Year, Path: m.Path,
		})
	}
	return out, nil
}

func sameDriveID(a, b *int64) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

func (f *fakeStore) CreateMedia(_ context.Context, in store.MediaInput) (store.Media, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, existing := range f.media {
		if sameDriveID(existing.driveID, in.DriveID) && strings.EqualFold(existing.path, in.Path) && strings.EqualFold(existing.title, in.Title) {
			return store.Media{}, store.ErrExists
		}
	}
	now := time.Now()
	fm := fakeMedia{
		id: f.alloc(), title: in.Title, normTitle: store.NormalizeTitle(in.Title), isFolder: in.IsFolder,
		mediaTypeID: in.MediaTypeID, driveID: in.DriveID, primaryGroupID: in.PrimaryGroupID,
		mediaDate: in.MediaDate, year: in.Year, endYear: in.EndYear, language: in.Language, path: in.Path,
		groupIDs: slices.Clone(in.GroupIDs), artistIDs: slices.Clone(in.ArtistIDs),
		tags: slices.Clone(in.Tags), notes: in.Notes, createdAt: now, updatedAt: now,
	}
	f.media = append(f.media, fm)
	return f.materialize(fm), nil
}

func (f *fakeStore) UpdateMedia(_ context.Context, id int64, in store.MediaInput) (store.Media, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, existing := range f.media {
		if existing.id == id {
			f.media[i].title = in.Title
			f.media[i].normTitle = store.NormalizeTitle(in.Title)
			f.media[i].isFolder = in.IsFolder
			f.media[i].mediaTypeID = in.MediaTypeID
			f.media[i].driveID = in.DriveID
			f.media[i].primaryGroupID = in.PrimaryGroupID
			f.media[i].mediaDate = in.MediaDate
			f.media[i].year = in.Year
			f.media[i].endYear = in.EndYear
			f.media[i].language = in.Language
			f.media[i].path = in.Path
			f.media[i].groupIDs = slices.Clone(in.GroupIDs)
			f.media[i].artistIDs = slices.Clone(in.ArtistIDs)
			f.media[i].tags = slices.Clone(in.Tags)
			f.media[i].notes = in.Notes
			f.media[i].updatedAt = time.Now()
			return f.materialize(f.media[i]), nil
		}
	}
	return store.Media{}, store.ErrNotFound
}

func (f *fakeStore) DeleteMedia(_ context.Context, id int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	idx := slices.IndexFunc(f.media, func(m fakeMedia) bool { return m.id == id })
	if idx < 0 {
		return store.ErrNotFound
	}
	f.media = slices.Delete(f.media, idx, idx+1)
	return nil
}

func (f *fakeStore) ImportBackup(ctx context.Context, payload store.BackupPayload, sourceVersion int, mode store.ImportMode) (store.ImportResult, error) {
	if mode == store.ImportModeReplace {
		f.mu.Lock()
		f.drives = nil
		f.groups = nil
		f.artists = nil
		f.memberships = nil
		f.media = nil
		f.mu.Unlock()
	}
	res := store.ImportResult{SourceVersion: sourceVersion, MigratedTo: store.CurrentBackupVersion, Mode: mode}
	for _, d := range payload.Drives {
		if _, err := f.CreateDrive(ctx, store.DriveInput{Name: d.Name, RootPath: d.RootPath, Notes: d.Notes, IsDefault: d.IsDefault}); err == nil {
			res.Drives.Imported++
		} else {
			res.Drives.Skipped++
		}
	}
	for _, a := range payload.Artists {
		if mode == store.ImportModeMerge {
			f.mu.Lock()
			dup := slices.ContainsFunc(f.artists, func(ex store.Artist) bool {
				return strings.EqualFold(ex.Name, a.Name) &&
					strings.EqualFold(ex.Aliases, a.Aliases) &&
					ex.PhotoURL == a.PhotoURL &&
					strings.EqualFold(ex.Language, a.Language) &&
					strings.EqualFold(ex.Notes, a.Notes)
			})
			f.mu.Unlock()
			if dup {
				res.Artists.Skipped++
				continue
			}
		}
		if _, err := f.CreateArtist(ctx, store.ArtistInput{Name: a.Name, Aliases: a.Aliases, PhotoURL: a.PhotoURL, Language: a.Language, Notes: a.Notes}); err == nil {
			res.Artists.Imported++
		} else {
			res.Artists.Skipped++
		}
	}
	for _, g := range payload.Groups {
		if _, err := f.CreateGroup(ctx, store.GroupInput{Name: g.Name, PathName: g.PathName, Aliases: g.Aliases, DebutDate: g.DebutDate, DisbandDate: g.DisbandDate, Language: g.Language, Notes: g.Notes}); err == nil {
			res.Groups.Imported++
		} else {
			res.Groups.Skipped++
		}
	}
	return res, nil
}
