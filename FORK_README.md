# gnome-shell-desktop (GNOME Shell 51.2 Fork)

A clean, focused fork of **GNOME Shell 51.2** that replaces GNOME's overly tall calendar/notification popover with a **Compact Adaptive DateMenu**, designed to pair cleanly with battle-tested extensions (`dash-to-dock`, `blur-my-shell` with `applications/blur=false`, `compiz-windows-effect`, `ding`) at zero gaming/desktop lag.

---

## What's Changed in This Fork

### Compact Adaptive Date & Notifications Popover ([`js/ui/dateMenu.js`](js/ui/dateMenu.js))
- **Left column:** Date + Calendar.
- **Right column:** Today's Events + World Clocks + Weather (compact side-by-side instead of stretching down the entire screen).
- **Bottom dynamic row:** Notifications appear underneath **only when notifications exist** (`_messageView.empty === false`). When empty, the entire `"No Notifications"` wasteland and separator collapse completely.

See [`DEVELOPMENT_LOG.md`](DEVELOPMENT_LOG.md) for the full iterative debugging, driver (`i915` → Intel `xe`), CS2 (`gamescope`), and architecture log.

---

## Build & Install (Fedora)

```bash
sudo dnf builddep -y gnome-shell
sudo dnf install -y sassc

meson setup _build --prefix=/opt/gnome-shell-desktop -Dman=false -Dgtk_doc=false -Dtests=false -Dsystemd=true
ninja -C _build
sudo ninja -C _build install
```

## Enable via systemd User Override

```bash
mkdir -p ~/.config/systemd/user/org.gnome.Shell@.service.d
cat << 'EOF' > ~/.config/systemd/user/org.gnome.Shell@.service.d/override.conf
[Service]
ExecStart=
ExecStart=/opt/gnome-shell-desktop/bin/gnome-shell --mode=%i
EOF
systemctl --user daemon-reload
```

To revert to stock GNOME Shell at any time:
```bash
rm ~/.config/systemd/user/org.gnome.Shell@.service.d/override.conf
systemctl --user daemon-reload
```
