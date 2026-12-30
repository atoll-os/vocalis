// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from "gi://Gio";
import GObject from "gi://GObject";

const NAME = "org.gnome.Calls";
const PATH = "/org/gnome/Calls";
const CALL = "org.gnome.Calls.Call";
// active, held, dialing, alerting, incoming, waiting. Not: unknown (0) and
// disconnected (7)
const ONGOING = [1, 2, 3, 4, 5, 6];

// gi-types takes the asynchronous call for a constructor
type NewForBus = (
    bus: Gio.BusType,
    flags: Gio.DBusObjectManagerClientFlags,
    name: string,
    path: string,
    getProxyType: null,
    cancellable: null,
    callback: (source: unknown, result: Gio.AsyncResult) => void,
) => void;

/** Knows if there is a phone call, from the first ring on (GNOME Calls). */
export class CallWatch extends GObject.Object {
    private manager?: Gio.DBusObjectManagerClient;
    private _active = false;

    static {
        GObject.registerClass({ Signals: { changed: {} } }, this);
    }

    constructor() {
        super();
        // GNOME Calls is not started for this. If it starts later, the
        // manager gets to know its calls.
        (Gio.DBusObjectManagerClient.new_for_bus as unknown as NewForBus)(
            Gio.BusType.SESSION,
            Gio.DBusObjectManagerClientFlags.DO_NOT_AUTO_START,
            NAME,
            PATH,
            null,
            null,
            (_source, result) => {
                try {
                    this.manager =
                        Gio.DBusObjectManagerClient.new_for_bus_finish(
                            result,
                        ) as Gio.DBusObjectManagerClient;
                } catch (error) {
                    console.warn(`No calls to watch: ${String(error)}`);
                    return;
                }
                for (const signal of [
                    "object-added",
                    "object-removed",
                    "interface-proxy-properties-changed",
                ])
                    this.manager.connect(signal, () => this.sync());
                this.sync();
            },
        );
    }

    public get active(): boolean {
        return this._active;
    }

    private sync(): void {
        const active = (this.manager?.get_objects() ?? []).some((object) => {
            const call = object.get_interface(CALL) as Gio.DBusProxy | null;
            const state = call?.get_cached_property("State")?.get_uint32();
            return state !== undefined && ONGOING.includes(state);
        });
        if (active === this._active) return;
        this._active = active;
        this.emit("changed");
    }
}
