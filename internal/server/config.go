package server

import (
	"cmp"
	"fmt"
	"log/slog"
	"strings"
)

// Config comes only from environment variables (documented in .env.example).
type Config struct {
	Port        string
	BaseURL     string
	LogLevel    slog.Level
	DatabaseURL string
	LoginPass   string
	Version     string
}

// LoadConfig reads the config through getenv (os.Getenv, or a map in tests).
func LoadConfig(getenv func(string) string) (Config, error) {
	cfg := Config{
		Port:        cmp.Or(getenv("PORT"), "8080"),
		BaseURL:     strings.TrimSpace(getenv("BASE_URL")),
		DatabaseURL: strings.TrimSpace(getenv("DATABASE_URL")),
		LoginPass:   getenv("LOGIN_PASS"),
	}
	if cfg.BaseURL == "" {
		cfg.BaseURL = "http://localhost:" + cfg.Port
	}
	if err := cfg.LogLevel.UnmarshalText([]byte(cmp.Or(getenv("LOG_LEVEL"), "info"))); err != nil {
		return Config{}, fmt.Errorf("LOG_LEVEL: %w", err)
	}
	return cfg, nil
}

func (c Config) secureCookies() bool {
	return strings.HasPrefix(strings.ToLower(c.BaseURL), "https://")
}
