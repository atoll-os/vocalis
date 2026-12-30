/* exported Window */
/*
 * Copyright 2013 Meg Ford
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public
 * License along with this library; if not, see <http://www.gnu.org/licenses/>.
 *
 * Author: Meg Ford <megford@gnome.org>
 *
 */

import Gettext from "gettext";
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { Awake } from "./awake.js";
import { CallWatch } from "./calls.js";
import { useMenuSheet } from "./priel.js";
import { Recorder, RecorderState, Trouble } from "./recorder.js";
import { RecorderWidget } from "./recorderWidget.js";
import { Recording } from "./recording.js";
import { RecordingList } from "./recordingList.js";
import { RecordingsListWidget } from "./recordingListWidget.js";

const { ngettext } = Gettext;

const NOTIFICATION = "recording";
// The button of a toast that goes away still works
const TOAST_GOES = 500; // ms
// Text this large leaves a phone room for one word beside "Undo"
const LARGE_TEXT = 1.3;

export class Window extends Adw.ApplicationWindow {
    private _mainStack!: Gtk.Stack;
    private _emptyPage!: Adw.StatusPage;
    private _column!: Adw.Clamp;
    private _scrolledWindow!: Gtk.ScrolledWindow;
    private _toastOverlay!: Adw.ToastOverlay;
    private _toolbarView!: Adw.ToolbarView;
    private _menuButton!: Gtk.MenuButton;
    private _compactMenu!: Gio.MenuModel;
    private _narrowBreakpoint!: Adw.Breakpoint;

    private recorder: Recorder;
    private recorderWidget: RecorderWidget;
    private recordingList: RecordingList;
    private recordingListWidget: RecordingsListWidget;
    private calls: CallWatch;

    private deleted: Recording[] = [];
    private undoToast?: Adw.Toast | null;
    private message?: Adw.Toast;
    private awake = new Awake();
    private isClosing = false;

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/window.ui",
                InternalChildren: [
                    "mainStack",
                    "emptyPage",
                    "column",
                    "scrolledWindow",
                    "toastOverlay",
                    "toolbarView",
                    "menuButton",
                    "compactMenu",
                    "narrowBreakpoint",
                ],
            },
            this,
        );
    }

    constructor(params: Partial<Adw.ApplicationWindow.ConstructorProps>) {
        super(params);

        this.iconName = pkg.name;
        this._emptyPage.icon_name = `${pkg.name}-symbolic`;

        this.recorder = new Recorder();
        this.recorderWidget = new RecorderWidget(this.recorder);
        this._mainStack.add_named(this.recorderWidget, "recorder");
        this.insert_action_group("recorder", this.recorderWidget.actionsGroup);

        this.recordingList = new RecordingList();
        this.recordingListWidget = new RecordingsListWidget(this.recordingList);
        this._column.set_child(this.recordingListWidget);
        this.recordingList.connect("items-changed", () => this.syncPage());

        this.recordingListWidget.connect(
            "row-deleted",
            (_list: unknown, recording: Recording) => this.remove(recording),
        );
        this.recordingListWidget.connect(
            "message",
            (_list: unknown, message: string) => this.say(message),
        );
        // Keys look for their action at the window
        this.recordingListWidget.connect("opened", () => {
            const { actionGroups } = this.recordingListWidget;
            for (const [prefix, group] of Object.entries(actionGroups))
                this.insert_action_group(prefix, group);
        });
        this.recordingListWidget.player.connect("playing-changed", () =>
            this.syncAwake(),
        );

        this.recorderWidget.connect("start", () => this.start());
        this.recorderWidget.connect("stop", () => void this.stop());
        this.recorderWidget.connect("cancel", () => void this.discard());
        this.recorder.connect("trouble", (_recorder, trouble: Trouble) => {
            void this.stop();
            this.explain(trouble, true);
        });
        this.recorder.connect("state-changed", () => {
            this.syncPage();
            this.syncAwake();
            this.syncNotification();
        });
        this.connect("notify::is-active", () => this.syncNotification());

        // The microphone belongs to the call, and so does the room it is in.
        // Whether the recording goes on after it is for the person to say.
        this.calls = new CallWatch();
        this.calls.connect("changed", () => {
            if (!this.calls.active) return;
            this.recordingListWidget.player.pause();
            if (this.recorder.state !== RecorderState.Recording) return;
            this.recorder.pause();
            this.recorderWidget.showPausedByCall();
        });

        const undoAction = new Gio.SimpleAction({ name: "undo" });
        undoAction.connect("activate", () => this.undo());
        this.add_action(undoAction);

        const openMenuAction = new Gio.SimpleAction({
            name: "open-primary-menu",
        });
        openMenuAction.connect("activate", () => this._menuButton.popup());
        this.add_action(openMenuAction);
        useMenuSheet(
            this._menuButton,
            () => _("Main Menu"),
            () => this.isNarrow,
            this._compactMenu,
        );

        // libadwaita looks for the name of a dialog's close button in the
        // translations of the app
        _("Close");

        this.connect("notify::current-breakpoint", () => this.syncNarrow());
        this.syncNarrow();
        this.syncPage();
    }

    private get isNarrow(): boolean {
        return this.current_breakpoint === this._narrowBreakpoint;
    }

    private syncNarrow(): void {
        this.recordingListWidget.setCompact(this.isNarrow);
        this.syncPage();
    }

    private syncPage(): void {
        const isRecording = this.recorder.state !== RecorderState.Stopped;
        const isEmpty = this.recordingList.get_n_items() === 0;

        this._mainStack.visible_child_name = isRecording
            ? "recorder"
            : isEmpty
              ? "empty"
              : "recordings";
        this._toolbarView.reveal_top_bars = !isRecording;
        this._toolbarView.reveal_bottom_bars = !isRecording && this.isNarrow;
        this._emptyPage.description = this.isNarrow
            ? _("Tap the red button to make a recording")
            : _("Use the <b>Record</b> button to make sound recordings");
    }

    // Recording

    private start(): void {
        if (this.recorder.state !== RecorderState.Stopped) return;
        this.recordingListWidget.open(null);
        const trouble = this.recorder.start();
        if (trouble !== undefined) this.explain(trouble, false);
    }

    /** Ends the recording and shows it in the list. */
    public async stop(): Promise<void> {
        const recording = await this.recorder.stop();
        if (!recording || this.recordingList.has(recording.file)) return;
        this.recordingList.insert(0, recording);
        this.recordingListWidget.openAt(0);
        this._scrolledWindow.vadjustment.value = 0;
    }

    private async discard(): Promise<void> {
        const recording = await this.recorder.stop();
        try {
            await recording?.delete();
        } catch (error) {
            console.error(`Cannot delete: ${String(error)}`);
        }
    }

    public toggle(): void {
        if (this.recorder.state === RecorderState.Paused)
            this.recorder.resume();
        else this.recorder.pause();
    }

    private explain(trouble: Trouble, isKept: boolean): void {
        if (trouble === Trouble.NoSpace)
            this.say(
                isKept
                    ? _("Storage is full, the recording ended")
                    : _("There is too little storage to record"),
            );
        else
            this.say(
                isKept
                    ? _("The recording ended because of an error")
                    : _("The microphone cannot be used"),
            );
    }

    private say(message: string): void {
        const toast = Adw.Toast.new(message);
        // The title is one line, which cuts a sentence in large text. The
        // toast asks for the height without a width, so the lines get theirs.
        toast.custom_title = new Gtk.Label({
            label: message,
            wrap: true,
            max_width_chars: this.hasRoom ? 40 : 18,
            xalign: 0,
            css_classes: ["heading"],
        });
        // The latest is the one that matters
        const old = this.message;
        this.message = toast;
        this._toastOverlay.add_toast(toast);
        old?.dismiss();
    }

    // The phone does not sleep while it records or plays. A pause may last
    // until the battery is empty, so it does not count.
    private syncAwake(): void {
        const isRecording = this.recorder.state === RecorderState.Recording;
        const isBusy =
            isRecording || this.recordingListWidget.player.isPlaying;
        if (isBusy === this.awake.isHeld) return;
        if (isBusy)
            this.awake.hold(this, isRecording ? _("Recording") : _("Playing"));
        else this.awake.release(this.application);
    }

    // Nobody shall record without knowing: while the window is not in front,
    // a notification says so
    private syncNotification(): void {
        const app = this.application;
        if (!app) return;
        const { state } = this.recorder;
        if (state === RecorderState.Stopped || this.is_active) {
            app.withdraw_notification(NOTIFICATION);
            return;
        }

        const isPaused = state === RecorderState.Paused;
        const notification = Gio.Notification.new(
            isPaused ? _("Recording Paused") : _("Recording"),
        );
        notification.set_body(
            isPaused
                ? _("What was recorded so far is saved")
                : _("The microphone is on"),
        );
        notification.add_button(
            isPaused ? _("Resume") : _("Pause"),
            "app.recording-toggle",
        );
        notification.add_button(_("Stop"), "app.recording-stop");
        app.send_notification(NOTIFICATION, notification);
    }

    // Deleting: at once from the list, from the disk when the toast is gone

    private remove(recording: Recording): void {
        const index = this.recordingList.indexOf(recording.file);
        if (index >= 0) this.recordingList.remove(index);
        this.deleted.push(recording);

        const old = this.undoToast;
        const toast = Adw.Toast.new(this.describeDeleted());
        toast.use_markup = false;
        toast.priority = Adw.ToastPriority.HIGH;
        toast.button_label = _("Undo");
        toast.action_name = "win.undo";
        toast.connect("dismissed", () => {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, TOAST_GOES, () => {
                // A later one has taken over what this one was for
                if (this.undoToast === toast) void this.deleteForGood();
                return GLib.SOURCE_REMOVE;
            });
        });
        this.undoToast = toast;
        this._toastOverlay.add_toast(toast);
        old?.dismiss();
    }

    private get hasRoom(): boolean {
        const { gtk_xft_dpi } = this.get_settings();
        return !this.isNarrow || gtk_xft_dpi / 1024 / 96 < LARGE_TEXT;
    }

    private describeDeleted(): string {
        if (!this.hasRoom) return _("Deleted");
        const [first, ...more] = this.deleted;
        // A phone would cut the name and what happened to it
        if (more.length === 0 && !this.isNarrow)
            return _('"%s" deleted').format(first.name ?? "");
        return ngettext(
            "%d recording deleted",
            "%d recordings deleted",
            this.deleted.length,
        ).format(this.deleted.length);
    }

    private undo(): void {
        const recordings = this.deleted;
        this.deleted = [];
        this.undoToast = null;
        for (const recording of recordings) this.recordingList.add(recording);
    }

    private async deleteForGood(): Promise<void> {
        const recordings = this.deleted;
        this.deleted = [];
        this.undoToast = null;
        for (const recording of recordings) {
            try {
                await recording.delete();
            } catch (error) {
                console.error(`Cannot delete: ${String(error)}`);
                this.recordingList.add(recording);
                this.say(_("The recording could not be deleted"));
            }
        }
    }

    // A recording that runs is ended and kept, and what waits for "Undo" goes
    public vfunc_close_request(): boolean {
        if (this.isClosing) return false;
        this.isClosing = true;

        this.recordingListWidget.open(null);
        this.set_visible(false);
        this._toastOverlay.dismiss_all();
        this.application?.hold();
        Promise.all([this.recorder.stop(), this.deleteForGood()])
            .catch((error) => console.error(String(error)))
            .finally(() => {
                this.recordingList.cancellable.cancel();
                const { application } = this;
                application?.withdraw_notification(NOTIFICATION);
                this.destroy();
                application?.release();
            });
        return true;
    }
}
