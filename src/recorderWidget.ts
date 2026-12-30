/* exported RecorderState RecorderWidget */
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { Recorder, RecorderState } from "./recorder.js";
import { formatTime } from "./utils.js";
import { WaveForm, WaveType } from "./waveform.js";

export class RecorderWidget extends Gtk.Box {
    private _banner!: Adw.Banner;
    private _waveformBin!: Adw.Bin;
    private _recorderTimeBin!: Adw.Bin;
    private _recorderTime!: Gtk.Label;
    private _toggleButton!: Gtk.Button;

    private recorder: Recorder;
    private waveform: WaveForm;
    private isPausedByCall = false;
    public actionsGroup: Gio.SimpleActionGroup;

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/recorder.ui",
                InternalChildren: [
                    "banner",
                    "waveformBin",
                    "recorderTimeBin",
                    "recorderTime",
                    "toggleButton",
                ],
                Signals: { start: {}, stop: {}, cancel: {} },
            },
            this,
        );
    }

    constructor(recorder: Recorder) {
        super();
        this.recorder = recorder;

        this.waveform = new WaveForm({}, WaveType.Recorder);
        this._waveformBin.child = this.waveform;
        this._recorderTime.set_direction(Gtk.TextDirection.LTR);

        this.recorder.bind_property(
            "current-peak",
            this.waveform,
            "peak",
            GObject.BindingFlags.DEFAULT,
        );
        this.recorder.connect("notify::duration", () => {
            this._recorderTime.label = formatTime(this.recorder.duration, true);
        });
        this.recorder.connect("silent-changed", () => this.syncBanner());
        this.recorder.connect("state-changed", () => this.sync());

        this.actionsGroup = new Gio.SimpleActionGroup();
        for (const [name, callback] of Object.entries({
            start: () => this.emit("start"),
            stop: () => this.emit("stop"),
            pause: () => this.recorder.pause(),
            resume: () => this.recorder.resume(),
            cancel: () => this.askToCancel(),
        })) {
            const action = new Gio.SimpleAction({ name });
            action.connect("activate", callback);
            this.actionsGroup.add_action(action);
        }
        this.sync();
    }

    /** Says why the recording stands still. */
    public showPausedByCall(): void {
        this.isPausedByCall = true;
        this.syncBanner();
    }

    private syncBanner(): void {
        if (this.isPausedByCall)
            this._banner.title = _("Paused because of a phone call");
        else if (this.recorder.silent)
            this._banner.title = _(
                "No sound arrives. Is the microphone turned off in Settings?",
            );
        this._banner.revealed = this.isPausedByCall || this.recorder.silent;
    }

    private askToCancel(): void {
        const wasRecording = this.recorder.state === RecorderState.Recording;
        this.recorder.pause();
        const dialog = new Adw.AlertDialog({
            heading: _("Delete Recording?"),
            body: _("This recording will not be saved."),
        });

        dialog.add_response("close", _("_Keep"));
        dialog.add_response("delete", _("_Delete"));
        dialog.set_response_appearance(
            "delete",
            Adw.ResponseAppearance.DESTRUCTIVE,
        );
        dialog.set_default_response("close");

        dialog.connect("response", (_dialog, response: string) => {
            if (response === "delete") this.emit("cancel");
            // One that stood still before goes on standing still
            else if (wasRecording && !this.isPausedByCall)
                this.recorder.resume();
        });
        dialog.present(this.root as Gtk.Window);
    }

    private sync(): void {
        const { state } = this.recorder;
        const isRecording = state === RecorderState.Recording;
        const isPaused = state === RecorderState.Paused;
        for (const [name, enabled] of Object.entries({
            start: state === RecorderState.Stopped,
            stop: isRecording || isPaused,
            cancel: isRecording || isPaused,
            pause: isRecording,
            resume: isPaused,
        }))
            (this.actionsGroup.lookup(name) as Gio.SimpleAction).enabled =
                enabled;

        this._toggleButton.action_name = isPaused
            ? "recorder.resume"
            : "recorder.pause";
        this._toggleButton.icon_name = isPaused
            ? "media-record-symbolic"
            : "media-playback-pause-symbolic";
        this._toggleButton.tooltip_text = isPaused
            ? _("Resume Recording")
            : _("Pause Recording");

        if (isPaused) this._recorderTimeBin.add_css_class("paused");
        else {
            this._recorderTimeBin.remove_css_class("paused");
            this.isPausedByCall = false;
        }
        if (state === RecorderState.Stopped) this.waveform.clear();
        this.syncBanner();
    }
}
