package xdg

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestMigrateLegacyOnly(t *testing.T) {
	dir := t.TempDir()
	legacy := filepath.Join(dir, "old", "f")
	newPath := filepath.Join(dir, "new", "f")
	if err := os.MkdirAll(filepath.Dir(legacy), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(legacy, []byte("data"), 0o600); err != nil {
		t.Fatal(err)
	}

	moved, err := New("app").Migrate(legacy, newPath)
	if err != nil || !moved {
		t.Fatalf("expected move, got moved=%v err=%v", moved, err)
	}
	if _, err := os.Stat(legacy); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("legacy should be gone")
	}
	data, err := os.ReadFile(newPath)
	if err != nil || string(data) != "data" {
		t.Fatalf("new content wrong: %q err=%v", data, err)
	}
}

func TestMigrateNewWins(t *testing.T) {
	dir := t.TempDir()
	legacy := filepath.Join(dir, "old")
	newPath := filepath.Join(dir, "new")
	if err := os.WriteFile(legacy, []byte("legacy"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newPath, []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}

	moved, err := New("app").Migrate(legacy, newPath)
	if err != nil || moved {
		t.Fatalf("expected no move, got moved=%v err=%v", moved, err)
	}
	if data, _ := os.ReadFile(newPath); string(data) != "new" {
		t.Fatalf("new must be untouched, got %q", data)
	}
	if _, err := os.Stat(legacy); err != nil {
		t.Fatal("legacy should be left in place")
	}
}

func TestMigrateNeither(t *testing.T) {
	dir := t.TempDir()
	moved, err := New("app").Migrate(filepath.Join(dir, "old"), filepath.Join(dir, "new"))
	if err != nil || moved {
		t.Fatalf("expected no-op, got moved=%v err=%v", moved, err)
	}
}

func TestMigrateSamePath(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "f")
	if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	moved, err := New("app").Migrate(p, p)
	if err != nil || moved {
		t.Fatalf("same path should no-op, got moved=%v err=%v", moved, err)
	}
}

func TestMigrateDir(t *testing.T) {
	dir := t.TempDir()
	legacy := filepath.Join(dir, "old")
	newPath := filepath.Join(dir, "new")
	if err := os.MkdirAll(filepath.Join(legacy, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "sub", "a"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}

	moved, err := New("app").MigrateDirContext(t.Context(), legacy, newPath)
	if err != nil || !moved {
		t.Fatalf("expected move, got moved=%v err=%v", moved, err)
	}
	if data, err := os.ReadFile(filepath.Join(newPath, "sub", "a")); err != nil || string(data) != "a" {
		t.Fatalf("tree not migrated: %q err=%v", data, err)
	}
	if _, err := os.Stat(legacy); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("legacy tree should be gone")
	}
}

func TestCopyFilePreservesMode(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src")
	dst := filepath.Join(dir, "dst")
	if err := os.WriteFile(src, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := copyFile(src, dst); err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(dst)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("mode not preserved: got %o want 600", fi.Mode().Perm())
	}
	if data, _ := os.ReadFile(dst); string(data) != "secret" {
		t.Fatalf("content mismatch: %q", data)
	}
}

func TestCopyTreePreservesSymlinks(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src")
	dst := filepath.Join(dir, "dst")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "real"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	// A relative symlink, like the lib/binary links in a software bundle.
	if err := os.Symlink("real", filepath.Join(src, "link")); err != nil {
		t.Fatal(err)
	}

	if err := copyTree(src, dst); err != nil {
		t.Fatal(err)
	}

	fi, err := os.Lstat(filepath.Join(dst, "link"))
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode()&os.ModeSymlink == 0 {
		t.Fatal("symlink was dereferenced into a regular file")
	}
	target, err := os.Readlink(filepath.Join(dst, "link"))
	if err != nil || target != "real" {
		t.Fatalf("symlink target not preserved: %q err=%v", target, err)
	}
}

func TestMigrateOnceMemoized(t *testing.T) {
	d := New("app")
	dir := t.TempDir()
	legacy := filepath.Join(dir, "old")
	newPath := filepath.Join(dir, "new")
	if err := os.WriteFile(legacy, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}

	moved, err := d.MigrateOnce(legacy, newPath)
	if err != nil || !moved {
		t.Fatalf("first call should move, got moved=%v err=%v", moved, err)
	}

	// Recreate legacy and remove new; a memoized call must not move again.
	if err := os.WriteFile(legacy, []byte("y"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(newPath); err != nil {
		t.Fatal(err)
	}
	moved, err = d.MigrateOnceContext(t.Context(), legacy, newPath)
	if err != nil || moved {
		t.Fatalf("second call should be memoized no-op, got moved=%v err=%v", moved, err)
	}
	if _, err := os.Stat(newPath); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("memoized call should not have moved")
	}
}
