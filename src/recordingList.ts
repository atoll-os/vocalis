/* exported RecordingList */
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";

import { RecordingsDir } from "./application.js";
import { ATTRIBUTES, Recording } from "./recording.js";

export class RecordingList extends Gio.ListStore {
    private enumerator?: Gio.FileEnumerator;

    public cancellable: Gio.Cancellable;
    public dirMonitor: Gio.FileMonitor;

    static {
        GObject.registerClass(this);
    }

    constructor() {
        super();
        this.cancellable = new Gio.Cancellable();
        // Monitor Direcotry actions
        this.dirMonitor = RecordingsDir.monitor_directory(
            Gio.FileMonitorFlags.WATCH_MOVES,
            this.cancellable,
        );
        this.dirMonitor.connect(
            "changed",
            (_dirMonitor, file1, file2, eventType) => {
                const index = this.indexOf(file1);

                switch (eventType) {
                    case Gio.FileMonitorEvent.MOVED_OUT:
                    case Gio.FileMonitorEvent.DELETED:
                        if (index >= 0) this.remove(index);
                        break;
                    case Gio.FileMonitorEvent.MOVED_IN:
                        if (index === -1)
                            this.add(new Recording(file1));
                        break;
                }
            },
        );

        void RecordingsDir.enumerate_children_async(
            ATTRIBUTES,
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_LOW,
            this.cancellable,
        ).then(async (enumerator) => {
            await this.enumerateDirectory(enumerator);
        });
    }

    private async enumerateDirectory(
        enumerator: Gio.FileEnumerator,
    ): Promise<void> {
        this.enumerator = enumerator;
        if (this.enumerator === null) {
            log("The contents of the Recordings directory were not indexed.");
            return;
        }

        const found: Recording[] = [];
        try {
            for (
                let fileInfos = await this.nextFiles();
                fileInfos.length > 0;
                fileInfos = await this.nextFiles()
            ) {
                fileInfos.forEach((info) => {
                    if (info.get_file_type() !== Gio.FileType.REGULAR) return;
                    const file = RecordingsDir.get_child(info.get_name());
                    found.push(new Recording(file, info));
                });
            }

            this.enumerator?.close(this.cancellable);
            // All at once, the latest first
            found.sort((a, b) => b.timeModified.compare(a.timeModified));
            this.splice(0, 0, found);
        } catch (e: unknown) {
            if (e instanceof GLib.Error) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.error(`Failed to load recordings ${e.message}`);
            }
        }
    }

    private async nextFiles(): Promise<Gio.FileInfo[]> {
        const fileInfos = await this.enumerator?.next_files_async(
            100,
            GLib.PRIORITY_LOW,
            this.cancellable,
        );
        // We check this here because the return value isn't stated as nullable in Gio.
        return fileInfos ? fileInfos : [];
    }

    public has(file: Gio.File): boolean {
        return this.indexOf(file) >= 0;
    }

    public indexOf(file: Gio.File): number {
        for (let i = 0; i < this.get_n_items(); i++) {
            const item = this.get_item(i) as Recording;
            if (item.uri === file.get_uri()) return i;
        }
        return -1;
    }

    /** Puts it where its time belongs. */
    public add(recording: Recording): void {
        let added = false;

        for (let i = 0; i < this.get_n_items(); i++) {
            const curr = this.get_item(i) as Recording;
            if (curr.timeModified.difference(recording.timeModified) <= 0) {
                this.insert(i, recording);
                added = true;
                break;
            }
        }

        if (!added) this.append(recording);
    }
}
