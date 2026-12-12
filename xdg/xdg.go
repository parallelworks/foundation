// Package xdg resolves where an application keeps its per-user files, under
// the XDG base directories (config in ~/.config/<app>, cache in
// ~/.cache/<app>, state in ~/.local/state/<app>), honoring XDG_*_HOME.
//
// The layout is the same on every platform: os.UserConfigDir and
// os.UserCacheDir would put macOS's files under ~/Library, so a laptop and a
// Linux server would disagree about where they are.
//
// Every directory it creates is owner-only, and so is each one between it and
// the app's base directory.
package xdg

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/parallelworks/foundation/fsutil"
)

const dirPerm os.FileMode = 0o700

var homeDir = os.UserHomeDir

var chmod = os.Chmod

// Dirs are one application's directories.
type Dirs struct {
	app string
	// ensured maps each dir EnsureDirOnce walked to the ensuredTree it left.
	ensured sync.Map
}

// New returns the directories of app, which names one directory under each
// base. It panics when app is not a single path element: an empty name would
// make the base directories themselves the app's, and tighten them.
func New(app string) *Dirs {
	if app == "" || app == "." || app == ".." || strings.ContainsAny(app, `/\`) {
		panic(fmt.Sprintf("xdg: app name %q is not a single path element", app))
	}
	return &Dirs{app: app}
}

// HomeStateBase is the state base relative to the home directory, with
// slashes, so a command for another machine's shell can name
// $HOME/<HomeStateBase>/<app>. HomeStateFile and HomeStatePath are always
// under it, and the state directory is too while XDG_STATE_HOME is unset.
const HomeStateBase = ".local/state"

func xdgBase(envVar, defaultRel string) (string, error) {
	if v := os.Getenv(envVar); filepath.IsAbs(v) {
		return v, nil
	}
	return inHome(defaultRel)
}

func inHome(rel string) (string, error) {
	home, err := homeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, filepath.FromSlash(rel)), nil
}

// ConfigBase returns the XDG config base (~/.config) without an app's
// directory, for a layout several applications share.
func ConfigBase() (string, error) { return xdgBase("XDG_CONFIG_HOME", ".config") }

func (d *Dirs) configDir() (string, error)    { return d.join(ConfigBase()) }
func (d *Dirs) cacheDir() (string, error)     { return d.join(xdgBase("XDG_CACHE_HOME", ".cache")) }
func (d *Dirs) stateDir() (string, error)     { return d.join(xdgBase("XDG_STATE_HOME", HomeStateBase)) }
func (d *Dirs) homeStateDir() (string, error) { return d.join(inHome(HomeStateBase)) }

func (d *Dirs) join(base string, err error) (string, error) {
	if err != nil {
		return "", err
	}
	return filepath.Join(base, d.app), nil
}

// StateDir returns the app's state directory, creating it.
func (d *Dirs) StateDir() (string, error) {
	dir, err := d.stateDir()
	if err != nil {
		return "", err
	}
	if err := ensureTree(dir, dir); err != nil {
		return "", err
	}
	return dir, nil
}

// ConfigFile resolves a file under the app's config directory for a writer,
// creating its directory. Readers use ConfigPath, which creates nothing.
func (d *Dirs) ConfigFile(parts ...string) (string, error) { return file(d.configDir, parts...) }

// CacheFile resolves a file under the app's cache directory for a writer,
// creating its directory. Readers use CachePath, which creates nothing.
func (d *Dirs) CacheFile(parts ...string) (string, error) { return file(d.cacheDir, parts...) }

// StateFile resolves a file under the app's state directory for a writer,
// creating its directory. Readers use StatePath, which creates nothing.
func (d *Dirs) StateFile(parts ...string) (string, error) { return file(d.stateDir, parts...) }

// ConfigPath resolves a path under the app's config directory without
// creating anything.
func (d *Dirs) ConfigPath(parts ...string) (string, error) { return under(d.configDir, parts...) }

// CachePath resolves a path under the app's cache directory without creating
// anything.
func (d *Dirs) CachePath(parts ...string) (string, error) { return under(d.cacheDir, parts...) }

// StatePath resolves a path under the app's state directory without creating
// anything.
func (d *Dirs) StatePath(parts ...string) (string, error) { return under(d.stateDir, parts...) }

// HomeStateFile is StateFile in <home>/.local/state/<app> whatever
// XDG_STATE_HOME says, for a file read from another environment, such as a
// shell over SSH, that doesn't see this process's XDG_STATE_HOME.
func (d *Dirs) HomeStateFile(parts ...string) (string, error) { return file(d.homeStateDir, parts...) }

// HomeStatePath is StatePath in <home>/.local/state/<app> whatever
// XDG_STATE_HOME says, for a reader of what HomeStateFile wrote.
func (d *Dirs) HomeStatePath(parts ...string) (string, error) { return under(d.homeStateDir, parts...) }

func under(resolve func() (string, error), parts ...string) (string, error) {
	base, err := resolve()
	if err != nil {
		return "", err
	}
	return filepath.Join(append([]string{base}, parts...)...), nil
}

func file(resolve func() (string, error), parts ...string) (string, error) {
	base, err := resolve()
	if err != nil {
		return "", err
	}
	full := filepath.Join(append([]string{base}, parts...)...)
	if err := ensureTree(base, filepath.Dir(full)); err != nil {
		return "", err
	}
	return full, nil
}

// EnsureParent creates the directory of path, a file a *Path resolver
// returned, so a writer can write it.
func (d *Dirs) EnsureParent(path string) error { return d.EnsureDir(filepath.Dir(path)) }

// EnsureDir creates dir, a directory under the app's config, cache or state
// directory, or its home state directory.
func (d *Dirs) EnsureDir(dir string) error {
	base, err := d.baseOf(dir)
	if err != nil {
		return err
	}
	return ensureTree(base, dir)
}

// EnsureDirOnce is EnsureDir for a hot path: it walks the tree again only once
// a directory of it is gone or its mode changed, since a chmod of each one is
// slow on a network home directory.
func (d *Dirs) EnsureDirOnce(dir string) error {
	if v, ok := d.ensured.Load(dir); ok {
		if tree, _ := v.(ensuredTree); tree.intact(dir) {
			return nil
		}
		d.ensured.Delete(dir)
	}
	base, err := d.baseOf(dir)
	if err != nil {
		return err
	}
	tree, err := tightenTree(base, dir)
	if err != nil {
		return err
	}
	d.ensured.Store(dir, tree)
	return nil
}

// MkdirStateTemp makes a new directory in name under the app's state
// directory, for files kept from whatever can write the system's temporary
// directory, such as a sandboxed command.
func (d *Dirs) MkdirStateTemp(name, prefix string) (string, error) {
	parent, err := d.StatePath(name)
	if err != nil {
		return "", err
	}
	if err := d.EnsureDir(parent); err != nil {
		return "", err
	}
	return os.MkdirTemp(parent, prefix)
}

func (d *Dirs) baseOf(dir string) (string, error) {
	for _, resolve := range []func() (string, error){d.configDir, d.cacheDir, d.stateDir, d.homeStateDir} {
		if base, err := resolve(); err == nil && underDir(base, dir) {
			return base, nil
		}
	}
	return "", fmt.Errorf("%s is not inside %s's config, cache or state directory", dir, d.app)
}

func underDir(base, path string) bool {
	rel, err := filepath.Rel(base, path)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func ensureTree(base, dir string) error {
	_, err := tightenTree(base, dir)
	return err
}

// ensuredTree is what tightenTree left a tree at: the mode of each directory
// from dir up to base.
type ensuredTree struct {
	base  string
	modes []os.FileMode
	// kept is set where a directory keeps a mode other than dirPerm, as some
	// network, CIFS and FUSE filesystems do.
	kept bool
}

// tightenTree creates dir and chmods it and each parent down to base not
// already owner-only, since MkdirAll leaves an existing directory's mode alone.
func tightenTree(base, dir string) (ensuredTree, error) {
	tree := ensuredTree{base: base}
	if !underDir(base, dir) {
		return tree, fmt.Errorf("%s is not inside %s", dir, base)
	}
	if err := os.MkdirAll(dir, dirPerm); err != nil {
		return tree, err
	}
	chain := treeChain(base, dir)
	infos := make([]os.FileInfo, len(chain))
	var refused error
	for i, p := range chain {
		info, err := os.Stat(p)
		if err != nil {
			return tree, err
		}
		if info.Mode()&modeBits != dirPerm {
			chmodErr := chmod(p, dirPerm)
			if chmodErr == nil && !modesShowAccess {
				infos[i] = info
				continue
			}
			if info, err = os.Stat(p); err != nil {
				return tree, err
			}
			if info.Mode()&modeBits != dirPerm && refused == nil {
				refused = chmodErr
				if refused == nil {
					refused = fmt.Errorf("%s keeps mode %v after a chmod to %v", p, info.Mode()&modeBits, dirPerm)
				}
			}
		}
		infos[i] = info
	}
	tree.kept = refused != nil
	if tree.kept && !keptModesSafe(infos) {
		return tree, refused
	}
	for _, info := range infos {
		tree.modes = append(tree.modes, info.Mode()&modeBits)
	}
	return tree, nil
}

// intact reports whether every directory of the tree is still at the mode
// tightenTree left it at, and a kept mode still safe.
func (t ensuredTree) intact(dir string) bool {
	chain := treeChain(t.base, dir)
	if len(chain) != len(t.modes) {
		return false
	}
	infos := make([]os.FileInfo, len(chain))
	for i, p := range chain {
		info, err := os.Stat(p)
		if err != nil || !info.IsDir() || info.Mode()&modeBits != t.modes[i] {
			return false
		}
		infos[i] = info
	}
	return !t.kept || keptModesSafe(infos)
}

// treeChain lists dir and each parent of it down to base, dir first.
func treeChain(base, dir string) []string {
	var chain []string
	for p := dir; ; p = filepath.Dir(p) {
		chain = append(chain, p)
		if p == base || p == filepath.Dir(p) {
			return chain
		}
	}
}

// keptModesSafe reports whether a tree whose modes the filesystem keeps is
// usable as it is: every directory this user's own, granting group and other
// nothing dirPerm does not.
func keptModesSafe(infos []os.FileInfo) bool {
	for _, info := range infos {
		if !info.IsDir() || !grantsOthersNoMore(info) || ownedByAnotherUser(info) {
			return false
		}
	}
	return true
}

var ownerOf = fsutil.OwnerUID

func ownedByAnotherUser(info os.FileInfo) bool {
	uid := os.Geteuid()
	if uid < 0 {
		return false
	}
	owner, ok := ownerOf(info)
	return ok && int64(owner) != int64(uid)
}

// modeBits includes the special bits, so a leftover setgid or sticky bit is
// cleared.
const modeBits = os.ModePerm | os.ModeSetuid | os.ModeSetgid | os.ModeSticky
