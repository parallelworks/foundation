//go:build windows

package xdg

import "os"

// modesShowAccess is false: Windows reports every directory as 0777, and its
// ACL is what decides who can reach it.
const modesShowAccess = false

// grantsOthersNoMore reports false, so a refused chmod is never taken for a
// mode the filesystem keeps.
func grantsOthersNoMore(os.FileInfo) bool { return false }

// openLockFile opens (creating if absent) the lock file. Windows has no
// O_NOFOLLOW, and creating a symlink there needs a privilege the lock's own
// user does not hold.
func openLockFile(path string, perm os.FileMode) (*os.File, error) {
	return os.OpenFile(path, os.O_CREATE|os.O_RDONLY, perm) //nolint:gosec // the caller's own lock file
}

func isSymlinkError(error) bool { return false }
