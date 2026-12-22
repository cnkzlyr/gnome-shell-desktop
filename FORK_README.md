# gnome-shell-desktop (GNOME Shell 51.2 Fork)

Custom GNOME Shell 51.2 fork with native Wayland/Clutter/St implementations built directly into the shell (no external extensions required):

- **`js/ui/desktopIcons.js`** — Native `~/Desktop` icon layer (`Gio.FileMonitor`, full-color icons, `.desktop` launcher support, double-click open, right-click context menu).
- **`js/ui/nativeDock.js`** — Native bottom floating dock with pinned + running apps, app grid button, and smart intellihide (auto-hides on fullscreen / window overlap).
- **`js/ui/nativeBlur.js`** — Lightweight native `Shell.BlurEffect` on Top Panel + Dock only (automatically disabled in fullscreen for direct scanout).
- **`js/ui/nativeWobbly.js`** — Lightweight 8×8 `Clutter.DeformEffect` spring physics during window drag (0% idle / fullscreen overhead).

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

To revert to stock GNOME Shell:
```bash
rm ~/.config/systemd/user/org.gnome.Shell@.service.d/override.conf
systemctl --user daemon-reload
```
