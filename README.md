# foundation

Shared building blocks for web services: Go packages and npm
packages that several applications use the same way.

| Package | What it is |
| --- | --- |
| [`logctx`](logctx) (Go) | Carries and enriches a structured logger through a context, preserving its handler and parent scope |
| [`problem`](problem) (Go) | RFC 9457 problem details with stable, localizable codes, and the pages their type URIs resolve to |
| [`problem/humaproblem`](problem/humaproblem) (Go) | Makes [huma](https://huma.rocks) produce problems, including for request validation |
| [`problem/problemtest`](problem/problemtest) (Go) | Checks that a web app's catalog has a message for every code |
| [`problem/problemrules`](problem/problemrules) (Go) | go-ruleguard rules that keep internal errors out of responses |
| [`server`](server) (Go) | A service's HTTP handler and server: health probes, security headers, CSRF protection, logging, panic recovery, graceful shutdown |
| [`pgdb`](pgdb) (Go) | An application's own PostgreSQL schema: a pool scoped to it, goose migrations in it, and a fresh schema per test |
| [`dev`](dev) (Go, own module) | `go tool dev`: an app's development setup in one terminal, with Postgres and S3 without Docker and a hot-reloading server, and the base of an app's own development command |
| [`spa`](spa) (Go) | Serves a Vite app from the Go server: the embedded build in production, the Vite dev server in development |
| [`xdg`](xdg) (Go) | An application's per-user config, cache and state directories, laid out the same on every platform and kept owner-only, with file locks |
| [`fsutil`](fsutil) (Go) | Atomic file writes, and a file's mode and owner on network filesystems and under sudo |
| [`netguard`](netguard) (Go) | HTTP transports and dialers that refuse to reach a private address, directly, after a redirect, through DNS rebinding or through the environment's proxy |
| [`netguard/netguardtest`](netguard/netguardtest) (Go) | Sets the environment's HTTP proxy for tests of guarded clients |
| [`@parallelworks/problem`](packages/problem) (npm) | `ApiError`, `useErrorMessage()`, the shared codes' messages in five languages, and a Biome lint rule |
| [`@parallelworks/ui`](packages/ui) (npm) | React components on one theme contract: primitives, lists, forms, a job graph, a code editor, a log viewer, a file explorer and an AI chat, each on its own subpath |

## Problem details

Every error response is an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)
problem, served as `application/problem+json`. Its `type` says what kind of
problem it is, and resolves to a page documenting it. Clients show a message
for its `code` in the reader's language: a server with a `problem.Localizer`
writes `detail` in that language itself and says which with `Content-Language`,
so every client, a CLI as much as a web app, can show it. Without
`Content-Language`, `detail` is English, for developers and logs, and clients
show their own message for `code` instead.

There are three kinds of type:

| `type` | Code | Example |
| --- | --- | --- |
| `about:blank` | none sent: the client derives it from the status | 404 → `not_found` |
| `/problems/validation` | `validation`; each entry in `errors` has its rule's `type` and `code` | 422 from a form |
| `/problems/<app>/<code>` | the application's own | `/problems/shop/name_taken` |

```http
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{
  "type": "/problems/validation",
  "title": "Invalid request",
  "status": 422,
  "detail": "validation failed",
  "code": "validation",
  "errors": [
    {"type": "/problems/too_long", "code": "too_long", "pointer": "#/name",
     "params": {"max": 64}, "detail": "Must be at most 64 characters."},
    {"type": "/problems/required", "code": "required", "parameter": "team", "in": "query",
     "detail": "This field is required."}
  ]
}
```

Type URIs are relative, with the full path, so each deployment documents the
types it actually sends. Namespacing them by application means a host that
mounts several applications serves every page without collisions, wherever
each one is mounted.

Codes are part of the API contract: never rename a code, a rule or a param.

### Server (Go)

Define an application's types once, in package variables:

```go
var (
	problems  = problem.NewRegistry("shop")
	NameTaken = problems.Define(problem.Type{
		Code:   "name_taken",
		Status: http.StatusConflict,
		Title:  "Name taken",
		Doc:    "Another item in the workspace already has this name. Choose a different one.",
		Params: []string{"name"},
	})
)
```

Return them from handlers, and use `problem.Status` for a failure the status
fully describes:

```go
return nil, NameTaken.New("a product named Lamp exists").With("name", "Lamp")
return nil, problem.Status(http.StatusNotFound, "no order 1042")
return nil, problem.ValidationFailed(problem.TooLong.At(problem.Pointer("name"), "too long").With("max", 64))
```

A problem missing a param its type declares is sent as the about:blank problem
for its status (a field error, as `invalid`), so clients never show a message
with an unfilled placeholder. `Resolve` returns a problem as it will be sent.

With huma, install the error builder before registering operations and serve
the type pages:

```go
humaproblem.Install(humaproblem.Options{
	// Domain errors that are not problems, mapped in one place.
	Map: func(err error) *problem.Problem {
		if errors.Is(err, store.ErrNotFound) {
			return problem.Status(http.StatusNotFound, "not found")
		}
		return nil
	},
	Debug: cfg.Development, // send a 5xx's cause as its detail
})
cfg.Transformers = append(cfg.Transformers, humaproblem.Report(func(ctx context.Context, p *problem.Problem) {
	if p.Status >= 500 {
		logger.FromContext(ctx).Error("request failed", "error", p.Unwrap())
	}
}))
// ... huma.Register(...)
mux.Handle("/problems/", problem.Handler(problems))
```

The OpenAPI document types `code` as an open string, not an enum: new codes
are not a breaking change, and clients fall back to the status for codes they
don't know. The catalog at `/problems/` lists them.

Each page is also data: asked with `Accept: application/json` (and not
`text/html`), `/problems/<...>/<code>` returns its `title`, `message`, `why`,
`fix` and `links` in the reader's language, and `/problems/` the list of types,
so a CLI can print how to fix a problem without a browser.

huma's request validation then becomes a validation problem whose entries name
the rule each field failed (`required`, `too_long`, `below_minimum`, ...), each
with that rule's message as its detail.

Nothing huma writes is sent. Its messages, and the errors it reports, such as
encoding/json's text for a malformed body, become the problem's cause, which is
only logged, so a reader sees the status's message. That includes the message
given to huma's own constructors: `huma.Error404NotFound("no such team")` is
sent as a plain 404. To send words of your own, return a problem:
`problem.Status(http.StatusNotFound, "no such team")`.

### Messages in the reader's language

`problem.Shared` holds the messages for the shared codes in English, Spanish,
Japanese, Korean and Chinese; `problem.NewCatalog` reads an app's own from one
JSON file per language (`en.json`, `ja.json`, ...), ICU MessageFormat strings
keyed by code. A `problem.Localizer` picks the reader's language with `Locale`
(such as `spa.Locales.NegotiateHeader`, the cookie then `Accept-Language`) and
rewrites each problem's `detail`, and each field error's, as its code's
message:

```go
l := &problem.Localizer{Locale: locales.NegotiateHeader, Catalogs: []*problem.Catalog{catalog}}
cfg.Transformers = append(cfg.Transformers, humaproblem.Report(logProblem), humaproblem.Localize(l))
l.Write(w, r, p) // in a raw handler
```

An `about:blank` problem keeps the detail the server wrote for English readers,
so specific text still reaches them; other languages get the status's message.
`problemtest.CheckGoCatalog` checks that a catalog covers a registry in
English, and `problemtest.CheckGoCatalogComplete` in every language the catalog
has, so no reader is shown English in its place.

### Internal errors never reach the client

A problem's `detail` and `params` are sent, so they hold only what the client
may see. Everything else stays on the server:

- Attach the underlying error with `WithCause(err)`. It is never sent; `Report`
  hands it to you with the request's context, to log.
- An error a handler returns that is not a problem, and that `Map` does not
  recognize, becomes a 500 `about:blank` with no detail.
- `AsDenial()` marks a problem as a refusal to authorize, and `problem.Denied(err)`
  finds it, so a caller never mistakes an unreachable database for "you may not".
  The marker is not sent either.
- Nothing huma writes is sent (see above): huma's messages and the errors it
  reports, such as a malformed body's parse error, are the cause.
- [`problemrules`](problem/problemrules) fails lint on an error, or its
  `Error()` text, passed to `New`, `Newf`, `At`, `AtParameter`, `Status` or
  `With`, and on a call to huma's error constructors, whose message is never
  sent. Import it into your go-ruleguard rules file:

```go
//go:build ruleguard

package gorules

import (
	"github.com/parallelworks/foundation/problem/problemrules"
	"github.com/quasilyte/go-ruleguard/dsl"
)

func init() { dsl.ImportRules("", problemrules.Bundle) }
```

Test that the web app has a message for every code. The check reads the
catalog as `useCodeMessage` does (see below): a type's message under its
registry's name, at `apiErrors.<name>.<code>`, when there is one there, and
otherwise at `apiErrors.<code>`.

```go
func TestEveryCodeHasAMessage(t *testing.T) {
	problemtest.CheckCatalog(t, "../web/src/i18n/locales/en.json", problems)
	// or, with apiErrors in its own file, load the map and call
	// problemtest.CheckMessages(t, messages, problems), with a message
	// under a registry's name at "<name>.<code>"
}
```

### Web (TypeScript)

```ts
import { toApiError, problemMiddleware } from '@parallelworks/problem'
import { useErrorMessage } from '@parallelworks/problem/react'

api.use(problemMiddleware) // openapi-fetch: ask for problem details

const errorMessage = useErrorMessage()
{save.isError && <p role="alert">{errorMessage(save.error)}</p>}
```

`useErrorMessage()` shows the message for the error's code: the app's own at
`apiErrors.<code>` in its use-intl catalog, otherwise the shared message
shipped with this package (English, Spanish, Japanese, Korean and Chinese). A
validation problem with one invalid field shows that field's rule; `network`
and `unknown` cover failures that never reached the server. `toApiError()`
turns anything thrown into an `ApiError` with `status`, `code`, `params` and
`fields`, whose `path` (`items[0].name`) matches form field names.

`useCodeMessage()` finds a code's message the same way, for a problem that
isn't a failed request, such as a warning a server reports about what it was
given. Its function takes the code, params and type, and gives `undefined`
when no catalog has the code, so the problem keeps its own text.

An app's own codes can stay at the top level of `apiErrors`. Another
registry's codes go under its name, so a code both use keeps each one's
message and params. For a problem whose type names an application, such as
`/problems/workflow/unknown_input` (relative or absolute), the lookup reads
`apiErrors.workflow.unknown_input` first, then `apiErrors.unknown_input`, then
the shared message. `useErrorMessage()` goes by the error's type, and by a
field's own for the field's message. `problemtest.CheckCatalog` understands
this layout: it checks each registry's codes under its name, or else at the
top level.

```json
{
  "apiErrors": {
    "unknown_input": "The form has no field \"{field}\".",
    "workflow": { "unknown_input": "There's no input \"{input}\"." }
  }
}
```

### Lint

`lint/error-text.grit` in `@parallelworks/problem` is a Biome plugin. It fails on an
error's `.message` rendered in JSX or passed to `toast`, and on text passed to
setters such as `setError` (a lowercase identifier like `'loadFailed'` is a
code and passes):

```json
{ "plugins": ["./node_modules/@parallelworks/problem/lint/error-text.grit"] }
```

## Running a service

`server.New` assembles a service's handler around its own routes, and
`server.Serve` runs it until the context ends:

```go
handler := server.New(server.Options{
	Logger:    logger,
	Routes:    func(mux *http.ServeMux) { api.Register(mux, deps) },
	Problems:  []*problem.Registry{problems},
	Ready:     map[string]server.Pinger{"database": pool},
	Web:       web.FS(),
	DevServer: cfg.ViteURL, // development only: proxy the app from Vite
	HSTS:      cfg.Production,
	Wrap:      sessions.Middleware, // the application's own authentication
})
return server.Serve(ctx, server.Listen{Addr: ":8080", ShutdownTimeout: 20 * time.Second}, handler, logger)
```

`Serve` binds before it logs, so a taken port is an error rather than a
"listening" line, and it logs the address it got with a `url` to reach it
there (`http://localhost:8080`, or `https` with TLS), which [`dev`](dev) shows
as a link.

Besides the application's routes it serves `/healthz`, `/readyz` (the `Ready`
pingers), `/problems/`, a 404 problem for unknown paths under `/api/`, and the
single-page app. Every response gets security headers with a strict CSP, and a
state-changing request a browser sent from another site is refused. Requests
are logged; a panic is logged and answered with a 500, a problem under `/api/`.

In development the CSP accepts `spa.DevNonce`, which Vite puts on the scripts
and styles it injects when `vite.config.ts` sets it:

```ts
export default defineConfig(({ command }) => ({
  ...(command === 'serve' && { html: { cspNonce: 'vite-dev' } }),
  build: { assetsDir: '_build' },
}))
```

## Serving a Vite app

`spa.Handler` serves the app from the Go server, so it has one origin in
development and production: the same cookies, CSP and routes, no CORS, and no
proxy list in `vite.config.ts`.

```go
//go:embed all:dist
var dist embed.FS

build, _ := fs.Sub(dist, "dist")
app, err := spa.Handler(build, spa.Options{DevServer: "http://localhost:5173"})
if err != nil {
	return err
}
mux.Handle("/", app) // after the API routes
```

With a build embedded, it serves each file (preferring a `.br` or `.gz`
sibling the client accepts), then a
prerendered `<path>/index.html`, then `index.html` for client-side routes.
With `DevServer` set, it proxies everything to the Vite dev server instead,
including the HMR WebSocket, even when `dist` holds a build from an earlier
`pnpm build`. Set it only in development, and open the Go server's address
there, not Vite's. Without `DevServer`, `dist` must hold a build.

Put Vite's content-hashed output in `/_build/`, which `spa.Handler` caches as
immutable; files copied from `public/` keep their names and stay revalidatable,
so a changed logo or font is never stuck in a browser cache:

```ts
// vite.config.ts
build: { assetsDir: '_build' }
```

`Options.Index` rewrites `index.html` for each request (in development too),
for example to add `<base href>`; `Options.NotFound` sends the shell with a 404
for paths the app does not know.

`Options.Locales` sets `<html lang>` to the reader's language: the cookie's
choice, then `Accept-Language`, negotiated against the app's locales exactly as
`negotiateLocale` in `@parallelworks/i18n` does, so `es-MX` gets `es`. Pass it
to the client so the first paint is already in that language:

```go
spa.Options{Locales: spa.Locales{Available: []string{"en", "es", "ja"}, Cookie: "locale"}}
```

```ts
const locale = detectLocale(locales, {
  fallback: defaultLocale,
  injected: document.documentElement.lang,
  cookie: 'locale',
})
```

`server.Options.Locales` does the same for an app served by `server.New`.
`Locales.Negotiate(r)` and `spa.NegotiateLocale` are there for a server that
renders its own shell.

## Files on a user's machine

`xdg.New` gives an application its directories under the XDG base
directories, `~/.config/<app>`, `~/.cache/<app>` and `~/.local/state/<app>`,
or under `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` when they
are absolute. The layout is the same on macOS, Linux and Windows, so a laptop
and a server agree on where a file is.

```go
var dirs = xdg.New("shop") // once, in a package variable

path, err := dirs.ConfigFile("settings.json") // creates ~/.config/shop
if err != nil {
	return err
}
release, err := dirs.AcquireFileLock(path) // flock on settings.json.lock
if err != nil {
	return err
}
defer release()
return fsutil.WriteFileAtomic(path, data, 0o600)
```

`ConfigFile`, `CacheFile` and `StateFile` are for writers: they create the
file's directory, and make it and each directory between it and the app's
base owner-only, tightening one an older version left open. `ConfigPath`,
`CachePath` and `StatePath` create nothing, for readers; `EnsureParent` and
`EnsureDir` create what a writer needs later, and `EnsureDirOnce` does it for
a hot path, walking the tree again only once a directory of it is gone or its
mode changed. A network filesystem that refuses or ignores a chmod is used
only where every directory is the user's own and grants group and other
nothing; otherwise the directory is an error.

`HomeStateFile` and `HomeStatePath` are `StateFile` and `StatePath` in
`~/.local/state/<app>` whatever `XDG_STATE_HOME` says, for a file read from
another environment, such as a shell over SSH, that doesn't see this
process's `XDG_STATE_HOME`. `HomeStateBase` is that base relative to the home
directory, for a command that names the file on another machine.

`AcquireFileLock` and `AcquireFileLockContext` take an exclusive `flock` on
`<path>.lock` and wait up to five seconds for it. The kernel releases a
crashed holder's lock, so lock files are never reaped by age. A lock under the
state directory is openable by every user, so a process run as root through
sudo and the user's own contend for one lock; any other is owner-only. A
symlinked lock file is refused, and one the user cannot open is unlinked once
it has stayed unchanged for most of the wait. `ProbeFileLock` reports whether
a live process holds a lock without taking it from anyone.

[`fsutil`](fsutil) writes the files themselves:

- `WriteFileAtomic` replaces a file through a renamed temporary file, so a
  reader never sees part of one, and replaces a symlink rather than following
  it. `WriteFileAtomicIfAbsent` publishes a file only where nothing is, and of
  concurrent writers exactly one wins.
- `CreateTemp` creates a temporary file at its final mode, for filesystems
  that refuse a chmod. `TightenFile` narrows a file's mode without following a
  symlink swapped in where it was.
- `SudoWriteWouldLockOut` reports when a process run as root through sudo
  would leave a root-owned file in a directory the user owns, and
  `ReplacementOwner` the owner such a process must give a file it replaces so
  the user keeps it.

## Requests to URLs a user chose

A server that fetches a URL a user gave, such as a webhook, an identity
provider or a Git host, must not become a way into its own network.
`netguard.GuardedTransport()` refuses to connect to anything but a public
address:

```go
client := &http.Client{
	Transport:     netguard.GuardedTransport(),
	CheckRedirect: netguard.SameDomainRedirectFromRequest(),
}
```

The check runs on the address being dialed, after DNS resolution, so a name
that resolves to a private address, or that answers differently a second time
(DNS rebinding), is refused, and so is every redirect target. Loopback, private
and link-local ranges, cloud metadata addresses, carrier-grade NAT and the
IPv6 forms that embed an IPv4 address are not public; `IsPublicAddr` and
`RequirePublic` apply the same rule elsewhere, and errors match
`netguard.ErrNotPublic`.

With `HTTP_PROXY` or `HTTPS_PROXY` set when the transport is made, requests
go through the proxy, which
may itself be on a private address. The host each request asks the proxy for
is resolved and checked first, and only the proxy's exact address is dialed
without the check. A proxy that resolves the host again may still get a
different answer.

- `GuardedTransportWith` takes a check in place of `RequirePublic`;
  `ProxyGuardedTransport` and `ProxyGuardedTransportWith` also take the
  resolver to use.
- `TransportAllowingHosts` lets named hosts, such as an administrator's
  on-premises server, be private; any other host, a redirect target included,
  must still be public. `GuardAllowingHosts` gives its proxy func and dialer
  separately.
- `Control` and `RejectPrivateAddr` are `net.Dialer` `Control` callbacks, for
  protocols other than HTTP.
- `SameDomainRedirect` follows a redirect only over https and within the
  original registrable domain (by the public suffix list), carrying the
  `Authorization` header Go drops between sibling hosts.
  `SameDomainRedirectFromRequest` takes the domain from each chain's first
  request.

[`netguardtest`](netguard/netguardtest) sets the environment's proxy for a
test, or runs one that refuses every request and reports the hosts it was
asked for.

## Development

`make check` runs every linter and test. See [CONTRIBUTING.md](CONTRIBUTING.md).
