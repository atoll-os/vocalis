// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Adw from "gi://Adw";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { Settings } from "./application.js";
import { listMicrophones, Microphone } from "./microphones.js";

export class PreferencesDialog extends Adw.PreferencesDialog {
    private _microphone!: Adw.ComboRow;
    private _format!: Adw.ComboRow;
    private _channels!: Adw.ComboRow;

    static {
        GObject.registerClass(
            {
                Template:
                    "resource:///app/drey/Vocalis/ui/preferences-dialog.ui",
                InternalChildren: ["microphone", "format", "channels"],
            },
            this,
        );
    }

    constructor() {
        super();
        this.bindEnum(this._format, "audio-profile");
        this.bindEnum(this._channels, "audio-channel");
        this.bindMicrophone();
    }

    // The entries have the order of the values in the schema
    private bindEnum(row: Adw.ComboRow, key: string): void {
        row.selected = Settings.get_enum(key);
        row.connect("notify::selected", () => {
            Settings.set_enum(key, row.selected);
        });
    }

    private bindMicrophone(): void {
        const chosen = Settings.get_string("microphone");
        const microphones: Microphone[] = [
            { id: "", name: _("Chosen by the System") },
            ...listMicrophones(),
        ];
        // It stays chosen while it is not connected
        if (!microphones.some(({ id }) => id === chosen))
            microphones.push({ id: chosen, name: _("Not Connected") });

        this._microphone.model = Gtk.StringList.new(
            microphones.map(({ name }) => name),
        );
        this._microphone.selected = microphones.findIndex(
            ({ id }) => id === chosen,
        );
        this._microphone.connect("notify::selected", () => {
            const microphone = microphones[this._microphone.selected];
            if (microphone) Settings.set_string("microphone", microphone.id);
        });
    }
}
