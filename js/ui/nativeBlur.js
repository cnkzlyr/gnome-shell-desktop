import Shell from 'gi://Shell';

import * as Main from './main.js';

export class NativeBlurManager {
    constructor(dockManager) {
        this._dockManager = dockManager;
        this._effects = [];

        this._applyPanelBlur();
        this._applyDockBlur();

        global.display.connectObject(
            'in-fullscreen-changed', () => this._updateFullscreenState(),
            this);
        this._updateFullscreenState();
    }

    _applyPanelBlur() {
        if (!Main.panel)
            return;

        Main.panel.style = 'background-color: rgba(18, 18, 22, 0.58);';
        const effect = new Shell.BlurEffect({
            name: 'native-panel-blur',
            mode: Shell.BlurMode.BACKGROUND,
            radius: 22,
            brightness: 0.82,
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
            radius: 26,
            brightness: 0.78,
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
