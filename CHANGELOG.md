# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/).

## [0.7.0] - 2026-12-10

### Added

- Ship check S9 (hint): clans on board at an unowned planet, and none are
  dropped there this turn
  ([#1](https://github.com/derblondehans/Planets-Turn-Checker/issues/1)).
- Check S10 (error): the clans dropped on an unowned planet do not survive the
  first host run, and the planet is lost again (#1).
- Check S11 (hint): dropped clans die from the climate in the first host run,
  or, with amorphous natives, the new colony has no clans left within the next
  turns (#1).
- Planet check P7 (hint): a planet with amorphous natives has no clans left
  within the next turns (default 5, set under Settings).
- S10, S11 and P7 use the client's population prediction, the same change the
  planet screen shows. Growth that makes up for the eaten clans is no finding.

## [0.6.1] - 2026-12-10

### Fixed

- Leaving a game (End Turn or Exit) now hides the button and the panel. Before,
  they stayed on the account page with the game list
  ([Planets-Turn-Checker#2](https://github.com/derblondehans/Planets-Turn-Checker/issues/2)). This applies to all scripts of the
  shared button bar.

## [0.6.0] - 2026-12-05

### Changed

- Ship check S5 no longer counts tritanium, molybdenum and supplies (the
  material for fighters) on a carrier of the Evil Empire, Robots, Rebels or
  Colonies of Man that has the friendly code `lfm` (any case) or the mission
  Build Fighters.

## [0.5.0] - 2026-12-04

### Changed

- Only one panel of the planets.nu userscripts (Minefields, MS calc, Check
  turn, Turn tasks) is open at a time: opening one closes the others.

## [0.4.0] - 2026-12-04

### Changed

- The Check turn button now sits in a button bar shared with the other planets.nu
  userscripts (Minefields, MS calc, Check turn, Turn tasks, in this order), so
  the buttons no longer overlap. The script still works on its own: if it
  starts first, it creates the bar itself. The panel opens above the button.

## [0.3.0] - 2026-12-04

### Added

- Planet check P6 (hint): a planet captured from another player still has the
  friendly code it had when it was taken over. Listed every turn until the code
  is changed. The script now also records which planets other players own.

## [0.2.2] - 2026-12-02

### Changed

- S5 no longer lists a Neutronic Refinery Ship whose supplies equal the sum of
  its duranium, tritanium and molybdenum: it is loaded for refining.

## [0.2.1] - 2026-11-22

### Changed

- S5 no longer counts supplies on a Merlin, or minerals and MC on a torpedo
  ship with `mkt` (any case): that cargo is being worked on, not forgotten.
- S6 no longer lists a Merlin with the friendly code `alm`, `ald` or `alt`
  (any case) as idle.

## [0.2.0] - 2026-11-22

### Added

- Warning on End Turn: if the checks find errors, a dialog lists them and the
  turn ends only after *End turn anyway*. Can be turned off in the settings.
- Ship check S8: friendly code `mkt`, `lfm` or `HYP` (exact spelling) at a
  foreign starbase.

## 0.1.0 - 2026-11-22

Never published on its own; its changes are part of 0.2.0.

### Added

- **Check turn** button and panel with errors and hints; a click on a finding
  opens the ship, planet or starbase.
- Ship checks: S1 fuel for the route, S3 mission does not fit the ship,
  S5 ship with cargo idle at an own planet, S6 idle ship.
- Planet checks: P1 / P2 colonist and native happiness below a threshold
  (default 40), P3 untaxed natives at high happiness (default 100),
  P5 `bum` / `dmp` for at least 2 turns.
- Starbase check: B1 `cln` without enough minerals.
- Settings: each check on or off, thresholds, stored in `localStorage`.
- Compatibility check of the planets.nu client parts the script uses.

[0.7.0]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/derblondehans/Planets-Turn-Checker/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/derblondehans/Planets-Turn-Checker/releases/tag/v0.2.0
