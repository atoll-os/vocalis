/* exported RecordingsListWidget */
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { PlayerView } from "./playerView.js";
import { Recording } from "./recording.js";
import { Row } from "./row.js";

export class RecordingsListWidget extends Adw.Bin {
    public list: Gtk.ListBox;
    public player: PlayerView;
    private activeRow?: Row | null;
    private isCompact = false;

    static {
        GObject.registerClass(
            {
                Signals: {
                    "row-deleted": { param_types: [GObject.TYPE_OBJECT] },
                    message: { param_types: [GObject.TYPE_STRING] },
                    // Another row is open, or none
                    opened: {},
                },
            },
            this,
        );
    }

    constructor(model: Gio.ListModel) {
        super();
        this.list = Gtk.ListBox.new();
        this.list.valign = Gtk.Align.START;
        this.list.margin_start = 8;
        this.list.margin_end = 8;
        this.list.margin_top = 12;
        this.list.margin_bottom = 12;
        this.list.activate_on_single_click = true;
        this.list.add_css_class("boxed-list");
        this.set_child(this.list);

        this.player = new PlayerView();
        this.player.connect("failed", () =>
            this.emit("message", _("The recording cannot be played")),
        );

        this.list.bind_model(model, (item: GObject.Object) => {
            const row = new Row(item as Recording);
            row.setCompact(this.isCompact);
            row.connect("message", (_row: Row, message: string) =>
                this.emit("message", message),
            );
            row.connect("deleted", () => {
                if (row === this.activeRow) this.open(null);
                this.emit("row-deleted", row.recording);
            });
            return row;
        });
        // A file can go while its row is open
        model.connect("items-changed", () => {
            if (this.activeRow && !this.activeRow.get_parent()) this.open(null);
        });

        this.list.connect("row-activated", (_list: Gtk.ListBox, row: Row) =>
            this.open(row.expanded ? null : row),
        );
    }

    public setCompact(compact: boolean): void {
        this.isCompact = compact;
        this.player.isCompact = compact;
        for (
            let row = this.list.get_first_child();
            row;
            row = row.get_next_sibling()
        )
            if (row instanceof Row) row.setCompact(compact);
    }

    /** What can be done with the open row, by the prefix of the actions. */
    public get actionGroups(): Record<string, Gio.ActionGroup | null> {
        return {
            recording: this.activeRow?.actions ?? null,
            player: this.activeRow ? this.player.actions : null,
        };
    }

    /** Opens the row at the index, for a recording that was just made. */
    public openAt(index: number): void {
        const row = this.list.get_row_at_index(index);
        if (row instanceof Row && !row.expanded) this.open(row);
    }

    /** Opens a row, and closes the one that was open. */
    public open(row: Row | null): void {
        if (this.activeRow) this.activeRow.setPlayer(null);
        this.player.open(row?.recording ?? null);
        this.player.menuActions = row?.actions;
        row?.setPlayer(this.player);
        this.activeRow = row;
        // Space plays it, and does not close the row
        if (row) this.player.focusPlay();
        this.emit("opened");
    }
}
