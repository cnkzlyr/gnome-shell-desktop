import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from './appFavorites.js';
import * as BoxPointer from './boxpointer.js';
import * as Main from './main.js';
import * as PopupMenu from './popupMenu.js';

const ICON_SIZE = 40;
const DOCK_MARGIN_BOTTOM = 10;
const HOT_EDGE_HEIGHT = 4;
const DOWNLOADS_MAX_ITEMS = 10;

const NativeDockButton = GObject.registerClass(
class NativeDockButton extends St.Button {
    _init(manager, app) {
        super._init({
            reactive: true,
            can_focus: true,
            track_hover: true,
            style: `
                padding: 5px 6px;
                border-radius: 14px;
                transition-duration: 120ms;
            `,
        });

        this._manager = manager;
        this._app = app;

        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._icon = app.create_icon_texture(ICON_SIZE);
        this._icon.x_align = Clutter.ActorAlign.CENTER;

        this._dot = new St.Widget({
            x_align: Clutter.ActorAlign.CENTER,
            style: `
                width: 5px;
                height: 4px;
                border-radius: 99px;
                margin-top: 4px;
                background-color: transparent;
            `,
        });

        box.add_child(this._icon);
        box.add_child(this._dot);
        this.set_child(box);

        this.connect('notify::hover', () => this._updateVisuals());
        this.connect('button-press-event', (_actor, event) => {
            const btn = event.get_button();
            if (btn === 1) {
                this._activate();
                return Clutter.EVENT_STOP;
            }
            if (btn === 3) {
                const [x, y] = event.get_coords();
                this._manager.openAppContextMenu(this._app, x, y);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this.updateRunningState();
    }

    updateRunningState() {
        const running = this._app.get_state() === Shell.AppState.RUNNING;
        this._dot.style = `
            width: ${running ? 6 : 5}px;
            height: 4px;
            border-radius: 99px;
            margin-top: 4px;
            background-color: ${running ? 'rgba(255, 255, 255, 0.92)' : 'transparent'};
        `;
    }

    _updateVisuals() {
        const bg = this.hover ? 'rgba(255, 255, 255, 0.16)' : 'transparent';
        this.style = `
            padding: 6px 7px;
            border-radius: 14px;
            background-color: ${bg};
        `;
    }

    _activate() {
        const windows = this._app.get_windows();
        if (windows.length === 0) {
            this._app.open_new_window(-1);
            return;
        }

        const activeWin = global.display.focus_window;
        const idx = windows.indexOf(activeWin);
        const target = idx >= 0 ? windows[(idx + 1) % windows.length] : windows[0];
        Main.activateWindow(target);
    }
});

export class NativeDockManager {
    constructor() {
        this._appSystem = Shell.AppSystem.get_default();
        this._favorites = AppFavorites.getAppFavorites();
        this._isHidden = false;
        this._pointerInDock = false;
        this._pointerInDownloads = false;
        this._downloadsOpen = false;
        this._hideTimeoutId = 0;
        this._downloadsCloseTimeoutId = 0;
        this._downloadsRefreshId = 0;
        this._activeContextMenu = null;
        this._menuManager = new PopupMenu.PopupMenuManager(Main.layoutManager.dummyCursor);

        this._downloadsPath =
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ||
            GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
        this._downloadsDir = Gio.File.new_for_path(this._downloadsPath);

        this._dockBox = new St.BoxLayout({
            name: 'nativeDock',
            reactive: true,
            track_hover: true,
            style: `
                background-color: rgba(28, 28, 36, 0.48);
                border: 1px solid rgba(255, 255, 255, 0.16);
                border-radius: 20px;
                padding: 5px 9px;
                spacing: 3px;
                box-shadow: 0 8px 28px rgba(0, 0, 0, 0.42);
            `,
        });

        this._appsBox = new St.BoxLayout({
            style: 'spacing: 4px;',
        });

        this._showAppsBtn = new St.Button({
            reactive: true,
            can_focus: true,
            track_hover: true,
            style: `
                padding: 8px 9px;
                border-radius: 14px;
            `,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 26,
                style: 'color: #ffffff;',
            }),
        });
        this._showAppsBtn.connect('notify::hover', () => {
            const bg = this._showAppsBtn.hover ? 'rgba(255, 255, 255, 0.16)' : 'transparent';
            this._showAppsBtn.style = `padding: 8px 9px; border-radius: 14px; background-color: ${bg};`;
        });
        this._showAppsBtn.connect('clicked', () => {
            this._closeDownloadsStack(true);
            if (Main.overview.visible)
                Main.overview.hide();
            else
                Main.overview.showApps();
        });

        this._separator = new St.Widget({
            style: `
                width: 1px;
                margin: 8px 6px;
                background-color: rgba(255, 255, 255, 0.18);
            `,
        });

        this._downloadsSep = new St.Widget({
            style: `
                width: 1px;
                margin: 8px 6px;
                background-color: rgba(255, 255, 255, 0.18);
            `,
        });

        this._downloadsBtn = new St.Button({
            reactive: true,
            can_focus: true,
            track_hover: true,
            style: 'padding: 6px 7px; border-radius: 14px;',
            child: new St.Icon({
                gicon: Gio.ThemedIcon.new('folder-download'),
                icon_size: ICON_SIZE,
            }),
        });
        this._downloadsBtn.connect('notify::hover', () => {
            const bg = this._downloadsBtn.hover ? 'rgba(255, 255, 255, 0.16)' : 'transparent';
            this._downloadsBtn.style = `padding: 6px 7px; border-radius: 14px; background-color: ${bg};`;
            if (this._downloadsBtn.hover)
                this._openDownloadsStack();
            else
                this._scheduleCloseDownloadsStack();
        });
        this._downloadsBtn.connect('clicked', () => {
            this._closeDownloadsStack(true);
            Gio.AppInfo.launch_default_for_uri(
                this._downloadsDir.get_uri(),
                global.create_app_launch_context(0, -1));
        });

        this._dockBox.add_child(this._showAppsBtn);
        this._dockBox.add_child(this._separator);
        this._dockBox.add_child(this._appsBox);
        this._dockBox.add_child(this._downloadsSep);
        this._dockBox.add_child(this._downloadsBtn);

        this._setupDownloadsPopup();

        this._hotEdge = new St.Widget({
            name: 'nativeDockHotEdge',
            reactive: true,
            opacity: 0,
        });

        Main.layoutManager.addChrome(this._dockBox, {
            affectsStruts: false,
            trackFullscreen: true,
        });
        Main.layoutManager.addChrome(this._hotEdge, {
            affectsStruts: false,
            trackFullscreen: true,
        });

        this._setupSignals();
        this._setupDownloadsMonitor();
        this._rebuildApps();
        this._reposition();
        this._updateVisibility();
    }

    _setupDownloadsPopup() {
        this._downloadsPopup = new St.BoxLayout({
            name: 'nativeDownloadsStack',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            track_hover: true,
            visible: false,
            style: `
                background-color: rgba(24, 24, 30, 0.88);
                border: 1px solid rgba(255, 255, 255, 0.16);
                border-radius: 18px;
                padding: 10px;
                spacing: 4px;
                min-width: 270px;
                max-width: 310px;
                box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
            `,
        });

        const header = new St.BoxLayout({
            x_expand: true,
            style: 'padding: 2px 6px 6px 6px;',
        });
        const title = new St.Label({
            text: 'Downloads',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'color: #ffffff; font-size: 10.5pt; font-weight: 600;',
        });
        const openAllBtn = new St.Button({
            label: 'Open Folder',
            reactive: true,
            track_hover: true,
            style: 'color: #99c1f1; font-size: 9pt; padding: 2px 6px; border-radius: 8px;',
        });
        openAllBtn.connect('clicked', () => {
            this._closeDownloadsStack(true);
            Gio.AppInfo.launch_default_for_uri(
                this._downloadsDir.get_uri(),
                global.create_app_launch_context(0, -1));
        });
        header.add_child(title);
        header.add_child(openAllBtn);

        this._downloadsListBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style: 'spacing: 2px;',
        });

        const scroll = new St.ScrollView({
            x_expand: true,
            overlay_scrollbars: true,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 340px;',
            child: this._downloadsListBox,
        });

        this._downloadsPopup.add_child(header);
        this._downloadsPopup.add_child(scroll);

        this._downloadsPopup.connect('notify::hover', () => {
            this._pointerInDownloads = this._downloadsPopup.hover;
            if (this._pointerInDownloads)
                this._cancelCloseDownloadsStack();
            else
                this._scheduleCloseDownloadsStack();
        });

        Main.uiGroup.add_child(this._downloadsPopup);
    }

    _setupDownloadsMonitor() {
        try {
            this._downloadsMonitor = this._downloadsDir.monitor_directory(
                Gio.FileMonitorFlags.NONE, null);
            this._downloadsMonitor.connect('changed', () => {
                if (!this._downloadsOpen || this._downloadsRefreshId)
                    return;
                this._downloadsRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    this._downloadsRefreshId = 0;
                    this._populateDownloadsList();
                    return GLib.SOURCE_REMOVE;
                });
            });
        } catch (e) {
            console.warn(`NativeDock: failed to monitor Downloads: ${e.message}`);
        }
    }

    _populateDownloadsList() {
        this._downloadsListBox.destroy_all_children();

        const entries = [];
        try {
            const enumerator = this._downloadsDir.enumerate_children(
                'standard::name,standard::display-name,standard::icon,standard::is-hidden,time::modified',
                Gio.FileQueryInfoFlags.NONE,
                null);
            let info;
            while ((info = enumerator.next_file(null)) !== null) {
                if (info.get_is_hidden())
                    continue;
                const name = info.get_name();
                if (!name || name.startsWith('.') || name.endsWith('.part') || name.endsWith('.crdownload'))
                    continue;
                entries.push({
                    name,
                    displayName: info.get_display_name() || name,
                    file: this._downloadsDir.get_child(name),
                    gicon: info.get_icon() || Gio.ThemedIcon.new('text-x-generic'),
                    mtime: info.get_attribute_uint64('time::modified'),
                });
            }
            enumerator.close(null);
        } catch (e) {
            console.warn(`NativeDock: failed to read Downloads: ${e.message}`);
        }

        entries.sort((a, b) => b.mtime - a.mtime);
        const recent = entries.slice(0, DOWNLOADS_MAX_ITEMS);

        if (recent.length === 0) {
            this._downloadsListBox.add_child(new St.Label({
                text: 'No recent downloads',
                style: 'color: rgba(255, 255, 255, 0.55); font-size: 9.5pt; padding: 10px 8px;',
            }));
            return;
        }

        for (const entry of recent) {
            const row = new St.BoxLayout({
                reactive: true,
                track_hover: true,
                x_expand: true,
                style: 'padding: 6px 8px; border-radius: 10px; spacing: 10px;',
            });

            const icon = new St.Icon({
                gicon: entry.gicon,
                icon_size: 24,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const label = new St.Label({
                text: entry.displayName,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: 'color: #f0f0f4; font-size: 9.5pt;',
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;

            row.add_child(icon);
            row.add_child(label);

            row.connect('notify::hover', () => {
                const bg = row.hover ? 'rgba(255, 255, 255, 0.14)' : 'transparent';
                row.style = `padding: 6px 8px; border-radius: 10px; spacing: 10px; background-color: ${bg};`;
            });

            row.connect('button-press-event', (_actor, event) => {
                const btn = event.get_button();
                if (btn === 1) {
                    this._closeDownloadsStack(true);
                    try {
                        Gio.AppInfo.launch_default_for_uri(
                            entry.file.get_uri(),
                            global.create_app_launch_context(0, -1));
                    } catch (e) {
                        console.warn(`NativeDock: open failed: ${e.message}`);
                    }
                    return Clutter.EVENT_STOP;
                }
                if (btn === 3) {
                    const [x, y] = event.get_coords();
                    this._openDownloadItemMenu(entry, x, y);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            this._downloadsListBox.add_child(row);
        }
    }

    _openDownloadItemMenu(entry, x, y) {
        if (this._activeContextMenu) {
            this._activeContextMenu.close(BoxPointer.PopupAnimation.NONE);
            this._activeContextMenu.destroy();
            this._activeContextMenu = null;
        }
        this._cancelCloseDownloadsStack();

        Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
        const menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor, 0.0, St.Side.TOP);
        menu.addAction('Open', () => {
            this._closeDownloadsStack(true);
            Gio.AppInfo.launch_default_for_uri(
                entry.file.get_uri(),
                global.create_app_launch_context(0, -1));
        });
        menu.addAction('Show in Files', () => {
            this._closeDownloadsStack(true);
            Gio.AppInfo.launch_default_for_uri(
                this._downloadsDir.get_uri(),
                global.create_app_launch_context(0, -1));
        });
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Move to Trash', () => {
            try {
                entry.file.trash(null);
                this._populateDownloadsList();
            } catch (e) {
                console.warn(`NativeDock: trash failed: ${e.message}`);
            }
        });

        Main.uiGroup.add_child(menu.actor);
        this._menuManager.addMenu(menu);
        this._activeContextMenu = menu;
        menu.connect('open-state-changed', (_m, isOpen) => {
            if (!isOpen && this._activeContextMenu === menu) {
                menu.destroy();
                this._activeContextMenu = null;
                this._scheduleCloseDownloadsStack();
            }
        });
        menu.open(BoxPointer.PopupAnimation.FADE);
    }

    _cancelCloseDownloadsStack() {
        if (this._downloadsCloseTimeoutId) {
            GLib.source_remove(this._downloadsCloseTimeoutId);
            this._downloadsCloseTimeoutId = 0;
        }
    }

    _scheduleCloseDownloadsStack() {
        this._cancelCloseDownloadsStack();
        this._downloadsCloseTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 260, () => {
            this._downloadsCloseTimeoutId = 0;
            if (!this._pointerInDownloads && !this._downloadsBtn.hover && !this._activeContextMenu)
                this._closeDownloadsStack(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    _openDownloadsStack() {
        if (Main.overview.visible || Main.sessionMode.isLocked)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || monitor.inFullscreen)
            return;

        this._cancelCloseDownloadsStack();
        this._populateDownloadsList();

        const [, popW] = this._downloadsPopup.get_preferred_width(-1);
        const [, popH] = this._downloadsPopup.get_preferred_height(-1);
        const [btnX, btnY] = this._downloadsBtn.get_transformed_position();
        const btnW = this._downloadsBtn.width;

        let x = Math.round(btnX + btnW / 2 - popW / 2);
        x = Math.max(monitor.x + 12, Math.min(x, monitor.x + monitor.width - popW - 12));
        const y = Math.round(btnY - popH - 12);

        this._downloadsPopup.set_position(x, y);
        if (!this._downloadsOpen) {
            this._downloadsOpen = true;
            this._downloadsPopup.opacity = 0;
            this._downloadsPopup.translation_y = 22;
            this._downloadsPopup.show();
            this._downloadsPopup.ease({
                opacity: 255,
                translation_y: 0,
                duration: 180,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }
    }

    _closeDownloadsStack(immediate) {
        this._cancelCloseDownloadsStack();
        if (!this._downloadsOpen)
            return;
        this._downloadsOpen = false;
        if (immediate) {
            this._downloadsPopup.hide();
            return;
        }
        this._downloadsPopup.ease({
            opacity: 0,
            translation_y: 18,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (!this._downloadsOpen)
                    this._downloadsPopup.hide();
            },
        });
    }

    get actor() {
        return this._dockBox;
    }

    _setupSignals() {
        this._favorites.connectObject('changed', () => this._rebuildApps(), this);
        this._appSystem.connectObject('app-state-changed', () => this._rebuildApps(), this);

        this._dockBox.connect('notify::hover', () => {
            this._pointerInDock = this._dockBox.hover;
            if (this._pointerInDock)
                this._showDock();
            else
                this._scheduleIntellihide();
        });

        this._hotEdge.connect('enter-event', () => {
            if (!Main.overview.visible && !Main.sessionMode.isLocked)
                this._showDock();
            return Clutter.EVENT_PROPAGATE;
        });

        this._dockBox.connect('notify::width', () => this._reposition());

        Main.layoutManager.connectObject('monitors-changed', () => {
            this._reposition();
            this._updateVisibility();
        }, this);

        Main.overview.connectObject(
            'showing', () => {
                this._closeDownloadsStack(true);
                this._dockBox.hide();
                this._hotEdge.hide();
            },
            'hiding', () => {
                this._closeDownloadsStack(true);
                this._dockBox.hide();
            },
            'hidden', () => this._updateVisibility(),
            this);

        Main.sessionMode.connectObject('updated', () => this._updateVisibility(), this);

        global.display.connectObject(
            'notify::focus-window', () => this._scheduleIntellihide(),
            'in-fullscreen-changed', () => this._updateVisibility(),
            this);

        global.workspace_manager.connectObject(
            'active-workspace-changed', () => this._scheduleIntellihide(),
            this);
    }

    _rebuildApps() {
        this._appsBox.destroy_all_children();

        const seen = new Set();
        const apps = [];

        for (const app of this._favorites.getFavorites()) {
            const id = app.get_id();
            if (!seen.has(id)) {
                seen.add(id);
                apps.push(app);
            }
        }

        for (const app of this._appSystem.get_running()) {
            const id = app.get_id();
            if (!seen.has(id)) {
                seen.add(id);
                apps.push(app);
            }
        }

        for (const app of apps) {
            const btn = new NativeDockButton(this, app);
            this._appsBox.add_child(btn);
        }

        this._reposition();
    }

    openAppContextMenu(app, x, y) {
        if (this._activeContextMenu) {
            this._activeContextMenu.close(BoxPointer.PopupAnimation.NONE);
            this._activeContextMenu.destroy();
            this._activeContextMenu = null;
        }

        Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
        const menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor, 0.0, St.Side.TOP);

        menu.addAction('New Window', () => app.open_new_window(-1));

        const id = app.get_id();
        const isFav = this._favorites.isFavorite(id);
        menu.addAction(isFav ? 'Unpin from Dock' : 'Pin to Dock', () => {
            if (isFav)
                this._favorites.removeFavorite(id);
            else
                this._favorites.addFavorite(id);
        });

        if (app.get_state() === Shell.AppState.RUNNING) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            menu.addAction('Quit', () => app.request_quit());
        }

        Main.uiGroup.add_child(menu.actor);
        this._menuManager.addMenu(menu);
        this._activeContextMenu = menu;
        menu.connect('open-state-changed', (_m, isOpen) => {
            if (!isOpen && this._activeContextMenu === menu) {
                menu.destroy();
                this._activeContextMenu = null;
            }
        });
        menu.open(BoxPointer.PopupAnimation.FADE);
    }

    _reposition() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const [, natWidth] = this._dockBox.get_preferred_width(-1);
        const [, natHeight] = this._dockBox.get_preferred_height(-1);
        const dockW = Math.min(natWidth, monitor.width - 24);
        const x = Math.round(monitor.x + (monitor.width - dockW) / 2);
        const y = Math.round(monitor.y + monitor.height - natHeight - DOCK_MARGIN_BOTTOM);

        this._dockBox.set_position(x, y);
        this._hotEdge.set_position(monitor.x + Math.round(monitor.width * 0.2),
            monitor.y + monitor.height - HOT_EDGE_HEIGHT);
        this._hotEdge.set_size(Math.round(monitor.width * 0.6), HOT_EDGE_HEIGHT);
    }

    _shouldAutoHide() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return false;
        if (monitor.inFullscreen)
            return true;

        const focusWin = global.display.focus_window;
        if (!focusWin || focusWin.window_type !== Meta.WindowType.NORMAL)
            return false;
        if (focusWin.is_fullscreen())
            return true;

        const rect = focusWin.get_frame_rect();
        const dockTop = this._dockBox.y;
        return (rect.y + rect.height) > dockTop;
    }

    _scheduleIntellihide() {
        if (this._hideTimeoutId) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
        this._hideTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            this._hideTimeoutId = 0;
            this._updateVisibility();
            return GLib.SOURCE_REMOVE;
        });
    }

    _showDock() {
        if (Main.overview.visible || Main.sessionMode.isLocked)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor?.inFullscreen)
            return;

        this._isHidden = false;
        this._dockBox.show();
        if (!this._dockBox.mapped) {
            this._dockBox.opacity = 255;
            this._dockBox.translation_y = 0;
            return;
        }
        this._dockBox.ease({
            opacity: 255,
            translation_y: 0,
            duration: 150,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _hideDock() {
        this._isHidden = true;
        if (!this._dockBox.mapped) {
            this._dockBox.hide();
            return;
        }
        this._dockBox.ease({
            opacity: 0,
            translation_y: 24,
            duration: 150,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                if (this._isHidden)
                    this._dockBox.hide();
            },
        });
    }

    _updateVisibility() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (Main.overview.visible || Main.sessionMode.isLocked || monitor?.inFullscreen) {
            this._closeDownloadsStack(true);
            this._dockBox.hide();
            this._hotEdge.hide();
            return;
        }

        this._hotEdge.show();
        if (this._shouldAutoHide() && !this._pointerInDock && !this._downloadsOpen)
            this._hideDock();
        else
            this._showDock();
    }
}
