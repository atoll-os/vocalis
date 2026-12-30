// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";

import { equal, files, fill, ok, until, wait, walk } from "./testutil.js";

const js = "resource:///app/drey/Vocalis/js";
const { Application } = await import(`${js}/application.js`);
const { Window } = await import(`${js}/window.js`);
const { RenameDialog } = await import(`${js}/renameDialog.js`);
const { Row } = await import(`${js}/row.js`);

const NAMES = ["First", "Second", "Third with a name that is far too long"];
const PHONE = 360;

const application = new Application();
application.flags |= Gio.ApplicationFlags.NON_UNIQUE;
application.register(null);

async function open(width, names = NAMES) {
    fill(names);
    const window = new Window({
        application,
        default_width: width,
        default_height: 740,
    });
    window.present();
    await until(() => rows(window).length === names.length, "the rows");
    await until(() => window.get_width() > 0, "a width");
    return window;
}

const rows = (window) => [...walk(window)].filter((w) => w instanceof Row);
const named = (window) => rows(window).map((row) => row.recording.name);

// A window has another function of this name, for its own actions only
const act = (widget, name) =>
    Gtk.Widget.prototype.activate_action.call(widget, name, null);

async function close(window) {
    window.close();
    await until(() => application.get_windows().length === 0, "the end");
}

async function openRow(window, index) {
    rows(window)[index].activate();
    await until(() => rows(window)[index].expanded, "the open row");
    await wait(300);
}

export const tests = {
    async "nothing is wider than a phone, with large text too"() {
        const settings = Gtk.Settings.get_default();
        const dpi = settings.gtk_xft_dpi;
        for (const scale of [1, 1.5]) {
            settings.gtk_xft_dpi = 96 * 1024 * scale;
            const window = await open(PHONE);
            await openRow(window, 2);
            // The window itself says what was asked of it, not what fits
            const [width] = window._toolbarView.measure(
                Gtk.Orientation.HORIZONTAL,
                -1,
            );
            ok(width <= PHONE, `${width} px at ${scale}`);
            await close(window);
        }
        settings.gtk_xft_dpi = dpi;
    },

    async "Undo brings back all that was deleted, in its order"() {
        const window = await open(PHONE);
        act(rows(window)[0], "recording.delete");
        act(rows(window)[1], "recording.delete");
        equal(named(window), ["Second"]);
        equal(files().length, 3, "files while it can be undone");

        act(window, "win.undo");
        equal(named(window), NAMES);
        await wait(800);
        equal(files().length, 3, "files after it was undone");
        await close(window);
        equal(files().length, 3, "files after the app was closed");
    },

    async "closing the window deletes what waits for Undo"() {
        const window = await open(PHONE);
        act(rows(window)[1], "recording.delete");
        await close(window);
        equal(files(), [NAMES[0], NAMES[2]]);
    },

    async "the menus of the open row can be used"() {
        const window = await open(PHONE);
        await openRow(window, 0);
        for (const [icon, count] of [
            ["send-to-symbolic", 2],
            ["view-more-symbolic", 3],
        ]) {
            const button = [...walk(window)].find(
                (w) => w instanceof Gtk.MenuButton && w.icon_name === icon,
            );
            button.popup();
            // A sheet with Priel, a popover without
            const menu = () => window.get_visible_dialog() ?? button.popover;
            const items = () =>
                [...walk(menu())].filter(
                    (w) =>
                        w.accessible_role === Gtk.AccessibleRole.MENU_ITEM &&
                        w.get_mapped(),
                );
            await until(() => menu() && items().length === count, icon);
            ok(
                items().every((w) => w.is_sensitive()),
                `${icon}: an item without its action`,
            );
            window.get_visible_dialog()?.force_close();
            button.popdown();
            await until(() => !window.get_visible_dialog(), "no sheet");
        }
        await close(window);
    },

    async "keys act on the open row, and on nothing without one"() {
        const window = await open(1000);
        equal(act(window, "recording.delete"), false);
        await openRow(window, 1);
        ok(act(window, "recording.delete"), "no action");
        equal(named(window), [NAMES[0], NAMES[2]]);
        equal(act(window, "player.toggle"), false, "player");
        act(window, "win.undo");
        await close(window);
    },

    async "a name that is taken or no file's cannot be saved"() {
        const window = await open(PHONE);
        const { recording } = rows(window)[0];
        const dialog = new RenameDialog(recording, false);
        dialog.present(window);
        for (const [name, works] of [
            ["Second", false],
            ["a/b", false],
            [".hidden", false],
            [" ", false],
            ["Free", true],
        ]) {
            dialog._entry.text = name;
            equal(dialog._saveButton.sensitive, works, name);
        }
        dialog._saveButton.emit("clicked");
        equal(files().includes("Free"), true, "the file");
        equal(named(window)[0], "Free");
        await close(window);
    },

    async "without a microphone there is a message, and no recording"() {
        const window = await open(PHONE, []);
        act(window, "recorder.start");
        await until(
            () =>
                [...walk(window)].some(
                    (w) =>
                        w instanceof Gtk.Label &&
                        w.label.includes("microphone cannot be used"),
                ),
            "a message",
        );
        await close(window);
        equal(files(), []);
    },
};
