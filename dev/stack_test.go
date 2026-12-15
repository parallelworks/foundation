package dev

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sys/unix"
)

func freePort(t *testing.T) int {
	t.Helper()
	ln, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port //nolint:forcetypeassert // a tcp listener
}

func TestStack(t *testing.T) {
	if testing.Short() {
		t.Skip("starts Postgres, which downloads its binaries on first run")
	}
	ctx := t.Context()
	logger := slog.New(slog.DiscardHandler)
	cfg := Config{
		Name:     "app",
		Dir:      t.TempDir(),
		Postgres: &Postgres{Port: freePort(t), Parameters: map[string]string{"max_connections": "50"}},
		S3:       &S3{Addr: net.JoinHostPort("127.0.0.1", strconv.Itoa(freePort(t)))},
	}

	start := func() *Stack {
		stack, err := StartStack(ctx, cfg, logger)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = stack.Stop(context.WithoutCancel(ctx)) })
		return stack
	}
	stack := start()

	if err := WaitStack(ctx, cfg, 10*time.Second); err != nil {
		t.Fatal(err)
	}
	urls := []string{cfg.DatabaseURL(), cfg.TestDatabaseURL()}
	for _, url := range urls {
		withStackDatabase(t, url, func(conn *pgx.Conn) {
			var maxConns string
			if err := conn.QueryRow(ctx, "SHOW max_connections").Scan(&maxConns); err != nil {
				t.Fatal(err)
			}
			if maxConns != "50" {
				t.Errorf("max_connections = %s, want the configured 50", maxConns)
			}
			if _, err := conn.Exec(ctx, "CREATE TABLE stack_test (value text); INSERT INTO stack_test VALUES ('kept')"); err != nil {
				t.Fatal(err)
			}
		})
	}

	s3 := "http://" + cfg.S3.Addr
	s3Do(t, http.MethodPut, s3+"/bucket", "")
	s3Do(t, http.MethodPut, s3+"/bucket/key", "kept")

	info := stack.pg.Info()
	if err := stack.Stop(ctx); err != nil {
		t.Fatal(err)
	}

	// Start an unsupervised server like v1 did, then recover the same data.
	pgCtl := filepath.Join(info.BinariesDir, "bin", "pg_ctl")
	ctl := func(ctx context.Context, args ...string) ([]byte, error) {
		return exec.CommandContext(ctx, pgCtl, append([]string{"-D", info.DataDir}, args...)...).CombinedOutput()
	}
	t.Cleanup(func() { _, _ = ctl(context.WithoutCancel(ctx), "stop", "-m", "fast", "-w") })
	if out, err := ctl(ctx, "start", "-w", "-l", filepath.Join(cfg.Dir, "orphan.log"),
		"-o", "-h 127.0.0.1 -k '' -p "+strconv.Itoa(cfg.Postgres.Port)); err != nil {
		t.Fatalf("start unsupervised postgres: %v: %s", err, out)
	}
	stack = start()
	for _, url := range urls {
		withStackDatabase(t, url, func(conn *pgx.Conn) {
			var value string
			if err := conn.QueryRow(ctx, "SELECT value FROM stack_test").Scan(&value); err != nil {
				t.Fatal(err)
			}
			if value != "kept" {
				t.Errorf("row after restart = %q, want %q", value, "kept")
			}
		})
	}
	if got := s3Do(t, http.MethodGet, s3+"/bucket/key", ""); got != "kept" {
		t.Errorf("object after restart = %q, want %q", got, "kept")
	}

	// Reset needs to stop a v2-owned server before removing its cluster.
	done := stack.pg.Done()
	if err := ResetStack(ctx, cfg, logger); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(cfg.Dir); !os.IsNotExist(err) {
		t.Errorf("reset left %s behind: %v", cfg.Dir, err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("reset left postgres running")
	}
	if err := stack.Stop(ctx); err != nil {
		t.Fatal(err)
	}

	start()
	for _, url := range urls {
		withStackDatabase(t, url, func(conn *pgx.Conn) {
			var exists bool
			if err := conn.QueryRow(ctx, "SELECT to_regclass('stack_test') IS NOT NULL").Scan(&exists); err != nil {
				t.Fatal(err)
			}
			if exists {
				t.Error("reset left the table behind")
			}
		})
	}
}

func withStackDatabase(t *testing.T, url string, query func(*pgx.Conn)) {
	t.Helper()
	conn, err := pgx.Connect(t.Context(), url)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(context.WithoutCancel(t.Context()))
	query(conn)
}

func TestResetStackLeavesLockedData(t *testing.T) {
	dir := t.TempDir()
	dataPath := filepath.Join(dir, "postgres", "data")
	if err := os.MkdirAll(dataPath, 0o700); err != nil {
		t.Fatal(err)
	}
	lock, err := os.Create(dataPath + ".embedded-postgres.lock")
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	if err := unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	if err := ResetStack(ctx, Config{Dir: dir}, slog.New(slog.DiscardHandler)); err == nil {
		t.Error("reset succeeded while postgres held the data lock")
	}
	if _, err := os.Stat(dataPath); err != nil {
		t.Errorf("reset removed locked data: %v", err)
	}
}

func s3Do(t *testing.T, method, url, body string) string {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	got, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("%s %s: %s %s", method, url, resp.Status, got)
	}
	return string(got)
}
