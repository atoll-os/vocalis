/* exported Recording */
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gst from "gi://Gst";
import GstPbutils from "gi://GstPbutils";

import { CacheDir } from "./application.js";
import { EncodingProfiles } from "./recorder.js";

// What a list has to know of a file
export const ATTRIBUTES =
    "standard::name,standard::type,standard::content-type,time::modified,time::created";

// One after the other: a discoverer or a pipeline for each of some hundred
// recordings would run at the same time
class Durations {
    private discoverer?: GstPbutils.Discoverer;
    private waiting = new Map<string, (duration: number) => void>();

    public ask(uri: string, found: (duration: number) => void): void {
        if (!this.discoverer) {
            this.discoverer = new GstPbutils.Discoverer();
            this.discoverer.connect("discovered", (_discoverer, info) => {
                this.waiting.get(info.get_uri())?.(info.get_duration());
                this.waiting.delete(info.get_uri());
            });
            this.discoverer.start();
        }
        this.waiting.set(uri, found);
        this.discoverer.discover_uri_async(uri);
    }
}
const durations = new Durations();

function isNumArray(input: unknown): input is number[] {
    return Array.isArray(input) && input.every((i) => typeof i === "number");
}

export class Recording extends GObject.Object {
    private _file: Gio.File;
    private _peaks: number[];
    private isLoadingPeaks = false;
    private isDurationAsked = false;
    private _extension?: string;
    private _timeModified: GLib.DateTime;
    private _timeCreated: GLib.DateTime;
    private _duration?: number;

    private pipeline?: Gst.Bin | null;

    static {
        GObject.registerClass(
            {
                Signals: {
                    "peaks-updated": {},
                    "peaks-loading": {},
                },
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
                    name: GObject.ParamSpec.string(
                        "name",
                        "Recording Name",
                        "Recording name in string",
                        GObject.ParamFlags.READWRITE |
                            GObject.ParamFlags.CONSTRUCT,
                        "",
                    ),
                },
            },
            this,
        );
    }

    constructor(file: Gio.File, known?: Gio.FileInfo) {
        super();

        this._file = file;
        this._peaks = [];

        const info =
            known ??
            file.query_info(ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, null);
        const contentType = info.get_attribute_string("standard::content-type");

        for (const profile of EncodingProfiles) {
            if (profile.contentType === contentType) {
                this._extension = profile.extension;
                break;
            }
        }

        const timeModified = info.get_attribute_uint64("time::modified");
        const timeCreated = info.get_attribute_uint64("time::created");
        this._timeModified = GLib.DateTime.new_from_unix_local(timeModified);
        this._timeCreated = GLib.DateTime.new_from_unix_local(timeCreated);
    }

    public get name(): string | null {
        return this._file.get_basename();
    }

    public set name(filename: string | null) {
        if (filename && filename !== this.name) {
            const cache = this.waveformCache;
            this._file = this._file.set_display_name(filename, null);
            try {
                cache.move(
                    this.waveformCache,
                    Gio.FileCopyFlags.OVERWRITE,
                    null,
                    null,
                );
            } catch (_error) {
                // It is made anew when it is needed
            }
            this.notify("name");
        }
    }

    public get extension(): string | undefined {
        return this._extension;
    }

    public get timeModified(): GLib.DateTime {
        return this._timeModified;
    }

    public get timeCreated(): GLib.DateTime {
        return this._timeCreated;
    }

    public get duration(): number {
        if (this._duration) return this._duration;
        if (!this.isDurationAsked) {
            this.isDurationAsked = true;
            durations.ask(this.uri, (duration) => {
                this._duration = duration;
                this.notify("duration");
            });
        }
        return 0;
    }

    public get file(): Gio.File {
        return this._file;
    }

    public get uri(): string {
        return this._file.get_uri();
    }

    public set peaks(data: number[]) {
        if (data.length > 0) {
            this._peaks = data;
            this.emit("peaks-updated");
            const enc = new TextEncoder();
            const contents = enc.encode(JSON.stringify(data));
            this.waveformCache.replace_contents_async(
                contents,
                null,
                false,
                Gio.FileCreateFlags.REPLACE_DESTINATION,
                null,
                null,
            );
        }
    }

    public get peaks(): number[] {
        return this._peaks;
    }

    public async delete(): Promise<void> {
        this.release();
        await this._file.trash_async(GLib.PRIORITY_HIGH, null);
        this.waveformCache.delete_async(GLib.PRIORITY_DEFAULT, null, null);
    }

    /** The name with the ending other apps and devices know the format by. */
    public get exportName(): string {
        const name = this.name ?? "";
        const ending = `.${this._extension ?? "ogg"}`;
        return name.toLowerCase().endsWith(ending) ? name : name + ending;
    }

    public async save(dest: Gio.File): Promise<void> {
        await new Promise<void>((resolve, reject) => {
            this.file.copy_async(
                dest,
                Gio.FileCopyFlags.OVERWRITE,
                GLib.PRIORITY_DEFAULT,
                null,
                null,
                (_file: Gio.File | null, result: Gio.AsyncResult) => {
                    try {
                        this.file.copy_finish(result);
                        resolve();
                    } catch (error) {
                        reject(error as Error);
                    }
                },
            );
        });
    }

    /** Stops what is still running for it. */
    public release(): void {
        this.pipeline?.get_bus()?.remove_signal_watch();
        this.pipeline?.set_state(Gst.State.NULL);
        this.pipeline = null;
        this.isLoadingPeaks = false;
    }

    public get waveformCache(): Gio.File {
        return CacheDir.get_child(`${this.name}_data`);
    }

    public async loadPeaks(): Promise<void> {
        if (this._peaks.length > 0 || this.isLoadingPeaks) return;
        this.isLoadingPeaks = true;
        try {
            const bytes = (await this.waveformCache.load_bytes_async(null))[0];
            const decoder = new TextDecoder("utf-8");
            if (bytes) {
                const data = bytes.get_data();
                if (data) {
                    const parsedJSON: unknown = JSON.parse(
                        decoder.decode(data),
                    );
                    if (isNumArray(parsedJSON)) {
                        this.isLoadingPeaks = false;
                        this._peaks = parsedJSON;
                        this.emit("peaks-updated");
                    } else {
                        throw new Error("Failed to parse waveform");
                    }
                }
            }
        } catch (error) {
            // Not there yet, or not readable: from the sound itself
            this.emit("peaks-loading");
            this.generatePeaks();
        }
    }

    private generatePeaks(): void {
        const peaks: number[] = [];
        this.pipeline = Gst.parse_launch(
            "uridecodebin name=uridecodebin ! audioconvert ! audio/x-raw,channels=1 ! level name=level ! fakesink name=faked",
        ) as Gst.Bin;

        const uridecodebin = this.pipeline.get_by_name("uridecodebin");
        uridecodebin?.set_property("uri", this.uri);

        const fakesink = this.pipeline.get_by_name("faked");
        fakesink?.set_property("qos", false);
        // As fast as it can be read, not as fast as it plays
        fakesink?.set_property("sync", false);

        const bus = this.pipeline.get_bus();
        bus?.add_signal_watch();

        bus?.connect("message", (_bus: Gst.Bus, message: Gst.Message) => {
            switch (message.type) {
                case Gst.MessageType.ELEMENT: {
                    const s = message.get_structure();
                    if (s && s.has_name("level")) {
                        const peakVal = s.get_value(
                            "peak",
                        ) as unknown as GObject.ValueArray;

                        if (peakVal) {
                            const peak = peakVal.get_nth(0) as number;
                            peaks.push(
                                Math.round(
                                    Math.pow(10, Math.min(peak, 0) / 20) * 100,
                                ) / 100,
                            );
                        }
                    }
                    break;
                }
                case Gst.MessageType.EOS:
                case Gst.MessageType.ERROR:
                    this.release();
                    // Without a sound there is a flat line, no spinner
                    if (peaks.length > 0) this.peaks = peaks;
                    else this.emit("peaks-updated");
                    break;
            }
        });
        this.pipeline.set_state(Gst.State.PLAYING);
    }
}
