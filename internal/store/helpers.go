package store

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

var videoExtensions = []string{
	".mp4", ".mkv", ".ts", ".avi", ".mov", ".webm", ".m4v", ".wmv", ".flv", ".mpg", ".mpeg", ".m2ts", ".iso",
}

// NormalizeTitle lowercases and trims a media title, stripping a trailing common
// video extension so "Show.mp4" and "Show.mkv" match as potential repeats.
func NormalizeTitle(title string) string {
	s := strings.TrimSpace(strings.ToLower(title))
	for _, ext := range videoExtensions {
		if strings.HasSuffix(s, ext) && len(s) > len(ext) {
			s = strings.TrimSpace(strings.TrimSuffix(s, ext))
			break
		}
	}
	return strings.Join(strings.Fields(s), " ")
}

// ParseFlexibleDate accepts "", "YYYY", "YYYY-MM-DD", or "YYMMDD" and returns
// canonical "", "YYYY", or "YYYY-MM-DD".
func ParseFlexibleDate(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	switch len(s) {
	case 4:
		y, err := strconv.Atoi(s)
		if err != nil || y < 1900 || y > 2100 {
			return "", errors.New("year must be between 1900 and 2100")
		}
		return fmt.Sprintf("%04d", y), nil
	case 6:
		if !allDigits(s) {
			return "", errors.New("date must be YYYY, YYMMDD, or YYYY-MM-DD")
		}
		yy, _ := strconv.Atoi(s[0:2])
		mm, _ := strconv.Atoi(s[2:4])
		dd, _ := strconv.Atoi(s[4:6])
		year := 2000 + yy
		if yy >= 50 {
			year = 1900 + yy
		}
		if !validCalendarDate(year, mm, dd) {
			return "", errors.New("invalid YYMMDD calendar date")
		}
		return fmt.Sprintf("%04d-%02d-%02d", year, mm, dd), nil
	case 10:
		t, err := time.Parse("2006-01-02", s)
		if err != nil || t.Year() < 1900 || t.Year() > 2100 {
			return "", errors.New("date must be a valid YYYY-MM-DD between 1900 and 2100")
		}
		return t.Format("2006-01-02"), nil
	default:
		return "", errors.New("date must be YYYY, YYMMDD, or YYYY-MM-DD")
	}
}

// ParseExactDate accepts "", "YYYY-MM-DD", or "YYMMDD" and returns "" or "YYYY-MM-DD".
func ParseExactDate(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	if len(s) == 4 {
		return "", errors.New("exact date must be YYMMDD or YYYY-MM-DD (use year field for year-only)")
	}
	return ParseFlexibleDate(s)
}

func allDigits(s string) bool {
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return len(s) > 0
}

func validCalendarDate(year, month, day int) bool {
	if month < 1 || month > 12 || day < 1 || day > 31 {
		return false
	}
	t := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	return t.Year() == year && int(t.Month()) == month && t.Day() == day
}

// DateBounds converts a canonical flexible date ("", "YYYY", or "YYYY-MM-DD")
// into comparable inclusive [minDate, maxDate] strings.
func DateBounds(canonical string) (minDate, maxDate string) {
	switch len(canonical) {
	case 0:
		return "", ""
	case 4:
		return canonical + "-01-01", canonical + "-12-31"
	default:
		return canonical, canonical
	}
}

// ValidateDateRange checks that two canonical flexible dates have start <= end.
func ValidateDateRange(startDate, endDate string) error {
	if startDate == "" || endDate == "" {
		return nil
	}
	sMin, _ := DateBounds(startDate)
	_, eMax := DateBounds(endDate)
	if sMin > eMax {
		return errors.New("end date cannot be earlier than start date")
	}
	return nil
}

// MembershipActiveFor reports whether a membership interval [startDate, endDate]
// overlaps a media item's date or year. When both mediaDate and year are empty,
// it matches active (open-ended) memberships.
func MembershipActiveFor(startDate, endDate, mediaDate string, year *int) bool {
	if mediaDate == "" && year == nil {
		return endDate == ""
	}
	var tMin, tMax string
	if mediaDate != "" {
		tMin, tMax = DateBounds(mediaDate)
	} else {
		y := fmt.Sprintf("%04d", *year)
		tMin, tMax = DateBounds(y)
	}
	mMin, _ := DateBounds(startDate)
	_, mMax := DateBounds(endDate)
	if mMin != "" && mMin > tMax {
		return false
	}
	if mMax != "" && tMin > mMax {
		return false
	}
	return true
}

// DetectDateFromTitle scans title for a 6-digit YYMMDD token bounded by non-digits.
// Years 50-99 map to 1950-1999; 00-49 map to 2000-2049.
func DetectDateFromTitle(title string) (string, int, bool) {
	n := len(title)
	for i := 0; i < n; {
		if title[i] < '0' || title[i] > '9' {
			i++
			continue
		}
		j := i
		for j < n && title[j] >= '0' && title[j] <= '9' {
			j++
		}
		if j-i == 6 {
			tok := title[i:j]
			yy, _ := strconv.Atoi(tok[0:2])
			mm, _ := strconv.Atoi(tok[2:4])
			dd, _ := strconv.Atoi(tok[4:6])
			year := 2000 + yy
			if yy >= 50 {
				year = 1900 + yy
			}
			if validCalendarDate(year, mm, dd) {
				return fmt.Sprintf("%04d-%02d-%02d", year, mm, dd), year, true
			}
		}
		i = j
	}
	return "", 0, false
}

// CleanPath normalizes slashes for comparison and storage while preserving
// an optional URL scheme (e.g. s3://), leading slash (Unix root), or Windows drive prefix (e.g. D:/).
func CleanPath(p string) string {
	s := strings.TrimSpace(strings.ReplaceAll(p, "\\", "/"))
	if s == "" {
		return ""
	}
	scheme := ""
	if idx := strings.Index(s, "://"); idx > 0 && isURLScheme(s[:idx]) {
		scheme = s[:idx+3]
		s = s[idx+3:]
	}
	leadingSlash := scheme == "" && strings.HasPrefix(s, "/")
	parts := strings.Split(s, "/")
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		kept = append(kept, part)
	}
	if len(kept) == 0 {
		if scheme != "" {
			return scheme
		}
		if leadingSlash {
			return "/"
		}
		return ""
	}
	out := strings.Join(kept, "/")
	if scheme != "" {
		out = scheme + out
	} else if leadingSlash {
		out = "/" + out
	}
	if !strings.HasSuffix(out, "/") {
		out += "/"
	}
	return out
}

func isURLScheme(s string) bool {
	if len(s) == 0 {
		return false
	}
	for i := range len(s) {
		c := s[i]
		isLetter := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
		isDigit := c >= '0' && c <= '9'
		if i == 0 {
			if !isLetter {
				return false
			}
			continue
		}
		if !isLetter && !isDigit && c != '+' && c != '-' && c != '.' {
			return false
		}
	}
	return true
}

// SuggestPath expands a media type's path template using available metadata.
// Supported tokens: {drive}, {media_type}, {language}, {group}, {group_or_artist}, {artist}, {year}, {date}, {yymmdd}.
func SuggestPath(tmpl, driveSeg, mediaTypeSlug, language, groupSeg, artistSeg, mediaDate string, year *int) string {
	groupOrArtist := groupSeg
	if groupOrArtist == "" {
		groupOrArtist = artistSeg
	}
	langSeg := strings.TrimSpace(strings.ToLower(language))
	if langSeg == "" {
		langSeg = DefaultLanguage
	}
	yearStr := ""
	if year != nil && *year > 0 {
		yearStr = strconv.Itoa(*year)
	}
	cleanDate := strings.TrimSpace(mediaDate)
	dateSeg := cleanDate
	if dateSeg == "" {
		dateSeg = yearStr
	}
	yymmddSeg := ""
	if len(cleanDate) == 10 && cleanDate[4] == '-' && cleanDate[7] == '-' {
		yymmddSeg = cleanDate[2:4] + cleanDate[5:7] + cleanDate[8:10]
	}
	cleanDrive := strings.TrimSpace(strings.ReplaceAll(driveSeg, "\\", "/"))
	wantLeadingSlash := strings.HasPrefix(strings.TrimSpace(tmpl), "/") ||
		(strings.HasPrefix(strings.TrimSpace(tmpl), "{drive}") && strings.HasPrefix(cleanDrive, "/"))
	r := strings.NewReplacer(
		"{drive}", cleanDrive,
		"{media_type}", strings.TrimSpace(mediaTypeSlug),
		"{language}", langSeg,
		"{group}", strings.TrimSpace(groupSeg),
		"{group_or_artist}", strings.TrimSpace(groupOrArtist),
		"{artist}", strings.TrimSpace(artistSeg),
		"{year}", yearStr,
		"{date}", dateSeg,
		"{yymmdd}", yymmddSeg,
	)
	out := CleanPath(r.Replace(tmpl))
	if !wantLeadingSlash {
		out = strings.TrimPrefix(out, "/")
	}
	return out
}
