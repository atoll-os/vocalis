// SPDX-FileCopyrightText: 2026 The Atoll authors
// SPDX-License-Identifier: GPL-2.0-or-later

// Gestures and sheets from Priel (https://github.com/atoll-os/priel). Only this
// file knows it. Without Priel these functions do nothing, and everything they
// do has a button or a menu item, too.

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

type SwipeAction = GObject.Object & { enabled: boolean };

// Only what is used here
type PrielNamespace = {
    SwipeBin: new () => Gtk.Widget & {
        child: Gtk.Widget;
        end_action: SwipeAction;
    };
    SwipeAction: new (params: Record<string, unknown>) => SwipeAction;
    SwipeRole: { DESTRUCTIVE: number };
    ContextBin: new (params: {
        menu_model: Gio.MenuModel;
        sheet: boolean;
    }) => Gtk.Widget & {
        child: Gtk.Widget;
        sheet: boolean;
        sheet_title: string;
        add_action_group(prefix: string, group: Gio.ActionGroup): void;
    };
    MenuSheet: new (params: {
        menu_model: Gio.MenuModel;
        title: string;
    }) => Adw.Dialog & {
        add_action_group(prefix: string, group: Gio.ActionGroup): void;
    };
};

let Priel: PrielNamespace | undefined;

/** Loads Priel if the app was built with it. */
export function initPriel(): void {
    if (!globalThis.HAVE_PRIEL) return;

    try {
        imports.gi.versions.Priel = "0";
        Priel = (imports.gi as unknown as { Priel: PrielNamespace }).Priel;
    } catch (error) {
        console.warn(`No gestures: ${String(error)}`);
    }
}

export type RowGestures = {
    /** What to put into the row */
    widget: Gtk.Widget;
    setSwipe(enabled: boolean): void;
    /** The menu is a sheet, not a popover */
    setSheet(sheet: boolean, title: string): void;
};

/**
 * Lets the content of a row be swiped towards its start to delete it, and
 * gives it a menu for a long press, a right click and the Menu key.
 */
export function addRowGestures(
    child: Gtk.Widget,
    deleteAction: string,
    menu: Gio.MenuModel,
    actions: Gio.ActionGroup,
): RowGestures {
    if (!Priel)
        return { widget: child, setSwipe: () => {}, setSheet: () => {} };

    const action = new Priel.SwipeAction({
        title: _("Delete"),
        icon_name: "user-trash-symbolic",
        action_name: deleteAction,
        role: Priel.SwipeRole.DESTRUCTIVE,
        dismisses: true,
    });
    const swipe = new Priel.SwipeBin();
    swipe.child = child;
    swipe.end_action = action;

    const context = new Priel.ContextBin({ menu_model: menu, sheet: false });
    // A sheet is not in the row and does not find what the row has
    context.add_action_group("recording", actions);
    context.child = swipe;
    return {
        widget: context,
        setSwipe(enabled): void {
            action.enabled = enabled;
        },
        setSheet(sheet, title): void {
            context.sheet = sheet;
            context.sheet_title = title;
        },
    };
}

/**
 * Opens the menu of a button in a sheet at the bottom, with rows for fingers,
 * while the window is a phone's. Otherwise it stays a popover.
 */
export function useMenuSheet(
    button: Gtk.MenuButton,
    title: () => string,
    isCompact: () => boolean,
    compactModel = button.menu_model,
    recordingActions: () => Gio.ActionGroup | undefined = () => undefined,
): void {
    const model = button.menu_model;
    if (!Priel || !model || !compactModel) return;

    const { MenuSheet } = Priel;
    // GTK calls this before each opening. Without a menu the button leaves it
    // to us.
    button.set_create_popup_func(() => {
        if (!isCompact()) {
            if (button.menu_model !== model) button.menu_model = model;
            return;
        }

        button.menu_model = null as unknown as Gio.MenuModel;
        const sheet = new MenuSheet({
            menu_model: compactModel,
            title: title(),
        });
        const actions = recordingActions();
        if (actions) sheet.add_action_group("recording", actions);
        sheet.connect("closed", () => button.popdown());
        sheet.present(button);
    });
}
