# Development & Debugging Log — `gnome-shell-desktop`

> **Living Engineering Log:** This file records every user prompt, reported bug, root-cause diagnosis, architectural discussion, commit, and fix across our iterative development of this custom GNOME Shell 51.2 fork and Fedora 45 / Intel Arrow Lake gaming & desktop environment. Updated continuously as we iterate.

---

## System Baseline
- **OS / Kernel:** Fedora 45 (Workstation Edition), Linux `7.3.9-300.fc45.x86_64`
- **Desktop / Compositor:** GNOME Shell `51.2` / Mutter `51.2` (Wayland)
- **GPU:** Intel Corporation Arrow Lake-P `[Arc Pro 130T/140T]` (`8086:7d51`), Mesa `26.3.2`
- **Display:** Built-in Samsung OLED `eDP-1` (`ATNA40HQ01-0`), `2880×1800 @ 120Hz` (2.0× HiDPI scale), VRR range `30–120Hz`
- **Mouse:** Logitech Logi Bolt Receiver (`046d:c548`, 125Hz polling) + Synaptics I2C-HID Touchpad (`SYNA2BA6`)
- **Repository:** https://github.com/cnkzlyr/gnome-shell-desktop

---

## Session 1 — 2026-12-23

### 1. CS2 Mouse Lag & Missing Fullscreen Setting
- **User Prompt:** Reported that CS2 mouse felt laggy/sluggish, couldn't find the Fullscreen option so used Fullscreen Windowed, and wondered why it still lagged despite having an auto-extension-disabling script (`~/cs2-gamemode.sh`).
- **Root-Cause Diagnosis:**
  1. `cs2_video.txt` had `"setting.mat_vsync" "1"` (V-Sync ON) + `"setting.fullscreen" "0"` / `"setting.coop_fullscreen" "1"` + invalid resolution `1440×960` (not in `xrandr`), combined with `fps_max 120` on a 120Hz display → 2–3 frames of V-Sync input lag.
  2. GNOME mouse acceleration (`org.gnome.desktop.peripherals.mouse accel-profile`) was `'default'` instead of `'flat'`.
  3. Launch options contained `SDL_VIDEODRIVER=wayland` (SDL2 var name, ignored by CS2's SDL3 `cs2.sh` which defaults to `SDL_VIDEO_DRIVER=x11`).
  4. Hardware note: Logi Bolt is a 125Hz office wireless receiver (8ms report interval), which can beat against a 120Hz screen during fast flicks.
- **Fixes Applied:**
  - Updated `cs2_video.txt`: `1440×900 @ 120Hz`, `fullscreen "1"`, `coop_fullscreen "0"`, `nowindowborder "0"`, `mat_vsync "0"`.
  - Updated `~/cs2-gamemode.sh`: Added `trap cleanup EXIT` to save/set `accel-profile 'flat'` during CS2 and reliably restore both extensions and mouse accel on exit/crash.
  - Updated `autoexec.cfg`: `fps_max 0`, `mat_vsync 0`, `r_low_latency 1`.

---

### 2. Extensions Not Re-enabling After Closing CS2
- **User Prompt:** Closed CS2 and noticed GNOME extensions did not automatically re-enable.
- **Root-Cause Diagnosis:** Editing `~/cs2-gamemode.sh` while `bash` was actively paused at `"$@"` shifted the file byte offset (`lseek`), causing bash to skip the trailing `gsettings set ... false` line on exit.
- **Fix Applied:** Immediately restored `disable-user-extensions false`; the new `trap cleanup EXIT` registered at the top of `~/cs2-gamemode.sh` prevents this on future runs. Verified `cs2_video.txt` was preserved.

---

### 3. Desktop Cursor Lag (Both Mouse & Touchpad, Even Without CS2)
- **User Prompt:** Reported that even on the desktop without launching any game, both mouse and touchpad cursors felt stuttery/laggy; asked for live debugging.
- **Root-Cause Diagnosis (Layered):**
  1. **`~/.config/monitors.xml` had VRR enabled (`2880x1800@120.000+vrr`, `min-refresh-rate: 30`):** On GNOME/Mutter + Intel `i915` OLED panels, VRR drops refresh rate to 30–48Hz on static screens, causing choppy cursor movement.
  2. **HDR (`<colormode>bt2100</colormode>`) was enabled:** Added 10-bit/FP16 color management composition overhead.
  3. **`blur-my-shell` `applications` dynamic blur (`enable-all=true`, `opacity=225`, `static-blur=false`):** Forced real-time full-screen Gaussian blur at `2880×1800 @ 120Hz` on every single window (including DING's desktop window!), burning **10–14% idle CPU** in `gnome-shell`.
  4. **Legacy `i915` driver on Arrow Lake (`8086:7d51`):** Kernel logs showed `i915 0000:00:02.0: [drm] *ERROR* [CRTC:152:pipe A] DSB 0 poll error`, and `tuned-adm` was set to `balanced`.
- **Fixes Applied:**
  - Disabled VRR & HDR live via `gdctl set -P -L -p -s 2.0 -M eDP-1 -m 2880x1800@120.000 --color-mode default` → locked fixed **120Hz SDR**.
  - Disabled `blur-my-shell` `applications/blur` → `gnome-shell` idle CPU immediately dropped from **14% → 4%**.
  - Switched `tuned-adm` profile from `balanced` to **`desktop`**.
  - Verified `xe.ko` natively supports PCI ID `8086:7d51` (`modinfo xe`) and enabled Intel **`xe`** driver in GRUB:
    `sudo grubby --update-kernel=DEFAULT --args="i915.force_probe=!7d51 xe.force_probe=7d51"`

---

### 4. "Transparent" / Dark Outline Desktop Folder Icons
- **User Prompt:** Reported that `Work` and two other desktop folders (`düzenleme`, `Hazir_Dilekceler_2026-12-22`) looked transparent/outline-only (screenshot confirmed monochrome black `folder-symbolic` outlines).
- **Root-Cause Diagnosis:** Active GNOME `icon-theme` was KDE's light `'breeze'` theme while GNOME was in `'prefer-dark'` mode, causing `inode-directory` to resolve to a dark monochrome outline SVG.
- **Fix Applied:** Switched `org.gnome.desktop.interface icon-theme` to `'Adwaita'` → immediately restored full-color blue folder icons.

---

### 5. CS2 Quarter-Screen Bug & Unmovable Mouse In-Game
- **User Prompt:** Sent screenshots & screen recording (`Screencast From 2026-12-23 01-18-42.mp4`) showing CS2 opening in a 1/4-screen top-left box, Display Mode only listing *Windowed* and *Fullscreen Windowed*, and mouse pointer becoming stuck/unmovable in-game (`00:29–00:31`).
- **Root-Cause Diagnosis:**
  1. On Wayland + 2.0× HiDPI (`2880×1800`), XWayland does not modeset to `1440×900`, so `-w 1440 -h 900 -fullscreen` renders a 1/4-screen box in the top-left corner.
  2. Switching Overview/resolution under XWayland drops `zwp_pointer_constraints_v1` pointer lock, leaving the desktop cursor stuck on screen.
  3. Extensions stayed enabled during that 01:16 test because `disable-user-extensions false` was run externally at 01:17 while CS2 was open.
- **Fix Applied (Gamescope Launch Options):**
  ```bash
  /home/can/cs2-gamemode.sh gamescope -W 2880 -H 1800 -w 1440 -h 900 -r 120 -f --force-windows-fullscreen --force-grab-cursor --immediate-flips -- gamemoderun %command% -novid -nojoy +exec autoexec
  ```

---

### 6. Forking GNOME Shell 51.2 (Native Extension-Free Desktop Environment)
- **User Prompts:**
  1. Asked whether GNOME's old desktop-icon removal commit could be reverted or if we could fork GNOME with native desktop icons.
  2. Requested adding native **Dash-to-Dock**, lightweight **Blur**, and **Compiz Wobbly Windows** to the fork.
  3. Requested pushing the fork to GitHub (`cnkzlyr/gnome-shell-desktop`).
  4. Requested redesigning the overly tall **DateMenu** (Calendar on left, Today/Clocks/Weather on right, Notifications dynamically appearing underneath only when non-empty) + asked about native Google Drive/Calendar/Contacts/Photos support.
  5. Requested a **macOS-style animated Downloads Stack** in the native dock (hover slide-up, click to open, right-click menu) + percentage performance impact analysis.
  6. Asked about adding KDE Plasma's Wayland **tearing** (`wp_tearing_control_v1`).
- **Research & Architectural Decisions:**
  - Inspected upstream Nautilus commit `74dd9c9f72002d482c898a704bb5b95655e35e08` (2018-01-02, `"general: remove desktop support"` — **10,215 deletions**, GTK3/X11 `nautilus-desktop/`). Confirmed reverting it onto GTK4/Wayland Nautilus 51.2 is unviable; implementing native Clutter/St modules directly inside a **GNOME Shell 51.2 fork** (`/opt/gnome-shell-desktop`) is far cleaner and faster.
  - **Google Services:** GNOME Online Accounts (`gnome-online-accounts` + `gvfs-goa` + `gnome-calendar` + `gnome-contacts`) natively supports Calendar, Contacts, and Drive; recommended keeping `rclone-gdrive.service` for Drive (POSIX path `/home/can/GoogleDrive`, speed, `~/Desktop/Work` symlink compatibility) and using GOA for Calendar & Contacts. Google Photos third-party library API (`photoslibrary.readonly`) was deprecated by Google in March 2025.
  - **Wayland Tearing:** Verified Mutter 51.2 advertises `wp_linux_drm_syncobj_manager_v1` (explicit sync) but not `wp_tearing_control_v1`. Tearing belongs to `mutter`'s C/DRM layer rather than `gnome-shell`; `gamescope --immediate-flips` provides safe async tearing for games without risking a custom patched `mutter`.
- **Commits Shipped:**
  - `fd1a0c5` — `chore: GNOME Shell 51.2 upstream base`
  - `3a0d9e3` — `feat: add native desktop icons, dock, panel/dock blur, and wobbly windows` (`js/ui/desktopIcons.js`, `js/ui/nativeDock.js`, `js/ui/nativeBlur.js`, `js/ui/nativeWobbly.js`, wired into `js/ui/main.js` & `js/js-resources.gresource.xml`; installed to `/opt/gnome-shell-desktop` via `~/.config/systemd/user/org.gnome.Shell@.service.d/override.conf`)
  - `054c7a5` — `feat: compact adaptive DateMenu (calendar left, widgets right, dynamic notifications below)` (`js/ui/dateMenu.js`)
  - `5fa3c69` — `feat: add macOS-style animated Downloads stack with right-click menu to native dock` (`js/ui/nativeDock.js`)
  - `8342fd3` — `docs: expand FORK_README with architecture, benchmarks, and gaming notes` (`FORK_README.md`)

---

### 7. Post-Reboot Real-World Testing & 5-Bug Fix Pass (`0819f12`)
- **User Prompt:** After rebooting into the forked desktop, sent screenshots (`Screenshot From 2026-12-23 01-55-*.png`) and screencasts (`01-53-39.mp4`, `01-56-05.mp4`) reporting:
  1. Desktop icons only responded to right-click (double-click broken), floated **on top of every window**, and made underlying windows (Firefox, Settings) unclickable.
  2. Dock looked clunky / clashed like an extra layer during Overview transitions.
  3. Wobbly windows did not trigger at all.
  4. Top bar was still solid black instead of frosted blur.
- **Live Verification & Root Causes (from `journalctl --user` + videos):**
  - *Confirmed working:* Intel `xe` driver active (`Kernel driver in use: xe`), compact adaptive DateMenu looked great, macOS Downloads Stack opened and launched UYAP files smoothly.
  - **Bug 1 (Desktop icons overlapping windows & stealing clicks):** `desktopIcons` was added directly to `global.window_group`, which Mutter re-stacks above raised windows.
    - **Fix:** Moved `this._container` **inside `Main.layoutManager._backgroundGroup`** (and re-raise above wallpaper on `monitors-changed`) so Mutter strictly guarantees every window sits above desktop icons.
  - **Bug 2 (Double-click broken + `.desktop` icon broken + `Work` symlink icon):** `journalctl` showed `TypeError: event.get_click_count is not a function` (removed in Clutter 51); `keyFile.get_locale_string(..., null)` threw on `Counter-Strike 2.desktop`; `Work` symlink loaded before `rclone-gdrive.service` finished mounting.
    - **Fix:** Replaced with `event.get_time()` (<420ms) double-click detection, switched `.desktop` parsing to safe `get_string`, and added a 4-second delayed icon refresh after startup.
  - **Bug 3 (Dock Overview clash + allocation warning + missing right-click menu):** Dock overlapped GNOME's Overview Dash on `hiding` and logged `needs an allocation` before `mapped`.
    - **Fix:** Hide dock on both `showing` and `hiding`, guard `ease()` with `this._dockBox.mapped`, refined frosted glass pill styling, and added right-click app context menus (*New Window*, *Pin/Unpin from Dock*, *Quit*).
  - **Bug 4 (Top bar solid black instead of blurred):** `rgba(18, 18, 22, 0.58)` with `brightness: 0.82` over dark wallpaper looked solid black, and `panelBox` background wasn't explicitly transparent.
    - **Fix:** Set `panelBox` transparent and tuned top bar to `rgba(36, 36, 46, 0.30)` + `border-bottom` + `radius: 28` + `brightness: 0.92` (transparent in Overview).
  - **Bug 5 (Wobbly windows not triggering):** Wayland window moves emit `Meta.GrabOp.MOVING_UNCONSTRAINED`; `vfunc_modify_paint_volume` wasn't overridden (Clutter clipped deformation); `vertex.ty` needed explicit `vertex.y / height`.
    - **Fix:** Added `MOVING_UNCONSTRAINED`, added `vfunc_modify_paint_volume() { return false; }`, and switched deformation to `vertex.y / height`.
- **Commit Shipped:** `0819f12` — `fix: desktop icon z-order & double-click, dock overview/context menu, panel frosted blur, wobbly drag` (verified `ZERO_ERRORS` in headless test).

---

## Session 2 — 2026-12-23 (Pivot to Option A: Focused DateMenu Fork + Polished Zero-Lag Extensions + KDE Cleanup)

### 8. Honest Post-Testing Review & Pivot to Option A
- **User Prompt:** Reviewed `Screencast From 2026-12-23 02-10-43.mp4` and gave blunt, accurate feedback:
  - `nativeDock` had square blur bleed outside rounded corners, clashed as a separate widget from GNOME's real Overview Dash, and lacked customization.
  - `nativeBlur` on Top Bar was still overridden to solid black by `#panel` CSS.
  - `desktopIcons` lacked Nautilus features (Spacebar Sushi preview, full file context menu, DnD).
  - `nativeWobbly` still didn't trigger reliably.
  - GNOME Online Accounts → Google only showed Mail/Calendar/Contacts (no Files/Drive toggle because `gvfs-google` / `libgdata` is removed in Fedora 45 / GNOME 51).
  - Requested **Option A** + removing all leftover **KDE Plasma** apps cluttering the App Grid.
- **Actions Taken:**
  1. **Trimmed GNOME Shell 51.2 fork** to focus cleanly on the **Compact Adaptive `DateMenu`** (`js/ui/dateMenu.js` — Calendar left, Today/Clocks/Weather right, dynamic Notifications below that completely collapse when empty). Removed half-baked `desktopIcons.js`, `nativeDock.js`, `nativeBlur.js`, `nativeWobbly.js`. Rebuilt & installed `/opt/gnome-shell-desktop/bin/gnome-shell`.
  2. **Re-enabled mature extensions with zero-lag configuration:**
     - `dash-to-dock@micxgx.gmail.com` (real Overview Dash continuation, true rounded corners, full settings)
     - `blur-my-shell@aunetx` (real frosted glass Top Bar + Dock + Overview, with `applications/blur = false` permanently so 0% lag)
     - `compiz-windows-effect@hermes83.github.com` (real spring-mesh wobbly windows)
     - `ding@rastersoft.com` (full Nautilus integration + Spacebar Sushi preview + `Adwaita` full-color icons)
  3. **Switched GTK / Icon / Cursor themes to `Adwaita` / `Adwaita-dark`** (removing KDE Breeze remnants).
  4. **Removed KDE Plasma & KDE apps** (`plasma-*`, `kwin*`, `dolphin`, `konsole`, `okular`, `ark`, `kate`, `kwrite`, `gwenview`, `spectacle`, `filelight`, `kcalc`, `qt6-qttools`, `breeze-*`, etc.) while keeping `gdm.service` active and GNOME/Steam/UYAP untouched.

---

## Pending Verification (After Next Log Out / Log In)
- [ ] Verify Compact Adaptive DateMenu works cleanly in `/opt/gnome-shell-desktop/bin/gnome-shell`.
- [ ] Verify `dash-to-dock`, `blur-my-shell` (frosted top bar/dock, `applications/blur=false`), `compiz-windows-effect`, and `ding` (Spacebar Sushi preview + Adwaita blue folders) all work with 0% lag on Intel `xe` + fixed 120Hz SDR.
- [ ] Verify App Grid is clean with all KDE Plasma apps removed.
- [ ] Verify CS2 under `xe` driver + `gamescope` launch options.
