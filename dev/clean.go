package dev

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/spf13/cobra"
	"golang.org/x/sys/unix"
)

// cleanOptions says what `dev clean` removes.
type cleanOptions struct {
	idle    time.Duration // keep worktrees touched more recently
	stale   time.Duration // remove unmerged ones untouched this long; 0 never
	dryRun  bool
	verbose bool
}

// worktree is one entry of `git worktree list --porcelain`.
type worktree struct {
	path, head, branch string
	locked, bare       bool
}

// parseWorktrees reads `git worktree list --porcelain`, which lists the main
// worktree first.
func parseWorktrees(list string) []worktree {
	var trees []worktree
	for block := range strings.SplitSeq(list, "\n\n") {
		var w worktree
		for line := range strings.SplitSeq(block, "\n") {
			switch {
			case strings.HasPrefix(line, "worktree "):
				w.path = strings.TrimPrefix(line, "worktree ")
			case strings.HasPrefix(line, "HEAD "):
				w.head = strings.TrimPrefix(line, "HEAD ")
			case strings.HasPrefix(line, "branch refs/heads/"):
				w.branch = strings.TrimPrefix(line, "branch refs/heads/")
			case line == "locked" || strings.HasPrefix(line, "locked "):
				w.locked = true
			case line == "bare":
				w.bare = true
			}
		}
		if w.path != "" {
			trees = append(trees, w)
		}
	}
	return trees
}

// staleWork is keep's answer for unmerged work untouched for the stale
// period: the worktree goes once its commits are on a branch.
const staleWork = "stale"

// mergedPRHeads returns the last commits of the repository's recently merged
// pull requests, so a squash-merged worktree counts as merged. It asks gh,
// and finds none where gh is missing or the repository is not on GitHub. A
// variable so that tests need no network.
var mergedPRHeads = func(ctx context.Context, repo string) map[string]bool {
	heads := map[string]bool{}
	cmd := exec.CommandContext(ctx, "gh", "pr", "list", "--state", "merged", "--limit", "1000", "--json", "headRefOid", "--jq", ".[].headRefOid")
	cmd.Dir = repo
	out, err := cmd.Output()
	if err != nil {
		return heads
	}
	for h := range strings.FieldsSeq(string(out)) {
		heads[h] = true
	}
	return heads
}

func gitIn(ctx context.Context, dir string, args ...string) (string, error) {
	out, err := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...).Output() //nolint:gosec // git, on the developer's own repositories
	if err != nil {
		if exit, ok := errors.AsType[*exec.ExitError](err); ok {
			return "", fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(string(exit.Stderr)))
		}
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// cleanWorktrees removes the repository's worktrees whose work its default
// branch has, and those untouched for opts.stale whose commits are safe on a
// branch. It keeps the main worktree, locked ones, those with changes or
// untracked files, those touched within opts.idle, and those a dev in
// running (checkout roots) runs in.
func cleanWorktrees(ctx context.Context, repo string, opts cleanOptions, running []string, out io.Writer) error {
	if _, err := gitIn(ctx, repo, "worktree", "prune"); err != nil {
		return err
	}
	bases, err := baseTrees(ctx, repo)
	if err != nil {
		return err
	}
	list, err := gitIn(ctx, repo, "worktree", "list", "--porcelain")
	if err != nil {
		return err
	}
	trees := slices.DeleteFunc(parseWorktrees(list), func(w worktree) bool { return w.bare })
	if len(trees) < 2 {
		return nil
	}
	// Git lists the main worktree first; it is never removed.
	main := trees[0].path
	prHeads := mergedPRHeads(ctx, main)
	removed, kept := 0, 0
	for _, w := range trees[1:] {
		why, err := keep(ctx, w, bases, prHeads, running, opts)
		if err != nil {
			fmt.Fprintf(out, "keep %s: %v\n", w.path, err)
			kept++
			continue
		}
		note := ""
		if why == staleWork {
			if note, err = park(ctx, main, w, opts.dryRun); err != nil {
				fmt.Fprintf(out, "keep %s: %v\n", w.path, err)
				kept++
				continue
			}
		} else if why != "" {
			if opts.verbose {
				fmt.Fprintf(out, "keep %s (%s)\n", w.path, why)
			}
			kept++
			continue
		}
		if opts.dryRun {
			fmt.Fprintf(out, "would remove %s%s\n", w.path, note)
			removed++
			continue
		}
		// Ignored files, such as build output and .devstack, go with the
		// worktree. Go leaves module caches read-only, so open them first.
		writable(w.path)
		if _, err := gitIn(ctx, main, "worktree", "remove", "--force", w.path); err != nil {
			fmt.Fprintf(out, "keep %s: %v\n", w.path, err)
			kept++
			continue
		}
		fmt.Fprintf(out, "removed %s%s\n", w.path, note)
		removed++
	}
	verb := "removed"
	if opts.dryRun {
		verb = "to remove"
	}
	fmt.Fprintf(out, "%s: %d %s, %d kept\n", main, removed, verb, kept)
	return nil
}

// baseTrees returns the trees of origin's default branch, as a local branch
// and on origin.
func baseTrees(ctx context.Context, repo string) (map[string]string, error) {
	ref, err := gitIn(ctx, repo, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")
	if err != nil {
		return nil, fmt.Errorf("%s has no default branch for origin; git remote set-head origin --auto sets it: %w", repo, err)
	}
	branch := strings.TrimPrefix(ref, "origin/")
	trees := map[string]string{}
	for _, r := range []string{"refs/heads/" + branch, "refs/remotes/origin/" + branch} {
		if t, err := gitIn(ctx, repo, "rev-parse", "--verify", "--quiet", r+"^{tree}"); err == nil {
			trees[r] = t
		}
	}
	if len(trees) == 0 {
		return nil, fmt.Errorf("%s: no branch %s", repo, branch)
	}
	return trees, nil
}

// keep returns why a worktree stays, "" when its work is in a base, or
// staleWork.
func keep(ctx context.Context, w worktree, bases map[string]string, prHeads map[string]bool, running []string, opts cleanOptions) (string, error) {
	if w.locked {
		return "locked", nil
	}
	if _, err := os.Stat(w.path); err != nil {
		return "missing", nil //nolint:nilerr // gone or unreadable: nothing to remove
	}
	if runsIn(w.path, running) {
		return "dev running", nil
	}
	gitDir, err := gitIn(ctx, w.path, "rev-parse", "--path-format=absolute", "--git-dir")
	if err != nil {
		return "", err
	}
	// The index and HEAD's log change on checkout, commit and staging.
	var touched time.Time
	for _, f := range []string{"index", "HEAD", filepath.Join("logs", "HEAD")} {
		if fi, err := os.Stat(filepath.Join(gitDir, f)); err == nil && fi.ModTime().After(touched) {
			touched = fi.ModTime()
		}
	}
	if time.Since(touched) < opts.idle {
		return "recent", nil
	}
	// Without optional locks, status leaves the index, and its time, alone.
	status, err := gitIn(ctx, w.path, "--no-optional-locks", "status", "--porcelain")
	if err != nil {
		return "", err
	}
	if status != "" {
		return "changes", nil
	}
	if w.head == "" {
		return "no commit", nil
	}
	// A merged pull request ended at this commit: squash-merged, even when
	// the base has edited those lines since.
	if prHeads[w.head] {
		return "", nil
	}
	for ref, tree := range bases {
		if _, err := gitIn(ctx, w.path, "merge-base", "--is-ancestor", w.head, ref); err == nil {
			return "", nil
		}
		// Merging HEAD into the base changes nothing: its work is there
		// already, however it arrived. A conflict means it is not.
		merged, err := gitIn(ctx, w.path, "merge-tree", "--write-tree", ref, w.head)
		if err == nil && strings.SplitN(merged, "\n", 2)[0] == tree {
			return "", nil
		}
		// Every commit has an equal patch in the base: rebased or
		// cherry-picked, even when the base has edited those lines since.
		if cherry, err := gitIn(ctx, w.path, "cherry", ref, w.head); err == nil && !strings.Contains("\n"+cherry, "\n+") {
			return "", nil
		}
	}
	if opts.stale > 0 && time.Since(touched) >= opts.stale {
		return staleWork, nil
	}
	return "unmerged", nil
}

// runsIn reports whether a dev runs in the worktree at path: removing it
// would delete the stack's data under a running Postgres.
func runsIn(path string, running []string) bool {
	resolve := func(p string) string {
		if r, err := filepath.EvalSymlinks(p); err == nil {
			return r
		}
		return p
	}
	path = resolve(path)
	return slices.ContainsFunc(running, func(root string) bool {
		root = resolve(root)
		return root == path || strings.HasPrefix(root, path+string(filepath.Separator))
	})
}

// park makes sure an unmerged worktree's commits stay on a branch, creating
// one named after its folder for a detached HEAD, and returns a note naming
// it.
func park(ctx context.Context, main string, w worktree, dryRun bool) (string, error) {
	if w.branch != "" {
		return " (unmerged, on " + w.branch + ")", nil
	}
	name := "dev-clean/" + filepath.Base(w.path)
	if _, err := gitIn(ctx, main, "rev-parse", "--verify", "--quiet", "refs/heads/"+name); err == nil {
		name += "-" + w.head[:min(12, len(w.head))]
	}
	if !dryRun {
		if _, err := gitIn(ctx, main, "branch", name, w.head); err != nil {
			return "", err
		}
	}
	return " (unmerged, on " + name + ")", nil
}

// writable gives the owner write access to every directory under dir.
func writable(dir string) {
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err == nil && d.IsDir() {
			if fi, err := d.Info(); err == nil && fi.Mode().Perm()&0o200 == 0 {
				_ = os.Chmod(p, fi.Mode().Perm()|0o200) //nolint:gosec // the owner's own directory, removed next
			}
		}
		return nil
	})
}

// How far back an entry's time can be and a build still be reading it. Go
// refreshes the time when it looks an entry up, but only once it is an hour
// old, so it lags the last use by up to an hour.
const (
	// buildGrace is for a running build, which looked up all it reads since it
	// started. The minute covers ps giving that start to the second.
	buildGrace = time.Hour + time.Minute
	// idleGrace is for what dev cannot see: a tool that asked go list for the
	// cache's files, now gone, and has an hour to read them.
	idleGrace = 2 * time.Hour
)

// trimGoCache removes the least recently used entries of c, a Go build cache,
// until it holds at most limit bytes, and further while the disk holding
// it has less than minFree bytes free (0: no floor). It keeps every entry used
// since cutoff. Go trims only entries unused for five days, which never bounds
// the cache of a machine building every day. Entries are content-addressed and
// written by rename, so a removed one is rebuilt, never corrupt.
func trimGoCache(c goCache, limit, minFree int64, cutoff time.Time, dryRun bool, out io.Writer) error {
	total := c.size
	target, floor := limit, ""
	if minFree > 0 {
		free, err := diskFree(c.dir)
		if err != nil {
			return err
		}
		if free < minFree {
			target = max(0, min(limit, total-(minFree-free)))
			floor = fmt.Sprintf("; %s free, under --min-free %s", formatSize(free), formatSize(minFree))
		}
	}
	slices.SortFunc(c.entries, func(a, b cacheEntry) int { return a.used.Compare(b.used) })
	for _, e := range c.entries {
		if total <= target || !e.used.Before(cutoff) {
			break
		}
		if !dryRun {
			// A build that started since the walk refreshed what it looked up.
			if fi, err := os.Lstat(e.path); err != nil || !fi.ModTime().Before(cutoff) {
				continue
			}
			if err := os.RemoveAll(e.path); err != nil {
				continue
			}
		}
		total -= e.size
	}
	verb := "freed"
	if dryRun {
		verb = "would free"
	}
	fmt.Fprintf(out, "Go build cache %s: %s %s, %s left (limit %s%s)\n", c.dir, verb, formatSize(c.size-total), formatSize(total), formatSize(limit), floor)
	return nil
}

// goCache is a Go build cache: its directory, and what it holds.
type goCache struct {
	dir     string
	entries []cacheEntry
	size    int64
}

func readGoCache(dir string) (goCache, error) {
	entries, err := goCacheEntries(dir)
	c := goCache{dir: dir, entries: entries}
	for _, e := range entries {
		c.size += e.size
	}
	return c, err
}

// cacheEntry is one entry of Go's build cache.
type cacheEntry struct {
	path string
	size int64
	used time.Time
}

// goCacheEntries lists the entries of Go's build cache in dir, as Go's own
// trim finds them: the -a and -d files in its two-hex-digit subdirectories.
// A -d directory is a cached executable, whose time Go refreshes on use
// rather than the file's inside it. The fuzzing corpus beside them is not
// rebuilt, and Go never trims it.
func goCacheEntries(dir string) ([]cacheEntry, error) {
	subdirs, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var entries []cacheEntry
	for _, sub := range subdirs {
		if !sub.IsDir() || len(sub.Name()) != 2 || strings.Trim(sub.Name(), "0123456789abcdef") != "" {
			continue
		}
		names, err := os.ReadDir(filepath.Join(dir, sub.Name()))
		if err != nil {
			continue
		}
		for _, n := range names {
			if !strings.HasSuffix(n.Name(), "-a") && !strings.HasSuffix(n.Name(), "-d") {
				continue
			}
			p := filepath.Join(dir, sub.Name(), n.Name())
			info, err := os.Lstat(p)
			if err != nil {
				continue // removed meanwhile
			}
			size := info.Size()
			if info.IsDir() {
				size = 0
				files, _ := os.ReadDir(p)
				for _, f := range files {
					if fi, err := f.Info(); err == nil {
						size += fi.Size()
					}
				}
			}
			entries = append(entries, cacheEntry{p, size, info.ModTime()})
		}
	}
	return entries, nil
}

// diskFree is the space free to this user on the filesystem holding path; a
// variable so that tests need no full disk.
var diskFree = func(path string) (int64, error) {
	var st unix.Statfs_t
	if err := unix.Statfs(path, &st); err != nil {
		return 0, fmt.Errorf("free space of %s: %w", path, err)
	}
	// Through float64, since Bsize's type differs between systems.
	return int64(float64(st.Bavail) * float64(st.Bsize)), nil
}

// process is one running process, its command line split on spaces. A start
// ps did not give is the zero time, as long ago as can be.
type process struct {
	pid, ppid int
	start     time.Time
	args      []string
}

// listProcesses lists the running processes; a variable so that tests do
// not depend on what the machine is running.
var listProcesses = func(ctx context.Context) ([]process, error) {
	// Before ps runs, so that however long it takes, no process seems to have
	// started later than it did.
	now := time.Now()
	// -ww: ps would otherwise cut lines to an exported COLUMNS.
	b, err := exec.CommandContext(ctx, "ps", "-A", "-ww", "-o", "pid=,ppid=,etime=,args=").Output()
	if err != nil {
		return nil, fmt.Errorf("ps: %w", err)
	}
	var procs []process
	for line := range strings.SplitSeq(string(b), "\n") {
		f := strings.Fields(line)
		if len(f) < 4 {
			continue
		}
		pid, err1 := strconv.Atoi(f[0])
		ppid, err2 := strconv.Atoi(f[1])
		if err1 != nil || err2 != nil {
			continue
		}
		p := process{pid: pid, ppid: ppid, args: f[3:]}
		if up, err := parseElapsed(f[2]); err == nil {
			p.start = now.Add(-up)
		}
		procs = append(procs, p)
	}
	return procs, nil
}

// parseElapsed reads ps's elapsed time, [[dd-]hh:]mm:ss.
func parseElapsed(s string) (time.Duration, error) {
	var days time.Duration
	if d, rest, ok := strings.Cut(s, "-"); ok {
		n, err := strconv.Atoi(d)
		if err != nil {
			return 0, fmt.Errorf("elapsed time %q: %w", s, err)
		}
		days, s = time.Duration(n)*24*time.Hour, rest
	}
	parts := strings.Split(s, ":")
	if len(parts) < 2 || len(parts) > 3 {
		return 0, fmt.Errorf("elapsed time %q", s)
	}
	var secs time.Duration
	for _, part := range parts {
		n, err := strconv.Atoi(part)
		if err != nil {
			return 0, fmt.Errorf("elapsed time %q: %w", s, err)
		}
		secs = secs*60 + time.Duration(n)
	}
	return days + secs*time.Second, nil
}

// goCacheUsers are the go subcommands that read and write the build cache.
var goCacheUsers = []string{"build", "test", "vet", "fix", "run", "install", "list", "generate"}

// cacheTools read the cache's compiled packages as they run, from the go
// command or on their own.
var cacheTools = []string{"compile", "link", "vet", "fix", "asm", "cgo", "golangci-lint"}

// goBuild is a running process that reads a Go build cache.
type goBuild struct {
	process
	cache os.FileInfo // the cache's directory, nil when dev cannot tell which
}

// goBuilds returns the processes reading a Go build cache, oldest first.
// Removing an entry under one breaks it: the go command hands compile and the
// linters paths into the cache it has just looked up.
func goBuilds(procs []process) []goBuild {
	children := map[int][]process{}
	for _, p := range procs {
		children[p.ppid] = append(children[p.ppid], p)
	}
	var builds []goBuild
	for _, p := range procs {
		if !readsGoCache(p, children[p.pid]) {
			continue
		}
		b := goBuild{process: p}
		if dir, err := processGoCache(p); err == nil {
			b.cache = dir
		}
		builds = append(builds, b)
	}
	slices.SortStableFunc(builds, func(a, b goBuild) int { return a.start.Compare(b.start) })
	return builds
}

// oldestBuild returns the build that started first of those that may read the
// cache in dir, nil when none does. One whose cache dev cannot tell may read
// any.
func oldestBuild(builds []goBuild, dir string) *goBuild {
	info, err := os.Stat(dir)
	for i, b := range builds {
		if err != nil || b.cache == nil || os.SameFile(info, b.cache) {
			return &builds[i]
		}
	}
	return nil
}

// processGoCache is the directory of the Go build cache p uses, from the
// environment it started with. The go command sets GOCACHE for the tools it
// runs, so theirs always names it. A variable so that tests need no builds
// running.
var processGoCache = func(p process) (os.FileInfo, error) {
	env, err := processEnv(p.pid)
	if err != nil {
		return nil, err
	}
	root, dir := processRoot(p.pid), env["GOCACHE"]
	if dir == "" {
		if dir, err = defaultGoCache(env, root, p.start); err != nil {
			return nil, err
		}
	}
	if !filepath.IsAbs(dir) {
		return nil, fmt.Errorf("GOCACHE=%s is not a directory", dir)
	}
	return os.Stat(filepath.Join(root, dir))
}

// defaultGoCache is the build cache of a go command started with env, which
// has no GOCACHE: the one `go env -w` set, or go-build in the user's cache
// directory. It follows the go command's rules rather than asking one, which
// would write its telemetry into a home that may be a test's, being deleted.
func defaultGoCache(env map[string]string, root string, started time.Time) (string, error) {
	home := env["HOME"]
	if home == "" {
		return "", errors.New("it has no HOME")
	}
	caches, config := filepath.Join(home, "Library", "Caches"), filepath.Join(home, "Library", "Application Support")
	if runtime.GOOS != "darwin" {
		caches = cmp.Or(env["XDG_CACHE_HOME"], filepath.Join(home, ".cache"))
		config = cmp.Or(env["XDG_CONFIG_HOME"], filepath.Join(home, ".config"))
	}
	dir := filepath.Join(caches, "go-build")
	file := cmp.Or(env["GOENV"], filepath.Join(config, "go", "env"))
	if file == "off" {
		return dir, nil
	}
	if !filepath.IsAbs(file) {
		return "", fmt.Errorf("GOENV=%s is relative to where it started", file)
	}
	file = filepath.Join(root, file)
	info, err := os.Stat(file)
	if errors.Is(err, fs.ErrNotExist) {
		return dir, nil
	}
	if err != nil {
		return "", err
	}
	if info.ModTime().After(started) {
		return "", fmt.Errorf("%s changed since it started", file)
	}
	b, err := os.ReadFile(file) //nolint:gosec // the go command's own settings
	if err != nil {
		return "", err
	}
	for line := range strings.Lines(string(b)) {
		if v, ok := strings.CutPrefix(strings.TrimSuffix(line, "\n"), "GOCACHE="); ok && v != "" {
			dir = v
		}
	}
	return dir, nil
}

// parseEnv reads NUL-separated NAME=value pairs. As in Go, the first of a
// name repeated counts.
func parseEnv(b []byte) map[string]string {
	env := map[string]string{}
	for pair := range bytes.SplitSeq(b, []byte{0}) {
		name, value, ok := strings.Cut(string(pair), "=")
		if _, repeated := env[name]; ok && !repeated {
			env[name] = value
		}
	}
	return env
}

// readsGoCache reports whether p, with its child processes, reads Go's build
// cache.
func readsGoCache(p process, children []process) bool {
	name := filepath.Base(p.args[0])
	if slices.Contains(cacheTools, name) {
		return true
	}
	if name != "go" {
		return false
	}
	sub, rest := firstWord(p.args[1:], "C")
	switch sub {
	case "tool":
		tool, _ := firstWord(rest, "C", "modfile", "overlay")
		return slices.Contains(cacheTools, path.Base(tool))
	case "run":
		// go run waits on the program it built, done with the cache.
		return !slices.ContainsFunc(children, func(c process) bool {
			return slices.ContainsFunc(c.args[:min(2, len(c.args))], goRunProgram)
		})
	}
	return slices.Contains(goCacheUsers, sub)
}

// firstWord returns the first argument that is not a flag, and those after
// it, passing over the value of each flag named in valued.
func firstWord(args []string, valued ...string) (string, []string) {
	for i := 0; i < len(args); i++ {
		if !strings.HasPrefix(args[i], "-") {
			return args[i], args[i+1:]
		}
		if slices.Contains(valued, strings.TrimLeft(args[i], "-")) {
			i++
		}
	}
	return "", nil
}

// goRunProgram reports whether exe is a program go run built: in its work
// directory's exe, or, since Go 1.24, the copy it keeps in the build cache,
// wherever GOCACHE is, under an entry named for its hash.
func goRunProgram(exe string) bool {
	dir := filepath.Dir(exe)
	if filepath.Base(dir) == "exe" && strings.HasPrefix(filepath.Base(filepath.Dir(filepath.Dir(dir))), "go-build") {
		return true
	}
	entry := filepath.Base(dir)
	return len(entry) > 4 && strings.HasSuffix(entry, "-d") && filepath.Base(filepath.Dir(dir)) == entry[:2]
}

// cleanGoCaches trims Go's build cache and the ones in also, each to limit,
// keeping what the builds running with it may read: everything used since the
// oldest of them started.
func cleanGoCaches(ctx context.Context, also []string, limit, minFree int64, dryRun bool, out io.Writer) error {
	now := time.Now()
	procs, err := listProcesses(ctx)
	if err != nil {
		return fmt.Errorf("left Go's build cache untrimmed, as dev cannot tell whether a build is using it: %w", err)
	}
	var errs []error
	dirs := slices.Clone(also)
	if dir, err := goCacheDir(ctx); err != nil {
		errs = append(errs, err)
	} else if !slices.Contains(dirs, dir) {
		dirs = append(dirs, dir)
	}
	var caches []goCache
	for _, dir := range dirs {
		c, err := readGoCache(dir)
		switch {
		case errors.Is(err, fs.ErrNotExist):
			fmt.Fprintf(out, "Go build cache %s: not found\n", dir)
		case err != nil:
			errs = append(errs, err)
		default:
			caches = append(caches, c)
		}
	}
	// The largest first: the space it frees may already meet --min-free,
	// which would otherwise take the others below the limit.
	slices.SortStableFunc(caches, func(a, b goCache) int { return cmp.Compare(b.size, a.size) })
	builds := goBuilds(procs)
	for _, c := range caches {
		cutoff := now.Add(-idleGrace)
		if b := oldestBuild(builds, c.dir); b != nil {
			if t := b.start.Add(-buildGrace); t.Before(cutoff) {
				cutoff = t
			}
			when := "since " + b.start.Format(time.DateTime)
			if b.start.IsZero() {
				when = "since an unknown time"
			}
			which := ""
			if b.cache == nil {
				which = ", with a cache dev cannot tell,"
			}
			fmt.Fprintf(out, "Go build cache %s: keeping what a build running %s%s may read (%d %s)\n", c.dir, when, which, b.pid, strings.Join(b.args, " "))
		}
		errs = append(errs, trimGoCache(c, limit, minFree, cutoff, dryRun, out))
	}
	return errors.Join(errs...)
}

// goCacheDir is Go's build cache, as the go command finds it.
func goCacheDir(ctx context.Context) (string, error) {
	dir, err := goEnv(ctx, "GOCACHE")
	if err != nil {
		return "", err
	}
	if dir == "" || dir == "off" {
		return "", errors.New("the Go build cache is off")
	}
	return dir, nil
}

func goEnv(ctx context.Context, name string) (string, error) {
	out, err := exec.CommandContext(ctx, "go", "env", name).Output() //nolint:gosec // a setting named here
	if err != nil {
		return "", fmt.Errorf("go env %s: %w", name, err)
	}
	return strings.TrimSpace(string(out)), nil
}

// workGrace is how long a work folder stays untouched before it can go, for
// what dev cannot see: a build in a container that shares the temporary
// directory, or someone looking at what go build -work kept.
const workGrace = 2 * time.Hour

// goWorkName is the name of a folder the go command (go-build) or its linker
// (go-link-) works in. Each removes its own when it finishes, but not when it
// is killed.
var goWorkName = regexp.MustCompile(`go-(?:build|link-)[0-9]+`)

// goWorkDir is one such folder, and when it last gained or lost an entry.
type goWorkDir struct {
	path    string
	changed time.Time
}

// goWorkDirs lists this user's work folders in tmp.
func goWorkDirs(tmp string) ([]goWorkDir, error) {
	entries, err := os.ReadDir(tmp)
	if err != nil {
		return nil, err
	}
	var dirs []goWorkDir
	for _, e := range entries {
		if !e.IsDir() || goWorkName.FindString(e.Name()) != e.Name() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue // removed meanwhile
		}
		// On Linux every user's are in /tmp.
		if st, ok := info.Sys().(*syscall.Stat_t); !ok || int(st.Uid) != os.Getuid() {
			continue
		}
		p := filepath.Join(tmp, e.Name())
		// A build cache someone keeps under such a name: Go gives one all its
		// subdirectories at once, and a work folder none of them.
		if _, err := os.Lstat(filepath.Join(p, "00")); err == nil {
			continue
		}
		dirs = append(dirs, goWorkDir{p, info.ModTime()})
	}
	return dirs, nil
}

// cleanGoWorkDirs removes the work folders in tmps that killed builds left. It
// keeps one that changed within workGrace, that a running process names, as
// the programs go run and go test start do for as long as they run, or that a
// running build may have made, having started before it last changed.
func cleanGoWorkDirs(ctx context.Context, tmps []string, dryRun, verbose bool, out io.Writer) error {
	now := time.Now()
	var errs []error
	found := map[string][]goWorkDir{}
	for _, tmp := range tmps {
		dirs, err := goWorkDirs(tmp)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
		if len(dirs) > 0 {
			found[tmp] = dirs
		}
	}
	if len(found) == 0 {
		return errors.Join(errs...)
	}
	// After listing the folders, so that a build still using one is listed.
	procs, err := listProcesses(ctx)
	if err != nil {
		return errors.Join(append(errs, fmt.Errorf("left Go's work folders, as dev cannot tell whether a build is using them: %w", err))...)
	}
	named := map[string]bool{}
	for _, p := range procs {
		for _, arg := range p.args {
			for _, name := range goWorkName.FindAllString(arg, -1) {
				named[name] = true
			}
		}
	}
	builds := goBuilds(procs)
	for _, tmp := range tmps {
		var removed, kept int
		var freed int64
		for _, d := range found[tmp] {
			why := ""
			switch {
			case now.Sub(d.changed) < workGrace:
				why = "recent"
			case named[filepath.Base(d.path)]:
				why = "in use"
			// The minute covers ps giving a start to the second.
			case len(builds) > 0 && builds[0].start.Before(d.changed.Add(time.Minute)):
				why = fmt.Sprintf("may be used by %d %s", builds[0].pid, strings.Join(builds[0].args, " "))
			}
			if why != "" {
				if verbose {
					fmt.Fprintf(out, "keep %s (%s)\n", d.path, why)
				}
				kept++
				continue
			}
			size := treeSize(d.path)
			if !dryRun {
				writable(d.path)
				if err := os.RemoveAll(d.path); err != nil {
					errs = append(errs, err)
					kept++
					continue
				}
			}
			removed++
			freed += size
		}
		if removed == 0 && !verbose {
			continue
		}
		verb := "freed"
		if dryRun {
			verb = "would free"
		}
		fmt.Fprintf(out, "Go work folders in %s: %s %s in %d that killed builds left, %d kept\n", tmp, verb, formatSize(freed), removed, kept)
	}
	return errors.Join(errs...)
}

// goTempDirs are the directories the go command and its linker make their work
// folders in.
func goTempDirs(ctx context.Context) ([]string, error) {
	dirs := []string{filepath.Clean(os.TempDir())}
	dir, err := goEnv(ctx, "GOTMPDIR")
	if err != nil {
		return dirs, err
	}
	if dir != "" && !slices.Contains(dirs, filepath.Clean(dir)) {
		dirs = append(dirs, filepath.Clean(dir))
	}
	return dirs, nil
}

// treeSize adds up the files under dir, passing over what it cannot read.
func treeSize(dir string) int64 {
	var size int64
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				size += info.Size()
			}
		}
		return nil
	})
	return size
}

// absolute makes each directory absolute, as a schedule runs from elsewhere,
// and drops the empty and repeated ones.
func absolute(dirs []string) ([]string, error) {
	var out []string
	for _, d := range dirs {
		if d == "" {
			continue
		}
		abs, err := filepath.Abs(d)
		if err != nil {
			return nil, err
		}
		if !slices.Contains(out, abs) {
			out = append(out, abs)
		}
	}
	return out, nil
}

var sizeUnits = []struct {
	suffix string
	bytes  int64
}{{"TB", 1 << 40}, {"GB", 1 << 30}, {"MB", 1 << 20}, {"KB", 1 << 10}, {"T", 1 << 40}, {"G", 1 << 30}, {"M", 1 << 20}, {"K", 1 << 10}, {"B", 1}}

// parseSize reads a size such as 60GB, 500M or 0.
func parseSize(s string) (int64, error) {
	t := strings.ToUpper(strings.TrimSpace(s))
	mult := int64(1)
	for _, u := range sizeUnits {
		if strings.HasSuffix(t, u.suffix) {
			t, mult = strings.TrimSpace(strings.TrimSuffix(t, u.suffix)), u.bytes
			break
		}
	}
	n, err := strconv.ParseFloat(t, 64)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("size %q: want a number of bytes, or one with KB, MB, GB or TB", s)
	}
	return int64(n * float64(mult)), nil
}

func formatSize(n int64) string {
	for _, u := range sizeUnits[:4] {
		if n >= u.bytes {
			return strconv.FormatFloat(float64(n)/float64(u.bytes), 'f', 1, 64) + u.suffix
		}
	}
	return strconv.FormatInt(n, 10) + "B"
}

func newCleanCmd(verbose *bool) *cobra.Command {
	var (
		opts                       cleanOptions
		sched                      cleanSchedule
		install, uninstall, status bool
		replace                    bool
	)
	cmd := &cobra.Command{
		Use:   "clean [repository...]",
		Short: "Remove finished worktrees and what killed Go builds left, and trim Go's build cache",
		Long: "Remove the worktrees of each repository (default: the one here) whose work its default branch has: " +
			"merged, rebased, cherry-picked, or squash-merged in a pull request that gh finds ending at the worktree's commit. " +
			"Worktrees untouched for --stale go too, merged or not: their commits stay on their branch, and a detached HEAD " +
			"gets a dev-clean/<folder> branch first, so `git worktree add <path> <branch>` brings any back. " +
			"A worktree stays while it has changes or untracked files, is locked, was touched within --idle, or runs a dev. " +
			"Ignored files in a removed worktree, such as build output and .devstack, go with it.\n\n" +
			"Then remove the go-build and go-link folders that killed Go builds left in the temporary directory and in GOTMPDIR. " +
			"One stays while a running process names it or a running build may have made it, and until it has been untouched for two hours.\n\n" +
			"Then trim Go's build cache to --go-cache, least recently used first: Go itself only drops what has been " +
			"unused for five days, which never bounds the cache of a machine that builds every day. " +
			"--go-cache-dir trims another cache as well, to the same size, such as the one a sandbox builds with. " +
			"While the disk holding the cache has less than --min-free free, trim further, until it has or the cache is empty. " +
			"While a go build, test, vet or similar, or golangci-lint, is running, the trim keeps everything used since " +
			"it started in the cache it builds with, and in every cache when dev cannot tell which: removing entries under a build breaks it.\n\n" +
			"--install runs it on a schedule, every --every. It adds the repositories to those already scheduled, " +
			"and the flags given replace the schedule's, while those not given keep their scheduled values; " +
			"--replace schedules only this call's repositories and flags instead. " +
			"--uninstall with repositories takes just those off the schedule, and without any removes the schedule. " +
			"--status shows the schedule and changes nothing.",
		Example: `  dev clean -n                           # what would go
  dev clean ~/src/app ~/src/lib
  dev clean --install ~/src/app          # every 15m from now on, with any already scheduled
  dev clean --install --go-cache 25GB    # add the repository here, lowering one limit
  dev clean --install --go-cache-dir ~/.cache/sandbox/go-build
  dev clean --status
  dev clean --uninstall ~/src/lib        # stop cleaning one repository
  dev clean --uninstall                  # stop the schedule`,
		Annotations: map[string]string{anywhere: "yes"},
		RunE: func(cmd *cobra.Command, repos []string) error {
			ctx := cmd.Context()
			out := cmd.OutOrStdout()
			goos := runtime.GOOS
			if replace && !install {
				return errors.New("--replace goes with --install")
			}
			if status {
				if len(repos) > 0 {
					return errors.New("--status takes no repository")
				}
				return scheduleStatus(goos, out)
			}
			if uninstall {
				// A repository gone from disk still comes off the schedule.
				for i, r := range repos {
					if top, err := gitIn(ctx, r, "rev-parse", "--show-toplevel"); err == nil {
						repos[i] = top
					} else if abs, err := filepath.Abs(r); err == nil {
						repos[i] = abs
					}
				}
				return scheduleUninstall(ctx, goos, repos, out)
			}
			limit, err := parseSize(sched.goCache)
			if err != nil {
				return err
			}
			minFree, err := parseSize(sched.minFree)
			if err != nil {
				return err
			}
			if sched.goCacheDirs, err = absolute(sched.goCacheDirs); err != nil {
				return err
			}
			if len(repos) == 0 {
				repos = []string{"."}
			}
			for i, r := range repos {
				top, err := gitIn(ctx, r, "rev-parse", "--show-toplevel")
				if err != nil {
					return fmt.Errorf("%s is not in a git repository", r)
				}
				repos[i] = top
			}
			if install {
				exe, err := cleanExecutable()
				if err != nil {
					return err
				}
				return scheduleInstall(ctx, goos, scheduleChange{
					exe: exe, add: repos, flags: sched, given: cmd.Flags().Changed, replace: replace,
				}, out)
			}
			opts.verbose = *verbose
			opts.idle, opts.stale = sched.idle, sched.stale
			running, err := Instances(ctx)
			if err != nil {
				return err
			}
			roots := make([]string, len(running))
			for i, in := range running {
				roots[i] = in.Root
			}
			var errs []error
			for _, r := range repos {
				errs = append(errs, cleanWorktrees(ctx, r, opts, roots, out))
			}
			// Before the cache: the space these free may already meet --min-free.
			tmps, err := goTempDirs(ctx)
			errs = append(errs, err, cleanGoWorkDirs(ctx, tmps, opts.dryRun, opts.verbose, out))
			if limit > 0 {
				errs = append(errs, cleanGoCaches(ctx, sched.goCacheDirs, limit, minFree, opts.dryRun, out))
			}
			return errors.Join(errs...)
		},
	}
	f := cmd.Flags()
	f.BoolVarP(&opts.dryRun, "dry-run", "n", false, "list what would go, and remove nothing")
	cleanFlags(f, &sched)
	f.BoolVar(&install, "install", false, "run dev clean on a schedule, adding these repositories and flags to it")
	f.BoolVar(&replace, "replace", false, "with --install, schedule only these repositories and flags, dropping the others")
	f.BoolVar(&uninstall, "uninstall", false, "take these repositories off the schedule, or with none, stop it")
	f.BoolVar(&status, "status", false, "show the schedule, changing nothing")
	cmd.MarkFlagsMutuallyExclusive("install", "uninstall", "status")
	cmd.MarkFlagsMutuallyExclusive("dry-run", "install")
	cmd.MarkFlagsMutuallyExclusive("dry-run", "uninstall")
	cmd.MarkFlagsMutuallyExclusive("dry-run", "status")
	return cmd
}
