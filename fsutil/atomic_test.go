package fsutil

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func readFile(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func perm(t *testing.T, path string) os.FileMode {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode().Perm()
}

func entries(t *testing.T, dir string) []string {
	t.Helper()
	list, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(list))
	for _, entry := range list {
		names = append(names, entry.Name())
	}
	return names
}

func TestWriteFileAtomicReplacesExistingFileAndMode(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "tls.key")
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := WriteFileAtomic(path, []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}

	if got := readFile(t, path); got != "new" {
		t.Errorf("content = %q, want %q", got, "new")
	}
	if got := perm(t, path); got != 0o600 {
		t.Errorf("mode = %o, want 600", got)
	}
	if got := entries(t, dir); len(got) != 1 {
		t.Errorf("directory holds %v, want only the file", got)
	}
}

func TestWriteFileAtomicIfAbsent(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "identity")
	if err := WriteFileAtomicIfAbsent(path, []byte("first"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := WriteFileAtomicIfAbsent(path, []byte("second"), 0o600); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("second write = %v, want %v", err, fs.ErrExist)
	}
	if got := readFile(t, path); got != "first" {
		t.Errorf("content = %q, want %q", got, "first")
	}
	if got := perm(t, path); got != 0o600 {
		t.Errorf("mode = %o, want 600", got)
	}
	if got := entries(t, dir); len(got) != 1 {
		t.Errorf("directory holds %v, want only the file", got)
	}
}

func TestWriteFileAtomicIfAbsentConcurrent(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "identity")
	const writers = 8
	start := make(chan struct{})
	results := make(chan error, writers)
	var wg sync.WaitGroup
	values := make([]string, writers)
	for i := range writers {
		values[i] = strings.Repeat(strconv.Itoa(i), 4096)
		wg.Go(func() {
			<-start
			results <- WriteFileAtomicIfAbsent(path, []byte(values[i]), 0o600)
		})
	}
	close(start)
	wg.Wait()
	close(results)
	winners := 0
	for err := range results {
		switch {
		case err == nil:
			winners++
		case !errors.Is(err, fs.ErrExist):
			t.Errorf("a losing writer failed with %v, want %v", err, fs.ErrExist)
		}
	}
	if winners != 1 {
		t.Errorf("%d writers won, want 1", winners)
	}
	if got := readFile(t, path); !slices.Contains(values, got) {
		t.Errorf("content is no single writer's: %.16q...", got)
	}
	if got := entries(t, dir); len(got) != 1 {
		t.Errorf("directory holds %v, want only the file", got)
	}
}

func TestWriteFileAtomicIfAbsentPreservesSymlink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	path := filepath.Join(dir, "identity")
	if err := os.WriteFile(target, []byte("unchanged"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, path); err != nil {
		t.Fatal(err)
	}
	if err := WriteFileAtomicIfAbsent(path, []byte("new"), 0o600); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("write over a symlink = %v, want %v", err, fs.ErrExist)
	}
	if got := readFile(t, target); got != "unchanged" {
		t.Errorf("target content = %q, want it unchanged", got)
	}
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode()&os.ModeSymlink == 0 {
		t.Error("the symlink was replaced")
	}
	if got := entries(t, dir); len(got) != 2 {
		t.Errorf("directory holds %v, want the target and the link", got)
	}
}

func TestWriteFileAtomicFailureLeavesNoTempFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "tls.key")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := WriteFileAtomic(path, []byte("new"), 0o600); err == nil {
		t.Fatal("replacing a directory succeeded")
	}

	if got := entries(t, dir); !slices.Equal(got, []string{"tls.key"}) {
		t.Errorf("directory holds %v, want only tls.key", got)
	}
}

func TestWriteFileAtomicReplacesSymlinkWithoutFollowing(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	path := filepath.Join(dir, "tls.key")
	if err := os.WriteFile(target, []byte("target"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, path); err != nil {
		t.Fatal(err)
	}

	if err := WriteFileAtomic(path, []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}

	if got := readFile(t, target); got != "target" {
		t.Errorf("target content = %q, want it unchanged", got)
	}
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatal(err)
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 {
		t.Errorf("path is %v, want a regular 0600 file", info.Mode())
	}
}

func TestCreateTempCreatesAtPerm(t *testing.T) {
	dir := t.TempDir()
	f, err := CreateTemp(dir, "blob-", 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(filepath.Base(f.Name()), "blob-") || filepath.Dir(f.Name()) != dir {
		t.Errorf("created %s, want blob-* in %s", f.Name(), dir)
	}
	if got := perm(t, f.Name()); got != 0o600 {
		t.Errorf("mode = %o, want 600", got)
	}
}
