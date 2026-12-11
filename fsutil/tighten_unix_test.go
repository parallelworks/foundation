//go:build !windows

package fsutil

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTightenFileNarrowsALooseFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "blob")
	if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}

	if err := TightenFile(path, 0o600); err != nil {
		t.Fatal(err)
	}

	if got := perm(t, path); got != 0o600 {
		t.Errorf("mode = %o, want 600", got)
	}
}

// A symlink swapped in where the file was is refused, so its target keeps its mode.
func TestTightenFileDoesNotFollowASymlink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	if err := os.WriteFile(target, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(target, 0o644); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "blob")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}

	if err := TightenFile(link, 0o600); err == nil {
		t.Error("tightening through a symlink succeeded")
	}

	if got := perm(t, target); got != 0o644 {
		t.Errorf("target mode = %o, want 644", got)
	}
}
