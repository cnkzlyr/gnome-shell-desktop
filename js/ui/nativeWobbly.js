import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

const TILES_X = 8;
const TILES_Y = 8;
const STIFFNESS = 0.22;
const DAMPING = 0.74;
const MAX_OFFSET = 42.0;

const NativeWobblyEffect = GObject.registerClass(
class NativeWobblyEffect extends Clutter.DeformEffect {
    _init(actor) {
        super._init();
        this.set_n_tiles(TILES_X, TILES_Y);

        this._actor = actor;
        this._lastX = actor.x;
        this._lastY = actor.y;
        this._velX = 0;
        this._velY = 0;
        this._offX = 0;
        this._offY = 0;
        this._dragging = true;
        this._timeline = null;

        this._startLoop();
    }

    setDragging(dragging) {
        this._dragging = dragging;
    }

    _startLoop() {
        this._timeline = new Clutter.Timeline({
            actor: this._actor,
            duration: 1000,
            repeat_count: -1,
        });
        this._timeline.connect('new-frame', () => this._step());
        this._timeline.start();
    }

    _step() {
        if (!this._actor) {
            this.stop();
            return;
        }

        const dx = this._actor.x - this._lastX;
        const dy = this._actor.y - this._lastY;
        this._lastX = this._actor.x;
        this._lastY = this._actor.y;

        this._offX = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, this._offX - dx * 0.45));
        this._offY = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, this._offY - dy * 0.45));

        this._velX = (this._velX - this._offX * STIFFNESS) * DAMPING;
        this._velY = (this._velY - this._offY * STIFFNESS) * DAMPING;
        this._offX += this._velX;
        this._offY += this._velY;

        this.invalidate();

        if (!this._dragging &&
            Math.abs(this._offX) < 0.3 && Math.abs(this._offY) < 0.3 &&
            Math.abs(this._velX) < 0.2 && Math.abs(this._velY) < 0.2) {
            this.stop();
        }
    }

    vfunc_deform_vertex(_width, _height, vertex) {
        // Bottom of window lags slightly behind top during drag (natural spring wobble)
        const factor = vertex.ty * vertex.ty;
        vertex.x += this._offX * factor;
        vertex.y += this._offY * factor;
    }

    stop() {
        if (this._timeline) {
            this._timeline.stop();
            this._timeline = null;
        }
        if (this._actor && this.get_actor() === this._actor)
            this._actor.remove_effect(this);
        this._actor = null;
    }
});

export class NativeWobblyManager {
    constructor() {
        this._activeEffects = new Map();

        global.display.connectObject(
            'grab-op-begin', (_display, window, op) => {
                if (op !== Meta.GrabOp.MOVING || !window || window.is_fullscreen())
                    return;

                const actor = window.get_compositor_private();
                if (!actor)
                    return;

                let effect = this._activeEffects.get(actor);
                if (effect) {
                    effect.setDragging(true);
                    return;
                }

                effect = new NativeWobblyEffect(actor);
                actor.add_effect_with_name('native-wobbly', effect);
                this._activeEffects.set(actor, effect);

                actor.connect('destroy', () => {
                    effect.stop();
                    this._activeEffects.delete(actor);
                });
            },
            'grab-op-end', (_display, window, op) => {
                if (op !== Meta.GrabOp.MOVING || !window)
                    return;

                const actor = window.get_compositor_private();
                const effect = actor ? this._activeEffects.get(actor) : null;
                if (effect) {
                    effect.setDragging(false);
                    this._activeEffects.delete(actor);
                }
            },
            this);
    }
}
