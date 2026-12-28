package store

import (
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"unicode/utf8"
)

const (
	svgDataURLPrefix = "data:image/svg+xml;base64,"
	maxIconSVGBytes  = 32 << 10
)

var disallowedSVGElements = map[string]struct{}{
	"script":        {},
	"foreignobject": {},
	"iframe":        {},
	"object":        {},
	"embed":         {},
	"applet":        {},
	"base":          {},
}

// Appearance holds the app-wide theme mode, accent hue, and optional custom SVG icon.
type Appearance struct {
	Mode string  `json:"mode"`
	Hue  *int    `json:"hue"`
	Icon *string `json:"icon"`
}

// DefaultAppearance returns Reindex's default theme settings.
func DefaultAppearance() Appearance {
	return Appearance{Mode: "light", Hue: nil, Icon: nil}
}

// ValidateAppearance checks and normalizes an Appearance value.
func ValidateAppearance(in Appearance) (Appearance, error) {
	return in.Validate()
}

// Validate checks and normalizes Mode, Hue, and optional SVG Icon.
func (a Appearance) Validate() (Appearance, error) {
	switch a.Mode {
	case "auto", "light", "dark":
	default:
		return Appearance{}, errors.New("mode must be auto, light, or dark")
	}

	out := Appearance{Mode: a.Mode}
	if a.Hue != nil {
		if *a.Hue < 0 || *a.Hue > 359 {
			return Appearance{}, errors.New("hue must be between 0 and 359")
		}
		h := *a.Hue
		out.Hue = &h
	}

	if a.Icon != nil && *a.Icon != "" {
		if err := validateSVGIconDataURL(*a.Icon); err != nil {
			return Appearance{}, err
		}
		icon := *a.Icon
		out.Icon = &icon
	}

	return out, nil
}

func validateSVGIconDataURL(dataURL string) error {
	if !strings.HasPrefix(dataURL, svgDataURLPrefix) {
		return errors.New("icon must be a base64-encoded SVG data URL")
	}
	payload := strings.TrimPrefix(dataURL, svgDataURLPrefix)
	if payload == "" || strings.ContainsAny(payload, "\r\n") {
		return errors.New("icon contains invalid base64 data")
	}
	if base64.StdEncoding.DecodedLen(len(payload)) > maxIconSVGBytes+3 {
		return errors.New("icon SVG exceeds 32 KiB limit")
	}
	raw, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		return errors.New("icon contains invalid base64 data")
	}
	if len(raw) == 0 || len(raw) > maxIconSVGBytes {
		return errors.New("icon SVG must be between 1 byte and 32 KiB")
	}
	if !utf8.Valid(raw) {
		return errors.New("icon SVG must be valid UTF-8")
	}

	dec := xml.NewDecoder(bytes.NewReader(raw))
	seenRoot := false
	depth := 0
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return errors.New("icon must be valid SVG XML")
		}
		switch t := tok.(type) {
		case xml.Directive:
			return errors.New("icon SVG cannot contain XML directives")
		case xml.ProcInst:
			if !strings.EqualFold(t.Target, "xml") {
				return errors.New("icon SVG contains disallowed processing instruction")
			}
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(t)) > 0 {
				return errors.New("icon SVG contains unexpected content outside root element")
			}
		case xml.StartElement:
			if !seenRoot {
				if !strings.EqualFold(t.Name.Local, "svg") {
					return errors.New("icon root element must be <svg>")
				}
				seenRoot = true
			} else if depth == 0 {
				return errors.New("icon SVG must have a single root element")
			}
			depth++
			localElem := strings.ToLower(t.Name.Local)
			if _, bad := disallowedSVGElements[localElem]; bad {
				return errors.New("icon SVG contains disallowed element: " + localElem)
			}
			for _, attr := range t.Attr {
				localAttr := strings.ToLower(attr.Name.Local)
				if strings.HasPrefix(localAttr, "on") {
					return errors.New("icon SVG cannot contain event handler attributes")
				}
				if localAttr == "href" {
					if !strings.HasPrefix(strings.TrimSpace(attr.Value), "#") {
						return errors.New("icon SVG href attributes must be internal #fragment references")
					}
				}
			}
		case xml.EndElement:
			depth--
		}
	}
	if !seenRoot {
		return errors.New("icon SVG must contain an <svg> root element")
	}
	return nil
}
