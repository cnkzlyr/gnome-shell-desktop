import Shell from 'gi://Shell';

import * as Main from './main.js';

const PANEL_GLASS_STYLE =
    'background-color: rgba(36, 36, 46, 0.30); border-bottom: 1px solid rgba(255, 255, 255, 0.10);';

export class NativeBlurManager {
    constructor(dockManager) {
        this._dockManager = dockManager;
        this._effects = [];

        this._applyPanelBlur();
        this._applyDockBlur();

        global.display.connectObject(
            'in-fullscreen-changed', () => this._updateFullscreenState(),
            this);
        Main.overview.connectObject(
            'showing', () => this._updatePanelStyle(),
            'hidden', () => this._updatePanelStyle(),
            this);
        this._updateFullscreenState();
    }

    _updatePanelStyle() {
        if (!Main.panel)
            return;
        if (Main.overview.visible)
            Main.panel.style = 'background-color: transparent; border-bottom: none;';
        else
            Main.panel.style = PANEL_GLASS_STYLE;
    }

    _applyPanelBlur() {
        if (!Main.panel)
            return;

        if (Main.layoutManager.panelBox)
            Main.layoutManager.panelBox.style = 'background-color: transparent;';

        this._updatePanelStyle();

        const effect = new Shell.BlurEffect({
            name: 'native-panel-blur',
            mode: Shell.BlurMode.BACKGROUND,
            radius: 28,
            brightness: 0.92,
        });
        Main.panel.add_effect(effect);
        this._effects.push(effect);
    }

    _applyDockBlur() {
        if (!this._dockManager?.actor)
            return;

        const effect = new Shell.BlurEffect({
            name: 'native-dock-blur',
            mode: Shell.BlurMode.BACKGROUND,
            radius: 28,
            brightness: 0.88,
        });
        this._dockManager.actor.add_effect(effect);
        this._effects.push(effect);
    }

    _updateFullscreenState() {
        const monitor = Main.layoutManager.primaryMonitor;
        const inFs = monitor?.inFullscreen ?? false;
        for (const effect of this._effects)
            effect.enabled = !inFs;
    }
}
