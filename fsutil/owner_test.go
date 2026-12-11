package fsutil

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReplacementOwner(t *testing.T) {
	const root, user, group = 0, 234, 235
	owned := func(uid uint32) *ownership {
		return &ownership{uid: uid, gid: group, oneLink: true, regular: true}
	}
	userDir := &ownership{uid: user, gid: group}
	cases := []struct {
		name string
		euid int
		file *ownership
		dir  *ownership
		want bool
	}{
		{"root replacing the directory owner's file", root, owned(user), userDir, true},
		{"not root", user, owned(user), userDir, false},
		{"no file to replace", root, nil, userDir, false},
		{"directory unknown", root, owned(user), nil, false},
		{"root-owned file", root, owned(root), &ownership{uid: root}, false},
		{"file owned by someone other than the directory owner", root, owned(user + 1), userDir, false},
		{"symlink", root, &ownership{uid: user, gid: group, oneLink: true}, userDir, false},
		{"hard link", root, &ownership{uid: user, gid: group, regular: true}, userDir, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			owner, ok := replacementOwner(tc.euid, tc.file, tc.dir)
			if ok != tc.want {
				t.Fatalf("ok = %v, want %v", ok, tc.want)
			}
			if want := (FileOwner{UID: user, GID: group}); tc.want && owner != want {
				t.Errorf("owner = %+v, want %+v", owner, want)
			}
		})
	}
}

func TestReplacementOwnerKeepsNothingForTheWritersOwnFile(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("a root process keeps another user's owner")
	}
	dir, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	if err := dir.WriteFile("settings", []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, ok := ReplacementOwner(dir, "settings"); ok {
		t.Error("a process that is not root keeps an owner")
	}
}

func TestWouldLockOut(t *testing.T) {
	const root, user = 0, 501
	cases := []struct {
		name   string
		euid   int
		dirUID uint32
		known  bool
		want   bool
	}{
		{"non-root", user, root, true, false},
		{"root into root-owned dir", root, root, true, false},
		{"root into user-owned dir", root, user, true, true},
		{"root but owner unknown", root, user, false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := wouldLockOut(tc.euid, tc.dirUID, tc.known); got != tc.want {
				t.Errorf("wouldLockOut = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestNearestExistingDir(t *testing.T) {
	base := t.TempDir()
	missing := filepath.Join(base, "does", "not", "exist", "app")
	if got := nearestExistingDir(missing); got != base {
		t.Errorf("nearestExistingDir(%s) = %s, want %s", missing, got, base)
	}

	existing := filepath.Join(base, "app")
	if err := os.MkdirAll(existing, 0o700); err != nil {
		t.Fatal(err)
	}
	if got := nearestExistingDir(existing); got != existing {
		t.Errorf("nearestExistingDir(%s) = %s, want it", existing, got)
	}
}

func TestSudoWriteWouldLockOutAllowsNonSudo(t *testing.T) {
	t.Setenv("SUDO_USER", "")
	if _, _, lockout := SudoWriteWouldLockOut(t.TempDir()); lockout {
		t.Error("a write without sudo would lock someone out")
	}
}
