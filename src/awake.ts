// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";

const NAME = "org.gnome.SessionManager";
const PATH = "/org/gnome/SessionManager";
const SUSPEND = 4;

/**
 * Keeps the device from going to sleep by itself.
 *
 * GTK asks the portal only since 4.24, which does nothing where no backend
 * has that part. So GNOME's session is asked first, which also lets go by
 * itself if the app ends without a word.
 */
export class Awake {
    private held?: { session: number } | { gtk: number } | null;

    public get isHeld(): boolean {
        return Boolean(this.held);
    }

    public hold(window: Gtk.Window, reason: string): void {
        if (this.held) return;
        try {
            const reply = Gio.DBus.session.call_sync(
                NAME,
                PATH,
                NAME,
                "Inhibit",
                new GLib.Variant("(susu)", [pkg.name, 0, reason, SUSPEND]),
                new GLib.VariantType("(u)"),
                Gio.DBusCallFlags.NO_AUTO_START,
                1000,
                null,
            );
            this.held = { session: reply.get_child_value(0).get_uint32() };
        } catch (_error) {
            // No GNOME, or a sandbox
            const cookie = window.application?.inhibit(
                window,
                Gtk.ApplicationInhibitFlags.SUSPEND,
                reason,
            );
            if (cookie) this.held = { gtk: cookie };
            else console.warn("The device may go to sleep meanwhile");
        }
    }

    public release(app: Gtk.Application | null): void {
        const { held } = this;
        this.held = null;
        if (!held) return;
        if ("gtk" in held) {
            app?.uninhibit(held.gtk);
            return;
        }
        Gio.DBus.session.call(
            NAME,
            PATH,
            NAME,
            "Uninhibit",
            new GLib.Variant("(u)", [held.session]),
            null,
            Gio.DBusCallFlags.NO_AUTO_START,
            -1,
            null,
            null,
        );
    }
}
