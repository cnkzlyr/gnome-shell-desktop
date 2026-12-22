import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from './appFavorites.js';
import * as Main from './main.js';

const ICON_SIZE = 40;
const DOCK_MARGIN_BOTTOM = 10;
const HOT_EDGE_HEIGHT = 4;

const NativeDockButton = GObject.registerClass(
class NativeDockButton extends St.Button {
    _init(app) {
        super._init({
            reactive: true,
            can_focus: true,
            track_hover: true,
            style: `
                padding: 6px 7px;
                border-radius: 14px;
                transition-duration: 120ms;
            `,
        });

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
                height: 5px;
                border-radius: 99px;
                margin-top: 4px;
                background-color: transparent;
            `,
        });

        box.add_child(this._icon);
        box.add_child(this._dot);
        this.set_child(box);

        this.connect('notify::hover', () => this._updateVisuals());
        this.connect('clicked', () => this._activate());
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
        this._hideTimeoutId = 0;

        this._dockBox = new St.BoxLayout({
            name: 'nativeDock',
            reactive: true,
            track_hover: true,
            style: `
                background-color: rgba(24, 24, 28, 0.72);
                border: 1px solid rgba(255, 255, 255, 0.14);
                border-radius: 22px;
                padding: 6px 10px;
                spacing: 4px;
                box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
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

        this._dockBox.add_child(this._showAppsBtn);
        this._dockBox.add_child(this._separator);
        this._dockBox.add_child(this._appsBox);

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
        this._rebuildApps();
        this._reposition();
        this._updateVisibility();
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
            'showing', () => this._dockBox.hide(),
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
            const btn = new NativeDockButton(app);
            this._appsBox.add_child(btn);
        }

        this._reposition();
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
        this._dockBox.ease({
            opacity: 255,
            translation_y: 0,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _hideDock() {
        this._isHidden = true;
        this._dockBox.ease({
            opacity: 0,
            translation_y: 28,
            duration: 160,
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
            this._dockBox.hide();
            this._hotEdge.hide();
            return;
        }

        this._hotEdge.show();
        if (this._shouldAutoHide() && !this._pointerInDock)
            this._hideDock();
        else
            this._showDock();
    }
}
