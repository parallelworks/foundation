package xdg

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"
)

// clearEnv points HOME at a temp dir and clears XDG overrides so resolution is
// deterministic regardless of the host environment.
func clearEnv(t *testing.T) (*Dirs, string) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	for _, v := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"} {
		t.Setenv(v, "")
	}
	return New("app"), home
}

// skipWithoutModeBits skips a test of group write bits, which Windows reports
// as set on every directory while its ACL decides who can write.
func skipWithoutModeBits(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("Windows reports every directory as 0777")
	}
}

func dirOf(t *testing.T, fn func(...string) (string, error)) string {
	t.Helper()
	p, err := fn("f")
	if err != nil {
		t.Fatal(err)
	}
	return filepath.Dir(p)
}

func TestNewRefusesAnAppNameThatIsNotOneDirectory(t *testing.T) {
	for _, app := range []string{"", ".", "..", "a/b", `a\b`} {
		t.Run(app, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Errorf("New(%q) did not panic", app)
				}
			}()
			New(app)
		})
	}
}

func TestXDGDefaults(t *testing.T) {
	d, home := clearEnv(t)
	cases := []struct {
		name string
		got  string
		want string
	}{
		{"config", dirOf(t, d.ConfigFile), filepath.Join(home, ".config", "app")},
		{"cache", dirOf(t, d.CacheFile), filepath.Join(home, ".cache", "app")},
		{"state", dirOf(t, d.StateFile), filepath.Join(home, ".local", "state", "app")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.got != tc.want {
				t.Fatalf("got %q want %q", tc.got, tc.want)
			}
			if fi, err := os.Stat(tc.got); err != nil || !fi.IsDir() {
				t.Fatalf("dir not created: %v", err)
			}
		})
	}

	state, err := d.StateDir()
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(home, ".local", "state", "app"); state != want {
		t.Fatalf("StateDir got %q want %q", state, want)
	}
}

// Paths resolve under ~/.config, never macOS's ~/Library, so a laptop and a
// Linux server match.
func TestUniformAcrossGOOS(t *testing.T) {
	d, _ := clearEnv(t)
	dir := dirOf(t, d.ConfigFile)
	if !strings.Contains(dir, filepath.Join(".config", "app")) {
		t.Fatalf("config dir %q is not XDG-style", dir)
	}
	if strings.Contains(dir, "Library") {
		t.Fatalf("config dir %q leaked a macOS-native location", dir)
	}
}

func TestXDGOverrideAbsolute(t *testing.T) {
	d, _ := clearEnv(t)
	custom := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", custom)
	if got := dirOf(t, d.ConfigFile); got != filepath.Join(custom, "app") {
		t.Fatalf("got %q want %q", got, filepath.Join(custom, "app"))
	}
	if base, err := ConfigBase(); err != nil || base != custom {
		t.Fatalf("ConfigBase = %q, %v; want %q", base, err, custom)
	}
}

func TestXDGOverrideRelativeIgnored(t *testing.T) {
	d, home := clearEnv(t)
	t.Setenv("XDG_CONFIG_HOME", "relative/path")
	if got := dirOf(t, d.ConfigFile); got != filepath.Join(home, ".config", "app") {
		t.Fatalf("relative XDG_CONFIG_HOME should be ignored: got %q", got)
	}
}

// clearEnvStateElsewhere is clearEnv with XDG_STATE_HOME outside the home
// directory, and returns it.
func clearEnvStateElsewhere(t *testing.T) (d *Dirs, home, stateHome string) {
	t.Helper()
	d, home = clearEnv(t)
	stateHome = t.TempDir()
	t.Setenv("XDG_STATE_HOME", stateHome)
	return d, home, stateHome
}

func TestHomeStateIgnoresXDGStateHome(t *testing.T) {
	d, home, stateHome := clearEnvStateElsewhere(t)
	want := filepath.Join(home, ".local", "state", "app")

	if got := dirOf(t, d.HomeStateFile); got != want {
		t.Fatalf("HomeStateFile in %q, want %q", got, want)
	}
	if fi, err := os.Stat(want); err != nil || fi.Mode().Perm() != 0o700 {
		t.Fatalf("HomeStateFile left %v, %v; want an owner-only dir", fi, err)
	}
	if got, err := d.HomeStatePath("g"); err != nil || got != filepath.Join(want, "g") {
		t.Fatalf("HomeStatePath = %q, %v; want %q", got, err, filepath.Join(want, "g"))
	}
	if entries, _ := os.ReadDir(stateHome); len(entries) != 0 {
		t.Fatalf("XDG_STATE_HOME got %s", entries[0].Name())
	}
}

// A reader that predates HomeStateFile looks in StateFile's directory, so it
// finds what HomeStateFile writes while XDG_STATE_HOME is unset.
func TestHomeStateIsTheDefaultStateDir(t *testing.T) {
	d, home := clearEnv(t)
	want := filepath.Join(home, filepath.FromSlash(HomeStateBase), "app")
	if got := dirOf(t, d.StateFile); got != want {
		t.Fatalf("StateFile in %q, want %q", got, want)
	}
}

func TestHomeStatePathIsEnsuredLater(t *testing.T) {
	d, home, _ := clearEnvStateElsewhere(t)
	p, err := d.HomeStatePath("sub", "f")
	if err != nil {
		t.Fatal(err)
	}
	if entries, _ := os.ReadDir(home); len(entries) != 0 {
		t.Fatalf("HomeStatePath created %s", entries[0].Name())
	}
	if err := d.EnsureParent(p); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{filepath.Dir(p), filepath.Join(home, ".local", "state", "app")} {
		if fi, err := os.Stat(dir); err != nil || fi.Mode().Perm() != 0o700 {
			t.Errorf("EnsureParent left %s %v, %v; want an owner-only dir", dir, fi, err)
		}
	}
	if err := d.EnsureDirOnce(filepath.Dir(p)); err != nil {
		t.Error(err)
	}
}

// A part that climbs out of the home state directory is refused before
// anything is created.
func TestHomeStateRefusesAnEscapingPart(t *testing.T) {
	d, home, _ := clearEnvStateElsewhere(t)
	if p, err := d.HomeStateFile("..", "other", "f"); err == nil {
		t.Errorf("HomeStateFile with an escaping part = %q, want an error", p)
	}
	p, err := d.HomeStatePath("..", "other", "f")
	if err != nil {
		t.Fatal(err)
	}
	if err := d.EnsureParent(p); err == nil {
		t.Errorf("EnsureParent(%s) created a directory outside the app's own", p)
	}
	if entries, _ := os.ReadDir(home); len(entries) != 0 {
		t.Fatalf("an escaping part created %s", entries[0].Name())
	}
}

func TestHomeStateFileTightensExistingLooseDirs(t *testing.T) {
	d, home, _ := clearEnvStateElsewhere(t)
	base := filepath.Join(home, ".local", "state", "app")
	tree := []string{filepath.Join(base, "sub"), base}
	if err := os.MkdirAll(tree[0], 0o755); err != nil {
		t.Fatal(err)
	}
	for _, dir := range tree {
		chmodOrFatal(t, dir, 0o755)
	}

	if _, err := d.HomeStateFile("sub", "f"); err != nil {
		t.Fatal(err)
	}

	for _, dir := range tree {
		if !hasMode(dir) {
			t.Errorf("%s was left loose", dir)
		}
	}
}

func TestConfigFileCreatesParent(t *testing.T) {
	d, home := clearEnv(t)
	got, err := d.ConfigFile("plugins", "commands", "x.md")
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(home, ".config", "app", "plugins", "commands", "x.md"); got != want {
		t.Fatalf("got %q want %q", got, want)
	}
	if fi, err := os.Stat(filepath.Dir(got)); err != nil || !fi.IsDir() {
		t.Fatalf("parent dir not created: %v", err)
	}
}

func TestBaseDirsAreOwnerOnly(t *testing.T) {
	d, _ := clearEnv(t)
	cases := []struct {
		name string
		dir  string
	}{
		{"config", dirOf(t, d.ConfigFile)},
		{"cache", dirOf(t, d.CacheFile)},
		{"state", dirOf(t, d.StateFile)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fi, err := os.Stat(tc.dir)
			if err != nil {
				t.Fatal(err)
			}
			if fi.Mode().Perm() != 0o700 {
				t.Fatalf("%s dir mode: got %#o want 0700", tc.name, fi.Mode().Perm())
			}
		})
	}
}

func TestFileTightensExistingWorldReadableDirs(t *testing.T) {
	d, home := clearEnv(t)
	leaf := filepath.Join(home, ".cache", "app", "images", "s1")
	if err := os.MkdirAll(leaf, 0o755); err != nil {
		t.Fatal(err)
	}
	tree := []string{leaf, filepath.Dir(leaf), filepath.Dir(filepath.Dir(leaf))}
	for _, dir := range tree {
		chmodOrFatal(t, dir, 0o755)
	}

	if _, err := d.CacheFile("images", "s1", "image-0.png"); err != nil {
		t.Fatal(err)
	}

	for _, dir := range tree {
		fi, err := os.Stat(dir)
		if err != nil {
			t.Fatal(err)
		}
		if fi.Mode().Perm() != 0o700 {
			t.Fatalf("%s mode: got %#o want 0700", dir, fi.Mode().Perm())
		}
	}
}

func TestStateDirTightensExistingWorldReadableDir(t *testing.T) {
	d, home := clearEnv(t)
	dir := filepath.Join(home, ".local", "state", "app")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	chmodOrFatal(t, dir, 0o755)

	if _, err := d.StateDir(); err != nil {
		t.Fatal(err)
	}

	fi, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o700 {
		t.Fatalf("state dir mode: got %#o want 0700", fi.Mode().Perm())
	}
}

func TestEnsureTreeLeavesLexicalSiblingAlone(t *testing.T) {
	d, home := clearEnv(t)
	base := filepath.Join(home, ".local", "state", "app")
	sibling := base + "-other"
	if err := os.MkdirAll(sibling, 0o755); err != nil {
		t.Fatal(err)
	}
	chmodOrFatal(t, sibling, 0o755)

	if _, err := d.StateFile("f"); err != nil {
		t.Fatal(err)
	}
	if err := ensureTree(base, sibling); err == nil {
		t.Fatal("ensureTree accepted a directory outside base")
	}

	fi, err := os.Stat(sibling)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o755 {
		t.Fatalf("sibling mode: got %#o want 0755", fi.Mode().Perm())
	}
}

// The *Path resolvers create nothing; EnsureParent makes the owner-only tree a writer needs.
func TestPathResolversCreateNothingUntilEnsured(t *testing.T) {
	d, home := clearEnv(t)
	var resolved []string
	for _, resolve := range []func(...string) (string, error){d.ConfigPath, d.StatePath, d.CachePath, d.HomeStatePath} {
		p, err := resolve("sub", "f")
		if err != nil {
			t.Fatal(err)
		}
		resolved = append(resolved, p)
	}
	if p, err := New("shared").ConfigPath("f"); err != nil || p != filepath.Join(home, ".config", "shared", "f") {
		t.Errorf("another app's ConfigPath = %q, %v", p, err)
	}
	if entries, _ := os.ReadDir(home); len(entries) != 0 {
		t.Fatalf("resolving paths created %s", entries[0].Name())
	}
	for _, p := range resolved {
		if err := d.EnsureParent(p); err != nil {
			t.Fatal(err)
		}
		if fi, err := os.Stat(filepath.Dir(p)); err != nil || fi.Mode().Perm() != 0o700 {
			t.Errorf("EnsureParent(%s) left %v, %v; want an owner-only dir", p, fi, err)
		}
	}
	if err := d.EnsureParent(filepath.Join(home, "elsewhere", "f")); err == nil {
		t.Error("EnsureParent created a directory outside the app's own")
	}
}

func TestMkdirStateTemp(t *testing.T) {
	d, home := clearEnv(t)
	dir, err := d.MkdirStateTemp("scratch", "run-")
	if err != nil {
		t.Fatal(err)
	}
	parent := filepath.Join(home, ".local", "state", "app", "scratch")
	if filepath.Dir(dir) != parent || !strings.HasPrefix(filepath.Base(dir), "run-") {
		t.Errorf("MkdirStateTemp = %s, want run-* in %s", dir, parent)
	}
	for _, p := range []string{dir, parent} {
		if fi, err := os.Stat(p); err != nil || fi.Mode().Perm() != 0o700 {
			t.Errorf("%s is %v, %v; want an owner-only dir", p, fi, err)
		}
	}
}

// A tree whose modes already match is not chmodded again, which is slow on a network home.
func TestEnsureTreeSkipsDirsWhoseModeMatches(t *testing.T) {
	d, _ := clearEnv(t)
	base, err := d.stateDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(base, "sessions", "s", "checkpoints", "blobs")
	if err := d.EnsureDir(dir); err != nil {
		t.Fatal(err)
	}
	chmodded := countChmods(t, true, nil)

	if err := d.EnsureDir(dir); err != nil {
		t.Fatal(err)
	}
	if len(*chmodded) != 0 {
		t.Errorf("ensuring an owner-only tree chmodded %v", *chmodded)
	}
	loose := filepath.Dir(dir)
	chmodOrFatal(t, loose, 0o755)
	if err := d.EnsureDir(dir); err != nil {
		t.Fatal(err)
	}
	if len(*chmodded) != 1 || (*chmodded)[0] != loose {
		t.Errorf("ensuring a tree with one loose dir chmodded %v, want only %s", *chmodded, loose)
	}
}

// A setgid or sticky bit left on a directory is cleared, not taken for a matching mode.
func TestEnsureTreeClearsSpecialBits(t *testing.T) {
	d, _ := clearEnv(t)
	base, err := d.stateDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(base, "sessions")
	if err := d.EnsureDir(dir); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o700|os.ModeSetgid|os.ModeSticky); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(dir); err != nil || info.Mode()&(os.ModeSetgid|os.ModeSticky) == 0 {
		t.Skipf("this filesystem keeps no special bits on a directory (%v)", err)
	}
	if hasMode(dir) {
		t.Error("a directory with special bits reads as owner-only")
	}
	if err := d.EnsureDir(dir); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := info.Mode() & (os.ModePerm | os.ModeSetgid | os.ModeSticky); got != 0o700 {
		t.Errorf("mode after EnsureDir = %v, want 0700 and no special bits", got)
	}
	if !hasMode(dir) {
		t.Error("an ensured directory does not read as owner-only")
	}
}

func hasMode(dir string) bool {
	info, err := os.Stat(dir)
	return err == nil && info.IsDir() && info.Mode()&modeBits == dirPerm
}

// countChmods records every chmod; with apply false it changes nothing and
// returns keepErr, as a filesystem that keeps its own modes does.
func countChmods(t *testing.T, apply bool, keepErr error) *[]string {
	t.Helper()
	var chmodded []string
	prev := chmod
	chmod = func(name string, mode os.FileMode) error {
		chmodded = append(chmodded, name)
		if !apply {
			return keepErr
		}
		return prev(name, mode)
	}
	t.Cleanup(func() { chmod = prev })
	return &chmodded
}

// stateTree makes base/sessions/s/checkpoints/blobs owner-only and returns
// the app's directories, the state base, the session dir and blobs.
func stateTree(t *testing.T) (d *Dirs, base, session, dir string) {
	t.Helper()
	d, _ = clearEnv(t)
	base, err := d.stateDir()
	if err != nil {
		t.Fatal(err)
	}
	session = filepath.Join(base, "sessions", "s")
	dir = filepath.Join(session, "checkpoints", "blobs")
	if err := d.EnsureDir(dir); err != nil {
		t.Fatal(err)
	}
	return d, base, session, dir
}

func chmodOrFatal(t *testing.T, dir string, mode os.FileMode) {
	t.Helper()
	if err := os.Chmod(dir, mode); err != nil {
		t.Fatal(err)
	}
}

// The first EnsureDirOnce tightens every loose directory down to dir, even
// with dir itself tight, and later ones walk again only once a directory of
// the tree changed.
func TestEnsureDirOnceTightensTheWholeTreeOnce(t *testing.T) {
	d, base, session, dir := stateTree(t)
	chmodOrFatal(t, session, 0o755)
	if err := d.EnsureDirOnce(dir); err != nil {
		t.Fatal(err)
	}
	for _, p := range treeChain(base, dir) {
		if !hasMode(p) {
			t.Errorf("%s was left loose", p)
		}
	}

	chmodded := countChmods(t, true, nil)
	if err := d.EnsureDirOnce(dir); err != nil {
		t.Fatal(err)
	}
	if len(*chmodded) != 0 {
		t.Errorf("a second EnsureDirOnce over an unchanged tree chmodded %v", *chmodded)
	}

	for _, loose := range []string{dir, session} {
		chmodOrFatal(t, loose, 0o755)
		if err := d.EnsureDirOnce(dir); err != nil {
			t.Fatal(err)
		}
		if !hasMode(loose) {
			t.Errorf("%s loosened after the tree was ensured was not tightened again", loose)
		}
	}

	if err := os.RemoveAll(session); err != nil {
		t.Fatal(err)
	}
	if err := d.EnsureDirOnce(dir); err != nil {
		t.Fatal(err)
	}
	if !hasMode(dir) || !hasMode(session) {
		t.Error("a deleted dir was not made again owner-only")
	}
}

// A directory whose mode the filesystem keeps, whether it refuses the chmod or
// ignores it, as some network, CIFS and FUSE filesystems do, is used when it
// grants group and other nothing, and tried once.
func TestEnsureDirOnceToleratesAKeptModeThatGrantsOthersNothing(t *testing.T) {
	for name, keepErr := range map[string]error{
		"ignored":     nil,
		"refused":     &fs.PathError{Op: "chmod", Err: syscall.EPERM},
		"unsupported": syscall.ENOTSUP,
	} {
		t.Run(name, func(t *testing.T) {
			skipWithoutModeBits(t)
			d, _, _, dir := stateTree(t)
			chmodOrFatal(t, dir, 0o500)
			chmodded := countChmods(t, false, keepErr)
			if err := d.EnsureDirOnce(dir); err != nil {
				t.Fatalf("EnsureDirOnce over an owner-only dir it cannot change = %v, want it used", err)
			}
			if len(*chmodded) == 0 {
				t.Fatal("the first EnsureDirOnce never tried to tighten the tree")
			}
			*chmodded = nil
			if err := d.EnsureDirOnce(dir); err != nil {
				t.Fatal(err)
			}
			if len(*chmodded) != 0 {
				t.Errorf("a mode the filesystem keeps was tried again: %v", *chmodded)
			}
		})
	}
}

// A directory whose mode the filesystem keeps is an error where it lets group
// or other read or write, whether the chmod is refused or ignored, and on a
// parent as on dir.
func TestEnsureDirOnceRefusesAKeptModeOthersCanReach(t *testing.T) {
	skipWithoutModeBits(t)
	for _, keepErr := range []error{nil, &fs.PathError{Op: "chmod", Err: syscall.EPERM}} {
		for _, mode := range []os.FileMode{0o750, 0o755, 0o770, 0o701} {
			for _, which := range []string{"dir", "session"} {
				t.Run(fmt.Sprintf("%v/%o/%s", keepErr, mode, which), func(t *testing.T) {
					d, _, session, dir := stateTree(t)
					target := map[string]string{"dir": dir, "session": session}[which]
					chmodOrFatal(t, target, mode)
					countChmods(t, false, keepErr)
					err := d.EnsureDirOnce(dir)
					if err == nil {
						t.Fatalf("EnsureDirOnce over a %o %s it cannot change = nil, want an error", mode, which)
					}
					if keepErr != nil && !errors.Is(err, fs.ErrPermission) {
						t.Errorf("EnsureDirOnce = %v, want the refused chmod's error", err)
					}
				})
			}
		}
	}
}

// A kept mode is refused where any directory of the tree belongs to another
// user, and tried again each time, since that user controls what lands there.
func TestEnsureDirOnceRefusesAKeptModeUnderAnotherUsersDir(t *testing.T) {
	skipWithoutModeBits(t)
	if os.Geteuid() < 0 {
		t.Skip("no uids on this platform")
	}
	d, _, session, dir := stateTree(t)
	chmodOrFatal(t, dir, 0o500)
	sessionInfo, err := os.Stat(session)
	if err != nil {
		t.Fatal(err)
	}
	prev := ownerOf
	ownerOf = func(info fs.FileInfo) (uint32, bool) {
		if os.SameFile(info, sessionInfo) {
			return uint32(os.Geteuid()) + 1, true
		}
		return prev(info)
	}
	t.Cleanup(func() { ownerOf = prev })
	chmodded := countChmods(t, false, &fs.PathError{Op: "chmod", Path: dir, Err: syscall.EPERM})
	for range 2 {
		*chmodded = nil
		if err := d.EnsureDirOnce(dir); !errors.Is(err, fs.ErrPermission) {
			t.Errorf("EnsureDirOnce under a directory another user owns = %v, want a permission error", err)
		}
		if len(*chmodded) == 0 {
			t.Error("a refused chmod was not tried again")
		}
	}
}

// A config dir whose chmod is refused is used only while it grants group and
// other nothing, so a 0755 one is refused.
func TestConfigFileToleratesARefusedChmodOnlyOnAnOwnerOnlyTree(t *testing.T) {
	skipWithoutModeBits(t)
	for mode, ok := range map[os.FileMode]bool{0o500: true, 0o755: false, 0o775: false, 0o711: false} {
		t.Run(fmt.Sprintf("%o", mode), func(t *testing.T) {
			d, _ := clearEnv(t)
			base, err := d.configDir()
			if err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(filepath.Join(base, "plugins"), 0o700); err != nil {
				t.Fatal(err)
			}
			chmodOrFatal(t, base, mode)
			t.Cleanup(func() { _ = os.Chmod(base, 0o700) })
			countChmods(t, false, &fs.PathError{Op: "chmod", Path: base, Err: syscall.EPERM})
			_, err = d.ConfigFile("plugins", "settings.json")
			if ok && err != nil {
				t.Errorf("ConfigFile in a %o dir it cannot tighten = %v, want it used", mode, err)
			}
			if !ok && !errors.Is(err, fs.ErrPermission) {
				t.Errorf("ConfigFile in a %o dir it cannot tighten = %v, want a permission error", mode, err)
			}
		})
	}
}

// A tree used as the filesystem keeps it is checked again once a directory of
// it changes, parents included.
func TestEnsureDirOnceChecksAKeptModeAgainOnceAParentChanged(t *testing.T) {
	skipWithoutModeBits(t)
	d, _, session, dir := stateTree(t)
	chmodOrFatal(t, dir, 0o500)
	countChmods(t, false, &fs.PathError{Op: "chmod", Path: dir, Err: syscall.EPERM})
	if err := d.EnsureDirOnce(dir); err != nil {
		t.Fatalf("EnsureDirOnce over an owner-only tree it cannot tighten = %v, want it used", err)
	}
	chmodOrFatal(t, session, 0o750)
	if err := d.EnsureDirOnce(dir); !errors.Is(err, fs.ErrPermission) {
		t.Errorf("EnsureDirOnce once a parent of the kept dir turned group-readable = %v, want a permission error", err)
	}
}
