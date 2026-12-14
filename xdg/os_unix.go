//go:build !windows

package xdg

import (
	"errors"
	"os"
	"syscall"
)

const modesShowAccess = true

func grantsOthersNoMore(info os.FileInfo) bool {
	return info.Mode().Perm()&0o077&^dirPerm == 0
}

// openLockFile opens (creating if absent) the lock file without following a
// symlink at the final path component, so a link planted where a lock will be
// created cannot redirect the open, or the chmod that follows, to another
// file.
func openLockFile(path string, perm os.FileMode) (*os.File, error) {
	return os.OpenFile(path, os.O_CREATE|os.O_RDONLY|syscall.O_NOFOLLOW, perm) //nolint:gosec // the caller's own lock file
}

func isSymlinkError(err error) bool {
	return errors.Is(err, syscall.ELOOP)
}
