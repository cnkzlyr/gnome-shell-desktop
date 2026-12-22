import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as BoxPointer from './boxpointer.js';
import * as Main from './main.js';
import * as PopupMenu from './popupMenu.js';
import * as Util from '../misc/util.js';

const ICON_SIZE = 48;
const CELL_WIDTH = 104;
const CELL_HEIGHT = 104;
const PADDING_X = 16;
const PADDING_Y = 16;

const DesktopIconItem = GObject.registerClass(
class DesktopIconItem extends St.BoxLayout {
    _init(manager, entry) {
        super._init({
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            can_focus: true,
            track_hover: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
            style: `
                width: ${CELL_WIDTH - 8}px;
                padding: 8px 6px;
                border-radius: 10px;
                transition-duration: 100ms;
            `,
        });

        this._manager = manager;
        this._entry = entry;
        this._selected = false;
        this._lastClickTime = 0;

        this._icon = new St.Icon({
            gicon: entry.gicon,
            icon_size: ICON_SIZE,
            x_align: Clutter.ActorAlign.CENTER,
            style: 'margin-bottom: 6px; icon-shadow: 0 2px 6px rgba(0, 0, 0, 0.55);',
        });

        this._label = new St.Label({
            text: entry.displayName,
            x_align: Clutter.ActorAlign.CENTER,
            style: `
                color: #ffffff;
                font-size: 9.5pt;
                font-weight: 500;
                text-align: center;
                text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
            `,
        });
        this._label.clutter_text.line_wrap = true;
        this._label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._label.clutter_text.max_length = 0;

        this.add_child(this._icon);
        this.add_child(this._label);

        this.connect('button-press-event', (_actor, event) => {
            const button = event.get_button();
            if (button === 1) {
                this._manager.selectItem(this);
                const now = event.get_time();
                if (this._lastClickTime > 0 && (now - this._lastClickTime) < 420) {
                    this._lastClickTime = 0;
                    this.activate();
                } else {
                    this._lastClickTime = now;
                }
                return Clutter.EVENT_STOP;
            }
            if (button === 3) {
                this._manager.selectItem(this);
                const [x, y] = event.get_coords();
                this._manager.openItemMenu(this, x, y);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this.connect('notify::hover', () => this._updateStyle());
    }

    get entry() {
        return this._entry;
    }

    setSelected(selected) {
        if (this._selected === selected)
            return;
        this._selected = selected;
        this._updateStyle();
    }

    _updateStyle() {
        let bg = 'transparent';
        let border = '1px solid transparent';
        if (this._selected) {
            bg = 'rgba(53, 132, 228, 0.38)';
            border = '1px solid rgba(153, 193, 241, 0.75)';
        } else if (this.hover) {
            bg = 'rgba(255, 255, 255, 0.14)';
            border = '1px solid rgba(255, 255, 255, 0.18)';
        }
        this.style = `
            width: ${CELL_WIDTH - 8}px;
            padding: 8px 6px;
            border-radius: 10px;
            background-color: ${bg};
            border: ${border};
        `;
    }

    activate() {
        const {file, isDesktopFile, path} = this._entry;
        try {
            if (isDesktopFile) {
                const DesktopAppInfo = GioUnix.DesktopAppInfo ?? Gio.DesktopAppInfo;
                const appInfo = DesktopAppInfo.new_from_filename(path);
                if (appInfo) {
                    appInfo.launch([], global.create_app_launch_context(0, -1));
                    return;
                }
            }
            Gio.AppInfo.launch_default_for_uri(
                file.get_uri(),
                global.create_app_launch_context(0, -1));
        } catch (e) {
            console.warn(`DesktopIcons: failed to open ${path}: ${e.message}`);
        }
    }
});

export class DesktopIconsManager {
    constructor() {
        this._desktopPath =
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) ||
            GLib.build_filenamev([GLib.get_home_dir(), 'Desktop']);
        this._desktopDir = Gio.File.new_for_path(this._desktopPath);

        this._items = [];
        this._selectedItem = null;
        this._refreshTimeoutId = 0;
        this._activeMenu = null;
        this._menuManager = new PopupMenu.PopupMenuManager(Main.layoutManager.dummyCursor);

        this._container = new St.Widget({
            name: 'nativeDesktopIconsLayer',
            reactive: true,
            clip_to_allocation: true,
        });

        this._container.connect('button-press-event', (_actor, event) => {
            this.selectItem(null);
            if (event.get_button() === 3) {
                const [x, y] = event.get_coords();
                this._openDesktopMenu(x, y);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        // Place INSIDE _backgroundGroup so Mutter strictly keeps all windows ABOVE desktop icons
        if (Main.layoutManager._backgroundGroup) {
            Main.layoutManager._backgroundGroup.add_child(this._container);
        } else {
            global.window_group.add_child(this._container);
            global.window_group.set_child_below_sibling(this._container, null);
        }

        this._updateGeometry();
        this._setupMonitor();
        this._setupSignals();
        this._refresh();

        // Delayed refresh so FUSE/rclone mounts (e.g. GoogleDrive symlinks) resolve their folder icons
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _setupSignals() {
        Main.layoutManager.connectObject(
            'monitors-changed', () => {
                this._updateGeometry();
                this._layoutItems();
            },
            this);

        global.display.connectObject(
            'workareas-changed', () => {
                this._updateGeometry();
                this._layoutItems();
            },
            this);

        Main.overview.connectObject(
            'showing', () => this._container.hide(),
            'hidden', () => this._updateVisibility(),
            this);

        Main.sessionMode.connectObject(
            'updated', () => this._updateVisibility(),
            this);
    }

    _updateVisibility() {
        const show = !Main.overview.visible && !Main.sessionMode.isLocked;
        this._container.visible = show;
    }

    _updateGeometry() {
        const primaryIndex = Main.layoutManager.primaryIndex;
        if (primaryIndex < 0)
            return;

        const workArea = Main.layoutManager.getWorkAreaForMonitor(primaryIndex);
        this._container.set_position(workArea.x, workArea.y);
        this._container.set_size(workArea.width, workArea.height);
        if (Main.layoutManager._backgroundGroup &&
            this._container.get_parent() === Main.layoutManager._backgroundGroup) {
            Main.layoutManager._backgroundGroup.set_child_above_sibling(this._container, null);
        }
    }

    _setupMonitor() {
        try {
            this._dirMonitor = this._desktopDir.monitor_directory(
                Gio.FileMonitorFlags.NONE, null);
            this._dirMonitor.connect('changed', () => this._queueRefresh());
        } catch (e) {
            console.warn(`DesktopIcons: failed to monitor ${this._desktopPath}: ${e.message}`);
        }
    }

    _queueRefresh() {
        if (this._refreshTimeoutId)
            return;
        this._refreshTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            this._refreshTimeoutId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _resolveEntry(fileInfo) {
        const name = fileInfo.get_name();
        if (!name || name.startsWith('.') || name.endsWith('~'))
            return null;

        const file = this._desktopDir.get_child(name);
        const path = file.get_path();
        const isDesktopFile = name.endsWith('.desktop');
        let displayName = fileInfo.get_display_name() || name;
        let gicon = fileInfo.get_icon();

        if (isDesktopFile) {
            try {
                const keyFile = new GLib.KeyFile();
                keyFile.load_from_file(path, GLib.KeyFileFlags.NONE);
                if (keyFile.has_key('Desktop Entry', 'Name')) {
                    try {
                        displayName = keyFile.get_string('Desktop Entry', 'Name');
                    } catch {
                        // ignore
                    }
                }
                if (keyFile.has_key('Desktop Entry', 'Icon')) {
                    try {
                        const iconStr = keyFile.get_string('Desktop Entry', 'Icon');
                        if (iconStr) {
                            gicon = iconStr.startsWith('/')
                                ? Gio.FileIcon.new(Gio.File.new_for_path(iconStr))
                                : Gio.ThemedIcon.new(iconStr);
                        }
                    } catch {
                        // ignore
                    }
                }
            } catch {
                // Keep default displayName and gicon
            }
        }

        if (!gicon) {
            const isDir = fileInfo.get_file_type() === Gio.FileType.DIRECTORY;
            gicon = Gio.ThemedIcon.new(isDir ? 'folder' : 'text-x-generic');
        }

        return {
            name,
            displayName,
            file,
            path,
            isDesktopFile,
            isDirectory: fileInfo.get_file_type() === Gio.FileType.DIRECTORY,
            gicon,
        };
    }

    _refresh() {
        this._container.destroy_all_children();
        this._items = [];
        this._selectedItem = null;

        const entries = [];
        try {
            const enumerator = this._desktopDir.enumerate_children(
                'standard::name,standard::display-name,standard::type,standard::icon,standard::is-hidden',
                Gio.FileQueryInfoFlags.NONE,
                null);

            let info;
            while ((info = enumerator.next_file(null)) !== null) {
                if (info.get_is_hidden())
                    continue;
                const entry = this._resolveEntry(info);
                if (entry)
                    entries.push(entry);
            }
            enumerator.close(null);
        } catch (e) {
            console.warn(`DesktopIcons: failed to enumerate ${this._desktopPath}: ${e.message}`);
        }

        entries.sort((a, b) => {
            if (a.isDirectory !== b.isDirectory)
                return a.isDirectory ? -1 : 1;
            return a.displayName.localeCompare(b.displayName);
        });

        for (const entry of entries) {
            const item = new DesktopIconItem(this, entry);
            this._container.add_child(item);
            this._items.push(item);
        }

        this._layoutItems();
    }

    _layoutItems() {
        const availHeight = Math.max(CELL_HEIGHT, this._container.height - PADDING_Y * 2);
        const rows = Math.max(1, Math.floor(availHeight / CELL_HEIGHT));

        this._items.forEach((item, index) => {
            const col = Math.floor(index / rows);
            const row = index % rows;
            const x = PADDING_X + col * CELL_WIDTH;
            const y = PADDING_Y + row * CELL_HEIGHT;
            item.set_position(x, y);
        });
    }

    selectItem(item) {
        if (this._selectedItem && this._selectedItem !== item)
            this._selectedItem.setSelected(false);
        this._selectedItem = item;
        if (item)
            item.setSelected(true);
    }

    _closeMenu() {
        if (this._activeMenu) {
            this._activeMenu.close(BoxPointer.PopupAnimation.NONE);
            this._activeMenu.destroy();
            this._activeMenu = null;
        }
    }

    _showMenuAt(x, y, populateFn) {
        this._closeMenu();
        Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
        const menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor, 0.0, St.Side.TOP);
        populateFn(menu);
        Main.uiGroup.add_child(menu.actor);
        this._menuManager.addMenu(menu);
        this._activeMenu = menu;
        menu.connect('open-state-changed', (_m, isOpen) => {
            if (!isOpen && this._activeMenu === menu) {
                menu.destroy();
                this._activeMenu = null;
            }
        });
        menu.open(BoxPointer.PopupAnimation.FADE);
    }

    openItemMenu(item, x, y) {
        this._showMenuAt(x, y, menu => {
            menu.addAction('Open', () => item.activate());
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            menu.addAction('Move to Trash', () => {
                try {
                    item.entry.file.trash(null);
                } catch (e) {
                    console.warn(`DesktopIcons: trash failed: ${e.message}`);
                }
            });
        });
    }

    _openDesktopMenu(x, y) {
        this._showMenuAt(x, y, menu => {
            menu.addAction('New Folder', () => {
                let idx = 1;
                let target = this._desktopDir.get_child('New Folder');
                while (target.query_exists(null)) {
                    idx++;
                    target = this._desktopDir.get_child(`New Folder ${idx}`);
                }
                try {
                    target.make_directory(null);
                } catch (e) {
                    console.warn(`DesktopIcons: mkdir failed: ${e.message}`);
                }
            });
            menu.addAction('Open Desktop in Files', () => {
                Gio.AppInfo.launch_default_for_uri(
                    this._desktopDir.get_uri(),
                    global.create_app_launch_context(0, -1));
            });
            menu.addAction('Open Terminal Here', () => {
                Util.trySpawn(['ptyxis', '--working-directory', this._desktopPath]);
            });
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            menu.addAction('Refresh', () => this._refresh());
        });
    }
}
