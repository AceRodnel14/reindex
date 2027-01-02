// Package store persists the Reindex archival catalog in PostgreSQL.
package store

import (
	"context"
	"errors"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Sentinel errors mapped by HTTP handlers.
var (
	ErrUnavailable = errors.New("store unavailable")
	ErrNotFound    = errors.New("not found")
	ErrExists      = errors.New("already exists")
	ErrInUse       = errors.New("in use by media entries")
	ErrValidation  = errors.New("invalid input")
)

// Field length limits and defaults.
const (
	MaxName         = 160
	MaxSlug         = 80
	MaxTitle        = 400
	MaxPath         = 1000
	MaxNotes        = 2000
	MaxTag          = 60
	MaxTags         = 30
	MaxQuery        = 200
	MaxTemplate     = 300
	MaxPhotoURL     = 2000
	DefaultLanguage = "int"
)

// NormalizeLanguage trims and lowercases an optional 3-letter language code
// (e.g. "eng", "kor"). Empty values default to DefaultLanguage ("int").
func NormalizeLanguage(raw string) (string, error) {
	s := strings.TrimSpace(strings.ToLower(raw))
	if s == "" {
		return DefaultLanguage, nil
	}
	if len(s) != 3 {
		return "", errors.New("language must be a 3-letter code (e.g. eng, kor, int)")
	}
	for i := range len(s) {
		if s[i] < 'a' || s[i] > 'z' {
			return "", errors.New("language must be a 3-letter code (e.g. eng, kor, int)")
		}
	}
	return s, nil
}

// NormalizeOptionalLanguage trims and lowercases an optional 3-letter language
// code. Empty values stay empty (meaning unset / inherit from group).
func NormalizeOptionalLanguage(raw string) (string, error) {
	s := strings.TrimSpace(strings.ToLower(raw))
	if s == "" {
		return "", nil
	}
	return NormalizeLanguage(s)
}

// Drive is an optional archival storage drive/root.
type Drive struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	RootPath  string    `json:"rootPath"`
	Notes     string    `json:"notes"`
	IsDefault bool      `json:"isDefault"`
	CreatedAt time.Time `json:"createdAt"`
}

// DriveInput is the editable part of a drive.
type DriveInput struct {
	Name      string `json:"name"`
	RootPath  string `json:"rootPath"`
	Notes     string `json:"notes"`
	IsDefault bool   `json:"isDefault"`
}

// Validate trims and checks DriveInput.
func (in *DriveInput) Validate() error {
	in.Name = strings.TrimSpace(in.Name)
	in.RootPath = strings.TrimSpace(strings.ReplaceAll(in.RootPath, "\\", "/"))
	in.Notes = strings.TrimSpace(in.Notes)
	switch {
	case in.Name == "":
		return errors.New("drive name is required")
	case utf8.RuneCountInString(in.Name) > MaxName:
		return errors.New("drive name is too long")
	case utf8.RuneCountInString(in.RootPath) > MaxPath:
		return errors.New("root path is too long")
	case utf8.RuneCountInString(in.Notes) > MaxNotes:
		return errors.New("notes are too long")
	}
	return nil
}

// PathSegment returns the folder token used for {drive}.
func (d Drive) PathSegment() string {
	if strings.TrimSpace(d.RootPath) != "" {
		return strings.TrimSpace(d.RootPath)
	}
	return d.Name
}

// MediaType defines a category of archival media and its path templates.
type MediaType struct {
	ID                 int64     `json:"id"`
	Slug               string    `json:"slug"`
	Label              string    `json:"label"`
	PathTemplate       string    `json:"pathTemplate"`
	FolderPathTemplate string    `json:"folderPathTemplate"`
	SortOrder          int       `json:"sortOrder"`
	IsDefault          bool      `json:"isDefault"`
	CreatedAt          time.Time `json:"createdAt"`
}

// EffectiveTemplate returns FolderPathTemplate when isFolder is true and a
// folder-specific template is configured; otherwise PathTemplate.
func (mt MediaType) EffectiveTemplate(isFolder bool) string {
	if isFolder && strings.TrimSpace(mt.FolderPathTemplate) != "" {
		return strings.TrimSpace(mt.FolderPathTemplate)
	}
	return mt.PathTemplate
}

// MediaTypeInput is the editable part of a media type.
type MediaTypeInput struct {
	Slug               string `json:"slug"`
	Label              string `json:"label"`
	PathTemplate       string `json:"pathTemplate"`
	FolderPathTemplate string `json:"folderPathTemplate"`
	SortOrder          int    `json:"sortOrder"`
	IsDefault          bool   `json:"isDefault"`
}

// Validate trims and checks MediaTypeInput.
func (in *MediaTypeInput) Validate() error {
	in.Slug = strings.TrimSpace(strings.ToLower(in.Slug))
	in.Label = strings.TrimSpace(in.Label)
	in.PathTemplate = strings.TrimSpace(in.PathTemplate)
	in.FolderPathTemplate = strings.TrimSpace(in.FolderPathTemplate)
	switch {
	case in.Slug == "":
		return errors.New("slug is required")
	case utf8.RuneCountInString(in.Slug) > MaxSlug:
		return errors.New("slug is too long")
	case strings.ContainsAny(in.Slug, "/\\"):
		return errors.New("slug cannot contain slashes")
	case in.Label == "":
		return errors.New("label is required")
	case utf8.RuneCountInString(in.Label) > MaxName:
		return errors.New("label is too long")
	case in.PathTemplate == "":
		return errors.New("path template is required")
	case utf8.RuneCountInString(in.PathTemplate) > MaxTemplate:
		return errors.New("path template is too long")
	case utf8.RuneCountInString(in.FolderPathTemplate) > MaxTemplate:
		return errors.New("folder path template is too long")
	case in.SortOrder < 0:
		return errors.New("sort order cannot be negative")
	}
	return nil
}

// Artist is an individual performer (idol, actress, MC, soloist, etc.).
type Artist struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Aliases   string    `json:"aliases"`
	PhotoURL  string    `json:"photoUrl"`
	Language  string    `json:"language"`
	Notes     string    `json:"notes"`
	CreatedAt time.Time `json:"createdAt"`
}

// ArtistInput is the editable part of an artist.
type ArtistInput struct {
	Name     string `json:"name"`
	Aliases  string `json:"aliases"`
	PhotoURL string `json:"photoUrl"`
	Language string `json:"language"`
	Notes    string `json:"notes"`
}

// ValidatePhotoURL trims and validates an optional external image URL.
// Empty values are allowed; non-empty values must be http(s) URLs pointing to
// a .jpg, .jpeg, .png, or .webp image.
func ValidatePhotoURL(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", nil
	}
	if utf8.RuneCountInString(cleaned) > MaxPhotoURL {
		return "", errors.New("photo URL is too long")
	}
	if strings.ContainsAny(cleaned, " \t\r\n") {
		return "", errors.New("photo URL cannot contain spaces")
	}
	u, err := url.Parse(cleaned)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", errors.New("photo URL must be an http(s) link to a .jpg, .jpeg, .png, or .webp image")
	}
	switch strings.ToLower(path.Ext(u.Path)) {
	case ".jpg", ".jpeg", ".png", ".webp":
		return cleaned, nil
	default:
		return "", errors.New("photo URL must end in .jpg, .jpeg, .png, or .webp")
	}
}

// Validate trims and checks ArtistInput.
func (in *ArtistInput) Validate() error {
	in.Name = strings.TrimSpace(in.Name)
	in.Aliases = strings.TrimSpace(in.Aliases)
	in.Notes = strings.TrimSpace(in.Notes)
	photoURL, err := ValidatePhotoURL(in.PhotoURL)
	if err != nil {
		return err
	}
	in.PhotoURL = photoURL
	lang, err := NormalizeOptionalLanguage(in.Language)
	if err != nil {
		return err
	}
	in.Language = lang
	switch {
	case in.Name == "":
		return errors.New("artist name is required")
	case utf8.RuneCountInString(in.Name) > MaxName:
		return errors.New("artist name is too long")
	case utf8.RuneCountInString(in.Aliases) > MaxTitle:
		return errors.New("aliases are too long")
	case utf8.RuneCountInString(in.Notes) > MaxNotes:
		return errors.New("notes are too long")
	}
	return nil
}

// Membership links an artist to a group for an optional date/year range.
type Membership struct {
	ID         int64     `json:"id"`
	GroupID    int64     `json:"groupId"`
	ArtistID   int64     `json:"artistId"`
	ArtistName string    `json:"artistName"`
	StartDate  string    `json:"startDate"`
	EndDate    string    `json:"endDate"`
	Notes      string    `json:"notes"`
	CreatedAt  time.Time `json:"createdAt"`
}

// MembershipInput creates or edits one group membership stint.
type MembershipInput struct {
	ArtistID  int64  `json:"artistId"`
	StartDate string `json:"startDate"`
	EndDate   string `json:"endDate"`
	Notes     string `json:"notes"`
}

// Validate normalizes dates (YYYY, YYMMDD, YYYY-MM-DD) and checks bounds.
func (in *MembershipInput) Validate() error {
	if in.ArtistID <= 0 {
		return errors.New("artist is required")
	}
	start, err := ParseFlexibleDate(in.StartDate)
	if err != nil {
		return errors.New("start date: " + err.Error())
	}
	end, err := ParseFlexibleDate(in.EndDate)
	if err != nil {
		return errors.New("end date: " + err.Error())
	}
	if err := ValidateDateRange(start, end); err != nil {
		return err
	}
	in.StartDate = start
	in.EndDate = end
	in.Notes = strings.TrimSpace(in.Notes)
	if utf8.RuneCountInString(in.Notes) > MaxNotes {
		return errors.New("notes are too long")
	}
	return nil
}

// Group is a musical group, sub-unit, or recurring ensemble.
type Group struct {
	ID          int64        `json:"id"`
	Name        string       `json:"name"`
	PathName    string       `json:"pathName"`
	Aliases     string       `json:"aliases"`
	DebutDate   string       `json:"debutDate"`
	DisbandDate string       `json:"disbandDate"`
	Language    string       `json:"language"`
	Notes       string       `json:"notes"`
	Memberships []Membership `json:"memberships"`
	CreatedAt   time.Time    `json:"createdAt"`
}

// PathSegment returns the folder name used for {group}.
func (g Group) PathSegment() string {
	if strings.TrimSpace(g.PathName) != "" {
		return strings.TrimSpace(g.PathName)
	}
	return g.Name
}

// GroupInput is the editable part of a group.
type GroupInput struct {
	Name        string `json:"name"`
	PathName    string `json:"pathName"`
	Aliases     string `json:"aliases"`
	DebutDate   string `json:"debutDate"`
	DisbandDate string `json:"disbandDate"`
	Language    string `json:"language"`
	Notes       string `json:"notes"`
}

// Validate trims and checks GroupInput.
func (in *GroupInput) Validate() error {
	in.Name = strings.TrimSpace(in.Name)
	in.PathName = strings.TrimSpace(in.PathName)
	in.Aliases = strings.TrimSpace(in.Aliases)
	in.Notes = strings.TrimSpace(in.Notes)
	lang, err := NormalizeOptionalLanguage(in.Language)
	if err != nil {
		return err
	}
	in.Language = lang
	switch {
	case in.Name == "":
		return errors.New("group name is required")
	case utf8.RuneCountInString(in.Name) > MaxName:
		return errors.New("group name is too long")
	case utf8.RuneCountInString(in.PathName) > MaxName:
		return errors.New("path name is too long")
	case strings.ContainsAny(in.PathName, "/\\"):
		return errors.New("path name cannot contain slashes")
	case utf8.RuneCountInString(in.Aliases) > MaxTitle:
		return errors.New("aliases are too long")
	case utf8.RuneCountInString(in.Notes) > MaxNotes:
		return errors.New("notes are too long")
	}
	debut, err := ParseFlexibleDate(in.DebutDate)
	if err != nil {
		return errors.New("debut date: " + err.Error())
	}
	disband, err := ParseFlexibleDate(in.DisbandDate)
	if err != nil {
		return errors.New("disband date: " + err.Error())
	}
	if err := ValidateDateRange(debut, disband); err != nil {
		return err
	}
	in.DebutDate = debut
	in.DisbandDate = disband
	return nil
}

// NamedRef is a compact id+name reference embedded on media responses.
type NamedRef struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// Media is one cataloged archival file or series folder.
type Media struct {
	ID             int64      `json:"id"`
	Title          string     `json:"title"`
	IsFolder       bool       `json:"isFolder"`
	MediaTypeID    int64      `json:"mediaTypeId"`
	MediaTypeSlug  string     `json:"mediaTypeSlug"`
	MediaTypeLabel string     `json:"mediaTypeLabel"`
	DriveID        *int64     `json:"driveId"`
	DriveName      string     `json:"driveName"`
	PrimaryGroupID *int64     `json:"primaryGroupId"`
	MediaDate      string     `json:"mediaDate"`
	Year           *int       `json:"year"`
	EndYear        *int       `json:"endYear"`
	Language       string     `json:"language"`
	Path           string     `json:"path"`
	SuggestedPath  string     `json:"suggestedPath"`
	PathDiffers    bool       `json:"pathDiffers"`
	DuplicateCount int        `json:"duplicateCount"`
	Groups         []NamedRef `json:"groups"`
	Artists        []NamedRef `json:"artists"`
	Tags           []string   `json:"tags"`
	Notes          string     `json:"notes"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}

// MediaDuplicate is a lightweight match returned by live duplicate checks.
type MediaDuplicate struct {
	ID             int64  `json:"id"`
	Title          string `json:"title"`
	DriveName      string `json:"driveName"`
	MediaTypeLabel string `json:"mediaTypeLabel"`
	MediaDate      string `json:"mediaDate"`
	Year           *int   `json:"year"`
	Path           string `json:"path"`
}

// MediaInput is the editable payload when adding or updating a media entry.
type MediaInput struct {
	Title          string   `json:"title"`
	IsFolder       bool     `json:"isFolder"`
	MediaTypeID    int64    `json:"mediaTypeId"`
	DriveID        *int64   `json:"driveId"`
	PrimaryGroupID *int64   `json:"primaryGroupId"`
	MediaDate      string   `json:"mediaDate"`
	Year           *int     `json:"year"`
	EndYear        *int     `json:"endYear"`
	Language       string   `json:"language"`
	Path           string   `json:"path"`
	GroupIDs       []int64  `json:"groupIds"`
	ArtistIDs      []int64  `json:"artistIds"`
	Tags           []string `json:"tags"`
	Notes          string   `json:"notes"`
}

// Validate normalizes and validates MediaInput.
func (in *MediaInput) Validate() error {
	in.Title = strings.TrimSpace(in.Title)
	in.Path = CleanPath(in.Path)
	in.Notes = strings.TrimSpace(in.Notes)
	lang, err := NormalizeLanguage(in.Language)
	if err != nil {
		return err
	}
	in.Language = lang
	switch {
	case in.Title == "":
		return errors.New("title is required")
	case utf8.RuneCountInString(in.Title) > MaxTitle:
		return errors.New("title is too long")
	case in.MediaTypeID <= 0:
		return errors.New("media type is required")
	case utf8.RuneCountInString(in.Path) > MaxPath:
		return errors.New("path is too long")
	case utf8.RuneCountInString(in.Notes) > MaxNotes:
		return errors.New("notes are too long")
	}

	// Accept YYMMDD, YYYY-MM-DD, or YYYY in MediaDate; if YYYY, move it into Year.
	if rawDate := strings.TrimSpace(in.MediaDate); rawDate != "" {
		parsed, err := ParseFlexibleDate(rawDate)
		if err != nil {
			return errors.New("media date: " + err.Error())
		}
		if len(parsed) == 4 {
			in.MediaDate = ""
			if in.Year == nil {
				y := int(parsed[0]-'0')*1000 + int(parsed[1]-'0')*100 + int(parsed[2]-'0')*10 + int(parsed[3]-'0')
				in.Year = &y
			}
		} else {
			in.MediaDate = parsed
			if in.Year == nil {
				y := int(parsed[0]-'0')*1000 + int(parsed[1]-'0')*100 + int(parsed[2]-'0')*10 + int(parsed[3]-'0')
				in.Year = &y
			}
		}
	}

	if in.Year != nil && (*in.Year < 1900 || *in.Year > 2100) {
		return errors.New("year must be between 1900 and 2100")
	}
	if in.EndYear != nil {
		if *in.EndYear < 1900 || *in.EndYear > 2100 {
			return errors.New("end year must be between 1900 and 2100")
		}
		if in.Year != nil && *in.EndYear < *in.Year {
			return errors.New("end year cannot be earlier than start year")
		}
	}

	in.GroupIDs = uniquePositiveIDs(in.GroupIDs)
	in.ArtistIDs = uniquePositiveIDs(in.ArtistIDs)

	if in.PrimaryGroupID != nil {
		if *in.PrimaryGroupID <= 0 {
			in.PrimaryGroupID = nil
		} else if !slices.Contains(in.GroupIDs, *in.PrimaryGroupID) {
			in.GroupIDs = append([]int64{*in.PrimaryGroupID}, in.GroupIDs...)
		}
	}

	// Normalize tags: lowercase, trimmed, deduplicated.
	cleanTags := make([]string, 0, len(in.Tags))
	seenTags := make(map[string]struct{}, len(in.Tags))
	for _, t := range in.Tags {
		t = strings.TrimSpace(strings.ToLower(t))
		if t == "" {
			continue
		}
		if utf8.RuneCountInString(t) > MaxTag {
			return errors.New("tag is too long (max 60)")
		}
		if _, ok := seenTags[t]; ok {
			continue
		}
		seenTags[t] = struct{}{}
		cleanTags = append(cleanTags, t)
	}
	if len(cleanTags) > MaxTags {
		return errors.New("too many tags (max 30)")
	}
	slices.Sort(cleanTags)
	in.Tags = cleanTags
	return nil
}

func uniquePositiveIDs(ids []int64) []int64 {
	out := make([]int64, 0, len(ids))
	seen := make(map[int64]struct{}, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

// MediaFilter filters and sorts ListMedia.
type MediaFilter struct {
	Query          string
	DriveID        *int64
	NoDrive        bool
	MediaTypeID    *int64
	GroupID        *int64
	ArtistID       *int64
	Tag            string
	Language       string
	Year           *int
	YearFrom       *int
	YearTo         *int
	DuplicatesOnly bool
	PathDiffers    bool
	SortBy         string // "", "title", "date", "path"
	Desc           bool
}

// Bootstrap holds all reference lists the UI needs for filters and forms.
type Bootstrap struct {
	Drives     []Drive     `json:"drives"`
	MediaTypes []MediaType `json:"mediaTypes"`
	Groups     []Group     `json:"groups"`
	Artists    []Artist    `json:"artists"`
	Tags       []string    `json:"tags"`
	Languages  []string    `json:"languages"`
}

// Store is the persistence contract used by HTTP handlers and tests.
type Store interface {
	Ping(ctx context.Context) error
	Bootstrap(ctx context.Context) (Bootstrap, error)

	GetAppearance(ctx context.Context) (Appearance, error)
	SetAppearance(ctx context.Context, a Appearance) error

	ListDrives(ctx context.Context) ([]Drive, error)
	CreateDrive(ctx context.Context, in DriveInput) (Drive, error)
	UpdateDrive(ctx context.Context, id int64, in DriveInput) (Drive, error)
	DeleteDrive(ctx context.Context, id int64) error

	ListMediaTypes(ctx context.Context) ([]MediaType, error)
	CreateMediaType(ctx context.Context, in MediaTypeInput) (MediaType, error)
	UpdateMediaType(ctx context.Context, id int64, in MediaTypeInput) (MediaType, error)
	ReorderMediaTypes(ctx context.Context, ids []int64) ([]MediaType, error)
	DeleteMediaType(ctx context.Context, id int64) error

	ListGroups(ctx context.Context) ([]Group, error)
	CreateGroup(ctx context.Context, in GroupInput) (Group, error)
	UpdateGroup(ctx context.Context, id int64, in GroupInput) (Group, error)
	DeleteGroup(ctx context.Context, id int64) error

	AddMembership(ctx context.Context, groupID int64, in MembershipInput) (Membership, error)
	UpdateMembership(ctx context.Context, id int64, in MembershipInput) (Membership, error)
	DeleteMembership(ctx context.Context, id int64) error

	ListArtists(ctx context.Context) ([]Artist, error)
	CreateArtist(ctx context.Context, in ArtistInput) (Artist, error)
	UpdateArtist(ctx context.Context, id int64, in ArtistInput) (Artist, error)
	DeleteArtist(ctx context.Context, id int64) error

	ListMedia(ctx context.Context, f MediaFilter) ([]Media, error)
	FindDuplicates(ctx context.Context, title string, excludeID int64) ([]MediaDuplicate, error)
	CreateMedia(ctx context.Context, in MediaInput) (Media, error)
	UpdateMedia(ctx context.Context, id int64, in MediaInput) (Media, error)
	DeleteMedia(ctx context.Context, id int64) error

	ImportBackup(ctx context.Context, payload BackupPayload, sourceVersion int, mode ImportMode) (ImportResult, error)
}
