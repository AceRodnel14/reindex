# Changelog

## 0.6.0 - 2026-12-31

- Replaced the accent hue slider with a paired light/dark hex palette, curated colour swatches, and a custom `#RRGGBB` colour picker in Appearance.
- Added a `Default` appearance mode that follows the domain's `/.well-known/theme.json` setting while keeping per-app `Light`, `Dark`, and `Auto` overrides pinned locally.
- Added the Reindex version footer to the upper-right Menu dropdown.

## 0.5.0 - 2026-12-29

- Storage drives now support a default drive: a single configured drive is used automatically when adding media, and a checkbox column in Settings lets you choose which drive is the default when multiple drives exist.
- Adding media now automatically fills the Date and Year fields when the title or filename contains a `YYMMDD` date (while keeping them fully editable) and pre-fills Content Tags with the selected media type slug, updating it if you switch media types.
- Preserved URL scheme prefixes (such as `s3://`) in normalized and suggested archive paths.

## 0.4.0 - 2026-12-29

- Media entries now support an optional 3-letter language code (such as `eng` or `kor`), defaulting to `int` (international) when omitted or migrated from existing entries and backups.
- The catalog displays each entry's language badge, supports filtering and searching by language, and includes language in CSV and JSON exports.
- Path templates now support a `{language}` token, and the default paths for Variety Show, Series, and Movies include the language segment (for example, `series/kor/2024/` or `series/int/2024/`).

## 0.3.1 - 2026-12-29

- Security update: updated text-processing dependencies and the container runtime base image to resolve known denial-of-service vulnerabilities and refresh root certificates and timezone data.

## 0.3.0 - 2026-12-29

- Artists now support optional photo links (`.jpg`, `.jpeg`, `.png`, `.webp`) and "Other Names" (birth name, stage names, nicknames), and multiple artists can share the same name and other names while staying distinguishable by photo, group, and notes.
- Clicking an artist row opens a compact exit-able Artist Profile popup that loads that artist's photo on demand without fetching images on the artist list; artist pickers in Groups and Media forms show small thumbnails and group context when opened.
- Group cards now start collapsed with soft theme-tinted headers to avoid loading roster images upfront, and collapsing a group unloads its roster.
- Groups now support optional debut and disband dates that members inherit automatically as their default joined and left dates, while still allowing per-member overrides.

## 0.2.0 - 2026-12-21

- Added a custom SVG icon option in Appearance to change the in-page logo, login logo, and browser tab icon, with a one-click reset to default.
- Appearance settings (theme mode, accent colour, and custom icon) are now saved on the server so they stay consistent across browsers and devices.

## 0.1.0 - 2026-12-07
- Merge requests show code-check and container vulnerability reports before changes are merged. (MR !3)
- The dashboard can show report totals and individual findings. (MR !3)
- Initial release of Reindex, a self-hosted archival media catalog web app for tracking storage drives, media categories, and standardized folder/path naming suggestions. (MR !1)
- Includes configurable storage drives and media types, editable path templates, search and filtering, backup and restore, and containerized deployment. (MR !1)
