package fsutil

import (
	"os"
	"path/filepath"
)

// FileOwner is the uid and gid a root process gives a file it writes for
// another user.
type FileOwner struct {
	UID int
	GID int
}

type ownership struct {
	uid     uint32
	gid     uint32
	oneLink bool
	regular bool
}

// replacementOwner keeps only a regular, singly linked file's owner who also
// owns the directory, so they gain nothing they couldn't already do.
func replacementOwner(euid int, file, dir *ownership) (FileOwner, bool) {
	if euid != 0 || file == nil || dir == nil {
		return FileOwner{}, false
	}
	if !file.regular || !file.oneLink || file.uid != dir.uid || file.uid == 0 {
		return FileOwner{}, false
	}
	return FileOwner{UID: int(file.uid), GID: int(file.gid)}, true
}

// SudoWriteWouldLockOut reports whether a write into dir by a process run as
// root through sudo (euid 0 with SUDO_USER set) would leave a root-owned file
// in a directory another user owns, locking that user out of it. existing is
// the nearest directory of dir that exists, and owner its owner.
func SudoWriteWouldLockOut(dir string) (existing string, owner uint32, lockout bool) {
	euid := os.Geteuid()
	if euid != 0 || os.Getenv("SUDO_USER") == "" {
		return "", 0, false
	}
	existing = nearestExistingDir(dir)
	uid, ok := ownerUID(existing)
	return existing, uid, wouldLockOut(euid, uid, ok)
}

func wouldLockOut(euid int, dirUID uint32, dirUIDKnown bool) bool {
	if euid != 0 || !dirUIDKnown {
		return false
	}
	return dirUID != 0
}

// nearestExistingDir returns the closest existing ancestor, so the owner check
// sees the directory a file will be created under before MkdirAll makes it.
func nearestExistingDir(dir string) string {
	for {
		if _, err := os.Stat(dir); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return dir
		}
		dir = parent
	}
}

func ownerUID(path string) (uint32, bool) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, false
	}
	return OwnerUID(info)
}
