//go:build !windows

package xdg

import (
	"os"
	"path/filepath"
	"testing"
)

// A lock file that is a symlink must be refused, not followed: otherwise a
// planted link would redirect the open, and the chmod that widens the state
// directory's locks, onto another file such as ~/.ssh/authorized_keys.
func TestSymlinkedLockRefused(t *testing.T) {
	dir := t.TempDir()
	fp := filepath.Join(dir, "guarded")
	target := filepath.Join(dir, "target")
	if err := os.WriteFile(target, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, fp+".lock"); err != nil {
		t.Fatal(err)
	}

	if _, err := New("app").AcquireFileLock(fp); err == nil {
		t.Fatal("locking through a symlinked lock path must be refused")
	}
	info, err := os.Stat(target)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("symlink target mode = %o, want 0600: a refused lock must not chmod it", info.Mode().Perm())
	}
}

// Only a lock under the state directory is world-openable, for one flock
// shared across users; every other lock is owner-only.
func TestLockFilePermissionScoping(t *testing.T) {
	skipIfRoot(t)
	d, _ := clearEnv(t)

	stateLock, err := d.StateFile("daemon")
	if err != nil {
		t.Fatal(err)
	}
	unlock, err := d.AcquireFileLock(stateLock)
	if err != nil {
		t.Fatalf("acquire state lock: %v", err)
	}
	defer unlock()
	assertLockMode(t, stateLock+".lock", 0o666)

	otherLock := filepath.Join(t.TempDir(), "settings")
	unlock2, err := d.AcquireFileLock(otherLock)
	if err != nil {
		t.Fatalf("acquire non-state lock: %v", err)
	}
	defer unlock2()
	assertLockMode(t, otherLock+".lock", 0o600)
}

func assertLockMode(t *testing.T, path string, want os.FileMode) {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != want {
		t.Errorf("lock %s mode = %o, want %o", path, info.Mode().Perm(), want)
	}
}
