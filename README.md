# Planets Turn Checker

A Tampermonkey userscript for [planets.nu](https://planets.nu/) that checks
your turn for common manual mistakes. It only reads the turn: it does not
change, save or send any game data, and it never ends a turn on its own.

Desktop interface only.

## Install

1. Install the Tampermonkey browser extension.
2. Open the Tampermonkey dashboard, create a new script and replace its content
   with `planets-turn-checker.user.js`, then save.
3. Open a game on planets.nu. A **Check turn** button appears at the bottom
   left of the map.

### Shared button bar

The planets.nu userscripts Minefields, MS calc, Check turn, Turn tasks and
Send Info share one button bar at the bottom left of the map, in this order.
Each script works on its own: whichever starts first creates the bar, the
others add their buttons to it. If you use several of them, update all of them
to a version with the bar (Minefields 0.7.0, MS calc 0.4.0, Check turn 0.4.0,
Turn tasks 0.2.0 or later). An older version still puts its button at a fixed position and may
cover another one.

Only one of their panels is open at a time: opening one closes the others
(from Minefields 0.8.0, MS calc 0.5.0, Check turn 0.5.0 and Turn tasks 0.3.0
on).

When you leave a game (End Turn or Exit), the buttons and panels are hidden
(from Minefields 0.8.1, MS calc 0.5.1, Check turn 0.6.1, Turn tasks 0.3.1 and
Send Info 0.1.1 on).

## Use

Press **Check turn**. The panel lists the findings in two groups:

- **Errors**: very likely a mistake.
- **Hints**: maybe intended, worth a look.

Click a finding to open the ship, planet or starbase on the map. Press
**Check again** after you have fixed something. Under **Settings** you can turn
each check on or off and change the thresholds. Settings are kept in the
browser's `localStorage`.

### Warning on End Turn

When you end the turn (End Turn and its confirmation, or any other way the
game offers), the script runs the checks first. If there are **errors**, a
dialog lists them:

- **Show findings**: the turn is not ended; the panel opens.
- **Cancel**: the turn is not ended.
- **End turn anyway**: your click goes on to the game, which ends the turn.

Hints alone do not stop the turn. With no errors the turn ends as usual,
without a dialog. Turn the warning off under **Settings** (*Warn on End Turn
when there are errors*). Un-marking a turn as ready is never checked.

## Checks

| Id | Level | What it finds |
|----|-------|---------------|
| S1 | Error | A ship has less fuel than its route needs (cloak fuel included). Arriving with 0 fuel is fine. |
| S3 | Error | The mission does not fit the ship: laying mines without torpedoes, sweeping mines without beams (or fighters for the Colonies), towing without a target or with a target at another position, intercepting without a visible target. |
| S5 | Hint | A ship with cargo (clans, minerals, supplies, MC) stays at an own planet and does not move. Unloading forgotten? Not counted: supplies on a Merlin (alchemy), minerals and MC on a ship with torpedo launchers and the friendly code `mkt` (any case), and tritanium, molybdenum and supplies on a carrier of the Evil Empire, Robots, Rebels or Colonies of Man with the friendly code `lfm` (any case) or the mission Build Fighters. Not listed at all: a Neutronic Refinery Ship whose supplies equal the sum of its duranium, tritanium and molybdenum. |
| S6 | Hint | A ship has no destination and the mission Explore. Not repeated for ships S5 lists, and not for a Merlin with the friendly code `alm`, `ald` or `alt` (any case). |
| S8 | Error | A ship with the friendly code `mkt`, `lfm` (lower case) or `HYP` (upper case), in exactly this spelling, is at a planet with a starbase that is not yours. |
| S9 | Hint | A ship has clans on board at an unowned planet (natives allowed) and drops none, and no other own ship drops clans there this turn. Dropping forgotten? Moving ships are listed too: the host drops cargo before the ships move. |
| S10 | Error | The clans dropped on an unowned planet this turn do not survive the first host run, so the planet is lost again. For example, too few clans on a planet with amorphous natives. |
| S11 | Hint | Clans dropped on an unowned planet die from the climate in the first host run (the planet's temperature supports fewer clans). Or the planet has amorphous natives, and the new colony has no clans left within the next turns (default 5), because growth does not make up for the eaten clans. |
| P1 | Error | Colonist happiness falls this turn and ends below the threshold (default 40). |
| P2 | Error | Native happiness falls this turn and ends below the threshold (default 40). |
| P3 | Hint | Natives pay 0% tax although their happiness is at the threshold (default 100) or above. Amorphous natives and planets with native auto-tax are skipped. |
| P5 | Error | A planet has the friendly code `bum` or `dmp` (any case) and had the same code in the previous turn. |
| P6 | Hint | A planet you captured from another player still has the friendly code it had when you took it over (exact spelling). The former owner knows that code. Listed every turn until you change the code. |
| P7 | Hint | A planet with amorphous natives has no clans left within the next turns (default 5), because growth does not make up for the eaten clans. Not listed while the population holds or grows. |
| B1 | Error | A ship has the friendly code `cln` (any case) at an own starbase, and the planet lacks the duranium, tritanium or molybdenum to clone it. |

Happiness changes use the client's own formulas (`colonistTaxChange`,
`nativeTaxChange`), the clone costs the client's `cloneCheck`, the fuel the
client's `getFuelUsage` for every leg of the route.

### How S10, S11 and P7 count the clans

They use the client's own population prediction (`vgap.pred.nextTurnPlanet`):
the same population change the planet screen shows. It covers growth, clans
that die from overpopulation (climate), and the clans amorphous natives eat.
Growth works against the eaten clans, so a planet is only listed if it really
loses all its clans.

- **S10 and S11** look at the planet as it is right after the drop: your new
  colony with the dropped clans and supplies, at tax 0. The host drops clans
  before the ships move.
- **S11** also lists clans that die from the climate in the first host run,
  even if the colony survives. The number the planet supports comes from the
  client's `maxClansForClimate`, as if you owned the planet (your race and
  advantages included).
- **P7 and S11** repeat the prediction for each turn ahead, with taxes as they
  are now. Change the number of turns under **Settings** (*P7 / S11 turns ahead*,
  1 to 20; it applies to both).

This is an estimate: tax changes, other ships and events in later turns are
not known.

### How P5 knows the previous turn

The game only knows the current friendly code. The script therefore stores,
per game and turn, which of your planets have `bum` or `dmp`: once when it
first sees a turn and again whenever the map is redrawn. Only the last 3 turns
are kept. P5 can only warn if the script ran in the previous turn, or when you
first opened the current turn. If you installed the script during a turn in
which you had already set the code, P5 may warn one turn early.

### How P6 knows a planet was captured

The game does not say which planets are new. The script therefore also stores,
per game and turn, which planets other players own, as far as you know them. A
planet that is yours now and belonged to another player in the previous turn
was captured. When the script first sees that turn, it stores the planet's
friendly code. P6 lists the planet as long as the code is still the same, in
every later turn too. Once you change the code or lose the planet, the entry is
removed. P6 can only find a capture if the script ran in the turn before it;
planets you colonised from empty space are never listed.

## When planets.nu changes

The script uses internal parts of the planets.nu client, not a public API. All
of them are in one place in the script (the *game adapter*). When a game opens,
the script checks that they are all there. If the client has changed, the panel
says what is missing and the checker turns itself off instead of giving wrong
results. A check that fails while running is reported in the panel and in the
browser console; the other checks still run.

## Versions

The changes in each version are in [CHANGELOG.md](CHANGELOG.md). To see which
version you have installed, look at `@version` in the script in the
Tampermonkey dashboard. Every version is tagged in Git as `vX.Y.Z`.

To release a new version:

1. Raise `@version` in the script's header.
2. Add the version with its date and changes at the top of `CHANGELOG.md`, and
   its compare link at the bottom.
3. Commit, then tag the commit: `git tag -a vX.Y.Z -m "<the version's notes>"`.
4. Push the commit and the tag: `git push && git push origin vX.Y.Z`.

## More planets.nu userscripts

- [Planets Minefield Simulation](https://github.com/derblondehans/Planets-minefield-simulation):
  draws simulated minefield sizes on the star map.

## Support

Do you enjoy the Planets Turn Checker? I build and maintain it in my spare
time, for the fun of the game and for the Planets.nu community.

If it saves you time or makes your turns a little easier, I would be really
happy about your support on
[GitHub Sponsors](https://github.com/sponsors/derblondehans) ❤️

Every contribution, big or small, helps keep the project alive. And if you
cannot or do not want to give money, a star on GitHub or a few words of
feedback are just as welcome.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
