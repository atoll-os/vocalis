# Vocalis on a phone

What Atoll changes in Vocalis 1.0.0 and why. Measured in a Debian sid container in German, at 360x740 and 740x340 logical
pixels, with text of 100 % and 150 %, a sound server of its own and an invented tone as the microphone; the gestures
with a finger in Atoll's shell. The pictures are on the `media` branch. Not yet tested on a phone.

## What gets in the way

| On a phone I want to | Vocalis 1.0.0 |
| --- | --- |
| hold it sideways | pause and stop are below the edge: the window asks for a height of 480 px |
| use large text | at 150 % the page that records asks for 429 px of 360 |
| hit the buttons | they are 34 px |
| lose nothing | an app that is killed after 3 s or 7 s leaves a file of 0 bytes |
| put the phone away while it records | it sleeps |
| take a call | the recording goes on in the call |
| skip 10 s back | the button does nothing |
| keep hundreds of recordings | 300 of them take 208 threads |

## What changes

| Change | With | Second way |
| --- | --- | --- |
| A large red button at the bottom while the window is narrow; stop, pause and delete are in the same place | libadwaita | button at the top when it is wide |
| Swipe a row to delete it, with one toast to undo all that was deleted | `PrielSwipeBin` | menu of the row, Delete |
| Long press for the menu of a row, in a sheet | `PrielContextBin` | the button "More" |
| Menus are sheets while the window is narrow | `PrielMenuSheet` | popovers without Priel and when it is wide |
| Drag or tap the waveform to go to a place, scroll the list from it | GTK | 10 s back and forward |
| Rename in a dialog that says why a name does not work | libadwaita | F2 |
| Share: a new email, or another app | the portals Email and OpenURI | export to a file |
| Choose the microphone, the format and the channels in one dialog | GStreamer's device monitor | - |

There is one player, which moves into the row that is open. A waveform is read when its row opens.

## Recording

- **Nothing is lost.** Each piece goes to the file as soon as it is encoded. An app that was killed after 6 s left a
  file of 6.2 s that plays (Opus, the default). Killed after 4 s, Vorbis, Opus, FLAC and MP3, which are all the
  preferences offer, leave 3 s or more that play. M4A would not (0 s, in GStreamer alone): its index comes last.
  Upstream took it out of the preferences, and `recorder.ts` keeps it only to know old files. To offer it again, set
  `mp4mux` to `fragment-duration=1000` and `fragment-mode=first-moov-then-finalise`: that left 6.0 s, and an ordinary
  file when it ended as it should. `stop()` waits for the end of the stream, at most 3 s, so that the file has a length.
- **Pause** closes the stream of the microphone, it does not record silence.
- **Awake.** While it records or plays, the app asks the session manager not to suspend (GTK 4.24 asks only the portal,
  `application.inhibit()` is the second try). A pause may last until the battery is empty, so it does not count.
- **Seen.** While the window is not in front, a notification says that the microphone is on, with "Pause" and "Stop".
- **A call** (GNOME Calls, `org.gnome.Calls` on D-Bus) pauses the recording and what is played. It does not go on by
  itself: the room and what is said after a call are for the person to decide about. A banner says why it is paused.
- **Storage.** It does not begin with less than 50 MiB, and it ends and keeps the recording at 20 MiB.
- **No sound.** After 3 s without data from the microphone a banner says so.
- **Role.** The stream keeps the role `production`. Atoll's call routing takes a stream for a call by its role
  "Communication" only, so a recording stays at the phone's microphone.
- **Closing** the window ends the recording and keeps it.

## Deleting

A row goes at once, the file when the toast has gone or the window closes, and then into the trash. "Delete" while it
records asks first: nothing of it is in the list yet.

## What it is without

- [Priel](https://github.com/atoll-os/priel): no swipe and no long press, popovers instead of sheets. Everything has a
  button, a key or a menu item. With `-Dpriel=enabled` it needs 0.0.9.
- GStreamer's "bad" plugins: MP3 does not record, `id3mux` is in them. The other formats do.
- a session manager, GNOME Calls or the portals: each is asked, and its absence is no error.

It does not write down what is said. In Atoll the keyboard does that.

## Not changed

The recordings are where they were (`~/.local/share/app.drey.Vocalis`), without an ending; the ending is added when one is
shared or exported. The build stays Meson and `tsc`. gjsify 0.66.8 builds `src/` unchanged, and the app starts and takes
memory as before (362 and 365 ms, 67 MB), but the build then needs 125 npm packages (291 MB, some with binaries), which
Debian does not have.
