package dev

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/spf13/pflag"
)

// isolateGit keeps the developer's git configuration, such as commit
// signing, out of a test's repositories.
func isolateGit(t *testing.T) {
	t.Helper()
	for k, v := range map[string]string{
		"GIT_CONFIG_GLOBAL": os.DevNull, "GIT_CONFIG_NOSYSTEM": "1",
		"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
		"GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com",
	} {
		t.Setenv(k, v)
	}
}

func gitT(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.CommandContext(t.Context(), "git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// commitIn writes name in dir and commits it.
func commitIn(t *testing.T, dir, name string) {
	t.Helper()
	write(t, filepath.Join(dir, name), name+"\n")
	gitT(t, dir, "add", name)
	gitT(t, dir, "commit", "-q", "-m", name)
}

// age makes a worktree look untouched since d ago.
func age(t *testing.T, dir string, d time.Duration) {
	t.Helper()
	gitDir := gitT(t, dir, "rev-parse", "--path-format=absolute", "--git-dir")
	then := time.Now().Add(-d)
	for _, f := range []string{"index", "HEAD", filepath.Join("logs", "HEAD")} {
		if err := os.Chtimes(filepath.Join(gitDir, f), then, then); err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
	}
}

func TestCleanRemovesFinishedWorktrees(t *testing.T) {
	isolateGit(t)
	var prHeads map[string]bool
	found := mergedPRHeads
	mergedPRHeads = func(context.Context, string) map[string]bool { return prHeads }
	t.Cleanup(func() { mergedPRHeads = found })

	// Git reports resolved paths: /private/var on macOS, not /var.
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	origin, repo := filepath.Join(root, "origin.git"), filepath.Join(root, "repo")
	gitT(t, root, "init", "-q", "--bare", "-b", "main", origin)
	gitT(t, root, "clone", "-q", origin, repo)
	commitIn(t, repo, "a")
	gitT(t, repo, "push", "-q", "origin", "main")
	gitT(t, repo, "remote", "set-head", "origin", "--auto")

	wt := func(name string) string { return filepath.Join(root, name) }
	branch := func(name string) {
		gitT(t, repo, "worktree", "add", "-q", "-b", name, wt(name), "main")
		commitIn(t, wt(name), name)
	}
	for _, name := range []string{"merged", "rebased", "squashed", "pr", "unmerged", "dirty", "running", "stale"} {
		branch(name)
	}
	commitIn(t, wt("squashed"), "squashed-2")
	write(t, filepath.Join(wt("dirty"), "scratch"), "x\n")
	gitT(t, repo, "worktree", "add", "-q", "--detach", wt("detached"), "stale")
	commitIn(t, wt("detached"), "detached")
	detached := gitT(t, wt("detached"), "rev-parse", "HEAD")
	prHeads = map[string]bool{gitT(t, wt("pr"), "rev-parse", "HEAD"): true}

	// Go leaves module caches read-only; ignored, one goes with its worktree.
	write(t, filepath.Join(repo, ".git", "info", "exclude"), "modcache/\n")
	write(t, filepath.Join(wt("merged"), "modcache", "m", "f"), "x\n")
	if err := os.Chmod(filepath.Join(wt("merged"), "modcache", "m"), 0o500); err != nil {
		t.Fatal(err)
	}

	// The default branch takes merged as is, rebased as a new commit after
	// another, and squashed as one commit.
	gitT(t, repo, "merge", "-q", "--ff-only", "merged")
	commitIn(t, repo, "b")
	gitT(t, repo, "cherry-pick", "rebased")
	gitT(t, repo, "merge", "-q", "--squash", "squashed")
	gitT(t, repo, "commit", "-q", "-m", "squashed")
	gitT(t, repo, "push", "-q", "origin", "main")
	for _, name := range []string{"merged", "rebased", "squashed", "pr", "unmerged", "dirty", "running"} {
		age(t, wt(name), 2*time.Hour)
	}
	age(t, wt("stale"), 5*time.Hour)
	age(t, wt("detached"), 5*time.Hour)

	clean := func(opts cleanOptions) string {
		t.Helper()
		var out strings.Builder
		if err := cleanWorktrees(t.Context(), wt("unmerged"), opts, []string{wt("running")}, &out); err != nil {
			t.Fatal(err)
		}
		return out.String()
	}
	exists := func(name string) bool {
		_, err := os.Stat(wt(name))
		return err == nil
	}

	dry := clean(cleanOptions{idle: time.Hour, stale: 4 * time.Hour, dryRun: true})
	for _, name := range []string{"merged", "rebased", "squashed", "pr", "stale", "detached"} {
		if !exists(name) || !strings.Contains(dry, "would remove "+wt(name)) {
			t.Errorf("dry run: %s should be listed and kept:\n%s", name, dry)
		}
	}

	// Within -idle, even finished work stays.
	clean(cleanOptions{idle: 3 * time.Hour})
	if !exists("merged") {
		t.Fatal("removed a worktree touched within -idle")
	}

	out := clean(cleanOptions{idle: time.Hour, stale: 4 * time.Hour})
	want := map[string]bool{
		"merged": false, "rebased": false, "squashed": false, "pr": false, "stale": false, "detached": false,
		"unmerged": true, "dirty": true, "running": true,
	}
	for name, stays := range want {
		if exists(name) != stays {
			t.Errorf("%s exists = %v, want %v\n%s", name, !stays, stays, out)
		}
	}
	// Unmerged work stays on a branch: its own, or one made for a detached HEAD.
	if got := gitT(t, repo, "rev-parse", "dev-clean/detached"); got != detached {
		t.Errorf("dev-clean/detached = %s, want %s", got, detached)
	}
	if !strings.Contains(out, "(unmerged, on stale)") {
		t.Errorf("no note that stale's work stays on its branch:\n%s", out)
	}
	gitT(t, repo, "rev-parse", "--verify", "stale")
}

func TestTrimGoCacheEvictsTheLeastRecentlyUsed(t *testing.T) {
	dir := t.TempDir()
	write(t, filepath.Join(dir, "README"), "the cache's own")
	oldest := goCacheEntry(t, dir, "aa-oldest", 72*time.Hour)
	older := goCacheEntry(t, dir, "bb-older", 48*time.Hour)
	recent := goCacheEntry(t, dir, "cc-recent", 90*time.Minute)
	newer := goCacheEntry(t, dir, "dd-newer", 3*time.Hour)

	var out strings.Builder
	if err := trimGoCache(goCacheIn(t, dir), 250, 0, time.Now().Add(-idleGrace), false, &out); err != nil {
		t.Fatal(err)
	}
	for p, stays := range map[string]bool{oldest: false, older: false, newer: true, recent: true, filepath.Join(dir, "README"): true} {
		if _, err := os.Stat(p); (err == nil) != stays {
			t.Errorf("%s exists = %v, want %v", filepath.Base(p), err == nil, stays)
		}
	}
	// A tool may still be reading an entry go list found for it 90 minutes
	// ago: it stays, over the limit if need be.
	if err := trimGoCache(goCacheIn(t, dir), 0, 0, time.Now().Add(-idleGrace), false, &out); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(recent); err != nil {
		t.Errorf("removed an entry used within the grace period: %v", err)
	}
	if _, err := os.Stat(newer); err == nil {
		t.Error("kept an entry over the limit")
	}
}

func TestTrimGoCacheTrimsOnlyItsEntries(t *testing.T) {
	dir := t.TempDir()
	old := time.Now().Add(-72 * time.Hour)
	// The fuzzing corpus is no cache entry: Go never trims it.
	corpus := filepath.Join(dir, "fuzz", "example.com", "p", "FuzzParse", "0123abcd")
	write(t, corpus, "input")
	// A cached executable is a -d directory, whose time Go refreshes on use
	// rather than the file's inside it.
	exe := func(name string, used time.Time) string {
		entry := filepath.Join(dir, name[:2], name+"-d")
		write(t, filepath.Join(entry, "server"), strings.Repeat("x", 100))
		for _, p := range []string{filepath.Join(entry, "server"), entry} {
			if err := os.Chtimes(p, old, old); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.Chtimes(entry, used, used); err != nil {
			t.Fatal(err)
		}
		return entry
	}
	ran := exe("ee-ran", time.Now().Add(-10*time.Minute))
	idle := exe("ff-idle", old)
	if err := os.Chtimes(corpus, old, old); err != nil {
		t.Fatal(err)
	}

	if err := trimGoCache(goCacheIn(t, dir), 0, 0, time.Now().Add(-idleGrace), false, io.Discard); err != nil {
		t.Fatal(err)
	}
	for p, stays := range map[string]bool{corpus: true, filepath.Join(ran, "server"): true, idle: false} {
		if _, err := os.Stat(p); (err == nil) != stays {
			t.Errorf("%s exists = %v, want %v", p, err == nil, stays)
		}
	}
}

func TestParseSize(t *testing.T) {
	for in, want := range map[string]int64{"60GB": 60 << 30, "500m": 500 << 20, "1.5G": 3 << 29, "0": 0, "2048": 2048} {
		if got, err := parseSize(in); err != nil || got != want {
			t.Errorf("parseSize(%q) = %d, %v; want %d", in, got, err, want)
		}
	}
	for _, in := range []string{"", "lots", "-1GB"} {
		if _, err := parseSize(in); err == nil {
			t.Errorf("parseSize(%q) succeeded", in)
		}
	}
}

// stubScheduler points HOME at a temporary directory and records the
// launchctl and systemctl commands a test would run, running none.
func stubScheduler(t *testing.T) (home string, ran *[][]string) {
	t.Helper()
	home = t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	t.Setenv("PATH", "/opt/bin:/usr/bin")
	ran = new([][]string)
	run := scheduler
	scheduler = func(_ context.Context, name string, args ...string) error {
		*ran = append(*ran, append([]string{name}, args...))
		return nil
	}
	t.Cleanup(func() { scheduler = run })
	return home, ran
}

// defaultSchedule is the flags' defaults, as `dev clean` declares them.
func defaultSchedule() cleanSchedule {
	var s cleanSchedule
	cleanFlags(pflag.NewFlagSet("t", pflag.ContinueOnError), &s)
	return s
}

func given(names ...string) func(string) bool {
	return func(n string) bool { return slices.Contains(names, n) }
}

func TestCleanScheduleFiles(t *testing.T) {
	home, ran := stubScheduler(t)
	s := cleanSchedule{exe: "/bin/dev", repos: []string{"/src/a & b", `/src/"100%" $x`}, idle: 6 * time.Hour, stale: 0, goCache: "25GB", minFree: "40GB", every: 3 * time.Hour}

	if err := installClean(t.Context(), "darwin", s); err != nil {
		t.Fatal(err)
	}
	plist, err := os.ReadFile(filepath.Join(home, "Library", "LaunchAgents", cleanLabel+".plist"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"<string>/bin/dev</string>", "<string>clean</string>", "<string>/src/a &amp; b</string>", "<integer>10800</integer>", "<string>/opt/bin:/usr/bin</string>"} {
		if !strings.Contains(string(plist), want) {
			t.Errorf("plist lacks %s:\n%s", want, plist)
		}
	}
	if last := (*ran)[len(*ran)-1]; last[0] != "launchctl" || last[1] != "bootstrap" {
		t.Errorf("launchctl not loaded: %v", *ran)
	}

	*ran = nil
	if err := installClean(t.Context(), "linux", s); err != nil {
		t.Fatal(err)
	}
	units := filepath.Join(home, ".config", "systemd", "user")
	service, err := os.ReadFile(filepath.Join(units, cleanUnit+".service"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(service), `ExecStart="/bin/dev" "clean" "--idle" "6h0m0s" "--stale" "0s" "--go-cache" "25GB" "--min-free" "40GB" "/src/a & b"`) {
		t.Errorf("service runs the wrong command:\n%s", service)
	}
	timer, err := os.ReadFile(filepath.Join(units, cleanUnit+".timer"))
	if err != nil || !strings.Contains(string(timer), "OnUnitActiveSec=10800s") {
		t.Errorf("timer: %v\n%s", err, timer)
	}
	if !slices.ContainsFunc(*ran, func(c []string) bool {
		return slices.Equal(c, []string{"systemctl", "--user", "enable", "--now", cleanUnit + ".timer"})
	}) {
		t.Errorf("timer not enabled: %v", *ran)
	}

	// What was written reads back as it was, quoting and all.
	for _, goos := range []string{"darwin", "linux"} {
		got, err := readSchedule(goos)
		if err != nil {
			t.Fatalf("%s: %v", goos, err)
		}
		if got == nil || got.exe != s.exe || !slices.Equal(got.repos, s.repos) || got.idle != s.idle || got.stale != s.stale || got.goCache != s.goCache || got.minFree != s.minFree || got.every != s.every {
			t.Errorf("%s: read back %+v, want %+v", goos, got, s)
		}
	}
	if err := installClean(t.Context(), "plan9", s); err == nil {
		t.Error("installed on an unsupported system")
	}
}

func TestCleanScheduleRetriesBootstrap(t *testing.T) {
	_, ran := stubScheduler(t)
	t.Cleanup(func(w time.Duration) func() { return func() { bootstrapWait = w } }(bootstrapWait))
	s := cleanSchedule{exe: "/bin/dev", repos: []string{"/src/a"}, goCache: "25GB", every: 3 * time.Hour}
	// launchctl answers "Input/output error" until bootout's job is gone.
	busy := func(n int) {
		tries := 0
		scheduler = func(_ context.Context, name string, args ...string) error {
			*ran = append(*ran, append([]string{name}, args...))
			if args[0] == "bootstrap" {
				if tries++; tries <= n {
					return errors.New("Bootstrap failed: 5: Input/output error")
				}
			}
			return nil
		}
	}
	bootstraps := func() (n int) {
		for _, r := range *ran {
			if r[1] == "bootstrap" {
				n++
			}
		}
		return n
	}

	bootstrapWait = 5 * time.Second
	busy(2)
	if err := installClean(t.Context(), "darwin", s); err != nil {
		t.Fatalf("install while the old job stops: %v", err)
	}
	if n := bootstraps(); n != 3 {
		t.Errorf("bootstrap ran %d times, want 3", n)
	}

	*ran = nil
	bootstrapWait = 0
	busy(1)
	if err := installClean(t.Context(), "darwin", s); err == nil {
		t.Error("install succeeded though launchctl never took the job")
	}
}

func TestCleanScheduleAppends(t *testing.T) {
	for _, goos := range []string{"darwin", "linux"} {
		t.Run(goos, func(t *testing.T) {
			stubScheduler(t)
			core, games, lib := t.TempDir(), t.TempDir(), t.TempDir()
			install := func(add []string, flags cleanSchedule, names ...string) string {
				t.Helper()
				var out strings.Builder
				if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", add: add, flags: flags, given: given(names...)}, &out); err != nil {
					t.Fatal(err)
				}
				return out.String()
			}
			read := func() *cleanSchedule {
				t.Helper()
				s, err := readSchedule(goos)
				if err != nil || s == nil {
					t.Fatalf("readSchedule: %v, %v", s, err)
				}
				return s
			}

			first := defaultSchedule()
			first.idle = 2 * time.Hour
			out := install([]string{core, games}, first, "idle")
			if !strings.Contains(out, core+"  (added)") || !strings.Contains(out, games+"  (added)") {
				t.Errorf("a new schedule's repositories are not marked added:\n%s", out)
			}

			// Lowering the cache limit for one repository keeps the other,
			// and the idle time given before.
			lower := defaultSchedule()
			lower.goCache = "25GB"
			out = install([]string{core}, lower, "go-cache")
			s := read()
			if !slices.Equal(s.repos, []string{core, games}) {
				t.Errorf("repositories = %v, want both kept once", s.repos)
			}
			if s.goCache != "25GB" || s.idle != 2*time.Hour || s.stale != 72*time.Hour || s.minFree != "50GB" || s.every != 15*time.Minute {
				t.Errorf("flags not merged: %+v", s)
			}
			for _, want := range []string{
				"dev clean runs every 15m0s on:\n",
				"  " + core + "\n", "  " + games + "\n",
				"--idle 2h0m0s, --stale 72h0m0s, --go-cache 25GB (was 60GB), --min-free 50GB\n",
			} {
				if !strings.Contains(out, want) {
					t.Errorf("summary lacks %q:\n%s", want, out)
				}
			}
			if strings.Contains(out, "(added)") {
				t.Errorf("a repository already scheduled is marked added:\n%s", out)
			}
			wantLog := "journalctl --user -u " + cleanUnit
			if goos == "darwin" {
				wantLog = cleanLog(os.Getenv("HOME"))
			}
			if !strings.Contains(out, wantLog) {
				t.Errorf("summary does not say where it logs (%s):\n%s", wantLog, out)
			}

			out = install([]string{lib}, defaultSchedule())
			if s := read(); !slices.Equal(s.repos, []string{core, games, lib}) || s.goCache != "25GB" {
				t.Errorf("after adding lib: %+v", s)
			}
			if !strings.Contains(out, lib+"  (added)") || strings.Contains(out, "(was") {
				t.Errorf("summary of adding lib:\n%s", out)
			}

			out = install([]string{games}, defaultSchedule())
			if !strings.Contains(out, "nothing changed") || !strings.Contains(out, lib+"\n") {
				t.Errorf("a re-install that changes nothing should say so and show the schedule:\n%s", out)
			}

			var status strings.Builder
			if err := scheduleStatus(goos, &status); err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(status.String(), "--go-cache 25GB, --min-free 50GB\n") || strings.Contains(status.String(), "added") {
				t.Errorf("status:\n%s", status.String())
			}

			// --replace starts over.
			fresh := defaultSchedule()
			fresh.every = time.Hour
			install([]string{lib}, fresh, "every")
			var replaced strings.Builder
			if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", add: []string{lib}, flags: defaultSchedule(), given: given(), replace: true}, &replaced); err != nil {
				t.Fatal(err)
			}
			if s := read(); !slices.Equal(s.repos, []string{lib}) || s.goCache != "60GB" || s.idle != 6*time.Hour || s.every != 15*time.Minute {
				t.Errorf("after --replace: %+v", s)
			}
			if !strings.Contains(replaced.String(), core+"  (removed)") || !strings.Contains(replaced.String(), "every 15m0s (was 1h0m0s)") {
				t.Errorf("summary of --replace:\n%s", replaced.String())
			}
		})
	}
}

func TestCleanScheduleUninstall(t *testing.T) {
	for _, goos := range []string{"darwin", "linux"} {
		t.Run(goos, func(t *testing.T) {
			home, _ := stubScheduler(t)
			a, b := t.TempDir(), t.TempDir()
			uninstall := func(repos ...string) string {
				t.Helper()
				var out strings.Builder
				if err := scheduleUninstall(t.Context(), goos, repos, &out); err != nil {
					t.Fatal(err)
				}
				return out.String()
			}
			flags := defaultSchedule()
			flags.goCache = "10GB"
			if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", add: []string{a, b}, flags: flags, given: given("go-cache")}, io.Discard); err != nil {
				t.Fatal(err)
			}

			out := uninstall(a)
			s, err := readSchedule(goos)
			if err != nil || s == nil || !slices.Equal(s.repos, []string{b}) || s.goCache != "10GB" {
				t.Fatalf("after removing one: %+v, %v", s, err)
			}
			if !strings.Contains(out, a+"  (removed)") || !strings.Contains(out, "  "+b+"\n") {
				t.Errorf("summary of removing one:\n%s", out)
			}

			if out := uninstall("/not/scheduled"); !strings.Contains(out, "/not/scheduled is not on the schedule") {
				t.Errorf("removing one not scheduled:\n%s", out)
			}

			// The last one takes the schedule with it.
			if out := uninstall(b); !strings.Contains(out, "no longer runs on a schedule") {
				t.Errorf("removing the last:\n%s", out)
			}
			paths, err := schedulePaths(goos, home)
			if err != nil {
				t.Fatal(err)
			}
			for _, f := range paths {
				if _, err := os.Stat(f); err == nil {
					t.Errorf("%s left after removing the last repository", f)
				}
			}
			var status strings.Builder
			if err := scheduleStatus(goos, &status); err != nil || !strings.Contains(status.String(), "does not run on a schedule") {
				t.Errorf("status with none: %v\n%s", err, status.String())
			}

			// Without a repository, the whole schedule goes.
			if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", add: []string{a, b}, flags: flags, given: given()}, io.Discard); err != nil {
				t.Fatal(err)
			}
			uninstall()
			if s, err := readSchedule(goos); s != nil || err != nil {
				t.Errorf("after uninstalling everything: %+v, %v", s, err)
			}
		})
	}
}

func TestCleanScheduleUnreadable(t *testing.T) {
	for _, goos := range []string{"darwin", "linux"} {
		t.Run(goos, func(t *testing.T) {
			home, _ := stubScheduler(t)
			paths, err := schedulePaths(goos, home)
			if err != nil {
				t.Fatal(err)
			}
			for _, p := range paths {
				write(t, p, "edited by hand\n")
			}
			if _, err := readSchedule(goos); err == nil {
				t.Fatal("read a hand-edited schedule as dev clean's")
			}
			var status strings.Builder
			if err := scheduleStatus(goos, &status); err != nil || !strings.Contains(status.String(), "not one dev can read") {
				t.Errorf("status: %v\n%s", err, status.String())
			}
			if err := scheduleUninstall(t.Context(), goos, []string{"/src/a"}, io.Discard); err == nil {
				t.Error("removed one repository from a schedule it cannot read")
			}

			a := t.TempDir()
			var out strings.Builder
			if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", add: []string{a}, flags: defaultSchedule(), given: given()}, &out); err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(out.String(), "not one dev can read") || !strings.Contains(out.String(), a+"  (added)") {
				t.Errorf("install over an unreadable schedule:\n%s", out.String())
			}
			if s, err := readSchedule(goos); err != nil || s == nil || !slices.Equal(s.repos, []string{a}) {
				t.Errorf("after replacing it: %+v, %v", s, err)
			}
		})
	}
}

func TestCleanInstallCommand(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		t.Skip("dev clean schedules itself on macOS and Linux")
	}
	isolateGit(t)
	stubScheduler(t)
	exe := cleanExecutable
	cleanExecutable = func() (string, error) { return "/bin/dev", nil }
	t.Cleanup(func() { cleanExecutable = exe })
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	core, games := filepath.Join(root, "core"), filepath.Join(root, "games")
	for _, r := range []string{core, games} {
		gitT(t, root, "init", "-q", r)
	}
	run := func(args ...string) string {
		t.Helper()
		var verbose bool
		cmd := newCleanCmd(&verbose)
		var out strings.Builder
		cmd.SetOut(&out)
		cmd.SetErr(&out)
		cmd.SetArgs(args)
		if err := cmd.ExecuteContext(t.Context()); err != nil {
			t.Fatalf("dev clean %v: %v\n%s", args, err, out.String())
		}
		t.Logf("dev clean %s\n%s", strings.Join(args, " "), out.String())
		return out.String()
	}

	run("--install", "--idle", "4h", core, games)
	run("--install", "--go-cache", "25GB", filepath.Join(core, "."))
	s, err := readSchedule(runtime.GOOS)
	if err != nil || s == nil {
		t.Fatal(s, err)
	}
	if !slices.Equal(s.repos, []string{core, games}) || s.idle != 4*time.Hour || s.goCache != "25GB" {
		t.Errorf("after lowering the cache limit: %+v", s)
	}
	if out := run("--status"); !strings.Contains(out, "--idle 4h0m0s, --stale 72h0m0s, --go-cache 25GB, --min-free 50GB\n") {
		t.Errorf("status:\n%s", out)
	}
	run("--uninstall", games)
	if s, _ := readSchedule(runtime.GOOS); s == nil || !slices.Equal(s.repos, []string{core}) {
		t.Errorf("after removing games: %+v", s)
	}
}

// stubGoCaches makes each process in caches use the Go build cache there, and
// leaves dev unable to tell any other's.
func stubGoCaches(t *testing.T, caches map[int]string) {
	t.Helper()
	find := processGoCache
	processGoCache = func(p process) (os.FileInfo, error) {
		if dir, ok := caches[p.pid]; ok {
			return os.Stat(dir)
		}
		return nil, errors.New("not permitted")
	}
	t.Cleanup(func() { processGoCache = find })
}

func TestOldestBuild(t *testing.T) {
	stubGoCaches(t, nil)
	ps := func(args ...string) process { return process{pid: 10, ppid: 1, args: args} }
	child := func(args ...string) process { return process{pid: 11, ppid: 10, args: args} }
	for _, tc := range []struct {
		name  string
		procs []process
		want  bool
	}{
		{"go test", []process{ps("/usr/local/go/bin/go", "test", "-race", "./...")}, true},
		{"go vet with flags first", []process{ps("go", "-C", "dev", "vet", "./...")}, true},
		{"go fix", []process{ps("go", "fix", "./...")}, true},
		{"compile", []process{ps("/usr/local/go/pkg/tool/darwin_arm64/compile", "-o", "x.a")}, true},
		{"golangci-lint", []process{ps("/home/me/go/bin/golangci-lint", "run")}, true},
		{"go tool golangci-lint", []process{ps("go", "tool", "-modfile=tools/go.mod", "golangci-lint", "run")}, true},
		{"go tool with flag values apart", []process{ps("go", "tool", "-C", "tools", "-modfile", "go.mod", "golangci-lint", "run")}, true},
		{"go tool by package path", []process{ps("go", "tool", "github.com/golangci/golangci-lint/v2/cmd/golangci-lint", "run")}, true},
		{"go run while building", []process{ps("go", "run", "./cmd/server")}, true},
		{"go run compiling C", []process{ps("go", "run", "./cmd/server"), child("clang", "-o", "/tmp/go-build1/b001/_x001.o")}, true},
		{"go run once its program runs", []process{ps("go", "run", "./cmd/server"), child("/tmp/go-build123/b001/exe/server")}, false},
		{"go run of a program in the cache", []process{
			ps("go", "run", "./cmd/server"),
			child("/data/gocache/3e/3e41b200732f1862386ddf5ad33ee45699d7bdeb1d86ec6083ec0b7f624636ab-d/server", "serve"),
		}, false},
		{"go run -exec", []process{ps("go", "run", "-exec", "sudo", "./cmd/server"), child("sudo", "/tmp/go-build1/b001/exe/server")}, false},
		{"go tool dev", []process{ps("go", "-C", "tools", "tool", "dev", "mcp")}, false},
		{"gopls", []process{ps("/home/me/go/bin/gopls", "serve")}, false},
		{"go env", []process{ps("go", "env", "GOCACHE")}, false},
		{"go tool pprof", []process{ps("go", "tool", "pprof", "cpu.out")}, false},
		{"an editor", []process{ps("vim", "compile.go")}, false},
	} {
		if got := len(goBuilds(tc.procs)) > 0; got != tc.want {
			t.Errorf("%s: building = %v, want %v", tc.name, got, tc.want)
		}
	}

	now := time.Now()
	procs := []process{
		{pid: 1, args: []string{"go", "build", "./..."}, start: now.Add(-time.Minute)},
		{pid: 2, args: []string{"go", "test", "./..."}, start: now.Add(-time.Hour)},
		{pid: 3, args: []string{"gopls"}, start: now.Add(-48 * time.Hour)},
	}
	dir := t.TempDir()
	if b := oldestBuild(goBuilds(procs), dir); b == nil || b.pid != 2 {
		t.Errorf("oldest build = %+v, want the go test", b)
	}
	// One known to build with another cache leaves this one to the other.
	stubGoCaches(t, map[int]string{2: t.TempDir()})
	if b := oldestBuild(goBuilds(procs), dir); b == nil || b.pid != 1 {
		t.Errorf("oldest build that may use this cache = %+v, want the go build", b)
	}
}

func TestParseElapsed(t *testing.T) {
	for in, want := range map[string]time.Duration{
		"00:07":       7 * time.Second,
		"12:34":       12*time.Minute + 34*time.Second,
		"02:03:04":    2*time.Hour + 3*time.Minute + 4*time.Second,
		"27-18:19:24": 27*24*time.Hour + 18*time.Hour + 19*time.Minute + 24*time.Second,
	} {
		if got, err := parseElapsed(in); err != nil || got != want {
			t.Errorf("parseElapsed(%q) = %v, %v; want %v", in, got, err, want)
		}
	}
	for _, in := range []string{"", "7", "x:07", "1-2-03:04"} {
		if _, err := parseElapsed(in); err == nil {
			t.Errorf("parseElapsed(%q) succeeded", in)
		}
	}
}

// goCacheEntry writes a 100-byte cache entry last used ago in dir.
func goCacheEntry(t *testing.T, dir, name string, ago time.Duration) string {
	t.Helper()
	p := filepath.Join(dir, name[:2], name+"-d")
	write(t, p, strings.Repeat("x", 100))
	then := time.Now().Add(-ago)
	if err := os.Chtimes(p, then, then); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCleanGoCacheKeepsWhatBuildsMayRead(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("GOCACHE", dir)
	stubGoCaches(t, map[int]string{42: dir})
	old := goCacheEntry(t, dir, "aa-old", 48*time.Hour)
	unread := goCacheEntry(t, dir, "cc-unread", 5*time.Hour+2*time.Minute)
	read := goCacheEntry(t, dir, "bb-read", 5*time.Hour)
	var procs []process
	list := listProcesses
	listProcesses = func(context.Context) ([]process, error) { return procs, nil }
	t.Cleanup(func() { listProcesses = list })
	exists := func(p string) bool { _, err := os.Stat(p); return err == nil }

	// A go test running for four hours may read what Go marked used since an
	// hour before it started, but nothing older.
	procs = []process{{pid: 42, ppid: 1, start: time.Now().Add(-4 * time.Hour), args: []string{"go", "test", "./..."}}}
	var out strings.Builder
	if err := cleanGoCaches(t.Context(), nil, 10, 0, false, &out); err != nil {
		t.Fatal(err)
	}
	if exists(old) || exists(unread) || !exists(read) {
		t.Errorf("old exists = %v, unread exists = %v, read exists = %v; want only what the build may read", exists(old), exists(unread), exists(read))
	}
	if !strings.Contains(out.String(), "keeping what a build running since ") || !strings.Contains(out.String(), "(42 go test ./...)") {
		t.Errorf("no word of the build:\n%s", out.String())
	}

	procs = nil
	if err := cleanGoCaches(t.Context(), nil, 10, 0, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if exists(read) {
		t.Error("left the cache over its limit with no build running")
	}

	listProcesses = func(context.Context) ([]process, error) { return nil, errors.New("no ps") }
	goCacheEntry(t, dir, "cc-old", 48*time.Hour)
	if err := cleanGoCaches(t.Context(), nil, 10, 0, false, io.Discard); err == nil {
		t.Error("trimmed without knowing whether a build runs")
	}
}

func TestCleanGoCachesGuardsEachByItsOwnBuilds(t *testing.T) {
	own, sandbox := t.TempDir(), t.TempDir()
	t.Setenv("GOCACHE", own)
	list := listProcesses
	listProcesses = func(context.Context) ([]process, error) {
		return []process{{pid: 42, ppid: 1, start: time.Now().Add(-72 * time.Hour), args: []string{"go", "test", "./..."}}}, nil
	}
	t.Cleanup(func() { listProcesses = list })
	// The sandbox's cache under another name, as TMPDIR has on macOS.
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(sandbox, link); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name                     string
		caches                   map[int]string
		ownStays, sandboxedStays bool
	}{
		{"a build with Go's own cache", map[int]string{42: own}, true, false},
		{"a build in the sandbox", map[int]string{42: link}, false, true},
		{"a build with a third cache", map[int]string{42: t.TempDir()}, false, false},
		{"a build dev cannot read", nil, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stubGoCaches(t, tc.caches)
			inOwn := goCacheEntry(t, own, "aa-own", 24*time.Hour)
			inSandbox := goCacheEntry(t, sandbox, "aa-sandbox", 24*time.Hour)
			var out strings.Builder
			if err := cleanGoCaches(t.Context(), []string{sandbox}, 10, 0, false, &out); err != nil {
				t.Fatal(err)
			}
			for _, c := range []struct {
				dir, entry string
				stays      bool
			}{{own, inOwn, tc.ownStays}, {sandbox, inSandbox, tc.sandboxedStays}} {
				if _, err := os.Stat(c.entry); (err == nil) != c.stays {
					t.Errorf("%s exists = %v, want %v", c.entry, err == nil, c.stays)
				}
				if got := strings.Contains(out.String(), "Go build cache "+c.dir+": keeping what a build running since "); got != c.stays {
					t.Errorf("names a build in %s = %v, want %v:\n%s", c.dir, got, c.stays, out.String())
				}
			}
			if got := strings.Contains(out.String(), "with a cache dev cannot tell"); got != (tc.caches == nil) {
				t.Errorf("says it cannot tell the cache = %v:\n%s", got, out.String())
			}
		})
	}
}

// TestSleeper is no test: it is the process TestProcessGoCache looks at, as
// macOS hides the environment of its own programs, such as sleep.
func TestSleeper(t *testing.T) {
	if os.Getenv("DEV_TEST_SLEEPER") == "" {
		t.Skip("run by TestProcessGoCache")
	}
	fmt.Println("running")
	time.Sleep(time.Minute)
}

func TestProcessGoCache(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	run := func(t *testing.T, env ...string) int {
		t.Helper()
		cmd := exec.CommandContext(t.Context(), exe, "-test.run=^TestSleeper$")
		cmd.Env = slices.Concat(env, []string{"DEV_TEST_SLEEPER=1"})
		out, err := cmd.StdoutPipe()
		if err != nil {
			t.Fatal(err)
		}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
		if line, err := bufio.NewReader(out).ReadString('\n'); err != nil || line != "running\n" {
			t.Fatalf("the sleeper printed %q, %v", line, err)
		}
		return cmd.Process.Pid
	}
	want := func(t *testing.T, pid int, dir string) {
		t.Helper()
		info, err := os.Stat(dir)
		if err != nil {
			t.Fatal(err)
		}
		if got, err := processGoCache(process{pid: pid, start: time.Now()}); err != nil || !os.SameFile(got, info) {
			t.Errorf("processGoCache = %v, %v; want %s", got, err, dir)
		}
	}

	t.Run("GOCACHE", func(t *testing.T) {
		dir := t.TempDir()
		want(t, run(t, "HOME="+t.TempDir(), "GOCACHE="+dir), dir)
	})
	t.Run("go env -w", func(t *testing.T) {
		dir, file := t.TempDir(), filepath.Join(t.TempDir(), "env")
		write(t, file, "GOCACHE="+dir+"\n")
		pid := run(t, "HOME="+t.TempDir(), "GOENV="+file)
		want(t, pid, dir)
		// Changed under a build, it no longer says what that build read.
		if got, err := processGoCache(process{pid: pid, start: time.Now().Add(-time.Hour)}); err == nil {
			t.Errorf("the cache is %v; want dev unable to tell", got)
		}
	})
	t.Run("the default", func(t *testing.T) {
		home := t.TempDir()
		cache, config := filepath.Join(home, ".cache", "go-build"), filepath.Join(home, ".config")
		if runtime.GOOS == "darwin" {
			cache = filepath.Join(home, "Library", "Caches", "go-build")
			config = filepath.Join(home, "Library", "Application Support")
		}
		if err := os.MkdirAll(cache, 0o750); err != nil {
			t.Fatal(err)
		}
		want(t, run(t, "HOME="+home), cache)
		// As the go command itself finds it, its telemetry off so that it
		// writes nothing while the test's directory is deleted.
		write(t, filepath.Join(config, "go", "telemetry", "mode"), "off")
		cmd := exec.CommandContext(t.Context(), "go", "env", "GOCACHE")
		cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + home, "GOTOOLCHAIN=local"}
		cmd.Dir = "/"
		if out, err := cmd.Output(); err != nil || strings.TrimSpace(string(out)) != cache {
			t.Errorf("go env GOCACHE = %q, %v; want %s", out, err, cache)
		}
	})
	t.Run("unknown", func(t *testing.T) {
		for _, env := range [][]string{nil, {"GOCACHE=off"}, {"GOCACHE=relative"}, {"GOCACHE=" + filepath.Join(t.TempDir(), "gone")}} {
			if got, err := processGoCache(process{pid: run(t, env...), start: time.Now()}); err == nil {
				t.Errorf("with %v, the cache is %v; want dev unable to tell", env, got)
			}
		}
		if _, err := processGoCache(process{pid: 1 << 30}); err == nil {
			t.Error("told the cache of a process that does not run")
		}
	})
	t.Run("hidden by macOS", func(t *testing.T) {
		if runtime.GOOS != "darwin" {
			t.Skip("macOS alone hides its own programs' environment")
		}
		cmd := exec.CommandContext(t.Context(), "/bin/sleep", "60")
		cmd.Env = []string{"HOME=" + t.TempDir(), "GOCACHE=" + t.TempDir()}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
		if got, err := processGoCache(process{pid: cmd.Process.Pid}); err == nil {
			t.Errorf("the cache is %v; want dev unable to tell", got)
		}
	})
}

func TestParseEnv(t *testing.T) {
	// As in Go, an empty string is no variable, and the first of a name
	// repeated counts.
	got := parseEnv([]byte("A=1\x00\x00GOCACHE=/a=b\x00GOCACHE=/c\x00EMPTY=\x00none\x00"))
	if want := map[string]string{"A": "1", "GOCACHE": "/a=b", "EMPTY": ""}; !maps.Equal(got, want) {
		t.Errorf("parseEnv = %v, want %v", got, want)
	}
}

func goCacheIn(t *testing.T, dir string) goCache {
	t.Helper()
	c, err := readGoCache(dir)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestCleanGoCachesTrimsTheOthersToo(t *testing.T) {
	own, sandbox, missing := t.TempDir(), t.TempDir(), filepath.Join(t.TempDir(), "gone")
	t.Setenv("GOCACHE", own)
	list, disk := listProcesses, diskFree
	listProcesses = func(context.Context) ([]process, error) { return nil, nil }
	t.Cleanup(func() { listProcesses, diskFree = list, disk })
	exists := func(p string) bool { _, err := os.Stat(p); return err == nil }

	ownOld := goCacheEntry(t, own, "aa-old", 72*time.Hour)
	ownNew := goCacheEntry(t, own, "bb-new", 24*time.Hour)
	var held []string
	for i, name := range []string{"aa-1", "bb-2", "cc-3", "dd-4"} {
		held = append(held, goCacheEntry(t, sandbox, name, time.Duration(96-i)*time.Hour))
	}
	// The disk is 150 bytes short of the floor, which bringing the sandbox's
	// cache to its limit already meets, so Go's own keeps what it holds.
	diskFree = func(string) (int64, error) {
		free := int64(350)
		for _, p := range held {
			if !exists(p) {
				free += 100
			}
		}
		return free, nil
	}

	var out strings.Builder
	if err := cleanGoCaches(t.Context(), []string{missing, sandbox, own}, 200, 500, false, &out); err != nil {
		t.Fatal(err)
	}
	for p, stays := range map[string]bool{ownOld: true, ownNew: true, held[0]: false, held[1]: false, held[2]: true, held[3]: true} {
		if exists(p) != stays {
			t.Errorf("%s exists = %v, want %v", p, !stays, stays)
		}
	}
	for want, n := range map[string]int{
		"Go build cache " + sandbox + ": freed 200B, 200B left": 1,
		"Go build cache " + own + ": freed 0B, 200B left":       1,
		"Go build cache " + missing + ": not found":             1,
	} {
		if strings.Count(out.String(), want) != n {
			t.Errorf("want %q once in:\n%s", want, out.String())
		}
	}
}

// goWorkFolder makes a 100-byte work folder in tmp that last changed ago.
func goWorkFolder(t *testing.T, tmp, name string, ago time.Duration) string {
	t.Helper()
	p := filepath.Join(tmp, name)
	write(t, filepath.Join(p, "b001", "exe", "app"), strings.Repeat("x", 100))
	then := time.Now().Add(-ago)
	if err := os.Chtimes(p, then, then); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCleanGoWorkDirsKeepsWhatIsInUse(t *testing.T) {
	ago := func(d time.Duration) time.Time { return time.Now().Add(-d) }
	for _, tc := range []struct {
		name  string
		procs []process
		stays bool
	}{
		{"nothing running", nil, false},
		{"its program running", []process{{pid: 2, ppid: 1, start: ago(5 * time.Hour), args: []string{"/other/name/for/tmp/go-build123/b001/exe/app", "serve"}}}, true},
		{"a tool writing to it", []process{{pid: 2, ppid: 1, start: ago(time.Minute), args: []string{"clang", "-o", "$WORK/go-build123/b001/a.out"}}}, true},
		{"another's program running", []process{{pid: 2, ppid: 1, start: ago(5 * time.Hour), args: []string{"/tmp/go-build1234/b001/exe/app"}}}, false},
		{"a build older than it", []process{{pid: 2, ppid: 1, start: ago(5 * time.Hour), args: []string{"go", "test", "./..."}}}, true},
		{"a build started as it was made", []process{{pid: 2, ppid: 1, start: ago(4*time.Hour - 30*time.Second), args: []string{"go", "test", "./..."}}}, true},
		{"a build of unknown age", []process{{pid: 2, ppid: 1, args: []string{"go", "test", "./..."}}}, true},
		{"a build started since", []process{{pid: 2, ppid: 1, start: ago(3 * time.Hour), args: []string{"go", "test", "./..."}}}, false},
		{"go run, done building", []process{
			{pid: 2, ppid: 1, start: ago(5 * time.Hour), args: []string{"go", "run", "./app"}},
			{pid: 3, ppid: 2, start: ago(5 * time.Hour), args: []string{"/tmp/go-build9/b001/exe/app"}},
		}, false},
		{"another program", []process{{pid: 2, ppid: 1, start: ago(5 * time.Hour), args: []string{"gopls"}}}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stubGoCaches(t, nil)
			list := listProcesses
			listProcesses = func(context.Context) ([]process, error) { return tc.procs, nil }
			t.Cleanup(func() { listProcesses = list })
			tmp := t.TempDir()
			dir := goWorkFolder(t, tmp, "go-build123", 4*time.Hour)
			if err := cleanGoWorkDirs(t.Context(), []string{tmp}, false, false, io.Discard); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(dir); (err == nil) != tc.stays {
				t.Errorf("exists = %v, want %v", err == nil, tc.stays)
			}
		})
	}
}

func TestCleanGoWorkDirsRemovesOnlyWorkFolders(t *testing.T) {
	list := listProcesses
	listProcesses = func(context.Context) ([]process, error) { return nil, nil }
	t.Cleanup(func() { listProcesses = list })
	tmp, other := t.TempDir(), t.TempDir()
	const day = 24 * time.Hour
	gone := []string{
		goWorkFolder(t, tmp, "go-build1", day),
		goWorkFolder(t, tmp, "go-link-2", day),
		goWorkFolder(t, other, "go-build3", day),
	}
	// As a killed test of a module cache leaves one.
	readOnly := filepath.Join(gone[0], "b001", "exe")
	if err := os.Chmod(readOnly, 0o500); err != nil {
		t.Fatal(err)
	}
	stay := []string{
		goWorkFolder(t, tmp, "go-build4", time.Hour),
		goWorkFolder(t, tmp, "go-build", day),
		goWorkFolder(t, tmp, "go-build5-notes", day),
		goWorkFolder(t, tmp, "my-go-build6", day),
	}
	cache := goWorkFolder(t, tmp, "go-build7", day)
	goCacheEntry(t, cache, "00-old", day)
	if err := os.Chtimes(cache, time.Now().Add(-day), time.Now().Add(-day)); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(tmp, "go-build8")
	if err := os.Symlink(stay[1], link); err != nil {
		t.Fatal(err)
	}
	stay = append(stay, cache, link)
	exists := func(p string) bool { _, err := os.Lstat(p); return err == nil }
	tmps := []string{tmp, other, filepath.Join(tmp, "missing")}

	var out strings.Builder
	if err := cleanGoWorkDirs(t.Context(), tmps, true, false, &out); err != nil {
		t.Fatal(err)
	}
	for _, p := range append(slices.Clone(gone), stay...) {
		if !exists(p) {
			t.Errorf("a dry run removed %s", p)
		}
	}
	if want := "Go work folders in " + tmp + ": would free 200B in 2 that killed builds left, 1 kept\n"; !strings.Contains(out.String(), want) {
		t.Errorf("want %q in:\n%s", want, out.String())
	}

	out.Reset()
	if err := cleanGoWorkDirs(t.Context(), tmps, false, false, &out); err != nil {
		t.Fatal(err)
	}
	for _, p := range gone {
		if exists(p) {
			t.Errorf("left %s", p)
		}
	}
	for _, p := range stay {
		if !exists(p) {
			t.Errorf("removed %s", p)
		}
	}
	if want := "Go work folders in " + other + ": freed 100B in 1 that killed builds left, 0 kept\n"; !strings.Contains(out.String(), want) {
		t.Errorf("want %q in:\n%s", want, out.String())
	}

	out.Reset()
	if err := cleanGoWorkDirs(t.Context(), tmps, false, false, &out); err != nil || out.Len() > 0 {
		t.Errorf("with nothing left to remove: %v, %q", err, out.String())
	}

	left := goWorkFolder(t, tmp, "go-build9", day)
	listProcesses = func(context.Context) ([]process, error) { return nil, errors.New("no ps") }
	if err := cleanGoWorkDirs(t.Context(), tmps, false, false, io.Discard); err == nil || !exists(left) {
		t.Errorf("without knowing what runs: error %v, %s exists = %v", err, left, exists(left))
	}
}

func TestGoTempDirs(t *testing.T) {
	tmp, other := t.TempDir(), t.TempDir()
	t.Setenv("TMPDIR", tmp+"/")
	for gotmp, want := range map[string][]string{"": {tmp}, tmp: {tmp}, other: {tmp, other}} {
		t.Setenv("GOTMPDIR", gotmp)
		if got, err := goTempDirs(t.Context()); err != nil || !slices.Equal(got, want) {
			t.Errorf("GOTMPDIR=%q: %v, %v; want %v", gotmp, got, err, want)
		}
	}
}

func TestCleanScheduleKeepsOtherCaches(t *testing.T) {
	for _, goos := range []string{"darwin", "linux"} {
		t.Run(goos, func(t *testing.T) {
			stubScheduler(t)
			repo, sandbox := t.TempDir(), filepath.Join(t.TempDir(), "go build")
			install := func(dirs []string, names ...string) (string, *cleanSchedule) {
				t.Helper()
				flags := defaultSchedule()
				flags.goCacheDirs = dirs
				var out strings.Builder
				if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", add: []string{repo}, flags: flags, given: given(names...)}, &out); err != nil {
					t.Fatal(err)
				}
				s, err := readSchedule(goos)
				if err != nil || s == nil {
					t.Fatalf("readSchedule: %v, %v", s, err)
				}
				return out.String(), s
			}

			out, s := install([]string{sandbox}, "go-cache-dir")
			if !slices.Equal(s.goCacheDirs, []string{sandbox}) || !slices.Equal(s.repos, []string{repo}) {
				t.Errorf("schedule read back as %+v", s)
			}
			if !strings.Contains(out, "besides Go's own:\n  "+sandbox+"  (added)  (not found)\n") {
				t.Errorf("summary of adding a cache:\n%s", out)
			}
			if _, s := install(nil, "idle"); !slices.Equal(s.goCacheDirs, []string{sandbox}) {
				t.Errorf("an install without the flag left %v", s.goCacheDirs)
			}
			out, s = install(nil, "go-cache-dir")
			if len(s.goCacheDirs) != 0 || !strings.Contains(out, sandbox+"  (removed)") {
				t.Errorf("after dropping the cache: %v\n%s", s.goCacheDirs, out)
			}
		})
	}
}

func TestAbsolute(t *testing.T) {
	wd := t.TempDir()
	t.Chdir(wd)
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	got, err := absolute([]string{"", "cache", "/other", filepath.Join(wd, "cache")})
	if err != nil || !slices.Equal(got, []string{filepath.Join(wd, "cache"), "/other"}) {
		t.Errorf("absolute = %v, %v", got, err)
	}
}

func TestTrimGoCacheKeepsAFloorOfFreeSpace(t *testing.T) {
	dir := t.TempDir()
	var free int64
	disk := diskFree
	diskFree = func(string) (int64, error) { return free, nil }
	t.Cleanup(func() { diskFree = disk })
	oldest := goCacheEntry(t, dir, "aa-oldest", 72*time.Hour)
	older := goCacheEntry(t, dir, "bb-older", 48*time.Hour)
	newer := goCacheEntry(t, dir, "cc-newer", 24*time.Hour)
	recent := goCacheEntry(t, dir, "dd-recent", 10*time.Minute)
	exists := func(p string) bool { _, err := os.Stat(p); return err == nil }

	// Under its limit, with the disk above the floor, nothing goes.
	free = 1000
	var out strings.Builder
	if err := trimGoCache(goCacheIn(t, dir), 1000, 500, time.Now().Add(-idleGrace), false, &out); err != nil {
		t.Fatal(err)
	}
	if !exists(oldest) || strings.Contains(out.String(), "min-free") {
		t.Errorf("trimmed a cache under its limit on a healthy disk:\n%s", out.String())
	}

	// 150 bytes short of the floor: the two oldest go, though under the limit.
	free = 350
	out.Reset()
	if err := trimGoCache(goCacheIn(t, dir), 1000, 500, time.Now().Add(-idleGrace), false, &out); err != nil {
		t.Fatal(err)
	}
	for p, stays := range map[string]bool{oldest: false, older: false, newer: true, recent: true} {
		if exists(p) != stays {
			t.Errorf("%s exists = %v, want %v", filepath.Base(p), !stays, stays)
		}
	}
	if !strings.Contains(out.String(), "freed 200B") || !strings.Contains(out.String(), "under --min-free") {
		t.Errorf("summary of a trim to the floor:\n%s", out.String())
	}

	// Far short, it empties the cache but for what a build may be reading.
	free = 0
	if err := trimGoCache(goCacheIn(t, dir), 1000, 500, time.Now().Add(-idleGrace), false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if exists(newer) || !exists(recent) {
		t.Errorf("newer exists = %v, recent exists = %v; want only recent", exists(newer), exists(recent))
	}
}

func TestCleanScheduleFromBeforeMinFree(t *testing.T) {
	for _, goos := range []string{"darwin", "linux"} {
		t.Run(goos, func(t *testing.T) {
			home, _ := stubScheduler(t)
			repo := t.TempDir()
			paths, err := schedulePaths(goos, home)
			if err != nil {
				t.Fatal(err)
			}
			// A schedule installed before --min-free, at the old default interval.
			argv := []string{"/bin/dev", "clean", "--idle", "6h0m0s", "--stale", "72h0m0s", "--go-cache", "30GB", repo}
			if goos == "darwin" {
				write(t, paths[0], launchdPlist(argv, "/usr/bin", cleanLog(home), 3*time.Hour))
			} else {
				service, timer := systemdUnitFiles(argv, "/usr/bin", 3*time.Hour)
				write(t, paths[0], service)
				write(t, paths[1], timer)
			}
			s, err := readSchedule(goos)
			if err != nil || s == nil || s.minFree != "50GB" || s.goCache != "30GB" {
				t.Fatalf("read back %+v, %v; want the default --min-free", s, err)
			}

			flags := defaultSchedule()
			flags.minFree = "20GB"
			var out strings.Builder
			if err := scheduleInstall(t.Context(), goos, scheduleChange{exe: "/bin/dev", flags: flags, given: given("min-free")}, &out); err != nil {
				t.Fatal(err)
			}
			s, err = readSchedule(goos)
			if err != nil || s == nil || s.minFree != "20GB" || s.goCache != "30GB" || s.every != 3*time.Hour || !slices.Equal(s.repos, []string{repo}) {
				t.Errorf("after setting --min-free: %+v, %v", s, err)
			}
			if !strings.Contains(out.String(), "--min-free 20GB (was 50GB)") {
				t.Errorf("summary:\n%s", out.String())
			}
		})
	}
}
