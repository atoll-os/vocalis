// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gst from "gi://Gst";
import GstPlayer from "gi://GstPlayer";
import Gtk from "gi://Gtk?version=4.0";

import { useMenuSheet } from "./priel.js";
import { Recording } from "./recording.js";
import { formatTime } from "./utils.js";
import { WaveForm, WaveType } from "./waveform.js";

const SKIP = 10 * Gst.SECOND;

/**
 * Plays one recording. There is one of it, in the row that is open, so that a
 * list of many recordings is a list of short rows.
 */
export class PlayerView extends Gtk.Box {
    private _waveformStack!: Gtk.Stack;
    private _controls!: Gtk.CenterBox;
    private _position!: Gtk.Label;
    private _rest!: Gtk.Label;
    private _playButton!: Gtk.Button;
    private _shareButton!: Gtk.MenuButton;
    private _moreButton!: Gtk.MenuButton;

    private player: GstPlayer.Player;
    private waveform: WaveForm;
    private recording?: Recording | null;
    private recordingIds: number[] = [];
    private _isPlaying = false;
    // It played when a finger took the waveform
    private playsOn = false;
    private isEnded = false;
    public readonly actions = new Gio.SimpleActionGroup();

    /** Whether menus are sheets */
    public isCompact = false;
    /** What the menu does with the recording */
    public menuActions?: Gio.ActionGroup;

    static {
        GObject.registerClass(
            {
                Template: "resource:///app/drey/Vocalis/ui/player.ui",
                InternalChildren: [
                    "waveformStack",
                    "controls",
                    "position",
                    "rest",
                    "playButton",
                    "shareButton",
                    "moreButton",
                ],
                Signals: { "playing-changed": {}, failed: {} },
            },
            this,
        );
    }

    constructor() {
        super();

        this.waveform = new WaveForm({ height_request: 72 }, WaveType.Player);
        this.waveform.update_property(
            [Gtk.AccessibleProperty.LABEL],
            [_("Position")] as unknown as GObject.Value[],
        );
        this._waveformStack.add_named(this.waveform, "wave");

        // Time runs from left to right in every language
        this._controls.set_direction(Gtk.TextDirection.LTR);

        const dispatcher =
            GstPlayer.PlayerGMainContextSignalDispatcher.new(null);
        this.player = GstPlayer.Player.new(null, dispatcher);
        this.player.connect("end-of-stream", () => {
            this.isEnded = true;
            this.player.stop();
            this.setPlaying(false);
            this.showPosition(0);
        });
        this.player.connect("error", (_player, error: GLib.Error) => {
            console.error(`Cannot play: ${error.message}`);
            this.pause();
            this.emit("failed");
        });
        this.player.connect(
            "position-updated",
            (_player: GstPlayer.Player, position: number) => {
                if (!this.isEnded) this.showPosition(position);
            },
        );

        this.waveform.connect("gesture-pressed", () => {
            this.playsOn = this._isPlaying;
            this.pause();
        });
        this.waveform.connect(
            "position-moved",
            (_wave: WaveForm, position: number) =>
                this.showTimes(position * this.length),
        );
        this.waveform.connect(
            "position-changed",
            (_wave: WaveForm, position: number) => {
                this.seek(position * this.length);
                if (this.playsOn) this.play();
                this.playsOn = false;
            },
        );

        for (const [name, callback] of Object.entries({
            toggle: () => (this._isPlaying ? this.pause() : this.play()),
            "seek-backward": () => this.seek(this.shown - SKIP),
            "seek-forward": () => this.seek(this.shown + SKIP),
        })) {
            const action = new Gio.SimpleAction({ name });
            action.connect("activate", callback);
            this.actions.add_action(action);
        }
        this.insert_action_group("player", this.actions);

        for (const [button, title] of [
            [this._shareButton, () => _("Share")],
            [this._moreButton, () => this.recording?.name ?? ""],
        ] as [Gtk.MenuButton, () => string][])
            useMenuSheet(
                button,
                title,
                () => this.isCompact,
                undefined,
                () => this.menuActions,
            );
    }

    private shown = 0;

    private get length(): number {
        return this.recording?.duration ?? 0;
    }

    public get isPlaying(): boolean {
        return this._isPlaying;
    }

    public focusPlay(): void {
        this._playButton.grab_focus();
    }

    /** Shows another recording, or none, and is silent. */
    public open(recording: Recording | null): void {
        if (recording === this.recording) return;

        this.player.stop();
        this.setPlaying(false);
        for (const id of this.recordingIds) this.recording?.disconnect(id);
        this.recordingIds = [];
        this.recording?.release();
        this.recording = recording;
        this.waveform.clear();
        this.isEnded = false;
        if (!recording) return;

        this.recordingIds = [
            recording.connect("peaks-updated", () => this.showPeaks()),
            recording.connect("peaks-loading", () => {
                this._waveformStack.visible_child_name = "loading";
            }),
            recording.connect("notify::duration", () =>
                this.showPosition(this.shown),
            ),
            // The name is the file's
            recording.connect("notify::name", () => {
                this.pause();
                this.player.set_uri(recording.uri);
                this.showPosition(0);
            }),
        ];
        this.player.set_uri(recording.uri);
        this.showPosition(0);
        if (recording.peaks.length > 0) this.showPeaks();
        else void recording.loadPeaks();
    }

    private showPeaks(): void {
        this.waveform.peaks = this.recording?.peaks ?? [];
        this._waveformStack.visible_child_name = "wave";
        this.showPosition(this.shown);
    }

    private showPosition(position: number): void {
        const length = this.length;
        this.shown = length ? Math.min(position, length) : position;
        this.showTimes(this.shown);
        this.waveform.position = length ? this.shown / length : 0;
    }

    private showTimes(position: number): void {
        const rest = Math.max(0, this.length - position);
        this._position.label = formatTime(position);
        this._rest.label = `−${formatTime(rest)}`;
    }

    public play(): void {
        if (!this.recording) return;
        const from = this.shown;
        const again = this.isEnded;
        this.isEnded = false;
        this.player.play();
        // It was stopped, which forgets the place
        if (again && from > 0) this.player.seek(from);
        this.setPlaying(true);
    }

    public pause(): void {
        if (!this._isPlaying) return;
        this.player.pause();
        this.setPlaying(false);
    }

    private seek(position: number): void {
        const to = Math.max(0, Math.min(position, this.length));
        // Paused, the player says nothing about it
        this.showPosition(to);
        if (this.isEnded) {
            this.player.pause();
            this.isEnded = false;
        } else if (!this._isPlaying) this.player.pause();
        this.player.seek(to);
    }

    private setPlaying(playing: boolean): void {
        if (playing === this._isPlaying) return;
        this._isPlaying = playing;
        this._playButton.icon_name = playing
            ? "media-playback-pause-symbolic"
            : "media-playback-start-symbolic";
        this._playButton.tooltip_text = playing ? _("Pause") : _("Play");
        this.emit("playing-changed");
    }
}
