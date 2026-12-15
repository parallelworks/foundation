package dev

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres/v2"
	"github.com/jackc/pgx/v5"
	"github.com/johannesboyne/gofakes3"
	"github.com/johannesboyne/gofakes3/backend/s3afero"
	"github.com/spf13/afero"
	"golang.org/x/sys/unix"
)

const postgresVersion = embeddedpostgres.V18

// Stack is a running set of local dependencies.
type Stack struct {
	cfg    Config
	logger *slog.Logger
	pg     *stackPostgres
	s3     *http.Server
}

type stackPostgres struct {
	*embeddedpostgres.EmbeddedPostgres
	log *os.File
}

func (p *stackPostgres) stop() error {
	return errors.Join(p.Close(), p.log.Close())
}

// StartStack starts the configured dependencies and returns once they accept
// connections. The first run downloads the Postgres binaries.
func StartStack(ctx context.Context, cfg Config, logger *slog.Logger) (*Stack, error) {
	cfg, err := cfg.withDefaults()
	if err != nil {
		return nil, err
	}
	s := &Stack{cfg: cfg, logger: logger}
	if cfg.Postgres != nil {
		if s.pg, err = startPostgres(ctx, cfg, logger); err != nil {
			return nil, err
		}
	}
	if cfg.S3 != nil {
		if s.s3, err = startS3(ctx, filepath.Join(cfg.Dir, "s3"), cfg.S3.Addr, logger); err != nil {
			_ = s.Stop(ctx)
			return nil, err
		}
	}

	attrs := []any{"data", cfg.Dir}
	if cfg.Postgres != nil {
		attrs = append(attrs, "postgres", cfg.DatabaseURL())
	}
	if cfg.S3 != nil {
		attrs = append(attrs, "s3", "http://"+cfg.S3.Addr)
	}
	logger.InfoContext(ctx, "ready", attrs...)
	return s, nil
}

// Stop shuts the dependencies down; Postgres flushes its data first.
func (s *Stack) Stop(ctx context.Context) error {
	var errs []error
	if s.s3 != nil {
		shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		errs = append(errs, s.s3.Shutdown(shutdownCtx))
		cancel()
	}
	if s.pg != nil {
		s.logger.InfoContext(ctx, "stopping postgres")
		errs = append(errs, s.pg.stop())
	}
	return errors.Join(errs...)
}

func startPostgres(ctx context.Context, cfg Config, logger *slog.Logger) (*stackPostgres, error) {
	logFile, err := openLog(filepath.Join(cfg.Dir, "postgres.log"))
	if err != nil {
		return nil, err
	}

	logger.InfoContext(ctx, "starting postgres", "port", cfg.Postgres.Port)
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(postgresVersion).
		Port(uint32(cfg.Postgres.Port)). //nolint:gosec // withDefaults checked the range
		Username(cfg.Name).
		Password(cfg.Name).
		Database(cfg.Name).
		Storage(embeddedpostgres.Storage{
			DataDir: filepath.Join(cfg.Dir, "postgres", "data"),
			WorkDir: filepath.Join(cfg.Dir, "postgres", "runtime"),
		}).
		StartParameters(cfg.Postgres.Parameters).
		Logger(logFile).
		Hooks(embeddedpostgres.Hooks{BeforeStart: []embeddedpostgres.Hook{
			func(ctx context.Context, info embeddedpostgres.InstanceInfo) (func(context.Context) error, error) {
				// v2 has acquired the data lock. Its supervisor handles owner
				// death, but a server from v1 has no supervisor or lock.
				return nil, stopStalePostgres(ctx, info.DataDir, info.BinariesDir, logger)
			},
		}}))
	// The stack closes Postgres explicitly after its callers shut down their
	// services. StartContext would also stop it when those services are canceled.
	if err := pg.Start(); err != nil {
		return nil, errors.Join(fmt.Errorf("start postgres (log: %s): %w", logFile.Name(), err), logFile.Close())
	}
	p := &stackPostgres{EmbeddedPostgres: pg, log: logFile}
	if err := createDatabase(ctx, cfg, cfg.Name+"_test"); err != nil {
		return nil, errors.Join(err, p.stop())
	}
	return p, nil
}

func hasPostmasterPID(dataPath string) (bool, error) {
	_, err := os.Stat(filepath.Join(dataPath, "postmaster.pid"))
	if os.IsNotExist(err) {
		return false, nil
	}
	return err == nil, err
}

func stopStalePostgres(ctx context.Context, dataPath, binariesDir string, logger *slog.Logger) error {
	if exists, err := hasPostmasterPID(dataPath); !exists || err != nil {
		return err
	}
	pgCtl := filepath.Join(binariesDir, "bin", "pg_ctl")
	run := func(args ...string) ([]byte, error) {
		return exec.CommandContext(ctx, pgCtl, args...).CombinedOutput() //nolint:gosec // from the stack's legacy runtime or v2's verified binary cache
	}
	if out, err := run("status", "-D", dataPath); err != nil {
		var exit *exec.ExitError
		// pg_ctl returns 3 when there is no running server (possibly a stale PID file).
		if errors.As(err, &exit) && exit.ExitCode() == 3 {
			return nil
		}
		return fmt.Errorf("pg_ctl status: %w: %s", err, out)
	}
	logger.WarnContext(ctx, "stopping postgres left over from a previous run")
	if out, err := run("stop", "-D", dataPath, "-m", "fast", "-w"); err != nil {
		// An independent v2 supervisor may have stopped the server first.
		if exists, statErr := hasPostmasterPID(dataPath); !exists && statErr == nil {
			return nil
		}
		return fmt.Errorf("pg_ctl stop: %w: %s", err, out)
	}
	return nil
}

func createDatabase(ctx context.Context, cfg Config, name string) error {
	conn, err := pgx.Connect(ctx, cfg.databaseURL("postgres"))
	if err != nil {
		return err
	}
	defer conn.Close(context.WithoutCancel(ctx))

	var exists bool
	if err := conn.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)", name).Scan(&exists); err != nil {
		return fmt.Errorf("check database %s: %w", name, err)
	}
	if exists {
		return nil
	}
	if _, err := conn.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{name}.Sanitize()+" OWNER "+pgx.Identifier{cfg.Name}.Sanitize()); err != nil {
		return fmt.Errorf("create database %s: %w", name, err)
	}
	return nil
}

func startS3(ctx context.Context, dir, addr string, logger *slog.Logger) (*http.Server, error) {
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, err
	}
	backend, err := s3afero.MultiBucket(afero.NewBasePathFs(afero.NewOsFs(), dir))
	if err != nil {
		return nil, fmt.Errorf("create s3 backend: %w", err)
	}
	ln, err := (&net.ListenConfig{}).Listen(ctx, "tcp", addr)
	if err != nil {
		return nil, fmt.Errorf("listen for s3: %w", err)
	}

	srv := &http.Server{
		Handler:           gofakes3.New(backend).Server(),
		ReadHeaderTimeout: 10 * time.Second,
		// Without one, net/http logs to stderr, under the interactive view.
		ErrorLog: slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.ErrorContext(ctx, "s3 server", "error", err)
		}
	}()
	return srv, nil
}

func openLog(path string) (*os.File, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return nil, err
	}
	return os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600) //nolint:gosec // path is under the stack's directory
}

// WaitStack blocks until a stack started elsewhere accepts connections, so
// that a server started alongside it does not race it.
func WaitStack(ctx context.Context, cfg Config, timeout time.Duration) error {
	cfg, err := cfg.withDefaults()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	ready := func() bool {
		if cfg.Postgres != nil {
			conn, err := pgx.Connect(ctx, cfg.DatabaseURL()+"&connect_timeout=2")
			if err != nil {
				return false
			}
			_ = conn.Close(ctx)
		}
		if cfg.S3 != nil {
			conn, err := (&net.Dialer{Timeout: 2 * time.Second}).DialContext(ctx, "tcp", cfg.S3.Addr)
			if err != nil {
				return false
			}
			_ = conn.Close()
		}
		return true
	}

	for !ready() {
		select {
		case <-ctx.Done():
			return errors.New("timed out waiting for the stack; is `dev stack` running?")
		case <-time.After(500 * time.Millisecond):
		}
	}
	return nil
}

// ResetStack deletes the stack's data. A server still running from the same
// directory is stopped first, since it would recreate files as they go.
func ResetStack(ctx context.Context, cfg Config, logger *slog.Logger) error {
	cfg, err := cfg.withDefaults()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	dataPath := filepath.Join(cfg.Dir, "postgres", "data")
	if err := stopPostgresForReset(ctx, dataPath, logger); err != nil {
		return err
	}
	lock, err := lockPostgresForReset(ctx, dataPath)
	if err != nil {
		return err
	}
	if lock != nil {
		defer lock.Close()
		// The owner can die before its supervisor stops the server and releases
		// its resources. Check again once the data lock is ours.
		if err := stopPostgresForReset(ctx, dataPath, logger); err != nil {
			return err
		}
	}
	logger.InfoContext(ctx, "deleting", "data", cfg.Dir)
	return os.RemoveAll(cfg.Dir)
}

func lockPostgresForReset(ctx context.Context, dataPath string) (*os.File, error) {
	// embedded-postgres v2 holds this flock through process shutdown and cleanup.
	lock, err := os.OpenFile(dataPath+".embedded-postgres.lock", os.O_CREATE|os.O_RDONLY, 0o600) //nolint:gosec // under the stack's directory
	if os.IsNotExist(err) {
		return nil, nil // no Postgres directory
	}
	if err != nil {
		return nil, err
	}
	for {
		err := unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if err == nil {
			return lock, nil
		}
		if !errors.Is(err, unix.EWOULDBLOCK) {
			_ = lock.Close()
			return nil, fmt.Errorf("lock postgres data for reset: %w", err)
		}
		select {
		case <-ctx.Done():
			_ = lock.Close()
			return nil, fmt.Errorf("lock postgres data for reset: %w", ctx.Err())
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func stopPostgresForReset(ctx context.Context, dataPath string, logger *slog.Logger) error {
	if exists, err := hasPostmasterPID(dataPath); !exists || err != nil {
		return err
	}
	// A v2 installation lives in the shared cache, not the stack's workspace.
	provider := embeddedpostgres.DownloadProvider{Offline: true}
	installation, err := provider.Acquire(ctx, embeddedpostgres.BinaryRequest{
		Version: postgresVersion, GOOS: runtime.GOOS, GOARCH: runtime.GOARCH,
	})
	if err == nil {
		return errors.Join(stopStalePostgres(ctx, dataPath, installation.Dir, logger), installation.Release())
	}
	// Reset can be the first v2 command run against a v1 stack, without a v2 download.
	legacyRuntime := filepath.Join(filepath.Dir(dataPath), "runtime")
	if _, statErr := os.Stat(filepath.Join(legacyRuntime, "bin", "pg_ctl")); statErr == nil {
		return stopStalePostgres(ctx, dataPath, legacyRuntime, logger)
	}
	return fmt.Errorf("locate pg_ctl to stop postgres before reset: %w", err)
}
