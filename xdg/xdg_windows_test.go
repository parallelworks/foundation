//go:build windows

package xdg

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

// Windows reports every directory as 0777, so a refused chmod there is
// returned, never taken for a mode the filesystem keeps.
func TestEnsureDirOnceReturnsARefusedChmodOnWindows(t *testing.T) {
	d, _ := clearEnv(t)
	base, err := d.stateDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(base, "sessions", "s", "checkpoints", "blobs")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	refused := &fs.PathError{Op: "chmod", Path: dir, Err: syscall.ERROR_ACCESS_DENIED}
	countChmods(t, false, refused)
	if err := d.EnsureDirOnce(dir); !errors.Is(err, syscall.ERROR_ACCESS_DENIED) {
		t.Errorf("EnsureDirOnce over a Windows tree it cannot chmod = %v, want %v", err, refused)
	}
}

// A chmod Windows accepts is taken as applied, though the directory still
// reads as 0777.
func TestEnsureDirOnceUsesAnAcceptedChmodOnWindows(t *testing.T) {
	d, _ := clearEnv(t)
	base, err := d.stateDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(base, "sessions", "s", "checkpoints", "blobs")
	if err := d.EnsureDirOnce(dir); err != nil {
		t.Fatal(err)
	}
	chmodded := countChmods(t, true, nil)
	if err := d.EnsureDirOnce(dir); err != nil {
		t.Fatal(err)
	}
	if len(*chmodded) != 0 {
		t.Errorf("a second EnsureDirOnce over an unchanged Windows tree chmodded %v", *chmodded)
	}
}
