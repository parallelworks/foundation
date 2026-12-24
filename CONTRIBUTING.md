# Contributing to foundation

- Every change goes through a pull request against `canary`. PR titles follow
  [Conventional Commits](https://www.conventionalcommits.org) (`feat(problem): ...`,
  `fix(problem): ...`); PRs are squash-merged, so the title becomes the commit.
- `make check` must pass: module tidiness, golangci-lint, govulncheck, Biome,
  TypeScript, Go and TypeScript tests, CI change detection, and npm build verification.

Use `make -j2 check` to run independent checks concurrently. `make verify-build`
builds the npm packages, lints their package metadata, and verifies the packed UI
package in a fresh consumer project. Go tests use FIPS mode and the race detector;
set `FOUNDATION_TEST_DATABASE_URL` to include the database integration tests.

Pull requests run the Go and JavaScript jobs only when their inputs change.
Changes to the shared problem contract or repository-wide build configuration run
both jobs; documentation-only changes still run the workflow audit. Pushes to
`canary` always run the full suite. `make test-ci` checks the change detection rules.

## Adding a shared rule or code

1. Define it in `problem/types.go` and add it to `Rules`, or to `StatusCodes`
   and `CodeForStatus` for a status code.
2. Add its message to every catalog in `packages/problem/src/messages/`, and its
   code to `SharedCode` in `packages/problem/src/index.ts`.
3. If huma reports it, classify its message in `problem/humaproblem`.

`go test ./problem` fails until every catalog has the message.

## Releasing

release-please keeps a release PR open for the Go module (`chore: release x.y.z`) and
for each npm package (`chore(<package>): release x.y.z`), built from merged PR titles.
Merging one tags the Go module, or bumps the package's version, which publishes it to
npm. Don't bump versions or push tags by hand.

`publish.yml` waits for CI to pass on the release's own commit and doesn't run the tests
again. If CI failed, was canceled or never ran for that commit, nothing is published: re-run
CI's failed jobs, then re-run Publish.

The npm packages' workspace is `packages/` (its `package.json`, lockfile and Biome config live
there; run pnpm from that directory, or use `make`). The repository root is the Go module, so only
Go changes release it. Release-please's files are in `.github/`.

A new npm package goes in `.github/release-please-config.json` with `"initial-version": "0.1.0"`, and in
`.github/.release-please-manifest.json` at `0.0.0`, so its first release PR is `0.1.0` (without
`initial-version`, release-please starts a new package at 1.0.0). npm trusted publishing needs the package to
exist, so publish that first version by hand (`npm publish` from the package, at the release
PR's commit) before merging the release PR.

## Trying a change before it is released

A pull request's packages can be published to npm as a snapshot, so an application can try a
change before it merges, and several changes can go into one release. Once the PR's `js-package`
job has passed, run Publish from `canary` with the PR's number:

```sh
gh workflow run publish.yml -f pr=123
```

It publishes each package the PR changes as `0.0.0-pr.<number>.g<commit>`, under the tag
`pr-<number>`. The run's summary has the command that installs them:

```sh
pnpm add --save-exact @parallelworks/ui@0.0.0-pr.123.g1a2b3c4
```

- Pin the exact version: a caret range on one snapshot also matches other PRs' snapshots.
- Snapshots are for trying a change. Don't merge an application change that depends on one.
- Each publish is of the PR's last commit, merged into `canary` as CI tested it. After a new
  push, run it again. A commit is published once.
- Packages in one snapshot depend on each other's snapshots.
- Starting it takes write access, and the PR's branch must be in this repository, not a fork.
- A snapshot has no provenance, because npm would name `canary` as its source. Its `gitHead` is
  the PR's commit. An application that sets pnpm's `minimumReleaseAge` or `trustPolicy:
  no-downgrade` has to exclude these packages from them to install one.

npm keeps every published version, so old snapshots stay installable, but nothing resolves to one
unless it asks for it. When a PR closes, an npm maintainer can remove its tag with
`npm dist-tag rm @parallelworks/ui pr-123`. If one should not have been published, a maintainer
can `npm unpublish` that version within 72 hours, and `npm deprecate` it after that.
