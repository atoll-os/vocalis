// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gst from "gi://Gst";

import { equal, files, fill, path } from "./testutil.js";

const js = "resource:///app/drey/Vocalis/js";
const { displayDateTime, formatTime } = await import(`${js}/utils.js`);
const { Recording } = await import(`${js}/recording.js`);

export const tests = {
    "a duration is as long as it has to be"() {
        for (const [seconds, text] of [
            [0, "0:00"],
            [8.96, "0:08"],
            [600, "10:00"],
            [3723, "1:02:03"],
        ])
            equal(formatTime(seconds * Gst.SECOND), text);
        equal(formatTime(3.93 * Gst.SECOND, true), "0:03.9");
    },

    "a date says how long ago it was"() {
        const now = GLib.DateTime.new_now_local();
        for (const [days, text] of [
            [1, "Yesterday"],
            [3, "3 days ago"],
            [8, "Last week"],
            [15, "2 weeks ago"],
            [100, "3 months ago"],
            [800, "2 years ago"],
        ])
            equal(displayDateTime(now.add_days(-days).add_minutes(-1)), text);
    },

    "a new name is the file's, and takes the waveform along"() {
        fill(["One"]);
        const recording = new Recording(Gio.File.new_for_path(path("One")));
        const old = recording.waveformCache;
        old.replace_contents("[1]", null, false, 0, null);

        recording.name = "Two";
        equal(files(), ["Two"]);
        equal(old.query_exists(null), false, "old waveform");
        equal(recording.waveformCache.query_exists(null), true, "waveform");
    },

    "a recording gets an ending when it leaves, but no second one"() {
        fill(["Talk", "Talk.ogg"]);
        for (const name of files()) {
            const file = Gio.File.new_for_path(path(name));
            equal(new Recording(file).exportName, "Talk.ogg");
        }
    },
};
