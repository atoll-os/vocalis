/* exported EncodingProfiles Recorder */
/*
 * Copyright 2013 Meg Ford
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public
 * License along with this library; if not, see <http://www.gnu.org/licenses/>.
 *
 *  Author: Meg Ford <megford@gnome.org>
 *
 */

import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gio from "gi://Gio";
import Gst from "gi://Gst";
import GstPbutils from "gi://GstPbutils";

import { RecordingsDir, Settings } from "./application.js";
import { listMicrophones } from "./microphones.js";
import { Recording } from "./recording.js";

// All supported encoding profiles.
export const EncodingProfiles = [
    {
        name: "VORBIS",
        containerCaps: "application/ogg;audio/ogg;video/ogg",
        audioCaps: "audio/x-vorbis",
        contentType: "audio/x-vorbis+ogg",
        extension: "ogg",
    },

    {
        name: "OPUS",
        containerCaps: "application/ogg",
        audioCaps: "audio/x-opus",
        contentType: "audio/x-opus+ogg",
        extension: "opus",
    },

    {
        name: "FLAC",
        containerCaps: "audio/x-flac",
        audioCaps: "audio/x-flac",
        contentType: "audio/flac",
        extension: "flac",
    },

    {
        name: "MP3",
        containerCaps: "application/x-id3",
        audioCaps: "audio/mpeg,mpegversion=(int)1,layer=(int)3",
        contentType: "audio/mpeg",
        extension: "mp3",
    },

    // Only for recordings of old versions; the preferences do not offer it. Its
    // index is written at the end: without mp4mux's fragment-duration nothing
    // of it plays after a crash
    {
        name: "M4A",
        containerCaps: "video/quicktime,variant=(string)iso",
        audioCaps: "audio/mpeg,mpegversion=(int)4",
        contentType: "video/mp4",
        extension: "m4a",
    },
];

const AudioChannels = [
    { name: "stereo", channels: 2 },
    { name: "mono", channels: 1 },
];

// Below the first a recording does not start, below the second it ends while
// there is still room to close the file
const FREE_TO_START = 50 * 1024 * 1024;
const FREE_TO_GO_ON = 20 * 1024 * 1024;
const CHECK_SPACE = 5; // s
// A microphone that is switched off gives no data at all
const WAIT_FOR_SOUND = 3; // s
const WAIT_FOR_END = 3000; // ms

/** Why a recording ended or did not start, if the person did not ask for it */
export enum Trouble {
    NoSpace,
    Failed,
}

export enum RecorderState {
    Stopped,
    Recording,
    Paused,
}

/** Records one sound after the other into files of their own. */
export class Recorder extends GObject.Object {
    private peaks: number[] = [];
    private _duration = 0;
    private _current_peak = 0;
    private _state = RecorderState.Stopped;
    private _silent = false;

    private pipeline?: Gst.Pipeline | null;
    private bus?: Gst.Bus | null;
    private file?: Gio.File;
    private timeouts: number[] = [];
    private ended?: () => void;
    private stopping?: Promise<Recording | undefined> | null;

    static {
        GObject.registerClass(
            {
                Properties: {
                    duration: GObject.ParamSpec.double(
                        "duration",
                        "Recording Duration",
                        "Recording duration in nanoseconds",
                        GObject.ParamFlags.READABLE,
                        0,
                        Number.MAX_SAFE_INTEGER,
                        0,
                    ),
                    "current-peak": GObject.ParamSpec.float(
                        "current-peak",
                        "Waveform current peak",
                        "Waveform current peak in float [0, 1]",
                        GObject.ParamFlags.READABLE,
                        0.0,
                        1.0,
                        0.0,
                    ),
                },
                Signals: {
                    "state-changed": {},
                    // No data comes from the microphone, or it does again
                    "silent-changed": {},
                    // It cannot go on: whoever listens calls stop()
                    trouble: { param_types: [GObject.TYPE_INT] },
                },
            },
            this,
        );
    }

    /** Returns why it cannot start. */
    public start(): Trouble | undefined {
        if (this.pipeline) return undefined;
        const free = this.freeSpace();
        if (free !== undefined && free < FREE_TO_START) return Trouble.NoSpace;

        let index = 1;
        do {
            /* Translators: ""Recording %d"" is the default name assigned to a file created
            by the application (for example, "Recording 1"). */
            this.file = RecordingsDir.get_child_for_display_name(
                _("Recording %d").format(index++),
            );
        } while (this.file.query_exists(null));

        this.peaks = [];
        this.setDuration(0);
        this.setSilent(false);

        try {
            this.pipeline = this.createPipeline(this.file);
        } catch (error) {
            console.error(`Cannot record: ${String(error)}`);
            return Trouble.Failed;
        }

        this.bus = this.pipeline.get_bus();
        this.bus.add_signal_watch();
        this.bus.connect("message", (_bus: Gst.Bus, message: Gst.Message) =>
            this.onMessageReceived(message),
        );

        if (
            this.pipeline.set_state(Gst.State.PLAYING) ===
            Gst.StateChangeReturn.FAILURE
        ) {
            this.release();
            this.file.delete_async(GLib.PRIORITY_DEFAULT, null, null);
            return Trouble.Failed;
        }

        let waited = 0;
        this.timeouts = [
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
                const pos = this.pipeline?.query_position(Gst.Format.TIME)[1];
                if (pos && pos > 0) this.setDuration(pos);
                if (this._state === RecorderState.Recording)
                    this.setSilent(
                        this.peaks.length === 0 &&
                            ++waited >= WAIT_FOR_SOUND * 10,
                    );
                return GLib.SOURCE_CONTINUE;
            }),
            GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                CHECK_SPACE,
                () => {
                    const left = this.freeSpace();
                    if (left === undefined || left >= FREE_TO_GO_ON)
                        return GLib.SOURCE_CONTINUE;
                    this.emit("trouble", Trouble.NoSpace);
                    return GLib.SOURCE_CONTINUE;
                },
            ),
        ];
        this.setState(RecorderState.Recording);
        return undefined;
    }

    public pause(): void {
        if (this._state !== RecorderState.Recording || this.stopping) return;
        this.pipeline?.set_state(Gst.State.PAUSED);
        this.setState(RecorderState.Paused);
    }

    public resume(): void {
        if (this._state !== RecorderState.Paused || this.stopping) return;
        this.pipeline?.set_state(Gst.State.PLAYING);
        this.setState(RecorderState.Recording);
    }

    /**
     * Ends the recording and closes its file, which takes a moment: the last
     * sound has to go through the encoder, and some formats write their length
     * into the beginning of the file. Asking twice gives the same recording.
     */
    public stop(): Promise<Recording | undefined> {
        if (this.stopping) return this.stopping;
        const stopping = this.finish().finally(() => {
            this.stopping = null;
        });
        this.stopping = stopping;
        return stopping;
    }

    private async finish(): Promise<Recording | undefined> {
        const { pipeline, file } = this;
        if (!pipeline || !file) return undefined;

        // A paused pipeline does not pass the end on. The valve keeps out what
        // is heard while it runs once more
        if (this._state === RecorderState.Paused) {
            (
                pipeline.get_by_name("valve") as unknown as { drop: boolean }
            ).drop = true;
            pipeline.set_state(Gst.State.PLAYING);
        }

        await new Promise<void>((resolve) => {
            const timeout = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT,
                WAIT_FOR_END,
                () => {
                    this.ended = undefined;
                    console.warn("The recording did not end by itself");
                    resolve();
                    return GLib.SOURCE_REMOVE;
                },
            );
            this.ended = () => {
                this.ended = undefined;
                GLib.source_remove(timeout);
                resolve();
            };
            pipeline.send_event(Gst.Event.new_eos());
        });

        const heard = this.peaks.length > 0;
        const peaks = this.peaks;
        this.release();
        this.setState(RecorderState.Stopped);

        if (!heard) {
            // Nothing came from the microphone
            file.delete_async(GLib.PRIORITY_DEFAULT, null, null);
            return undefined;
        }

        const recording = new Recording(file);
        recording.peaks = peaks;
        return recording;
    }

    private release(): void {
        for (const id of this.timeouts) GLib.source_remove(id);
        this.timeouts = [];
        this.bus?.remove_signal_watch();
        this.bus = null;
        this.pipeline?.set_state(Gst.State.NULL);
        this.pipeline = null;
        this.setSilent(false);
    }

    private createPipeline(file: Gio.File): Gst.Pipeline {
        const pipeline = new Gst.Pipeline({ name: "pipe" });
        const elements = [
            "pulsesrc",
            "valve",
            "audioconvert",
            "level",
            "encodebin",
            "filesink",
        ].map((factory) => {
            const element = Gst.ElementFactory.make(factory, factory);
            if (!element) throw new Error(`There is no ${factory}`);
            pipeline.add(element);
            return element;
        });
        const [source, valve, convert, level, encoder, sink] = elements;

        const microphone = this.getMicrophone();
        if (microphone) source.set_property("device", microphone);
        encoder.set_property("profile", this.getProfile());
        sink.set_property("location", file.get_path());
        // Each piece goes to the file when it is encoded, so that an app or a
        // phone that ends in the middle does not take the recording with it
        Gst.util_set_object_arg(sink, "buffer-mode", "unbuffered");

        // Closed, it lets the end of the recording through
        Gst.util_set_object_arg(valve, "drop-mode", "forward-sticky-events");

        const linked =
            source.link(valve) &&
            valve.link(convert) &&
            convert.link_filtered(level, Gst.Caps.from_string("audio/x-raw")) &&
            level.link(encoder) &&
            encoder.link(sink);
        if (!linked) throw new Error("The parts do not fit together");
        return pipeline;
    }

    // The one chosen in the preferences, unless it is not connected
    private getMicrophone(): string | undefined {
        const id = Settings.get_string("microphone");
        if (!id) return undefined;
        return listMicrophones().some((known) => known.id === id)
            ? id
            : undefined;
    }

    private freeSpace(): number | undefined {
        try {
            return RecordingsDir.query_filesystem_info(
                "filesystem::free",
                null,
            ).get_attribute_uint64("filesystem::free");
        } catch (error) {
            console.warn(`Cannot see the free space: ${String(error)}`);
            return undefined;
        }
    }

    private onMessageReceived(message: Gst.Message): void {
        switch (message.type) {
            case Gst.MessageType.ELEMENT: {
                if (GstPbutils.is_missing_plugin_message(message)) {
                    const description =
                        GstPbutils.missing_plugin_message_get_description(
                            message,
                        );
                    console.error(`Missing: ${description}`);
                    break;
                }

                const s = message.get_structure();
                if (s && s.has_name("level")) {
                    const peakVal = s.get_value(
                        "peak",
                    ) as unknown as GObject.ValueArray;
                    if (peakVal) this.addPeak(peakVal.get_nth(0) as number);
                }
                break;
            }
            case Gst.MessageType.EOS:
                this.ended?.();
                break;
            case Gst.MessageType.WARNING:
                console.warn(String(message.parse_warning()[0]));
                break;
            case Gst.MessageType.ERROR: {
                const error = message.parse_error()[0];
                console.error(String(error));
                // What was written so far stays
                if (this.ended) {
                    this.ended();
                    break;
                }
                this.emit(
                    "trouble",
                    error?.matches(
                        Gst.ResourceError.quark(),
                        Gst.ResourceError.NO_SPACE_LEFT,
                    )
                        ? Trouble.NoSpace
                        : Trouble.Failed,
                );
                break;
            }
        }
    }

    private getChannel(): number {
        const channelIndex = Settings.get_enum("audio-channel");
        return AudioChannels[channelIndex].channels;
    }

    private getProfile(): GstPbutils.EncodingContainerProfile | undefined {
        const profileIndex = Settings.get_enum("audio-profile");
        const profile = EncodingProfiles[profileIndex];

        const audioCaps = Gst.Caps.from_string(profile.audioCaps);
        audioCaps?.set_value("channels", this.getChannel());

        if (audioCaps) {
            const encodingProfile = GstPbutils.EncodingAudioProfile.new(
                audioCaps,
                null,
                null,
                1,
            );
            const containerCaps = Gst.Caps.from_string(profile.containerCaps);
            if (containerCaps) {
                const containerProfile =
                    GstPbutils.EncodingContainerProfile.new(
                        "record",
                        null,
                        containerCaps,
                        null,
                    );
                containerProfile.add_profile(encodingProfile);
                return containerProfile;
            }
        }

        return undefined;
    }

    private addPeak(decibel: number): void {
        const peak = Math.pow(10, Math.min(decibel, 0) / 20);
        // Two digits are finer than what is drawn, and a recording of hours
        // has many
        this._current_peak = Math.round(peak * 100) / 100;
        this.peaks.push(this._current_peak);
        this.notify("current-peak");
    }

    public get duration(): number {
        return this._duration;
    }

    private setDuration(duration: number): void {
        this._duration = duration;
        this.notify("duration");
    }

    public get current_peak(): number {
        return this._current_peak;
    }

    public get state(): RecorderState {
        return this._state;
    }

    private setState(state: RecorderState): void {
        if (state === this._state) return;
        this._state = state;
        this.emit("state-changed");
    }

    /** Whether the microphone gives nothing, not even silence. */
    public get silent(): boolean {
        return this._silent;
    }

    private setSilent(silent: boolean): void {
        if (silent === this._silent) return;
        this._silent = silent;
        this.emit("silent-changed");
    }
}
