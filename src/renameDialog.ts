// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gettext from "gettext";

import Adw from "gi://Adw";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { Recording } from "./recording.js";

/** Asks for another name. The file has it once it is saved. */
export class RenameDialog extends Adw.Dialog {
    private _entry!: Adw.EntryRow;
    private _saveButton!: Gtk.Button;
    private _error!: Gtk.Label;

    private recording: Recording;

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/rename-dialog.ui",
                InternalChildren: ["entry", "saveButton", "error"],
            },
            this,
        );
    }

    /** @param types whether the person can type at once. A phone's keyboard
     * would cover the sheet before it was read. */
    constructor(recording: Recording, types: boolean) {
        super();
        this.recording = recording;
        this._entry.text = recording.name ?? "";
        this._entry.connect("changed", () => this.check());
        this._entry.connect("entry-activated", () => this.save());
        this._saveButton.connect("clicked", () => this.save());
        // GTK has the word in the languages this app is not translated to
        this._saveButton.label = Gettext.dgettext("gtk40", "_Save");
        if (types) this.focus_widget = this._entry;
        this.check();
    }

    private get newName(): string {
        return this._entry.text.trim();
    }

    private check(): void {
        const name = this.newName;
        let error = "";
        // A file with a dot in front is hidden, one with a slash is none
        if (name.includes("/") || name.startsWith("."))
            error = _("A name cannot contain “/” or begin with “.”");
        else if (
            name !== this.recording.name &&
            name !== "" &&
            this.recording.file
                .get_parent()
                ?.get_child_for_display_name(name)
                .query_exists(null)
        )
            error = _("There is a recording with this name already");

        this.showError(error);
        this._saveButton.sensitive = name !== "" && error === "";
    }

    private showError(error: string): void {
        this._error.label = error;
        this._error.visible = error !== "";
        if (error) this._entry.add_css_class("error");
        else this._entry.remove_css_class("error");
    }

    private save(): void {
        if (!this._saveButton.sensitive) return;
        try {
            this.recording.name = this.newName;
            this.close();
        } catch (error) {
            console.warn(String(error));
            this.showError(_("The recording cannot have this name"));
        }
    }
}
