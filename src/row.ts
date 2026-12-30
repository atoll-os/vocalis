/* exported Row */
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { addRowGestures, RowGestures } from "./priel.js";
import { Recording } from "./recording.js";
import { RenameDialog } from "./renameDialog.js";
import { openWith, sendByEmail } from "./share.js";
import { displayDateTime, formatTime } from "./utils.js";

export class Row extends Gtk.ListBoxRow {
    private _content!: Gtk.Box;
    private _name!: Gtk.Label;
    private _date!: Gtk.Label;
    private _duration!: Gtk.Label;
    private _revealer!: Gtk.Revealer;
    private _playerBin!: Adw.Bin;
    private _menu!: Gio.MenuModel;

    public recording: Recording;
    private _expanded = false;
    private isCompact = false;
    private gestures: RowGestures;
    public readonly actions = new Gio.SimpleActionGroup();

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/row.ui",
                InternalChildren: [
                    "content",
                    "name",
                    "date",
                    "duration",
                    "revealer",
                    "playerBin",
                    "menu",
                ],
                Signals: {
                    deleted: {},
                    // A sentence for the person
                    message: { param_types: [GObject.TYPE_STRING] },
                },
            },
            this,
        );
    }

    constructor(recording: Recording) {
        super();

        this.recording = recording;
        this._date.label = displayDateTime(recording.timeModified);
        recording.bind_property(
            "name",
            this._name,
            "label",
            GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.DEFAULT,
        );

        // Force LTR, we don't want reverse hh:mm::ss
        this._duration.set_direction(Gtk.TextDirection.LTR);
        const showDuration = () => {
            const { duration } = recording;
            this._duration.label = duration > 0 ? formatTime(duration) : "";
        };
        recording.connect("notify::duration", showDuration);
        showDuration();

        const callbacks: Record<string, () => void> = {
            rename: () =>
                new RenameDialog(recording, !this.isCompact).present(this),
            email: () =>
                void this.pass(sendByEmail, _("Could not open an email app")),
            "open-with": () =>
                void this.pass(openWith, _("Could not open another app")),
            export: () => void this.export(),
            delete: () => this.emit("deleted"),
        };
        for (const [name, callback] of Object.entries(callbacks)) {
            const action = new Gio.SimpleAction({ name });
            action.connect("activate", callback);
            this.actions.add_action(action);
        }
        this.insert_action_group("recording", this.actions);

        // The controls are of no use below the edge
        this._revealer.connect("notify::child-revealed", () => {
            if (!this._revealer.child_revealed) return;
            const viewport = this.get_ancestor(Gtk.Viewport.$gtype);
            if (viewport instanceof Gtk.Viewport)
                viewport.scroll_to(this, null);
        });

        this.child = null as unknown as Gtk.Widget;
        this.gestures = addRowGestures(
            this._content,
            "recording.delete",
            this._menu,
            this.actions,
        );
        this.child = this.gestures.widget;
        this.syncExpanded();
    }

    public setCompact(compact: boolean): void {
        this.isCompact = compact;
        this.gestures.setSheet(compact, this.recording.name ?? "");
    }

    /** Opens the row with the player in it, or closes it. */
    public setPlayer(player: Gtk.Widget | null): void {
        this._expanded = player !== null;
        this._playerBin.child = player as Gtk.Widget;
        this._revealer.reveal_child = this._expanded;
        this.syncExpanded();
    }

    public get expanded(): boolean {
        return this._expanded;
    }

    private syncExpanded(): void {
        // In an open row a finger that goes sideways moves the waveform
        this.gestures.setSwipe(!this._expanded);
        this.update_state(
            [Gtk.AccessibleState.EXPANDED],
            [this._expanded ? 1 : 0] as unknown as GObject.Value[],
        );
    }

    private async pass(
        to: (recording: Recording, window: Gtk.Window) => Promise<void>,
        failure: string,
    ): Promise<void> {
        try {
            await to(this.recording, this.root as Gtk.Window);
        } catch (error) {
            this.fail(error, failure);
        }
    }

    private async export(): Promise<void> {
        const dialog = new Gtk.FileDialog({
            title: _("Export Recording"),
            accept_label: _("_Export"),
            initial_name: this.recording.exportName,
        });
        try {
            const file = await new Promise<Gio.File | null>(
                (resolve, reject) => {
                    dialog.save(
                        this.root as Gtk.Window,
                        null,
                        (_dialog: unknown, result: Gio.AsyncResult) => {
                            try {
                                resolve(dialog.save_finish(result));
                            } catch (error) {
                                reject(error as Error);
                            }
                        },
                    );
                },
            );
            if (!file) return;
            await this.recording.save(file);
            this.emit("message", _("Recording exported"));
        } catch (error) {
            if (!isDismissed(error))
                this.fail(error, _("The recording could not be exported"));
        }
    }

    private fail(error: unknown, message: string): void {
        console.error(String(error));
        this.emit("message", message);
    }
}

function isDismissed(error: unknown): boolean {
    return (
        error instanceof GLib.Error &&
        (error.matches(Gtk.DialogError.quark(), Gtk.DialogError.DISMISSED) ||
            error.matches(Gtk.DialogError.quark(), Gtk.DialogError.CANCELLED))
    );
}
