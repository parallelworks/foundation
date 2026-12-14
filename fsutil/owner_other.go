//go:build !unix

package fsutil

import (
	"io/fs"
	"os"
)

// OwnerUID is the user that owns the file info describes; there is no such
// user off Unix.
func OwnerUID(fs.FileInfo) (uint32, bool) { return 0, false }

// ReplacementOwner reports no owner off Unix, where a file takes its ACL from
// the directory.
func ReplacementOwner(*os.Root, string) (FileOwner, bool) {
	return FileOwner{}, false
}
