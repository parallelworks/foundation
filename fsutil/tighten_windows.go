//go:build windows

package fsutil

import "os"

// TightenFile does nothing on Windows, whose mode bits narrow no one's access;
// the ACL decides that.
func TightenFile(string, os.FileMode) error { return nil }
