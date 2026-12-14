package xdg

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A lock held longer than any fixed window must stay held: age-based reaping
// deleted the lock file out from under a live holder, and the next acquirer
// then locked a fresh file while the holder kept writing.
func TestFileLockNotStolenFromLiveHolder(t *testing.T) {
	d := New("app")
	fp := filepath.Join(t.TempDir(), "guarded")

	unlock, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer unlock()

	// The age the old reaper keyed on: far past any reap window.
	old := time.Now().Add(-time.Minute)
	if err := os.Chtimes(fp+".lock", old, old); err != nil {
		t.Fatal(err)
	}

	shortCtx, cancelShort := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancelShort()
	if _, err := d.AcquireFileLockContext(shortCtx, fp); err == nil {
		t.Fatal("a second acquirer stole the lock from a live holder")
	}
}

func TestFileLockReacquirableAfterRelease(t *testing.T) {
	d := New("app")
	fp := filepath.Join(t.TempDir(), "guarded")

	unlock, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("first acquire: %v", err)
	}
	unlock()

	unlock2, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("reacquire after release: %v", err)
	}
	unlock2()
}

// skipIfRoot skips tests that rely on file modes denying access, which root
// (and CI containers running as root) ignores.
func skipIfRoot(t *testing.T) {
	t.Helper()
	if os.Geteuid() == 0 {
		t.Skip("file modes do not deny root")
	}
}

// A wedged lock file, unopenable and untouched, such as one a root process
// left owner-only, must be recovered by an acquirer rather than refusing every
// later acquire on the path forever.
func TestWedgedUnopenableLockRecovered(t *testing.T) {
	skipIfRoot(t)
	d := New("app")
	fp := filepath.Join(t.TempDir(), "guarded")
	if err := os.WriteFile(fp+".lock", nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(fp+".lock", 0o000); err != nil {
		t.Fatal(err)
	}

	old := unopenableLockGrace
	unopenableLockGrace = 50 * time.Millisecond
	t.Cleanup(func() { unopenableLockGrace = old })

	unlock, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("acquire over a wedged lock file: %v", err)
	}
	unlock()
}

// An unopenable lock file with a live flock behind it must not be unlinked on
// sight: stealing it would put two holders on one path. Only the grace window,
// longer than this acquirer's budget, may reclaim it.
func TestUnopenableLockNotStolenFromLiveHolder(t *testing.T) {
	skipIfRoot(t)
	d := New("app")
	fp := filepath.Join(t.TempDir(), "guarded")

	unlock, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer unlock()
	if err := os.Chmod(fp+".lock", 0o000); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(fp + ".lock")
	if err != nil {
		t.Fatal(err)
	}

	shortCtx, cancelShort := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancelShort()
	if _, err := d.AcquireFileLockContext(shortCtx, fp); err == nil {
		t.Fatal("a second acquirer stole an unopenable lock from a live holder")
	}
	after, err := os.Stat(fp + ".lock")
	if err != nil {
		t.Fatal(err)
	}
	if !os.SameFile(before, after) {
		t.Fatal("the live holder's lock file was unlinked and recreated")
	}

	if err := os.Chmod(fp+".lock", 0o666); err != nil {
		t.Fatal(err)
	}
	if held, err := d.ProbeFileLock(fp); err != nil || !held {
		t.Fatalf("the original holder must still hold the lock (held=%v err=%v)", held, err)
	}
}

// A probe is read-only: it must never unlink a lock file it cannot open. A
// probe of a live holder's lock that recovered the file would break that
// holder's mutual exclusion.
func TestProbeDoesNotUnlinkUnopenableLock(t *testing.T) {
	skipIfRoot(t)
	d := New("app")
	fp := filepath.Join(t.TempDir(), "guarded")

	unlock, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer unlock()
	if err := os.Chmod(fp+".lock", 0o000); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(fp + ".lock")
	if err != nil {
		t.Fatal(err)
	}

	if _, err := d.ProbeFileLock(fp); err == nil {
		t.Fatal("probing an unopenable lock should report the error, not guess")
	}
	after, err := os.Stat(fp + ".lock")
	if err != nil {
		t.Fatal(err)
	}
	if !os.SameFile(before, after) {
		t.Fatal("the probe unlinked the lock file")
	}
}

func TestProbeFileLock(t *testing.T) {
	d := New("app")
	fp := filepath.Join(t.TempDir(), "guarded")

	if held, err := d.ProbeFileLock(fp); err != nil || held {
		t.Fatalf("an unheld lock must probe free (held=%v err=%v)", held, err)
	}

	unlock, err := d.AcquireFileLock(fp)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	if held, err := d.ProbeFileLock(fp); err != nil || !held {
		t.Fatalf("a held lock must probe held (held=%v err=%v)", held, err)
	}
	// The probe must not have disturbed the holder.
	if held, err := d.ProbeFileLock(fp); err != nil || !held {
		t.Fatalf("probing must not release the holder's lock (held=%v err=%v)", held, err)
	}

	unlock()
	if held, err := d.ProbeFileLock(fp); err != nil || held {
		t.Fatalf("a released lock must probe free (held=%v err=%v)", held, err)
	}
}
