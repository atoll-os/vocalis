# Atoll's patches to Vocalis

`atoll-1` is upstream's [vocalis](https://gitlab.gnome.org/World/vocalis) `main` at `1fde924` (1.0.0 and translations)
plus the commits below, rebased onto every upstream release. Atoll builds it as the Debian package `vocalis`
(`atoll/vocalis` in [atoll-os/atoll](https://github.com/atoll-os/atoll)). Every commit but those marked "only for Atoll"
is written to go upstream; offering one there is done by hand, not by an agent.

| Commit | Needs Priel | State |
| --- | --- | --- |
| build: Make TypeScript 6 accept the configuration | no | carried |
| build: Add an option for Priel | 0.0.9 | carried |
| awake: Ask the session not to suspend | no | carried |
| calls: Know whether there is a call | no | carried |
| microphones: List them, and keep the choice | no | carried |
| Record and play with a thumb, and lose nothing | in part | carried; upstream would want it in pieces |
| tests: Names, times, deleting and widths | in part | carried |
| Update German translation | no | carried |
| recorder: Say why M4A is not offered | no | only for Atoll, not upstream |
| docs: Describe Atoll's changes | no | only for Atoll, not upstream |

What they change and why is in [docs/atoll-mobile.md](docs/atoll-mobile.md). With `-Dpriel=disabled` Vocalis builds and
works without [Priel](https://github.com/atoll-os/priel). With it, it needs version 0.0.9.

`meson test` runs `tests/units.js` (times, names) and, with xvfb-run, `tests/window.js` (nothing is wider than 360 px
with text of 1.5 times the size, deleting and undoing, menus, keys, renaming). Nothing in it records or plays.
