package store

import "testing"

func intPtr(v int) *int { return &v }

func TestNormalizeTitle(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"230514 TWICE Concert.mp4", "230514 twice concert"},
		{"  230514   TWICE Concert.MKV  ", "230514 twice concert"},
		{"Hospital Playlist", "hospital playlist"},
		{".mp4", ".mp4"},
	}
	for _, tc := range cases {
		if got := NormalizeTitle(tc.in); got != tc.want {
			t.Errorf("NormalizeTitle(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestParseFlexibleDate(t *testing.T) {
	cases := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{"", "", false},
		{"2021", "2021", false},
		{"230514", "2023-05-14", false},
		{"991231", "1999-12-31", false},
		{"2023-05-14", "2023-05-14", false},
		{"230230", "", true},
		{"1899", "", true},
		{"2023-13-01", "", true},
		{"abc", "", true},
	}
	for _, tc := range cases {
		got, err := ParseFlexibleDate(tc.in)
		if (err != nil) != tc.wantErr {
			t.Errorf("ParseFlexibleDate(%q) err=%v wantErr=%v", tc.in, err, tc.wantErr)
			continue
		}
		if got != tc.want {
			t.Errorf("ParseFlexibleDate(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestDetectDateFromTitle(t *testing.T) {
	cases := []struct {
		title    string
		wantDate string
		wantYear int
		wantOK   bool
	}{
		{"230514 TWICE Ready To Be.mp4", "2023-05-14", 2023, true},
		{"[210801] Running Man E565.mkv", "2021-08-01", 2021, true},
		{"Show_980315_cut.ts", "1998-03-15", 1998, true},
		{"Classic_880514_ep1.mp4", "1988-05-14", 1988, true},
		{"Movie 1080p BluRay.mkv", "", 0, false},
		{"ID 231399 invalid date.mp4", "", 0, false},
		{"Code 1234567 seven digits.mp4", "", 0, false},
	}
	for _, tc := range cases {
		d, y, ok := DetectDateFromTitle(tc.title)
		if ok != tc.wantOK || d != tc.wantDate || y != tc.wantYear {
			t.Errorf("DetectDateFromTitle(%q) = (%q, %d, %v), want (%q, %d, %v)",
				tc.title, d, y, ok, tc.wantDate, tc.wantYear, tc.wantOK)
		}
	}
}

func TestMembershipActiveFor(t *testing.T) {
	cases := []struct {
		name      string
		start     string
		end       string
		mediaDate string
		year      *int
		want      bool
	}{
		{"open-ended matches any date", "", "", "2023-05-14", intPtr(2023), true},
		{"joined after media date", "2021-06-01", "", "2021-05-14", intPtr(2021), false},
		{"joined before media date", "2021-06-01", "", "2021-07-01", intPtr(2021), true},
		{"left before media year", "2018", "2020", "", intPtr(2021), false},
		{"left mid-year overlaps year-only media", "2018", "2020-08-01", "", intPtr(2020), true},
		{"no media date matches active only", "2018", "", "", nil, true},
		{"no media date excludes former member", "2018", "2021", "", nil, false},
	}
	for _, tc := range cases {
		if got := MembershipActiveFor(tc.start, tc.end, tc.mediaDate, tc.year); got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestSuggestPath(t *testing.T) {
	cases := []struct {
		name      string
		tmpl      string
		drive     string
		mtype     string
		language  string
		group     string
		artist    string
		mediaDate string
		year      *int
		want      string
	}{
		{
			name:  "group media with drive and year",
			tmpl:  "{drive}/{media_type}/{group_or_artist}/{year}/",
			drive: "Archive-01", mtype: "performance", group: "TWICE", artist: "Nayeon", year: intPtr(2023),
			want: "Archive-01/performance/TWICE/2023/",
		},
		{
			name:  "solo artist fallback when no group",
			tmpl:  "{drive}/{media_type}/{group_or_artist}/{year}/",
			drive: "Archive-01", mtype: "guesting", group: "", artist: "IU", year: intPtr(2022),
			want: "Archive-01/guesting/IU/2022/",
		},
		{
			name:  "movies with explicit language and no drive",
			tmpl:  "{drive}/{media_type}/{language}/{year}/",
			drive: "", mtype: "movies", language: "eng", group: "", artist: "", year: intPtr(2021),
			want: "movies/eng/2021/",
		},
		{
			name:  "series defaults blank language to int",
			tmpl:  "{drive}/{media_type}/{language}/{year}/",
			drive: "Archive-01", mtype: "series", language: "", year: intPtr(2024),
			want: "Archive-01/series/int/2024/",
		},
		{
			name:  "unix root drive preserved with kor language",
			tmpl:  "{drive}/{media_type}/{language}/{year}/",
			drive: "/mnt/archive1", mtype: "series", language: "KOR", year: intPtr(2020),
			want: "/mnt/archive1/series/kor/2020/",
		},
		{
			name:  "s3 scheme drive prefix preserved",
			tmpl:  "{drive}/{media_type}/{language}/{year}/",
			drive: "s3://example-bucket/", mtype: "series", language: "kor", year: intPtr(2024),
			want: "s3://example-bucket/series/kor/2024/",
		},
		{
			name:  "uncategorized without year",
			tmpl:  "{drive}/{media_type}/{year}/",
			drive: "HDD-2", mtype: "uncategorized", year: nil,
			want: "HDD-2/uncategorized/",
		},
		{
			name:  "folder template with exact date token",
			tmpl:  "{drive}/{media_type}/{date}/",
			drive: "s3://example-bucket/", mtype: "music_programs", mediaDate: "2024-05-14", year: intPtr(2024),
			want: "s3://example-bucket/music_programs/2024-05-14/",
		},
		{
			name:  "date token falls back to year when exact date is empty",
			tmpl:  "{drive}/{media_type}/{date}/",
			drive: "s3://example-bucket/", mtype: "music_programs", mediaDate: "", year: intPtr(2024),
			want: "s3://example-bucket/music_programs/2024/",
		},
		{
			name:  "yymmdd token expands exact date",
			tmpl:  "{drive}/{media_type}/{yymmdd}/",
			drive: "s3://example-bucket/", mtype: "music_programs", mediaDate: "2024-05-14", year: intPtr(2024),
			want: "s3://example-bucket/music_programs/240514/",
		},
	}
	for _, tc := range cases {
		if got := SuggestPath(tc.tmpl, tc.drive, tc.mtype, tc.language, tc.group, tc.artist, tc.mediaDate, tc.year); got != tc.want {
			t.Errorf("%s: got %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestValidatePhotoURL(t *testing.T) {
	cases := []struct {
		name    string
		in      string
		want    string
		wantErr bool
	}{
		{"empty allowed", "", "", false},
		{"whitespace trims to empty", "   ", "", false},
		{"kprofiles jpg", "https://kprofiles.com/wp-content/uploads/2021/11/YUJIN-2.jpg", "https://kprofiles.com/wp-content/uploads/2021/11/YUJIN-2.jpg", false},
		{"asianwiki jpg", "https://asianwiki.com/images/f/fd/Ko_Yoon-Jung-P1.jpg", "https://asianwiki.com/images/f/fd/Ko_Yoon-Jung-P1.jpg", false},
		{"mydramalist jpg", "https://i.mydramalist.com/VXx6Ex_5c.jpg", "https://i.mydramalist.com/VXx6Ex_5c.jpg", false},
		{"png with query", "https://cdn.example.com/artist.PNG?w=200", "https://cdn.example.com/artist.PNG?w=200", false},
		{"webp over http", "http://192.0.2.10:8080/photos/pic.webp", "http://192.0.2.10:8080/photos/pic.webp", false},
		{"jpeg trimmed", "  https://example.com/a.jpeg  ", "https://example.com/a.jpeg", false},
		{"reject javascript scheme", "javascript:alert(1).jpg", "", true},
		{"reject data url", "data:image/png;base64,AAAA.png", "", true},
		{"reject relative path", "/images/yujin.jpg", "", true},
		{"reject svg extension", "https://example.com/a.svg", "", true},
		{"reject html page", "https://example.com/profile.html", "", true},
		{"reject no extension", "https://example.com/image", "", true},
		{"reject embedded space", "https://example.com/my photo.jpg", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ValidatePhotoURL(tc.in)
			if (err != nil) != tc.wantErr {
				t.Fatalf("ValidatePhotoURL(%q) err=%v wantErr=%v", tc.in, err, tc.wantErr)
			}
			if got != tc.want {
				t.Fatalf("ValidatePhotoURL(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestNormalizeLanguage(t *testing.T) {
	cases := []struct {
		name    string
		in      string
		want    string
		wantErr bool
	}{
		{"empty defaults to int", "", "int", false},
		{"whitespace defaults to int", "   ", "int", false},
		{"lowercase eng", "eng", "eng", false},
		{"uppercase KOR normalized", "  KOR ", "kor", false},
		{"explicit int", "int", "int", false},
		{"reject two letters", "en", "", true},
		{"reject four letters", "engl", "", true},
		{"reject digits", "123", "", true},
		{"reject mixed digits", "en1", "", true},
		{"reject hyphen", "en-", "", true},
		{"reject non-ascii", "한국어", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeLanguage(tc.in)
			if (err != nil) != tc.wantErr {
				t.Fatalf("NormalizeLanguage(%q) err=%v wantErr=%v", tc.in, err, tc.wantErr)
			}
			if got != tc.want {
				t.Fatalf("NormalizeLanguage(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestMediaInputValidateLanguage(t *testing.T) {
	in := MediaInput{Title: "Clip.mp4", MediaTypeID: 1}
	if err := in.Validate(); err != nil {
		t.Fatalf("blank language should succeed, got %v", err)
	}
	if in.Language != "int" {
		t.Fatalf("blank language = %q, want int", in.Language)
	}

	in2 := MediaInput{Title: "Clip.mp4", MediaTypeID: 1, Language: "KOR"}
	if err := in2.Validate(); err != nil {
		t.Fatalf("KOR language should succeed, got %v", err)
	}
	if in2.Language != "kor" {
		t.Fatalf("KOR language = %q, want kor", in2.Language)
	}

	in3 := MediaInput{Title: "Clip.mp4", MediaTypeID: 1, Language: "korean"}
	if err := in3.Validate(); err == nil {
		t.Fatal("expected error for invalid language 'korean'")
	}
}

func TestNormalizeOptionalLanguage(t *testing.T) {
	cases := []struct {
		name    string
		in      string
		want    string
		wantErr bool
	}{
		{"empty stays empty", "", "", false},
		{"whitespace stays empty", "   ", "", false},
		{"uppercase KOR normalized", "  KOR ", "kor", false},
		{"explicit int allowed", "int", "int", false},
		{"reject two letters", "ko", "", true},
		{"reject digits", "123", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeOptionalLanguage(tc.in)
			if (err != nil) != tc.wantErr {
				t.Fatalf("NormalizeOptionalLanguage(%q) err=%v wantErr=%v", tc.in, err, tc.wantErr)
			}
			if got != tc.want {
				t.Fatalf("NormalizeOptionalLanguage(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestGroupAndArtistInputValidateLanguage(t *testing.T) {
	g1 := GroupInput{Name: "ITZY"}
	if err := g1.Validate(); err != nil || g1.Language != "" {
		t.Fatalf("blank group language: err=%v lang=%q", err, g1.Language)
	}
	g2 := GroupInput{Name: "ITZY", Language: "KOR"}
	if err := g2.Validate(); err != nil || g2.Language != "kor" {
		t.Fatalf("KOR group language: err=%v lang=%q", err, g2.Language)
	}
	g3 := GroupInput{Name: "ITZY", Language: "kr"}
	if err := g3.Validate(); err == nil {
		t.Fatal("expected error for invalid group language 'kr'")
	}

	a1 := ArtistInput{Name: "Lia"}
	if err := a1.Validate(); err != nil || a1.Language != "" {
		t.Fatalf("blank artist language: err=%v lang=%q", err, a1.Language)
	}
	a2 := ArtistInput{Name: "Lia", Language: "ENG"}
	if err := a2.Validate(); err != nil || a2.Language != "eng" {
		t.Fatalf("ENG artist language: err=%v lang=%q", err, a2.Language)
	}
	a3 := ArtistInput{Name: "Lia", Language: "english"}
	if err := a3.Validate(); err == nil {
		t.Fatal("expected error for invalid artist language 'english'")
	}
}
