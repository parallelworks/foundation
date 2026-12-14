//go:build !windows

package fsutil

import (
	"os"
	"syscall"
)

// TightenFile narrows a regular file at path to perm through its own
// descriptor, so a symlink swapped in is refused, not followed.
func TightenFile(path string, perm os.FileMode) error {
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0) //nolint:gosec // the caller's own file, opened without following a link
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&^perm == 0 {
		return nil
	}
	return f.Chmod(perm)
}
