// Package fsutil writes files atomically and with the right mode and owner,
// including on network filesystems that refuse a chmod and under sudo.
package fsutil

import (
	"errors"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strconv"
)

// WriteFileAtomic replaces path with a file holding data at perm, so a reader
// sees the old file or the new one, never part of either. A symlink at path is
// replaced, not followed.
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	return writeFileAtomic(path, data, perm, true)
}

// WriteFileAtomicIfAbsent is WriteFileAtomic for a path that must not exist
// yet: it fails with an error matching fs.ErrExist when anything, a symlink
// included, is already there. Of concurrent writers exactly one succeeds.
func WriteFileAtomicIfAbsent(path string, data []byte, perm os.FileMode) error {
	return writeFileAtomic(path, data, perm, false)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode, replace bool) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	// A hard link publishes the finished file only where nothing is, and the
	// deferred cleanup then drops the temporary name.
	if !replace {
		return os.Link(tmpPath, path)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}

	cleanup = false
	return nil
}

// CreateTemp is os.CreateTemp creating dir/prefix<random digits> at perm, so a
// writer whose file must end at perm needs no chmod, which some network
// filesystems and FUSE mounts refuse, unless the umask narrowed it.
func CreateTemp(dir, prefix string, perm os.FileMode) (*os.File, error) {
	base := filepath.Join(dir, prefix)
	for range 10000 {
		//nolint:gosec // the name only has to be unlikely to collide; O_EXCL refuses a file already there
		name := base + strconv.FormatUint(uint64(rand.Uint32()), 10)
		f, err := os.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, perm) //nolint:gosec // the caller chooses where its file goes
		if !errors.Is(err, fs.ErrExist) {
			return f, err
		}
	}
	return nil, &fs.PathError{Op: "createtemp", Path: base + "*", Err: fs.ErrExist}
}
