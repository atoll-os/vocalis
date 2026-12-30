// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from "gi://Gio";
import GLib from "gi://GLib";

export function equal(actual, expected, what = "") {
    const [a, b] = [actual, expected].map((value) => JSON.stringify(value));
    if (a !== b) throw new Error(`${what}: ${a} instead of ${b}`);
}

export function ok(value, what) {
    if (!value) throw new Error(what);
}

/** Lets the main loop run until it is true. */
export async function until(condition, what) {
    for (let i = 0; i < 100; i++) {
        if (condition()) return;
        await wait(50);
    }
    throw new Error(`Waited in vain: ${what}`);
}

export function wait(milliseconds) {
    return new Promise((resolve) => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

export const recordings = GLib.build_filenamev([
    GLib.get_user_data_dir(),
    pkg.name,
]);

/** Leaves these files as the only recordings, the first is the newest. */
export function fill(names) {
    GLib.mkdir_with_parents(recordings, 0o755);
    GLib.mkdir_with_parents(
        GLib.build_filenamev([GLib.get_user_cache_dir(), pkg.name]),
        0o755,
    );
    for (const name of files()) GLib.unlink(path(name));
    names.forEach((name, i) => {
        GLib.file_set_contents(path(name), "no sound");
        Gio.File.new_for_path(path(name)).set_attribute_uint64(
            "time::modified",
            Math.floor(Date.now() / 1000) - 3600 * (i + 1),
            Gio.FileQueryInfoFlags.NONE,
            null,
        );
    });
}

export function path(name) {
    return GLib.build_filenamev([recordings, name]);
}

export function files() {
    const dir = GLib.Dir.open(recordings, 0);
    const names = [];
    for (let name = dir.read_name(); name; name = dir.read_name())
        names.push(name);
    return names.sort();
}

export function* walk(widget) {
    yield widget;
    for (
        let child = widget.get_first_child();
        child;
        child = child.get_next_sibling()
    )
        yield* walk(child);
}
