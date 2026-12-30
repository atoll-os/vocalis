// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

// Hands a recording to another app through the portals: the person picks the
// app, in a sandbox and outside of one. Gtk.FileLauncher opens the default app
// without asking when it is not in a sandbox.

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";
import GdkWayland from "gi://GdkWayland?version=4.0";

import { CacheDir } from "./application.js";
import { Recording } from "./recording.js";

const NAME = "org.freedesktop.portal.Desktop";
const PATH = "/org/freedesktop/portal/desktop";
const REQUEST = "org.freedesktop.portal.Request";
const FAILED = 2; // 1 is a person who closed the dialog

/** Lets the person open the recording in another app. */
export async function openWith(
    recording: Recording,
    window: Gtk.Window,
): Promise<void> {
    await call(
        "org.freedesktop.portal.OpenURI",
        "OpenFile",
        "(sha{sv})",
        window,
        await copyFor(recording),
        (parent, options) => [
            parent,
            0,
            { ...options, ask: GLib.Variant.new_boolean(true) },
        ],
    );
}

/** Opens a new message with the recording attached. */
export async function sendByEmail(
    recording: Recording,
    window: Gtk.Window,
): Promise<void> {
    await call(
        "org.freedesktop.portal.Email",
        "ComposeEmail",
        "(sa{sv})",
        window,
        await copyFor(recording),
        (parent, options) => [
            parent,
            {
                ...options,
                subject: GLib.Variant.new_string(recording.name ?? ""),
                attachment_fds: new GLib.Variant("ah", [0]),
            },
        ],
    );
}

// Other apps know the format by the ending, which the file does not have
async function copyFor(recording: Recording): Promise<Gio.File> {
    const dir = CacheDir.get_child("shared");
    if (!dir.query_exists(null)) dir.make_directory(null);
    const copy = dir.get_child(recording.exportName);
    await recording.save(copy);
    return copy;
}

type Options = Record<string, GLib.Variant>;

/** Asks a portal and waits for its answer. File descriptor 0 is the file's. */
async function call(
    iface: string,
    method: string,
    signature: string,
    window: Gtk.Window,
    file: Gio.File,
    args: (parent: string, options: Options) => unknown[],
): Promise<void> {
    const bus = Gio.DBus.session;
    const stream = file.read(null);
    const fds = Gio.UnixFDList.new();
    fds.append((stream as unknown as Gio.FileDescriptorBased).get_fd());
    stream.close(null);

    const parent = await exportHandle(window);
    const token = `vocalis${GLib.random_int()}`;
    const sender = (bus.get_unique_name() ?? "").slice(1).replace(/\./g, "_");

    await new Promise<void>((resolve, reject) => {
        const id = bus.signal_subscribe(
            NAME,
            REQUEST,
            "Response",
            `${PATH}/request/${sender}/${token}`,
            null,
            Gio.DBusSignalFlags.NONE,
            (_bus, _sender, _path, _iface, _signal, answer) => {
                bus.signal_unsubscribe(id);
                const response = answer.get_child_value(0).get_uint32();
                if (response === FAILED) reject(new Error(`${method} failed`));
                else resolve();
            },
        );
        const options = { handle_token: GLib.Variant.new_string(token) };
        bus.call_with_unix_fd_list(
            NAME,
            PATH,
            iface,
            method,
            new GLib.Variant(signature as "(sa{sv})", args(parent, options) as never),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            fds,
            null,
            (_bus, result) => {
                try {
                    bus.call_with_unix_fd_list_finish(result);
                } catch (error) {
                    bus.signal_unsubscribe(id);
                    reject(error as Error);
                }
            },
        );
    });
}

// With it the portal's dialog belongs to the window
function exportHandle(window: Gtk.Window): Promise<string> {
    const surface = window.get_surface();
    return new Promise((resolve) => {
        if (
            !(surface instanceof GdkWayland.WaylandToplevel) ||
            !surface.export_handle((_toplevel, handle) =>
                resolve(handle ? `wayland:${handle}` : ""),
            )
        )
            resolve("");
    });
}
