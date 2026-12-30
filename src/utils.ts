/* exported displayDateTime formatTime */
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
 * Author: Meg Ford <megford@gnome.org>
 *
 */
import Gettext from "gettext";
import GLib from "gi://GLib";
import Gst from "gi://Gst";

const { ngettext } = Gettext;

/** "0:08", "10:00" or "1:02:03", with tenths of a second if asked for. */
export function formatTime(nanoSeconds: number, tenths = false): string {
    const all = Math.floor(nanoSeconds / (Gst.SECOND / 10));
    const seconds = Math.floor(all / 10);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const two = (n: number) => n.toString().padStart(2, "0");

    const time =
        hours > 0
            ? `${hours}:${two(minutes % 60)}:${two(seconds % 60)}`
            : `${minutes}:${two(seconds % 60)}`;
    return tenths ? `${time}.${all % 10}` : time;
}

export function displayDateTime(time: GLib.DateTime): string {
    const DAY = 86400000000;
    const now = GLib.DateTime.new_now_local();
    const difference = now.difference(time);

    const days = Math.floor(difference / DAY);
    const weeks = Math.floor(difference / (7 * DAY));
    const months = Math.floor(difference / (30 * DAY));
    const years = Math.floor(difference / (365 * DAY));

    if (difference < DAY) {
        // Hours and minutes as the language writes them
        return new Date(time.to_unix() * 1000).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
        });
    } else if (difference < 2 * DAY) {
        return _("Yesterday");
    } else if (difference < 7 * DAY) {
        return ngettext("%d day ago", "%d days ago", days).format(days);
    } else if (difference < 14 * DAY) {
        return _("Last week");
    } else if (difference < 28 * DAY) {
        return ngettext("%d week ago", "%d weeks ago", weeks).format(
            weeks,
        );
    } else if (difference < 60 * DAY) {
        return _("Last month");
    } else if (difference < 360 * DAY) {
        return ngettext("%d month ago", "%d months ago", months).format(
            months,
        );
    } else if (difference < 730 * DAY) {
        return _("Last year");
    }

    return ngettext("%d year ago", "%d years ago", years).format(years);
}
