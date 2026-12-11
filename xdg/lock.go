package xdg

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"time"

	"github.com/gofrs/flock"
)

const (
	lockTimeout       = 5 * time.Second
	lockRetryInterval = 100 * time.Millisecond
)

// unopenableLockGrace is how long a lock file must stay unopenable and
// untouched before an acquirer may unlink it; shortened by tests.
var unopenableLockGrace = lockTimeout - 500*time.Millisecond

// AcquireFileLock takes an exclusive lock on path+".lock", waiting up to five
// seconds, and returns a func that releases it. Liveness is the kernel's: a
// crashed holder's lock is released with it, so a leftover lock file never
// wedges anything and is deliberately kept. Reaping lock files by age stole
// the lock from live holders that merely held it longer than the window, and
// unlinking on release let a waiter on the old file and a new acquirer of a
// new one both hold the lock at once.
//
// A lock file this user cannot open, such as one a root process created
// owner-only, can never be locked here, so once it stays unopenable and
// untouched for most of the wait it is unlinked and the lock taken again.
//
// A lock under the app's state directory is openable by every user, so a
// process run as root through sudo and the user's own contend for one lock;
// every other lock file is owner-only. A symlinked lock file is refused.
func (d *Dirs) AcquireFileLock(path string) (release func(), err error) {
	lock, err := d.lockFor(path)
	if err != nil {
		return nil, err
	}
	deadline := time.Now().Add(lockTimeout)
	var wedge *wedgeProbe
	for {
		locked, err := lock.TryLock()
		switch {
		case err != nil && errors.Is(err, fs.ErrPermission):
			if wedge == nil {
				wedge = &wedgeProbe{path: path + ".lock"}
			}
			if wedge.abandonedFor(unopenableLockGrace) && os.Remove(path+".lock") == nil {
				relocked, relockErr := d.lockFor(path)
				if relockErr != nil {
					return nil, relockErr
				}
				lock = relocked
				continue
			}
		case err != nil || locked:
			return finishFileLock(lock, path, locked, err)
		}
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return finishFileLock(lock, path, false, err)
		}
		time.Sleep(min(lockRetryInterval, remaining))
	}
}

// AcquireFileLockContext is AcquireFileLock giving up when ctx ends.
func (d *Dirs) AcquireFileLockContext(ctx context.Context, path string) (release func(), err error) {
	lock, err := d.lockFor(path)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, lockTimeout)
	defer cancel()

	var wedge *wedgeProbe
	for {
		locked, err := lock.TryLockContext(ctx, lockRetryInterval)
		if err != nil && errors.Is(err, fs.ErrPermission) && ctx.Err() == nil {
			if wedge == nil {
				wedge = &wedgeProbe{path: path + ".lock"}
			}
			if wedge.abandonedFor(unopenableLockGrace) && os.Remove(path+".lock") == nil {
				relocked, relockErr := d.lockFor(path)
				if relockErr != nil {
					return nil, relockErr
				}
				lock = relocked
				continue
			}
			select {
			case <-ctx.Done():
			case <-time.After(lockRetryInterval):
			}
			continue
		}
		return finishFileLock(lock, path, locked, err)
	}
}

// ProbeFileLock reports whether a live process holds the lock on path. The
// probe takes a shared lock, which an exclusive holder blocks but concurrent
// probes do not, so two probes never read each other as a holder; a waiter
// racing the probe only retries, it never fails. A probe never unlinks
// anything: reporting on a lock must not be able to break a live holder's
// mutual exclusion, so an unopenable file is an error here, not an invitation
// to recover it.
func (d *Dirs) ProbeFileLock(path string) (held bool, err error) {
	lock, err := d.lockFor(path)
	if err != nil {
		return false, err
	}
	locked, err := lock.TryRLock()
	if err != nil {
		return false, fmt.Errorf("probe file lock: %w", err)
	}
	if !locked {
		return true, nil
	}
	_ = lock.Unlock()
	return false, nil
}

// wedgeProbe watches a lock file this user cannot open. lockFor creates lock
// files this user can open, so one that will not open was left by another
// user, or by a process that created it owner-only. No syscall can probe a
// foreign flock without opening the file, so the strongest available evidence
// that no holder is behind it is the file staying unopenable and untouched
// (same inode, mtime and size) for the whole grace window; any change resets
// the clock.
type wedgeProbe struct {
	path  string
	info  os.FileInfo
	since time.Time
}

func (p *wedgeProbe) abandonedFor(d time.Duration) bool {
	info, err := os.Stat(p.path)
	if err != nil {
		p.info = nil
		return false
	}
	if p.info == nil || !os.SameFile(p.info, info) || !info.ModTime().Equal(p.info.ModTime()) || info.Size() != p.info.Size() {
		p.info, p.since = info, time.Now()
		return false
	}
	return time.Since(p.since) >= d
}

// lockFor pre-creates the lock file so its mode is controlled, then returns
// its flock. The open never follows a symlink, so a planted link cannot
// redirect the create or the chmod to another file. Best-effort otherwise: an
// unopenable existing file keeps its mode, and flock's own O_CREATE covers a
// lost race.
func (d *Dirs) lockFor(path string) (*flock.Flock, error) {
	lockPath := path + ".lock"
	perm := d.lockFilePerm(path)
	fh, err := openLockFile(lockPath, perm)
	switch {
	case err == nil:
		if info, statErr := fh.Stat(); statErr == nil && info.Mode().Perm() != perm {
			_ = fh.Chmod(perm)
		}
		_ = fh.Close()
	case isSymlinkError(err):
		return nil, fmt.Errorf("refusing to lock through a symlinked lock file %q", lockPath)
	}
	return flock.New(lockPath), nil
}

// lockFilePerm makes a lock world-openable only under the state directory,
// where a root process and the user must share one flock.
func (d *Dirs) lockFilePerm(path string) os.FileMode {
	if base, err := d.stateDir(); err == nil && underDir(base, path) {
		return 0o666
	}
	return 0o600
}

func finishFileLock(lock *flock.Flock, path string, locked bool, err error) (func(), error) {
	if err != nil {
		return nil, fmt.Errorf("failed to acquire file lock: %w", err)
	}
	if !locked {
		return nil, fmt.Errorf("file %q is locked by another process", path)
	}
	return func() { _ = lock.Unlock() }, nil
}
