package xdg

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"syscall"
)

// Migrate moves the file at legacy to newPath when newPath is absent and
// legacy exists, reporting whether it moved it. It is idempotent and
// best-effort: when newPath exists it does nothing, and a caller should still
// read legacy when a move fails. Across filesystems it copies and then deletes,
// under AcquireFileLock on newPath, so two processes never copy into it at once.
func (d *Dirs) Migrate(legacy, newPath string) (bool, error) {
	return move(legacy, newPath, false, d.AcquireFileLock)
}

// MigrateContext is Migrate giving up on the lock when ctx ends.
func (d *Dirs) MigrateContext(ctx context.Context, legacy, newPath string) (bool, error) {
	return move(legacy, newPath, false, d.lockWith(ctx))
}

// MigrateDir is Migrate for a directory tree. It recreates symlinks rather
// than following them, so a relative or dangling link survives a copy.
func (d *Dirs) MigrateDir(legacy, newPath string) (bool, error) {
	return move(legacy, newPath, true, d.AcquireFileLock)
}

// MigrateDirContext is MigrateDir giving up on the lock when ctx ends.
func (d *Dirs) MigrateDirContext(ctx context.Context, legacy, newPath string) (bool, error) {
	return move(legacy, newPath, true, d.lockWith(ctx))
}

// MigrateOnce is Migrate remembering each legacy and newPath it has done, so a
// resolver called often stats the filesystem once.
func (d *Dirs) MigrateOnce(legacy, newPath string) (bool, error) {
	return d.migrateOnce(legacy, newPath, d.Migrate)
}

// MigrateOnceContext is MigrateOnce giving up on the lock when ctx ends.
func (d *Dirs) MigrateOnceContext(ctx context.Context, legacy, newPath string) (bool, error) {
	return d.migrateOnce(legacy, newPath, func(legacy, newPath string) (bool, error) {
		return d.MigrateContext(ctx, legacy, newPath)
	})
}

func (d *Dirs) lockWith(ctx context.Context) func(string) (func(), error) {
	return func(path string) (func(), error) {
		return d.AcquireFileLockContext(ctx, path)
	}
}

func (d *Dirs) migrateOnce(legacy, newPath string, migrate func(string, string) (bool, error)) (bool, error) {
	key := legacy + "\x00" + newPath
	if _, done := d.migrated.Load(key); done {
		return false, nil
	}
	moved, err := migrate(legacy, newPath)
	if err == nil {
		d.migrated.Store(key, struct{}{})
	}
	return moved, err
}

func move(legacy, newPath string, isDir bool, acquireLock func(string) (func(), error)) (bool, error) {
	if legacy == newPath {
		return false, nil
	}
	if exists, err := lexists(newPath); err != nil {
		return false, err
	} else if exists {
		return false, nil
	}
	if exists, err := lexists(legacy); err != nil {
		return false, err
	} else if !exists {
		return false, nil
	}

	if err := os.MkdirAll(filepath.Dir(newPath), dirPerm); err != nil {
		return false, err
	}

	if err := os.Rename(legacy, newPath); err == nil {
		return true, nil
	} else if !errors.Is(err, syscall.EXDEV) {
		return false, err
	}

	unlock, err := acquireLock(newPath)
	if err != nil {
		return false, err
	}
	defer unlock()
	if exists, err := lexists(newPath); err != nil {
		return false, err
	} else if exists {
		return false, nil
	}

	if err := copyAcross(legacy, newPath, isDir); err != nil {
		_ = os.RemoveAll(newPath) // don't let a partial copy win on the next run
		return false, err
	}
	if err := os.RemoveAll(legacy); err != nil {
		return false, err
	}
	return true, nil
}

func copyAcross(legacy, newPath string, isDir bool) error {
	if isDir {
		return copyTree(legacy, newPath)
	}
	return copyFile(legacy, newPath)
}

func lexists(path string) (bool, error) {
	_, err := os.Lstat(path)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	return false, err
}

func copyFile(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	in, err := os.Open(src) //nolint:gosec // the caller's own legacy file
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_EXCL, info.Mode().Perm()) //nolint:gosec // the caller's own destination
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Sync(); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(dst)
		return err
	}
	return os.Chmod(dst, info.Mode().Perm()) // O_CREATE applied the umask
}

func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			info, err := d.Info()
			if err != nil {
				return err
			}
			return os.MkdirAll(target, info.Mode().Perm())
		}
		if err := os.MkdirAll(filepath.Dir(target), dirPerm); err != nil {
			return err
		}
		if d.Type()&os.ModeSymlink != 0 {
			link, err := os.Readlink(path)
			if err != nil {
				return err
			}
			return os.Symlink(link, target) //nolint:gosec // both trees are the user's own: whoever could swap a path in them could already write there
		}
		if !d.Type().IsRegular() {
			return nil
		}
		return copyFile(path, target)
	})
}
