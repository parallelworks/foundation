# Changelog

## [0.7.1](https://github.com/parallelworks/foundation/compare/problem-v0.7.0...problem-v0.7.1) (2026-12-28)


### Bug Fixes

* **ui:** names and options read whole on a phone, focus stays put, and number fields and pickers keep what was entered ([#1038](https://github.com/parallelworks/foundation/issues/1038)) ([f4c4098](https://github.com/parallelworks/foundation/commit/f4c4098352d46c6a7f0829d2eb450bcb460bf7db))

## [0.7.0](https://github.com/parallelworks/foundation/compare/problem-v0.6.2...problem-v0.7.0) (2026-12-07)


### Features

* **problem:** a request body over an operation's limit is content_too_large, naming the limit ([#856](https://github.com/parallelworks/foundation/issues/856)) ([3262b26](https://github.com/parallelworks/foundation/commit/3262b26cf28003e86f49f9d5157482ca1d452ccc))


### Bug Fixes

* **deps:** ui accepts monaco-editor 0.58, with the npm packages at their latest ([#832](https://github.com/parallelworks/foundation/issues/832)) ([ad6a64b](https://github.com/parallelworks/foundation/commit/ad6a64b417c8ca95f828925230d0192f428a8b38))

## [0.6.2](https://github.com/parallelworks/foundation/compare/problem-v0.6.1...problem-v0.6.2) (2026-11-12)


### Bug Fixes

* **deps:** Go 1.27.4 for the net/http server crash advisory, with the open Go and npm updates ([#705](https://github.com/parallelworks/foundation/issues/705)) ([a3a7067](https://github.com/parallelworks/foundation/commit/a3a7067014eadfb9596ff47d9b2a67cbcbddae89))

## [0.6.1](https://github.com/parallelworks/foundation/compare/problem-v0.6.0...problem-v0.6.1) (2026-11-03)


### Bug Fixes

* **problem:** a field an app's problem marks invalid shows that problem's message ([#612](https://github.com/parallelworks/foundation/issues/612)) ([1f08b7c](https://github.com/parallelworks/foundation/commit/1f08b7c1d0cb6bf1ccb98f6ef4e6213d0b3e730c))

## [0.6.0](https://github.com/parallelworks/foundation/compare/problem-v0.5.0...problem-v0.6.0) (2026-10-21)


### ⚠ BREAKING CHANGES

* **problem:** only words a host wrote reach a reader, never a dependency's or huma's error text ([#464](https://github.com/parallelworks/foundation/issues/464))

### Bug Fixes

* **problem:** only words a host wrote reach a reader, never a dependency's or huma's error text ([#464](https://github.com/parallelworks/foundation/issues/464)) ([af65701](https://github.com/parallelworks/foundation/commit/af65701200d099bd93d2c69fbc6ccf1512301348))

## [0.5.0](https://github.com/parallelworks/foundation/compare/problem-v0.4.0...problem-v0.5.0) (2026-10-20)


### Features

* run warnings and editor problems take a problem code, params and type ([#423](https://github.com/parallelworks/foundation/issues/423)) ([72cc81e](https://github.com/parallelworks/foundation/commit/72cc81ee87531d0bab37d24f522cb3a11c31ba10))

## [0.4.0](https://github.com/parallelworks/foundation/compare/problem-v0.3.0...problem-v0.4.0) (2026-10-13)


### ⚠ BREAKING CHANGES

* **ui:** one component per job across overlays, buttons, fields, structure and live times ([#231](https://github.com/parallelworks/foundation/issues/231))

### Features

* **ui:** one component per job across overlays, buttons, fields, structure and live times ([#231](https://github.com/parallelworks/foundation/issues/231)) ([956cd5e](https://github.com/parallelworks/foundation/commit/956cd5e1f8e8a025220149c8fab387d4f0e4f0c9))

## [0.3.0](https://github.com/parallelworks/foundation/compare/problem-v0.2.0...problem-v0.3.0) (2026-10-03)


### ⚠ BREAKING CHANGES

* props, options and interface members that were accepted but never read are removed from @parallelworks/ui: DependencyGraph initialScale, Dropdown onRangeChange, CollapsiblePanel shown/setShown, Table Item/Header props, CompactTable borderless/panel/theadClassName/isLoading/tableProps, editor options.theme, MultiSelectionDropdown className/secondaryField, FormikCustomDropdown parentValue/resetOnChange, ChatNavigation.toAttachments, ChatStrings.sidebar.moreOptions, SlashCommandOption.usage, the SET_THINKING and UPDATE_CURRENT_CONVERSATION_TITLE chat actions, IFileExplorerClient.getStorageName, IFileExplorerProvider.createClient, TStorage.region, and the wizard schema keys urlBased, navigation.showProgress and step canSkip.

### Bug Fixes

* **problem:** a locale written with an underscore gets its shared messages ([#76](https://github.com/parallelworks/foundation/issues/76)) ([a6f8f4d](https://github.com/parallelworks/foundation/commit/a6f8f4d64c6b4046ef54b37f85e2af0617dcf247))


### Code Refactoring

* drop props, options and code that did nothing, and merge duplicated helpers ([#74](https://github.com/parallelworks/foundation/issues/74)) ([7e56e1a](https://github.com/parallelworks/foundation/commit/7e56e1a3d331157f0c678f5c2feefa59988eb7de))

## [0.2.0](https://github.com/parallelworks/foundation/compare/problem-v0.1.1...problem-v0.2.0) (2026-10-02)


### Features

* **problem:** servers write problems in the reader's language, so every client can show them ([#42](https://github.com/parallelworks/foundation/issues/42)) ([ab516d9](https://github.com/parallelworks/foundation/commit/ab516d91703b5404ac7d879ed100f14ed1e8f039))

## [0.1.1](https://github.com/parallelworks/foundation/compare/problem-v0.1.0...problem-v0.1.1) (2026-10-02)


### Bug Fixes

* i18n and problem load from CommonJS too, such as a Vite config without type: module ([#30](https://github.com/parallelworks/foundation/issues/30)) ([c07bebf](https://github.com/parallelworks/foundation/commit/c07bebfa4f90d179f05c7a5caade34d97538bee3))
