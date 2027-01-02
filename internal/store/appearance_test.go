package store

import (
	"encoding/base64"
	"strings"
	"testing"
)

func strPtr(s string) *string { return &s }

func svgDataURL(svg string) *string {
	s := svgDataURLPrefix + base64.StdEncoding.EncodeToString([]byte(svg))
	return &s
}

func TestDefaultAppearance(t *testing.T) {
	got := DefaultAppearance()
	if got.Mode != "default" || got.Color != nil || got.Icon != nil {
		t.Fatalf("DefaultAppearance() = %+v, want {Mode:default Color:nil Icon:nil}", got)
	}
}

func TestAppearanceValidate(t *testing.T) {
	validSVG := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#c00"/></svg>`
	validWithXMLDeclAndRef := `<?xml version="1.0" encoding="UTF-8"?><!-- comment --><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><linearGradient id="g"/><path id="p" d="M0 0h10v10H0z"/></defs><use href="#p"/><use xlink:href=" #p "/></svg>`
	validUndeclaredXlink := `<svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="#icon"/></svg>`

	// Build exact 32 KiB SVG and 32 KiB + 1 byte SVG.
	prefix := `<svg xmlns="http://www.w3.org/2000/svg"><!--`
	suffix := `--></svg>`
	exact32K := prefix + strings.Repeat("a", maxIconSVGBytes-len(prefix)-len(suffix)) + suffix
	over32K := prefix + strings.Repeat("a", maxIconSVGBytes-len(prefix)-len(suffix)+1) + suffix

	invalidUTF8 := svgDataURLPrefix + base64.StdEncoding.EncodeToString([]byte{0xff, 0xfe, '<', 's', 'v', 'g', '/', '>'})

	cases := []struct {
		name     string
		in       Appearance
		wantErr  bool
		wantNilI bool
	}{
		{
			name:     "valid default mode",
			in:       Appearance{Mode: "default"},
			wantNilI: true,
		},
		{
			name:     "valid dark with hex color",
			in:       Appearance{Mode: "dark", Color: strPtr("#2563EB")},
			wantNilI: true,
		},
		{
			name:     "valid auto with hex color",
			in:       Appearance{Mode: "auto", Color: strPtr("#059669")},
			wantNilI: true,
		},
		{
			name:     "empty icon string normalizes to nil",
			in:       Appearance{Mode: "light", Icon: strPtr("")},
			wantNilI: true,
		},
		{
			name: "valid simple SVG icon",
			in:   Appearance{Mode: "dark", Color: strPtr("#7c3aed"), Icon: svgDataURL(validSVG)},
		},
		{
			name: "valid SVG with xml decl comment and fragment refs",
			in:   Appearance{Mode: "light", Icon: svgDataURL(validWithXMLDeclAndRef)},
		},
		{
			name: "valid SVG with undeclared xlink fragment ref",
			in:   Appearance{Mode: "light", Icon: svgDataURL(validUndeclaredXlink)},
		},
		{
			name: "valid SVG at exact 32 KiB limit",
			in:   Appearance{Mode: "light", Icon: svgDataURL(exact32K)},
		},
		{
			name:    "invalid mode empty",
			in:      Appearance{Mode: ""},
			wantErr: true,
		},
		{
			name:    "invalid mode unknown",
			in:      Appearance{Mode: "system"},
			wantErr: true,
		},
		{
			name:    "invalid mode uppercase",
			in:      Appearance{Mode: "DARK"},
			wantErr: true,
		},
		{
			name:    "color short hex rejected",
			in:      Appearance{Mode: "light", Color: strPtr("#123")},
			wantErr: true,
		},
		{
			name:    "color missing hash rejected",
			in:      Appearance{Mode: "light", Color: strPtr("2563eb")},
			wantErr: true,
		},
		{
			name:    "icon wrong prefix png",
			in:      Appearance{Mode: "light", Icon: strPtr("data:image/png;base64,iVBORw0KGgo=")},
			wantErr: true,
		},
		{
			name:    "icon raw svg without data url prefix",
			in:      Appearance{Mode: "light", Icon: strPtr(validSVG)},
			wantErr: true,
		},
		{
			name:    "icon invalid base64",
			in:      Appearance{Mode: "light", Icon: strPtr(svgDataURLPrefix + "!!!not-base64!!!")},
			wantErr: true,
		},
		{
			name:    "icon base64 with newline rejected",
			in:      Appearance{Mode: "light", Icon: strPtr(svgDataURLPrefix + base64.StdEncoding.EncodeToString([]byte(validSVG)) + "\n")},
			wantErr: true,
		},
		{
			name:    "icon empty base64 payload",
			in:      Appearance{Mode: "light", Icon: strPtr(svgDataURLPrefix)},
			wantErr: true,
		},
		{
			name:    "icon oversized over 32 KiB",
			in:      Appearance{Mode: "light", Icon: svgDataURL(over32K)},
			wantErr: true,
		},
		{
			name:    "icon invalid utf8",
			in:      Appearance{Mode: "light", Icon: strPtr(invalidUTF8)},
			wantErr: true,
		},
		{
			name:    "icon malformed xml",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><rect></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon non-svg root element",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<html><body>hi</body></html>`)},
			wantErr: true,
		},
		{
			name:    "icon comment only no root",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<!-- nothing -->`)},
			wantErr: true,
		},
		{
			name:    "icon multiple root elements",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg/><svg/>`)},
			wantErr: true,
		},
		{
			name:    "icon text outside root",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`junk<svg/>`)},
			wantErr: true,
		},
		{
			name:    "icon doctype directive rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg/>`)},
			wantErr: true,
		},
		{
			name:    "icon entity directive rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<!DOCTYPE svg [<!ENTITY xxe "evil">]><svg>&xxe;</svg>`)},
			wantErr: true,
		},
		{
			name:    "icon xml-stylesheet procinst rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg/>`)},
			wantErr: true,
		},
		{
			name:    "icon script element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><script>alert(1)</script></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon uppercase SCRIPT element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><SCRIPT>alert(1)</SCRIPT></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon foreignObject element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><foreignObject><div>hi</div></foreignObject></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon iframe element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><iframe src="https://example.com"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon object element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><object data="x"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon embed element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><embed src="x"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon applet element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><applet/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon base element rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><base href="https://example.com"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon onload on svg rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg onload="alert(1)"/>`)},
			wantErr: true,
		},
		{
			name:    "icon ONCLICK on child rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><rect ONCLICK="alert(1)"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon javascript href rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><a href="javascript:alert(1)"><rect/></a></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon external https xlink:href rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="https://evil.example/x.png"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon data uri href rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><image href="data:image/png;base64,AAAA"/></svg>`)},
			wantErr: true,
		},
		{
			name:    "icon empty href rejected",
			in:      Appearance{Mode: "light", Icon: svgDataURL(`<svg><use href=""/></svg>`)},
			wantErr: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := tc.in.Validate()
			if (err != nil) != tc.wantErr {
				t.Fatalf("Validate() err = %v, wantErr = %v", err, tc.wantErr)
			}
			if tc.wantErr {
				return
			}
			if got.Mode != tc.in.Mode {
				t.Errorf("Mode = %q, want %q", got.Mode, tc.in.Mode)
			}
			if tc.wantNilI && got.Icon != nil {
				t.Errorf("Icon = %q, want nil", *got.Icon)
			}
			if !tc.wantNilI && (got.Icon == nil || *got.Icon != *tc.in.Icon) {
				t.Errorf("Icon mismatch")
			}
		})
	}

	t.Run("ValidateAppearance returns independent pointer copies", func(t *testing.T) {
		c := "#2563EB"
		ic := *svgDataURL(validSVG)
		in := Appearance{Mode: "dark", Color: &c, Icon: &ic}
		got, err := ValidateAppearance(in)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		c = "#000000"
		ic = "mutated"
		if got.Color == nil || *got.Color != "#2563eb" {
			t.Fatalf("Color aliased or not normalized: got %v", got.Color)
		}
		if got.Icon == nil || *got.Icon == "mutated" {
			t.Fatalf("Icon aliased caller pointer")
		}
	})
}
