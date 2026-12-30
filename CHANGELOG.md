# Changelog

## [0.21.1](https://github.com/parallelworks/foundation/compare/v0.21.0...v0.21.1) (2026-12-30)


### Bug Fixes

* **ui:** names and options read whole on a phone, focus stays put, and number fields and pickers keep what was entered ([#1038](https://github.com/parallelworks/foundation/issues/1038)) ([f4c4098](https://github.com/parallelworks/foundation/commit/f4c4098352d46c6a7f0829d2eb450bcb460bf7db))

## [0.21.0](https://github.com/parallelworks/foundation/compare/v0.20.0...v0.21.0) (2026-12-12)


### Features

* **xdg:** a home state folder that a shell with another XDG_STATE_HOME still finds ([#948](https://github.com/parallelworks/foundation/issues/948)) ([7f0030f](https://github.com/parallelworks/foundation/commit/7f0030f68bc01fcbb413063fb05ef16bca0896f5))

## [0.20.0](https://github.com/parallelworks/foundation/compare/v0.19.0...v0.20.0) (2026-12-12)


### Features

* an app's per-user directories and file locks (xdg), atomic file writes (fsutil), and HTTP clients that refuse private addresses (netguard) ([#943](https://github.com/parallelworks/foundation/issues/943)) ([6c26ae7](https://github.com/parallelworks/foundation/commit/6c26ae7c67d2abbac80782f1d2e86d6cac9d2240))

## [0.19.0](https://github.com/parallelworks/foundation/compare/v0.18.1...v0.19.0) (2026-12-11)


### Features

* **problem:** a request body over an operation's limit is content_too_large, naming the limit ([#856](https://github.com/parallelworks/foundation/issues/856)) ([3262b26](https://github.com/parallelworks/foundation/commit/3262b26cf28003e86f49f9d5157482ca1d452ccc))


### Bug Fixes

* **deps:** Go 1.27.4 has six known vulnerabilities ([#935](https://github.com/parallelworks/foundation/issues/935)) ([a7fd5f2](https://github.com/parallelworks/foundation/commit/a7fd5f295d9b9bc3654b2774cd3e5e90adb80107))
* **deps:** pgx 5.13 for the Rows.Values panic advisory and huma 2.41 for its body validation fix, with the Go modules at their latest ([#831](https://github.com/parallelworks/foundation/issues/831)) ([ac5ad07](https://github.com/parallelworks/foundation/commit/ac5ad07f1ba5e61a2fdc2c38e4b63807cba62ffa))
* **spa:** a page revalidated through the dev proxy comes back in the reader's language ([#938](https://github.com/parallelworks/foundation/issues/938)) ([6496761](https://github.com/parallelworks/foundation/commit/6496761568bfcfa16ff5c49a327a831b29f917ef))

## [0.18.1](https://github.com/parallelworks/foundation/compare/v0.18.0...v0.18.1) (2026-11-12)


### Bug Fixes

* **deps:** Go 1.27.4 for the net/http server crash advisory, with the open Go and npm updates ([#705](https://github.com/parallelworks/foundation/issues/705)) ([a3a7067](https://github.com/parallelworks/foundation/commit/a3a7067014eadfb9596ff47d9b2a67cbcbddae89))

## [0.18.0](https://github.com/parallelworks/foundation/compare/v0.17.0...v0.18.0) (2026-11-03)


### Features

* **server:** a host that logs requests itself can turn off the request log ([#614](https://github.com/parallelworks/foundation/issues/614)) ([0a3ce6f](https://github.com/parallelworks/foundation/commit/0a3ce6fb156fa40e08fbfaa0c91d1d0e63ba0a9b))
* **server:** hosts choose the level each request is logged at ([#342](https://github.com/parallelworks/foundation/issues/342)) ([9fc1444](https://github.com/parallelworks/foundation/commit/9fc14449aeae3ebecacd3648e8de7bfb4b92587f))

## [0.17.0](https://github.com/parallelworks/foundation/compare/v0.16.0...v0.17.0) (2026-10-29)


### Features

* **logctx:** contextual logger enrichment ([#571](https://github.com/parallelworks/foundation/issues/571)) ([195ec72](https://github.com/parallelworks/foundation/commit/195ec7267cc5568208949cf8861edc847c781cd1))
* **logctx:** contextual structured logging ([#569](https://github.com/parallelworks/foundation/issues/569)) ([7cfefd7](https://github.com/parallelworks/foundation/commit/7cfefd765b7a3989c80f9628477943a844a4b946))


### Bug Fixes

* **pgdb:** prevent startup hangs during concurrent index migrations ([#572](https://github.com/parallelworks/foundation/issues/572)) ([460ac4e](https://github.com/parallelworks/foundation/commit/460ac4e0e2786d3b11cdc8a9768230b2106ef9fe))

## [0.16.0](https://github.com/parallelworks/foundation/compare/v0.15.0...v0.16.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* **pgdb:** remove bundled job queue integration ([#566](https://github.com/parallelworks/foundation/issues/566))

### Code Refactoring

* **pgdb:** remove bundled job queue integration ([#566](https://github.com/parallelworks/foundation/issues/566)) ([7c31bdf](https://github.com/parallelworks/foundation/commit/7c31bdfed3d9af193fb9537f0e672dd710e71659))

## [0.15.0](https://github.com/parallelworks/foundation/compare/v0.14.1...v0.15.0) (2026-10-21)


### ⚠ BREAKING CHANGES

* **problem:** only words a host wrote reach a reader, never a dependency's or huma's error text ([#464](https://github.com/parallelworks/foundation/issues/464))

### Features

* run warnings and editor problems take a problem code, params and type ([#423](https://github.com/parallelworks/foundation/issues/423)) ([72cc81e](https://github.com/parallelworks/foundation/commit/72cc81ee87531d0bab37d24f522cb3a11c31ba10))


### Bug Fixes

* **deps:** Go 1.27.3, for the crypto/x509 certificate verification advisory ([#465](https://github.com/parallelworks/foundation/issues/465)) ([57920ce](https://github.com/parallelworks/foundation/commit/57920ce5592c99fd7f6a9c10ad87fae8361dc3b6))
* **problem:** only words a host wrote reach a reader, never a dependency's or huma's error text ([#464](https://github.com/parallelworks/foundation/issues/464)) ([af65701](https://github.com/parallelworks/foundation/commit/af65701200d099bd93d2c69fbc6ccf1512301348))

## [0.14.1](https://github.com/parallelworks/foundation/compare/v0.14.0...v0.14.1) (2026-10-14)


### Bug Fixes

* **deps:** build with Go 1.27.2 for the standard library security fixes ([#205](https://github.com/parallelworks/foundation/issues/205)) ([577ef73](https://github.com/parallelworks/foundation/commit/577ef7309a0b3d9ccde21b4289b0fa32520c40cb))
* **spa:** reloading a page whose URL ends in a file name shows a 404 ([#251](https://github.com/parallelworks/foundation/issues/251)) ([9f93ac7](https://github.com/parallelworks/foundation/commit/9f93ac7f96e028f7f88aa14a81eed18d9d8c8d81))

## [0.14.0](https://github.com/parallelworks/foundation/compare/v0.13.0...v0.14.0) (2026-10-07)


### ⚠ BREAKING CHANGES

* **spa:** a set DevServer always proxies, so a stale build never takes Vite's place ([#117](https://github.com/parallelworks/foundation/issues/117))

### Features

* **server:** Serve binds before it logs, and logs a URL to reach the server ([#126](https://github.com/parallelworks/foundation/issues/126)) ([552eee7](https://github.com/parallelworks/foundation/commit/552eee75d4c8b902f2150209997362b4edbd3da9))
* **spa:** a set DevServer always proxies, so a stale build never takes Vite's place ([#117](https://github.com/parallelworks/foundation/issues/117)) ([cac9b21](https://github.com/parallelworks/foundation/commit/cac9b21da2becdbf16ca40a0aba43b34ee8eecd4))

## [0.13.0](https://github.com/parallelworks/foundation/compare/v0.12.0...v0.13.0) (2026-10-03)


### Features

* **problem:** shared problem pages read in every language ([#87](https://github.com/parallelworks/foundation/issues/87)) ([8b4a6f9](https://github.com/parallelworks/foundation/commit/8b4a6f96d90f048d5c664d12ed1697d05449fb51))

## [0.12.0](https://github.com/parallelworks/foundation/compare/v0.11.0...v0.12.0) (2026-10-03)


### ⚠ BREAKING CHANGES

* props, options and interface members that were accepted but never read are removed from @parallelworks/ui: DependencyGraph initialScale, Dropdown onRangeChange, CollapsiblePanel shown/setShown, Table Item/Header props, CompactTable borderless/panel/theadClassName/isLoading/tableProps, editor options.theme, MultiSelectionDropdown className/secondaryField, FormikCustomDropdown parentValue/resetOnChange, ChatNavigation.toAttachments, ChatStrings.sidebar.moreOptions, SlashCommandOption.usage, the SET_THINKING and UPDATE_CURRENT_CONVERSATION_TITLE chat actions, IFileExplorerClient.getStorageName, IFileExplorerProvider.createClient, TStorage.region, and the wizard schema keys urlBased, navigation.showProgress and step canSkip.

### Features

* **problem:** problem pages answer in JSON too, so a CLI can show how to fix a problem ([#70](https://github.com/parallelworks/foundation/issues/70)) ([616dafc](https://github.com/parallelworks/foundation/commit/616dafc6119f3bd529e40c0f044026dc54702469))


### Bug Fixes

* **server:** a zero ShutdownTimeout gives in-flight requests 10 seconds to finish ([#75](https://github.com/parallelworks/foundation/issues/75)) ([9243361](https://github.com/parallelworks/foundation/commit/92433614ea6a160a289b5cc6783acea09dc878b4))


### Code Refactoring

* drop props, options and code that did nothing, and merge duplicated helpers ([#74](https://github.com/parallelworks/foundation/issues/74)) ([7e56e1a](https://github.com/parallelworks/foundation/commit/7e56e1a3d331157f0c678f5c2feefa59988eb7de))

## [0.11.0](https://github.com/parallelworks/foundation/compare/v0.10.0...v0.11.0) (2026-10-02)


### Features

* **problem:** error code pages explain why a problem happens and how to fix it, in the reader's language ([#43](https://github.com/parallelworks/foundation/issues/43)) ([dd74cef](https://github.com/parallelworks/foundation/commit/dd74cef4e23cf3acf0a0f894d5db6112697d06ca))
* **problem:** servers write problems in the reader's language, so every client can show them ([#42](https://github.com/parallelworks/foundation/issues/42)) ([ab516d9](https://github.com/parallelworks/foundation/commit/ab516d91703b5404ac7d879ed100f14ed1e8f039))
* **ui:** React components on one theme contract ([#44](https://github.com/parallelworks/foundation/issues/44)) ([5937c1e](https://github.com/parallelworks/foundation/commit/5937c1eaf975129090d78dfe33fe4ce5c1e2434e))

## [0.10.0](https://github.com/parallelworks/foundation/compare/v0.9.0...v0.10.0) (2026-10-02)


### Features

* **pgdb:** an application's own Postgres schema, with hopper's tables and goose migrations in it ([#40](https://github.com/parallelworks/foundation/issues/40)) ([84a00f8](https://github.com/parallelworks/foundation/commit/84a00f8bfd5005d014a95495821063d27ed2797f))

## [0.9.0](https://github.com/parallelworks/foundation/compare/v0.8.0...v0.9.0) (2026-10-02)


### Features

* **spa:** the app shell is gzipped and revalidates with an ETag, and public files revalidate too ([#38](https://github.com/parallelworks/foundation/issues/38)) ([eb58b0b](https://github.com/parallelworks/foundation/commit/eb58b0baf1f1b8835ce11b33c1578e10d13d4859))

## [0.8.0](https://github.com/parallelworks/foundation/compare/v0.7.0...v0.8.0) (2026-10-02)


### Features

* **spa:** the app's shell opens in the reader's language, chosen as the client would choose it ([#26](https://github.com/parallelworks/foundation/issues/26)) ([ee47248](https://github.com/parallelworks/foundation/commit/ee472483fb71f2dade573e7eb2a9ccd67d91914e))

## [0.7.0](https://github.com/parallelworks/foundation/compare/v0.6.0...v0.7.0) (2026-10-01)


### Features

* **problem:** a problem missing a param its message needs is sent as its status's problem ([#10](https://github.com/parallelworks/foundation/issues/10)) ([920f654](https://github.com/parallelworks/foundation/commit/920f65411e8e2012c65d2d740440a69e0862c62a))

## [0.6.0](https://github.com/parallelworks/foundation/compare/v0.5.0...v0.6.0) (2026-10-01)


### Features

* **problem:** CheckMessages checks an apiErrors map loaded from a split catalog ([#8](https://github.com/parallelworks/foundation/issues/8)) ([25e8eb2](https://github.com/parallelworks/foundation/commit/25e8eb2a8e2cc89ebc6408b4e179f795aeb4504a))
