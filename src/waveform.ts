/* exported WaveForm
/*
 * Copyright 2013 Meg Ford
             2020 Kavan Mevada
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
 *          Kavan Mevada <kavanmevada@gmail.com>
 *
 */

// based on code from Pitivi

import Adw from "gi://Adw";
import GObject from "gi://GObject";
import Gdk from "gi://Gdk?version=4.0";
import Gtk from "gi://Gtk?version=4.0";
import Cairo from "cairo";

export enum WaveType {
    Recorder,
    Player,
}

const GUTTER = 4;
// So far a finger moves before it is clear whether it moves the waveform or
// scrolls the list
const DRAG_THRESHOLD = 8;

export class WaveForm extends Gtk.DrawingArea {
    private _peaks: number[];
    private _position: number;
    private dragGesture?: Gtk.GestureDrag;
    private startX = 0;
    private isDragged = false;

    private waveType: WaveType;

    static {
        GObject.registerClass(
            {
                Properties: {
                    position: GObject.ParamSpec.float(
                        "position",
                        "Waveform position",
                        "Waveform position",
                        GObject.ParamFlags.READWRITE |
                            GObject.ParamFlags.CONSTRUCT,
                        0.0,
                        1.0,
                        0.0,
                    ),
                    peak: GObject.ParamSpec.float(
                        "peak",
                        "Waveform current peak",
                        "Waveform current peak in float [0, 1]",
                        GObject.ParamFlags.READWRITE |
                            GObject.ParamFlags.CONSTRUCT,
                        0.0,
                        1.0,
                        0.0,
                    ),
                },
                Signals: {
                    // While the finger moves, and when it has let go
                    "position-moved": { param_types: [GObject.TYPE_DOUBLE] },
                    "position-changed": { param_types: [GObject.TYPE_DOUBLE] },
                    "gesture-pressed": {},
                },
            },
            this,
        );
    }

    constructor(
        params: Partial<Gtk.DrawingArea.ConstructorProps> | undefined,
        type: WaveType,
    ) {
        super(params);
        this._peaks = [];
        this._position = 0;
        this.waveType = type;

        if (this.waveType === WaveType.Player) {
            this.dragGesture = Gtk.GestureDrag.new();
            this.dragGesture.connect("drag-begin", this.dragBegin.bind(this));
            this.dragGesture.connect("drag-update", this.dragUpdate.bind(this));
            this.dragGesture.connect("drag-end", this.dragEnd.bind(this));
            this.add_controller(this.dragGesture);
        }

        const styleManager = Adw.StyleManager.get_default();
        styleManager.connect("notify::high-contrast", () => {
            this.queue_draw();
        });
        styleManager.connect("notify::accent-color", () => {
            this.queue_draw();
        });

        // @ts-expect-error ts-for-gir doesn't handle the cairo Context properly
        this.set_draw_func(this.drawFunc.bind(this));
    }

    private dragBegin(): void {
        this.startX = this._position;
        this.isDragged = false;
    }

    private dragUpdate(
        gesture: Gtk.GestureDrag,
        offsetX: number,
        offsetY: number,
    ): void {
        if (!this.isDragged) {
            const [x, y] = [Math.abs(offsetX), Math.abs(offsetY)];
            if (Math.max(x, y) < DRAG_THRESHOLD) return;
            if (y > x) {
                gesture.set_state(Gtk.EventSequenceState.DENIED);
                return;
            }
            gesture.set_state(Gtk.EventSequenceState.CLAIMED);
            this.isDragged = true;
            this.emit("gesture-pressed");
        }

        this._position = this.clamped(offsetX + this.startX);
        this.queue_draw();
        this.emit("position-moved", this.position);
    }

    private dragEnd(gesture: Gtk.GestureDrag): void {
        if (!this.isDragged) {
            // A tap plays from where it was
            if (gesture.get_current_button() === 0) return;
            const [ok, x] = gesture.get_start_point();
            if (!ok || this._peaks.length === 0) return;
            gesture.set_state(Gtk.EventSequenceState.CLAIMED);
            this.emit("gesture-pressed");
            this._position = this.clamped(
                this.startX + this.get_width() / 2 - x,
            );
            this.queue_draw();
        }
        this.isDragged = false;
        this.emit("position-changed", this.position);
    }

    private drawFunc(superDa: Gtk.DrawingArea, ctx: Cairo.Context) {
        const da = superDa as WaveForm;
        const maxHeight = da.get_allocated_height();
        const vertiCenter = maxHeight / 2;
        const horizCenter = da.get_allocated_width() / 2;

        let pointer = horizCenter + da._position;

        const styleManager = Adw.StyleManager.get_default();

        const leftColor = da.get_color();
        const rightColor = da.get_color();
        rightColor.alpha *= styleManager.high_contrast ? 0.9 : 0.55;

        let dividerColor;

        if (da.waveType === WaveType.Player) {
            const accent = styleManager.accent_color;
            const dark = styleManager.dark;

            dividerColor = Adw.accent_color_to_standalone_rgba(accent, dark);
        } else {
            const styleContext = da.get_style_context();
            const lookupColor = styleContext.lookup_color("destructive_color");
            const ok = lookupColor[0];
            dividerColor = lookupColor[1];
            if (!ok) dividerColor = da.get_color();
        }

        ctx.setLineCap(Cairo.LineCap.SQUARE);
        ctx.setAntialias(Cairo.Antialias.NONE);
        ctx.setLineWidth(1);

        da.setSourceRGBA(ctx, dividerColor);

        ctx.moveTo(horizCenter, vertiCenter - maxHeight);
        ctx.lineTo(horizCenter, vertiCenter + maxHeight);
        ctx.stroke();

        ctx.setLineWidth(2);

        // A recording of hours has many more than fit
        const first =
            da.waveType === WaveType.Player
                ? Math.max(0, Math.floor(-pointer / GUTTER))
                : 0;
        pointer += first * GUTTER;

        for (let i = first; i < da._peaks.length; i++) {
            const peak = da._peaks[i];
            // don't try to render peaks outside the widget's width
            if (pointer > da.get_allocated_width()) {
                break;
            }

            // don't try to draw peaks before the widget's left edge
            if (pointer > 0) {
                if (da.waveType === WaveType.Player && pointer > horizCenter)
                    da.setSourceRGBA(ctx, rightColor);
                else da.setSourceRGBA(ctx, leftColor);

                ctx.moveTo(pointer, vertiCenter + peak * maxHeight);
                ctx.lineTo(pointer, vertiCenter - peak * maxHeight);
                ctx.stroke();
            }

            if (da.waveType === WaveType.Player) pointer += GUTTER;
            else pointer -= GUTTER;
        }
    }

    public set peak(p: number) {
        if (this._peaks) {
            if (this._peaks.length > this.get_allocated_width() / (2 * GUTTER))
                this._peaks.pop();

            this._peaks.unshift(p);
            this.queue_draw();
        }
    }

    public set peaks(p: number[]) {
        this._peaks = p;
        this.queue_draw();
    }

    public set position(pos: number) {
        // Not under the finger
        if (this._peaks && !this.isDragged) {
            this._position = this.clamped(-pos * this._peaks.length * GUTTER);
            this.queue_draw();
            this.notify("position");
        }
    }

    public get position(): number {
        if (this._peaks.length === 0) return 0;
        return -this._position / (this._peaks.length * GUTTER);
    }

    private clamped(position: number): number {
        if (position > 0) position = 0;
        else if (position < -this._peaks.length * GUTTER)
            position = -this._peaks.length * GUTTER;

        return position;
    }

    private setSourceRGBA(cr: Cairo.Context, rgba: Gdk.RGBA): void {
        cr.setSourceRGBA(rgba.red, rgba.green, rgba.blue, rgba.alpha);
    }

    public clear(): void {
        this._peaks = [];
        this.queue_draw();
    }
}
