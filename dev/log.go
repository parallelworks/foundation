package dev

import (
	"bufio"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync"
)

// logLimit is how much a log holds before its output moves to the .1 file
// beside it; a variable so that tests need not write as much. The two hold
// far more than a view scrolls back through.
var logLimit int64 = 10 << 20

// cappedLog is a log that keeps only its latest output. Past logLimit, what
// it holds replaces its .1 file, and it is emptied in place rather than
// renamed: what follows it by its open file, as tail -f does, goes on
// following, where a rename would leave it reading a file nothing writes.
type cappedLog struct {
	path  string
	limit int64
	mu    sync.Mutex
	f     *os.File
	size  int64
}

// createLog starts a log afresh.
func createLog(path string) (*cappedLog, error) {
	// Before the log is emptied: one following it reads the rest of what it
	// held from this file, and a new run holds none of that.
	if err := os.Remove(previousLog(path)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return openLogFile(path, os.O_TRUNC)
}

// openLog adds to a log kept across runs.
func openLog(path string) (*cappedLog, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return nil, err
	}
	return openLogFile(path, 0)
}

func openLogFile(path string, flag int) (*cappedLog, error) {
	// Appending, a write after the log is emptied lands at its start.
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND|flag, 0o600) //nolint:gosec // path is under the stack's directory
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		return nil, errors.Join(err, f.Close())
	}
	return &cappedLog{path: path, limit: logLimit, f: f, size: info.Size()}, nil
}

func previousLog(path string) string { return path + ".1" }

// Write takes whole lines, so that a log never starts partway through one.
func (l *cappedLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.size > 0 && l.size+int64(len(p)) > l.limit {
		l.rotate()
	}
	n, err := l.f.Write(p)
	l.size += int64(n)
	return n, err
}

func (l *cappedLog) rotate() {
	// Without room for the copy, the older output goes: a full disk is what
	// the limit is there to prevent.
	if err := copyFile(previousLog(l.path), l.path); err != nil {
		_ = os.Remove(previousLog(l.path))
	}
	_ = l.f.Truncate(0)
	l.size = 0
}

func (l *cappedLog) Close() error { return l.f.Close() }

func copyFile(to, from string) error {
	src, err := os.Open(from) //nolint:gosec // a log under the stack's directory
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(to, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600) //nolint:gosec // beside it
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	return errors.Join(err, dst.Close())
}

// upLogPath is where a dev started with `dev up` writes its own output.
func upLogPath(dir string) string { return filepath.Join(dir, "logs", "dev.out") }

// upLog is stdout as a capped log when it is the file `dev up` opened for
// this dev, and nil for a terminal or a file of the developer's own.
func upLog(cfg Config, stdout *os.File) *cappedLog {
	c, err := cfg.withDefaults()
	if err != nil {
		return nil
	}
	out, err := stdout.Stat()
	if err != nil {
		return nil
	}
	path := upLogPath(c.Dir)
	info, err := os.Stat(path)
	if err != nil || !os.SameFile(out, info) {
		return nil
	}
	return &cappedLog{path: path, limit: logLimit, f: stdout, size: info.Size()}
}

// lastLines returns up to n of a log's latest lines, from the output that
// moved to its .1 file too when it holds fewer.
func lastLines(path string, n int) []string {
	lines := newRing(n)
	readLines(path, lines)
	if lines.full {
		return lines.lines()
	}
	lines = newRing(n)
	readLines(previousLog(path), lines)
	readLines(path, lines)
	return lines.lines()
}

func readLines(path string, into *ring) {
	f, err := os.Open(path) //nolint:gosec // a log under the stack's directory
	if err != nil {
		return
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		into.add(scanner.Text())
	}
}
