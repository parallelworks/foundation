//go:build unix

package fsutil

import (
	"io/fs"
	"os"
	"syscall"
)

// OwnerUID is the user that owns the file info describes.
func OwnerUID(info fs.FileInfo) (uint32, bool) {
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, false
	}
	return stat.Uid, true
}

// ReplacementOwner reports the owner a root process must give the file
// replacing name in dir: the one it has today, when that user also owns dir.
func ReplacementOwner(dir *os.Root, name string) (owner FileOwner, ok bool) {
	return replacementOwner(os.Geteuid(), statOwnership(dir.Lstat, name), statOwnership(dir.Stat, "."))
}

func statOwnership(stat func(string) (os.FileInfo, error), path string) *ownership {
	info, err := stat(path)
	if err != nil {
		return nil
	}
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return nil
	}
	return &ownership{uid: st.Uid, gid: st.Gid, oneLink: st.Nlink == 1, regular: info.Mode().IsRegular()}
}
