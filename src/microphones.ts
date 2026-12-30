// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

import Gst from "gi://Gst";

export type Microphone = { id: string; name: string };

/** The microphones of the sound server, without what the outputs play. */
export function listMicrophones(): Microphone[] {
    const monitor = new Gst.DeviceMonitor();
    monitor.add_filter("Audio/Source", null);
    if (!monitor.start()) return [];

    const found: Microphone[] = [];
    for (const device of monitor.get_devices() ?? []) {
        const element = device.create_element(null);
        // PipeWire's own provider names the same microphones once more
        if (element?.get_factory()?.get_name() !== "pulsesrc") continue;
        if (device.get_properties()?.get_string("device.class") === "monitor")
            continue;

        const id = (element as unknown as { device: string | null }).device;
        if (id && !found.some((known) => known.id === id))
            found.push({ id, name: device.get_display_name() });
    }
    monitor.stop();
    return found;
}
