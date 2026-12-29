package dev

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func limitLogs(t *testing.T, n int64) {
	t.Helper()
	limit := logLimit
	logLimit = n
	t.Cleanup(func() { logLimit = limit })
}

// numbered is the lines from first up to, but not including, end.
func numbered(first, end int) string {
	var b strings.Builder
	for i := first; i < end; i++ {
		fmt.Fprintf(&b, "line %d\n", i)
	}
	return b.String()
}

func TestLogKeepsItsLatestOutput(t *testing.T) {
	limitLogs(t, 1000)
	path := LogPath(t.TempDir(), "web")
	write(t, previousLog(path), "an earlier run\n")
	log, err := createLog(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(previousLog(path)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a new run kept the last one's output: %v", err)
	}
	// Two writers at once, as dev's own messages and its services' output are.
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(func() {
			for range 500 {
				if _, err := log.Write([]byte("another line\n")); err != nil {
					t.Error(err)
				}
			}
		})
	}
	wg.Wait()
	for i := range 1000 {
		if _, err := fmt.Fprintf(log, "line %d\n", i); err != nil {
			t.Fatal(err)
		}
	}
	if err := log.Close(); err != nil {
		t.Fatal(err)
	}

	for _, p := range []string{path, previousLog(path)} {
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		if len(b) == 0 || len(b) > 1000 || !strings.HasPrefix(string(b), "line ") || !strings.HasSuffix(string(b), "\n") {
			t.Errorf("%s holds %d bytes, want at most 1000 of whole lines:\n%s", p, len(b), b)
		}
	}
	// More than the log alone holds, in order.
	if got := strings.Join(lastLines(path, 115), "\n") + "\n"; got != numbered(885, 1000) {
		t.Errorf("the last lines are\n%s", got)
	}

	// A log kept across runs goes on from where it was.
	log, err = openLog(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := log.Write([]byte(numbered(1000, 1090))); err != nil {
		t.Fatal(err)
	}
	if err := log.Close(); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(lastLines(path, 95), "\n") + "\n"; got != numbered(995, 1090) {
		t.Errorf("after opening it again, the last lines are\n%s", got)
	}
}

func TestFollowingALogMissesAndRepeatsNothing(t *testing.T) {
	limitLogs(t, 1000)
	path := LogPath(t.TempDir(), "web")
	log, err := createLog(path)
	if err != nil {
		t.Fatal(err)
	}
	defer log.Close()
	write := func(first, end int) {
		t.Helper()
		for i := first; i < end; i++ {
			if _, err := fmt.Fprintf(log, "line %d\n", i); err != nil {
				t.Fatal(err)
			}
		}
	}
	// Output has moved to the .1 file before anything follows the log.
	write(0, 120)

	var out syncBuffer
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- printLog(ctx, path, true, &out) }()
	for end := 180; end <= 600; end += 60 {
		eventually(t, "what was written so far", func() bool {
			return strings.HasSuffix(out.String(), fmt.Sprintf("line %d\n", end-61))
		})
		write(end-60, end)
	}
	eventually(t, "the last line", func() bool { return strings.HasSuffix(out.String(), "line 599\n") })
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if out.String() != numbered(0, 600) {
		t.Errorf("following printed\n%s", out.String())
	}
}

func TestServicesLogsAreCapped(t *testing.T) {
	limitLogs(t, 2000)
	root := t.TempDir()
	runUp(t, Config{Root: root, Services: []Service{{
		Name: "web", Run: []string{"sh", "-c", `i=0; while [ $i -lt 1000 ]; do echo "line $i"; i=$((i+1)); done; exec sleep 300`},
	}}})
	r := &remote{logs: filepath.Join(root, ".devstack", "logs")}
	for name, want := range map[string]string{"web": "line 999", "": "web    │ line 999"} {
		eventually(t, "the last line", func() bool {
			lines := r.lines(name)
			return len(lines) > 0 && lines[len(lines)-1] == want
		})
	}
	for _, name := range []string{"web", "all"} {
		for _, p := range []string{LogPath(r.logs, name), previousLog(LogPath(r.logs, name))} {
			if info, err := os.Stat(p); err != nil || info.Size() > 2000 {
				t.Errorf("%s: %v, %v; want at most 2000 bytes", p, info, err)
			}
		}
	}
}

func TestUpLogIsOnlyTheFileDevUpOpened(t *testing.T) {
	cfg := Config{Root: t.TempDir()}
	path := upLogPath(filepath.Join(cfg.Root, ".devstack"))
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		t.Fatal(err)
	}
	opened, err := createLog(path)
	if err != nil {
		t.Fatal(err)
	}
	defer opened.Close()
	if log := upLog(cfg, opened.f); log == nil || log.path != path {
		t.Errorf("upLog = %+v, want %s", log, path)
	}
	// `dev --plain > mine.log` is the developer's to keep.
	mine, err := os.Create(filepath.Join(cfg.Root, "mine.log"))
	if err != nil {
		t.Fatal(err)
	}
	defer mine.Close()
	if log := upLog(cfg, mine); log != nil {
		t.Errorf("took over the developer's own file: %+v", log)
	}
}
