// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

// run.js SOURCE-RESOURCE DATA-RESOURCE PRIEL SUITE: runs tests/SUITE.js

import "gi://Gtk?version=4.0";
import "gi://Adw?version=1";

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gst from "gi://Gst";
import System from "system";

const [sources, data, priel, suite] = ARGV;

globalThis.pkg = { name: "app.drey.Vocalis", version: "test" };
globalThis._ = (text) => text;
globalThis.HAVE_PRIEL = priel !== "";
imports.package.initFormat();
Gst.init(null);
for (const path of [sources, data])
    Gio.resources_register(Gio.Resource.load(path));

const loop = new GLib.MainLoop(null, false);
let failed = 0;

async function run() {
    const { tests } = await import(`./${suite}.js`);
    for (const [name, test] of Object.entries(tests)) {
        try {
            await test();
            print(`ok - ${name}`);
        } catch (error) {
            failed++;
            print(`not ok - ${name}\n${error}\n${error.stack}`);
        }
    }
}

run()
    .catch((error) => {
        failed++;
        printerr(`${error}\n${error.stack}`);
    })
    .finally(() => loop.quit());

loop.run();
System.exit(failed > 0 ? 1 : 0);
