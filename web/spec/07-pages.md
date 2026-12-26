# 07 - Pages outside the editor (VerSlicer desktop, for the web rebuild)

Repository root `/home/user/VerSlicer`. All `file:line` without a directory are in `src/slic3r/GUI/`. Sizes are DIP (FromDIP) = CSS px. Release builds only: `BBL_RELEASE_TO_PUBLIC` = 1 (CMakeLists.txt:81-84), so every `#if !BBL_RELEASE_TO_PUBLIC` block (web view toolbar on Home, "Debug" group in Preferences) is NOT shown.

Tags: **[web]** possible now, **[engine]** needs a new engine command, **[no]** impossible in a browser (reason given). Engine facts used for the tags: `web/engine/src/engine.cpp:1645ff` command table (`load_profiles, state, presets, select_printer, select_print, select_filament, config, set...`, `call/mesh/addMesh/toolpaths/setThumbnail/painted` exports at :1987). It has no calibration command today (`grep calib` = 0 hits).

Korean: the desktop uses `localization/i18n/ko/OrcaSlicer_ko.po`; the HTML pages use the `ko_KR` block of `resources/web/data/text.js:1179`. **Appendix K** at the end of this file lists EN => KO for every string in this area. `--` there means no translation exists: the desktop shows the English text.

**How this was made:** by reading the source only. Neither the desktop app nor the HTML pages were run, so "as is" reuse means their code needs nothing but the messages listed here; try each page once before relying on it.

## 0. Shared tokens

### 0.0 The desktop app supports Bambu Lab printers only

`SlicePilot::enforce_bbl_only_bundle` (src/libslic3r/SlicePilot/SlicePilotRestrictions.cpp:54; called at GUI_App.cpp:3220, :8234, Plater.cpp:12009) hides every printer preset that is not a Bambu Lab profile, and the setup wizard loads only the `BBL` vendor (WebGuideDialog.cpp:1332, :1355). Printers offered: Bambu Lab A1, A1 mini, H2D, H2D Pro, H2S, P1P, P1S, P2S, X1, X1 Carbon, X1E, X2D. The web app today offers 366 models of 60+ vendors (`web/public/data/printers.json`). **Decision for the owner:** exact parity would remove about 350 printers from the site. This spec describes the desktop; the pages work with more vendors without changes (the vendor blocks and sidebar in section 8 exist for that).

### 0.1 Colours, light => dark (Widgets/StateColor.cpp:8-52; dark mode maps a light colour through this table)

| Use | Light | Dark |
|---|---|---|
| Brand orange | #FF8F4A | #E67A2E |
| Brand hover | #FFB07A | #E67A2E |
| Secondary (warning bar) | #FF6F00 | #D15B00 |
| Alert red | #D01B1B | #BB2A3A |
| Window background | #FFFFFF | #2D2D31 |
| Side tab bar background | #FEFFFF | #242428 |
| Title bar of side panel, shortcut dialog left column | #F8F8F8 | #36363C |
| Main text / black | #000000 | #FFFFFE |
| Button and input text | #262E30 | #EFEFF0 |
| Label text | #363636 | #B2B3B5 |
| Softer text | #323A3D | #E5E5E4 |
| Disabled text | #6B6B6B | #818183 |
| Dimmed text | #ACACAC | #65656A |
| Separator, title line | #EEEEEE | #4C4C55 |
| Input, combo border | #DBDBDB | #4A4A51 |
| Disabled input background | #F0F0F1 | #333337 |
| Panel grey | #CECECE | #54545B |
| Button background / hover | #DFDFDF / #D4D4D4 | #3E3E45 / #4D4D54 |
| Selected list item, selected side tab | #FFE0CC | #3D2A1F |
| Focused combo background | #FFF0E5 | #3A3028 |
| Top line of dialogs | #A6A9AA | #2D2D29 |
| Top bar / main tab bar | #3B4446 | #2D2D30 |

macOS and Linux follow the system appearance. Only Windows has a switch ("Enable dark mode", section 7).

### 0.2 Fonts (Widgets/Label.cpp:86-126)
`Head_N` = bold N px, `Body_N` = regular N px (10-16; Head also 18, 20, 24, 32, 48).

### 0.3 Buttons (Widgets/Button.cpp:181-245)

| Type | Min size | Padding | Radius | Font |
|---|---|---|---|---|
| Compact | - | 8 x 3 | 8 | Body_10 |
| Window | 58 x 24 | - | 12 | Body_12 |
| Choice (dialog OK/Cancel) | 100 x 32 | 12 x 8 | 4 | Body_14 |
| Parameter | 120 x 26 | - | 4 | Body_14 |
| Expanded | full x 32 | 12 x 8 | 4 | Body_14 |

Styles: Confirm = brand background, #FEFEFE text; Regular = #DFDFDF; Alert = Regular that turns #E14747 with white text on hover; Disabled = grey. The same five types and four styles already exist as CSS classes in `resources/web/include/global.css` (`.ButtonTypeChoice.ButtonStyleConfirm` ...), with light and dark variables. **Reuse that file as the token sheet of the web app.** [web]

Check boxes: 18 px, icons `check_on|off|half[_disabled|_focused].svg` (Widgets/CheckBox.cpp:9-21). Dialog buttons row: height 62, gap 15, right aligned.

## 1. Main tabs that lead to these pages

Order in the tab bar (MainFrame.cpp:1245-1475). Text label is the tab name; icon left of it; the same icon file for active and inactive.

| # | Label | Icon (`resources/images/`) | Page | Shown when |
|---|---|---|---|---|
| 0 | *(none, icon only)* | `tab_home_active.svg` | Home | always |
| 1 | Prepare | `tab_3d_active.svg` | editor (other spec) | always |
| 2 | Preview | `tab_preview_active.svg` | editor (other spec) | always |
| 3 | Device | `tab_monitor_active.svg` | Bambu printer: MonitorPanel (section 4). Any other printer: PrinterWebView (section 4.6) | always; page depends on the selected printer |
| 4 | Multi-device | `tab_monitor_active.svg` | section 5 | Bambu printer selected AND `enable_multi_machine` = true (default true, AppConfig.cpp:267). Needs restart to change |
| 5 | Calibration | `tab_calibration_active.svg` | section 6 | Bambu printer selected |
| 6 | Smart Print | `tab_smart_print_active.svg` | section 9 | **button hidden** (see below); the page itself exists and is opened by code |

- **The Smart Print tab button is not visible.** At start `SlicePilotSimpleLayout::apply` (MainFrame.cpp:539-543, BambuSmartPrint/SlicePilotSimpleLayout.cpp:80-86) shows every tab button except this one, and `is_enabled()` of the simple layout always returns false. The page is reached by code only: notification link "Open Smart Print", dialog "Enable Smart Print", assistant action. When it is open no tab is highlighted. So the visible tab row on a Mac with a Bambu printer is: Home icon, Prepare, Preview, Device, Multi-device, Calibration.
- `show_device(bool)` (MainFrame.cpp:1399-1475, called from Plater.cpp:2647 with `use_bbl_device_tab()`, PresetBundle.cpp:635: Bambu vendor and (no `bbl_use_printhost` or empty `print_host_webui`)): when the user picks a non-Bambu printer, Calibration, Multi-device and MonitorPanel are removed and the printer web page is put at index 3. When a Bambu printer is picked again they come back; Calibration is then **appended**, so it ends up after the hidden Smart Print page (no visible difference). At start with a Bambu printer the order is as in the table. [web]
- `fit_tab_labels()` (MainFrame.cpp:1477-1501): if the tab row comes within 15 px of the slice button, labels are dropped one by one from the last tab to the first (icon stays). [web]
- Start page: Preferences "Default page" (0 = Home, 1 = Prepare).
- **There is no Project tab in this fork.** `Project.cpp` / `ProjectPanel` (page `resources/web/model/index.html`) is compiled but MainFrame never creates it (no `ProjectPanel` in MainFrame.cpp/.hpp). Do not build one. The tab positions enum also has no entry for it.

## 2. Menus that belong to these pages

macOS: real menu bar `VerSlicer | File | Edit | View | Calibration | Smart Print | Help` (MainFrame.cpp:3489-3667). Windows/Linux: a drop-down from the top bar plus a separate calibration button; **the Smart Print menu exists only on macOS** (`#else` branch of `#ifndef __APPLE__`, MainFrame.cpp:3489 on). The web app must follow macOS because the product is a Mac app.

### 2.1 VerSlicer (Apple) menu (MainFrame.cpp:3349-3361)
1. `About VerSlicer` => section 11.
2. `Preferences`, Cmd+`,` (Win/Linux Ctrl+P in the top-bar menu) => section 7.

A browser cannot own the Apple menu: put both in a first menu called "VerSlicer". Cmd+, is catchable in most browsers. [web]

### 2.2 Calibration menu (macOS MainFrame.cpp:3507-3602; others :3395-3487)

Every item is enabled only while the 3D (Prepare) view is shown (`m_plater->is_view3D_shown()`).

| Item | Opens |
|---|---|
| Temperature | 6.4.1 |
| Max flowrate | 6.4.2 |
| Pressure advance | 6.4.3 |
| Flow ratio | 6.4.4 |
| Retraction | 6.4.5 |
| Cornering | 6.4.6 |
| Input Shaping > Input Shaping Frequency | 6.4.7 |
| Input Shaping > Input Shaping Damping/zeta factor | 6.4.8 |
| VFA | 6.4.9 |
| Calibration Guide | opens `https://www.orcaslicer.com/wiki/calibration_guide` in a new window |

No icons, no separators, no shortcuts.

### 2.3 Smart Print menu (macOS only; MainFrame.cpp:3604-3663)

| Item (help text) | Does | Enabled | Tag |
|---|---|---|---|
| Analyze current plate (Run Smart Print analysis on the current plate) | analysis of the current plate, section 9 | always | [web] rules are plain logic; needs plate metrics from the engine |
| Analyze all plates (Run Smart Print analysis on each plate with models) | same for every plate, result dialog | always | [web] |
| Smart slice (Apply Smart Print suggestions and slice) | applies the suggested settings, then slices | always | [web] |
| --- | | | |
| Sign in to Bambu Lab... (Log in with your Bambu Lab account to sync printers) | login dialog | always | [no] account login through the native Bambu network plug-in |
| Sign out of Bambu Lab (Log out of your Bambu Lab account) | logs out | only when logged in | [no] same |
| --- | | | |
| [check] Allow AI printer control (Let the AI assistant set nozzle, bed and chamber temperature and print speed on the connected printer) | toggles `AssistantPrinterControl::enabled` | always | [no] printer LAN/cloud access |
| Undo last AI change (Put back the settings from before the assistant's last change) | flow action `rollback_apply`; it reports its own result | always | [web] |
| What VerSlicer learned... (See what Smart Print learned about this printer from past prints) | learning summary dialog | always | [web] with local data only |
| View failure history (Browse recorded print failures and feedback) | history dialog | always | [web] with feedback typed in the browser; printer records [no] |
| --- | | | |
| Privacy and data... (Export or delete local Smart Print data) | privacy dialog | always | [web] |
| About Smart Print scope... (What Smart Print supports (Bambu Lab printers only)) | info box titled "Smart Print": `bbl_printer_required_message()` + blank line + "Smart Print does not call cloud AI. Data stays on this PC unless you sign in to Bambu Lab for printer sync." OK | always | [web] |

The real labels use the character U+2026 (one ellipsis character) where "..." is written above.

### 2.4 Help menu (MainFrame.cpp:2608-2655)

| Item | Does | Tag |
|---|---|---|
| Keyboard Shortcuts, `?` (macOS shows "Keyboard Shortcuts - ?" because `sep` is " - ") | section 12 | [web] |
| Setup Wizard | opens the guide with the printer and filament pages, section 8 | [web] |
| --- | | |
| Show Configuration Folder | opens the data folder in Finder | [no] no file manager access. Closest: export/import of the browser's saved settings |
| Show Tip of the Day | opens the daily-tips panel in the 3D canvas, section 13.6 | [web] |
| Check for Updates | `check_new_version_sf(true, 1)`, section 14 | [web]: a web page is always the newest after reload; compare with the service-worker version |
| Open Network Test | network test dialog (ping/HTTP tests of Bambu servers) | [no] raw network tests, cross-origin |
| About VerSlicer | Windows/Linux only; on macOS it is in the Apple menu | [web] |

## 3. Home page

Files: `WebViewDialog.cpp` (host), `resources/web/homepage/` (page), `GUI_App::handle_web_request` GUI_App.cpp:4755-5010 (message handler).

### 3.1 Layout (`resources/web/homepage/index.html`, `css/home.css`, `css/dark.css`)

Page background white, dark #242428. Font: system-ui stack, 16 px / line 20 px. Body = flex row: `#LeftBoard` + `#RightBoard`.

**Left column, 262 px wide**, 1 px right border #D7D7D7 (dark #3E3E45). Hidden until the host sends `cloud_providers_info`; the host always sends at least `["orca"]`, and VerSlicer always adds `"bbl"` at start (GUI_App.cpp:2574-2596), so both the column and the Bambu section are visible unless "Enable Bambu Cloud" is switched off.
1. *Bambu Cloud* section: header row 40 px high, padding 0 20, 13 px text #A8A8A8 (dark #818183): chevron 12 px, "Bambu Cloud", status dot 8 px at the right (grey #A8A8A8, online #4CAF50). Closed at start; click toggles (max-height animation 0.25 s, chevron turns 90 degrees).
   - logged out: button "Login" (`ButtonStyleRegular ButtonTypeWindow`).
   - logged in: avatar 40 px round (`img/c.jpg` fallback), user name 13 px (ellipsis, 80 % width), button "Log out" (Alert style).
   - plug-in missing: "Bambu Network plug-in not detected. Click **here** to install it." 12 px, #F07E4A, link #FFC89A; the section opens by itself.
   [no] all of it: Bambu account login and the native network plug-in. In the web app hide the section by sending `providers: ["orca"]` (the page itself then hides it) or keep it with "Login" explaining that it works only in the Mac app.
2. `Recent` button: 50 px high, left padding 40, icon `img/i2.png` 20 px, background #FFE0CC (dark #3D2A1F) because it is the only, always selected, item.

**Right column**: padding 0 40, min width 835, own scrollbar (12 px).
1. `#MenuArea`, 140 px high: two cards, each 253 x 101, border 1 px, radius 12, gap 16, icon 56 px; hover border #FF8F4A (dark #E67A2E), background #FFF0E5 (dark #3D2A1F).
   - "New Project" / "Create new project" (#A8A8A8), icon `img/i4.svg` => new project, goes to Prepare. [web]
   - "Open Project" / "3mf", icon `img/i5.svg` => file dialog for a project. [web]
   - The third card "3D Model / Download 3D Models" is commented out in the HTML (index.html:71). Do not show it.
2. Row title "Recently opened" (bold, 30 px line) + button "Clear all" (Regular/Window style, 20 px left margin; hidden when the list is empty).
3. `#FileList`: wrapped tiles 184 px wide, margin 8: thumbnail 184 x 184, radius 8, cover fit, grey #E4E4E4 (dark #36363C) behind it, `img/d.png` when there is no picture; file name (ellipsis; tooltip = full path); date line #A8A8A8 "YYYY-MM-DD HH:MM:SS" (file modification time) or "File is missing".
   - Left click opens the file. If it is gone: box "The project is no longer available." title "Error"; the default button removes it from the list (MainFrame.cpp:4381-4408).
   - Right click: context menu at the mouse (kept 24 px inside the window): "Remove" (icon `img/remove.svg`, hover `remove2.svg`), "Open Containing Folder" (`img/open_folder.svg`, hover `open_folder2.svg`). Item hover: background #FF8F4A, white text.
   - "Open Containing Folder" [no]: no folder access. Leave it out or disable it.
   - Order: newest first. Maximum: Preferences "Maximum recent files" (18). STL/STEP files are added only with "Add STL/STEP files to recent files list" on (off).
   - Browser version: keep the project file itself (IndexedDB/OPFS) plus its thumbnail; or a FileSystemFileHandle in Chromium. [web]

Not in this fork: "Online Models"/staff picks (`#HotModelArea`, `modelmall_model_advise_get`: handler commented out, GUI_App.cpp:4855-4874), Mall and Manual boards (CSS only), Orca Cloud account box.

### 3.2 Messages between page and host

The page calls `SendWXMessage(json)`; the host answers with `window.postMessage(json)` which the page replaces by `HandleStudio` (home.js, last line). `SendWXMessage` does nothing unless the user agent contains `BBL-Slicer` (globalapi.js `IsInSlicer`).

Page => host `command`: `get_bambu_login_info`, `get_recent_projects`, `modelmall_model_advise_get` (ignored), `homepage_newproject`, `homepage_openproject`, `homepage_open_recentfile {data.path}`, `homepage_delete_recentfile {data.path}`, `homepage_delete_all_recentfile`, `homepage_explore_recentfile {data.path}`, `homepage_bambu_login_or_register`, `homepage_bambu_logout`, `begin_network_plugin_download`, `get_web_shortcut {key_event:{key,ctrl,shift,cmd}}` (page swallows all keys and forwards Cmd/Ctrl shortcuts to the main window).

Host => page: `get_recent_projects {response:[{project_name,path,time,image}]}` (`image` = data URL of the 3MF thumbnail, sent for new entries only; page caches by path), `cloud_providers_info {data.providers}`, `studio_bambu_userlogin {data:{name,avatar}}`, `studio_bambu_useroffline`, `network_plugin_installtip {show}`, `studio_clickmenu`, `SetLoginPanelVisibility`.

While slicing, new/open shows "new or open project file is not allowed during the slicing process!" title "Open Project" (GUI_App.cpp `request_open_project`).

### 3.3 Reuse
`resources/web/homepage/index.html`, `css/*`, `img/*`, `js/home.js`, `../include/global.css`, `../include/globalapi.js`, `../include/jquery-2.1.1.min.js`, `../include/json2.js`, `../include/swiper/*`, `../data/text.js` can be served **unchanged** in an iframe. Needed shim, before `globalapi.js` runs:
- `window.wx = { postMessage: msg => parent.handleHome(JSON.parse(msg)) }`;
- `IsInSlicer()` must return non-null (override it after `globalapi.js`, or define the user agent) and dark mode is chosen by `navigator.userAgent` matching /dark/i every second (`ExecuteDarkMode`), so override `ExecuteDarkMode` with `matchMedia('(prefers-color-scheme: dark)')`;
- language comes from `?lang=ko_KR` (default file language `en`).
- `window.postMessage` is overwritten by the page: call `iframe.contentWindow.postMessage(obj)` directly (same origin).

Note: index.html links `css/dark.css` statically and `ExecuteDarkMode` removes or adds it.

## 4. Device tab, Bambu printer (MonitorPanel, Monitor.cpp)

Everything that shows or changes the state of a printer is **[no]**: it needs the native Bambu network plug-in (MQTT/FTP to the LAN, or the Bambu account). What the web app can show identically is the shell in its "No printer" state, described here, which is also what a new Mac user sees. [web] = the static shell.

### 4.1 Frame (Monitor.cpp:115-260, Tabbook.cpp:20-240)
- Optional notice bar on top (Monitor.cpp `build_connect_notice`): background #3A3326, text #F2D9A6 wrapped at 720: "Bambu Lab firmware only accepts print jobs and controls (temperature, movement, fans) from other slicers through Bambu Connect. Status shows here as usual. To print, use "Print with Bambu Connect"." Buttons (Compact): "Open Bambu Connect" (Confirm), "Dismiss" (Regular; stores `bambu_connect_notice_dismissed`=1). Shown only for a selected cloud printer. [no]
- Left column 220 wide, background #FEFFFF / #242428:
  1. Printer header, 50 px high (Widgets/SideTools.cpp:120-230). No printer: background brand orange #FF8F4A / #E67A2E; at x=15 icon `tab_monitor_active` 20 px, +15 `monitor_none_arrow` 14 px, +6 white text "No printer" (Body_14), `monitor_none_add` 14 px near the right edge. With a printer: background #FEFFFF, `printer` 16 px, `monitor_arrow` 14 px, name in #262E30, signal icon 18 px right (`monitor_signal_no|weak|middle|strong`, `monitor_network_wired`). Hover: 1 px orange outline. Click: printer list (4.2).
  2. Server error bar, hidden by default: 25 px, background #FF6F00, white link "Failed to connect to the server" (https://wiki.bambulab.com/en/software/bambu-studio/failed-to-connect-printer) and an expand icon `monitir_err_open/close`; expanded box background #FFE8D6 with "Check the status of current system services", code, desc, info in #909090.
  3. Side tabs, each 220 x 46, Body_14 (selected: bold, background #FFE0CC / #3D2A1F), arrow icon `monitor_arrow` 14: **Status**, **Storage**, **Firmware**, **Assistant(HMS)** (red dot when there are unread messages).
  4. Footer, margin 18, Body_10, #808080: "Network plug-in v%s". Only when the plug-in is loaded; leave out in the web app.
- Right: the selected page.

### 4.2 Printer list popup (SelectMachinePop.cpp:309-640)
216 x 364, border grey #CECECE, list 212 x 360 white. Rows 190 x 35. Order: title "My Device" with a line, my printers (icon, name, "(LAN)" suffix, status tooltips Online / Busy / Offline), "Bind with Pin Code", "Bind with Access Code", title "Other Device" with a line, others, link "Can't find my devices?" (same wiki URL, Body_12, centred). Windows also has a "Search" field on top. All [no]; the popup can open empty with the two titles and the link.

### 4.3 Status page (StatusPanel.cpp:1304-2165)
Background #EEEEEE / #4C4C55, 10 px gaps all around and between the columns; scrolls. Title bars 36 px high, background #F8F8F8 / #36363C, text #6B6B6B / #818183, left margin 17.

**Left column** (min 574 wide, grows):
- Title "Camera"; right side icons 38 x 24: `camera_switch` (hidden unless a custom source is set), storage `sdcard_state_no|normal|abnormal` ("Storage" / "No Storage" / "Storage Abnormal"), timelapse (hidden), recording `monitor_recording_*` ("Video"), Go Live (hidden), `camera_setting` ("Camera Setting"). `_dark` variants in dark mode. Disabled without a printer.
- Video area, min 574 x 288, grows; media bar 40 px with play button and status text.
- 10 px gap, then title "Printing Progress" and card (white): thumbnail 120 x 120 (`monitor_placeholder`), "N/A" name (Body_13, #2C2C2E), time icon + "0m", weight icon + "0g" (Body_12, #686868), progress bar 8 px high, percent "0" Head_18 + "%" Body_11 in orange, "Layer: N/A" and "N/A" remaining in #929292 12 px, buttons pause `print_control_pause` and stop `print_control_stop` (hover versions), "Parts Skip" hidden.

**Right column**, white, fixed 586 + margins:
- Title "Control"; buttons (Confirm/Window) "Printer Parts", "Print Options" (hidden until supported), "Safety Options" (hidden until supported), "Calibration". All disabled without a printer.
- Box 1 (586 wide, border #EEEEEE, radius 5), three columns with 1 px lines:
  - Temperatures, each value "_" when unknown: nozzle (`monitor_nozzle_temp`, 145 x 48), bed (`monitor_bed_temp`, 125 x 52), chamber (`monitor_frame_temp`, read only). Below: fan button 132 x 51 (`monitor_fan_off` 22), then speed (`monitor_speed` 24, "100%") and "Lamp" (`monitor_lamp_off` 24), 66 x 51 each, Head_13. Typed limits: nozzle 20-300, bed 20-120, chamber 20-60.
  - Axis wheel 258 x 258: outer ring radius 105 (10 mm), inner 58 (1 mm), centre 23 (`monitor_axis_home` 32), labels Y, -X, -Y, X, +10, +1, -1, -10. Under it a row of 44 x 40 buttons: up 10, up 1, text "Bed", down 1, down 10 (icons `monitor_bed_up/down`, #EEEEEE for 10 and #CECECE for 1).
  - Extruder 143 wide: button up 40 x 40 (`monitor_extruder_up`), picture 45 x 112 (`monitor_extruder_empty_load`), button down, label "Extruder" #6B6B6B Body_13.
  - Disabled text colour #ACACAC; hover border #FF8F4A; pressed #ACACAC.
- Box 2 (586 wide): AMS control, hidden without AMS. Box 3: "Filament loading..." steps, hidden.

Dialogs reached from here (stop print: "Cancel print" / "Are you sure you want to stop this print?" Yes/No; speed list Silent, Standard, Sport, Ludicrous; lamp warning "Turning off the lights during the task will cause the failure of AI monitoring, like spaghetti detection. Please choose carefully." Keep it On / Turn it Off; print rating) are all [no].

### 4.4 Storage page (MediaFilePanel.cpp:24-145)
Background #EEEEEE. Top row: left group Year | Month | All Files (All selected); centre pill Timelapse | Video | Model; right Delete, Download, Select, Refresh (Delete/Download hidden until selecting). Body: centred icon `media_failed` and text "No printers." Then: "Please confirm if the printer is connected.", "Initializing...", "Connecting...", "Loading file list...", "No files", "Load failed". [no] beyond the empty state.

### 4.5 Firmware and Assistant(HMS)
Firmware (UpgradePanel.cpp): printer picture, "Model:", "Serial:", "Version:", button "Update firmware", link "Release Note"; states Updating / Update failed / Update successful. HMS (HMSPanel.cpp): scrolling list of messages, empty without a printer. [no]; empty pages in the web app.

### 4.6 Device tab, any other printer (PrinterWebView.cpp)
The whole tab is a web view of the printer's own web page. Rule for the address (Utils/PrintHost.cpp:35-56, MainFrame.cpp:4448-4462): `print_host_webui` of the printer preset, else `print_host` (http:// added when there is no scheme); an `X-API-Key` header is added only for PrusaLink and PrusaConnect. With no address (Plater.cpp:2568), it shows `resources/web/orca/missing_connection.html`: heading "Printer Connection", "Please set up your printer connection to view the device.", picture `setup_connection.gif`. Korean: "프린터 연결", "장치를 보려면 프린터 연결을 설정하세요.".
- The missing-connection page can be reused as is. [web]
- The printer page itself: [no] in general. An https site may not embed http://192.168.x.x (mixed content), most printer UIs refuse framing, and the API key header cannot be injected. Possible replacement: an "Open printer page" link in a new tab, using the same address rule. [web]

## 5. Multi-device tab (MultiMachinePage.cpp, MultiMachineManagerPage.cpp, MultiTaskManagerPage.cpp, SendMultiMachinePage.cpp)

[no] as a working feature (sends jobs to several Bambu printers through the native plug-in). The empty shell can be drawn. [web]

Same left side-tab column as section 4 without a printer header: **Device**, **Task Sending**, **Task Sent**. Page background #EEEEEE, white panel with 10 px margin.

**Device**: 16 px, right-aligned button "Edit Printers" (Confirm/Window) in a 900 wide row; table head 900 x 50 background #EEEEEE, Body_13, 15 px left padding: "Device Name" (180, sortable, icon `toolbar_double_directional_arrow`), "Task Name" (180), "Device Status" (320, sortable), "Actions" (180). Empty: 50 px below, centred Head_20 #323A3D "Please select the devices you would like to manage here (up to 6 devices)" and 16 px below "Add" (Confirm/Window); head and "Edit Printers" are shown only when there are devices. Rows 900 x 50: name ("(Offline)" suffix), task or "No task", state (Idle black, Printing Finish green #00AE42, Printing Failed red #D01B1B, Printing: "NN%  |  -1h2m" with a 10 px bar #009688 on #E9E9E9), "View" 90 x 38 radius 6. Pager below when more than one page: `go_last_plate`, "1 / N", `go_next_plate`, number field 50, "Go" 25 x 25.
"Edit Printers"/"Add" => dialog "Edit multiple printers": label "Select connected printers (0/6)", list 400 x 300 with check boxes; more than 6: "The maximum number of printers that can be selected is 6".

**Task Sending**: table 900: check box 40, "Task Name" 180, "Device Name" 150 (sort), "Task Status" 170 (sort), "Info" 230, "Sent Time" 180 (sort), "Actions". Empty text "There are no tasks to be sent!". Footer: selected count, "Stop".
**Task Sent**: same, 1100 wide, empty text "No historical tasks!", loading "Loading...", footer "Pause", "Resume", "Stop".
States (MultiMachine.cpp:140-196): Pending, Sending, Sending Finish, Sending Cancel, Sending Failed, Printing, Print Success, Print Failed, Removed, Idle.

**Send dialog** "Send to Multi-device" (opened from the print button drop-down, "Send to Multi-device"): plate thumbnail and name with rename, "Filament" (Use External Spool | Use AMS), "Select Printers" table (Device Name 250, Device Status 250, AMS Status), "Printing Options" (Bed Leveling, Timelapse, Flow Dynamic Calibration), "Send Options": "Send to [3] printers at the same time. (It depends on how many devices can undergo heating at the same time.)", "Wait [5] minute each batch. (It depends on how long it takes to complete the heating.)", button "Send". Config keys `max_send`=3, `sending_interval`=5. [no]

## 6. Calibration

Two separate things: the **Calibration menu** (local test prints, works for every printer in the engine; the important part for the web) and the **Calibration tab** (guided calibration on a connected Bambu printer).

### 6.1 Calibration tab frame (CalibrationPanel.cpp:455-500)
Same left column as the Device tab (section 4.1: printer header, side tabs 220 x 46). Side tabs: **Flow Dynamics Calibration**, **Flow Rate Calibration**. The third, Max Volumetric Speed Calibration, is commented out (CalibrationPanel.cpp:484): do not show. Page content: 25 px margin, white, scrolls, text blocks 1000 px wide.

Without a connected printer both tabs show their start page (6.2) and the action buttons are disabled. That state is buildable. [web] Everything after the start page needs a connected Bambu printer. [no]

### 6.2 Start pages (CalibrationWizardStartPage.cpp, CalibrationWizardPage.cpp:409-460, 690-770)
Common: caption Head_20 + at the right link "Wiki Guide", 35 px below. Titles Head_14, text Body_14, blocks separated by 25 px. Bottom action bar: background #3B4446 / #2D2D30, buttons right aligned with 5 px margins, #FFFFFF-style panel buttons.

**Flow Dynamics Calibration** (`:81-151`), in order: "When do you need Flow Dynamics Calibration" + text; two pictures 350 high, 20 px apart `cali_page_before_pa.png`, `cali_page_after_pa.png` (`_CN` only for zh-cn); "How to use calibration result?" / "You could change the Flow Dynamics Calibration Factor in material editing" + help icon `cali_page_caption_help.svg` 24 px whose hover shows `cali_fdc_editing_diagram.png` 206 high; "About this calibration" + text. Buttons in order: "Manage Result", "Manual Calibration" (tip "Result can be read by human eyes."), "Auto-Calibration" (tip "We would use Lidar to read the calibration result").
Wiki: `get_calibration_wiki_page(Calib_PA_Line)`.

**Flow Rate Calibration** (`:206-291`): "When to use Flow Rate Calibration" + text; picture `cali_page_flow_introduction.png` 350 high; paragraph "In addition, Flow Rate Calibration is crucial for foaming materials like LW-PLA..."; "About this calibration" + text; "Auto-Calibration" + text. Buttons: "Manual Calibration", "Auto-Calibration".

The full paragraphs (EN and KO) are in Appendix K, group "Calibration tab".

### 6.3 Later pages (for reference, all [no])
Step bar "Preset - Calibration - Record Factor" (flow rate manual: "Preset - Calibration1 - Calibration2 - Record Factor"). Preset page: method Line | Pattern, nozzle diameter and flow, "Plate Type", "Filament For Calibration", "From k Value / To k Value / Step value", printing parameters, "Calibrate". Printing page with progress (section 4.3 task card). Save page: "Factor K", "Factor N", "Name", or "Fill in the value above the block with smoothest top surface", "Skip Calibration2", "Save to Filament Preset", "Finish". Strings: CalibrationWizardPresetPage.cpp, CalibrationWizardSavePage.cpp. The picture files are `fd_*`, `flow_rate_calibration_*` in `resources/images`.
Leaving a running calibration: "Are you sure to cancel the current calibration and return to the home page?".

### 6.4 Calibration menu dialogs (calib_dlg.cpp)

**Common look.** Modal, white, text #363636, Body_14, 10 px outer margin. Groups are titled boxes (LabeledStaticBox, title Head_14). Radio rows: `radio_on.svg`/`radio_off.svg` (+`_hover`), 4 px above and below, 10 px between columns; arrow keys move the choice. Label column width = widest label + 10; fields 120 wide with the unit inside at the right; 2 px cell margins. Bottom row: link "Wiki Guide" 20 px from the left, one Confirm/Choice button "OK" at the right. There is no Cancel button: close with the window's X or Esc. Notes are rgb(128,128,128). Warnings are a message box with OK. The dialogs for Temperature, Max flowrate, Pressure advance, Flow ratio, Retraction and VFA are kept between openings (last values stay; PA resets on every show); Cornering and Input Shaping are created fresh each time.

**Common action on OK** (Plater.cpp:12886-13850): start a new project named as below (asks to save the current one first), switch to Prepare, load a model from `resources/calib/...`, change presets/object settings as listed (they show as unsaved changes), cut the model to the needed height, and store `Calib_Params` in the Print. The next slice then writes the varying commands per layer (GCode.cpp:4552-4622). Loading any other file resets the calibration mode to none (Plater.cpp:5984).

**Engine work needed [engine], once for all:** a command `calibrate {mode, start, end, step, print_numbers, accelerations[], speeds[], freqStartX, freqEndX, freqStartY, freqEndY, shaper_type, test_model, pass, pattern}` that (1) loads the bundled model, (2) applies the settings, (3) cuts at the height, (4) calls `Print::set_calib_params(params)` before slicing (Print.cpp:418) and clears it on the next new project/load. Only step 4 is really missing: `calib.cpp`, `Format/DRC.cpp` and libdraco are already compiled into the wasm engine, and the commands `load_file`, `set_options`, `set_object_options`, `transform`, `cut` and `slice` exist. So the smallest change is an optional `calib` object on `slice`; steps 1-3 can be done from JS with the values below. Serve `resources/calib` (2.2 MB, nine `.drc` and the flow 3MF files) with the site, loaded on demand. The per-layer G-code is already in libslic3r. PA Pattern also needs `CalibPressureAdvancePattern::generate_custom_gcodes` written into `model.plates_custom_gcodes` before slicing (Plater.cpp:13113-13150). Everything is C++ that has no wx dependency except the Plater glue.

#### 6.4.1 Temperature - title "Temperature calibration" (:345-525; Plater.cpp:13402)
Group "Filament type", two columns of radios: PLA, ABS/ASA, PETG, PCTG, TPU, PA-CF, PET-CF, Custom. Group "Settings": "Start temp: " 230 °C, "End temp: " 190 °C, "Temp step: " 5 °C (disabled).
Choosing a type sets start/end: PLA 230/190, ABS/ASA 270/230, PETG 250/230, PCTG 280/240, TPU 240/210. **Existing bug to keep or fix deliberately:** the code's list still has "TPU for AMS" between TPU and PA-CF, so PA-CF gives 240/210, PET-CF gives 320/280 and Custom gives 320/280 (enum :332-343 against the radio list :358).
On leaving a field: outside 155-500 => box "Supported range: 170℃ - 500℃" and clamp; rounded down to a multiple of 5. On OK: invalid if start > 500, end < 155, end > start - 5 => "Please input valid values:\nStart temp: <= 500\nEnd temp: >= 155\nStart temp >= End temp + 5".
Wiki https://www.orcaslicer.com/wiki/temp_calib. Project "Nozzle temperature test"; model `temperature_tower/temperature_tower.drc`, blocks 10 mm per 5 °C from 500 °C down; keep the slice between start and end; scale by nozzle/0.4.
Settings: printer `resonance_avoidance`=0; filament `nozzle_temperature(_initial_layer)`=start; object `layer_height`=nozzle/2, `brim_type`=outer_only, `brim_width`=5, `brim_object_gap`=0, `alternate_extra_wall`=0, `seam_slope_type`=none, `overhang_reverse`=0, `precise_z_height`=0; process `enable_wrapping_detection`=0, `initial_layer_print_height`=nozzle/2.

#### 6.4.2 Max flowrate - "Max volumetric speed test" (:536-638; Plater.cpp:13482)
"Settings": "Start volumetric speed: " 5, "End volumetric speed: " 20, "Step: " 0.5, unit mm³/s. Valid: start > 0, step > 0, end >= start+step, else "Please input valid values:\nstart > 0\nstep >= 0\nend > start + step". Wiki .../volumetric_speed_calib.
Project "Max volumetric speed test"; `volumetric_speed/SpeedTestStructure.drc`; scaled in X to bed width - 10 when too wide. line_width = nozzle x 1.75, layer = nozzle x 0.8; printer `max_layer_height` raised if lower. Filament `filament_max_volumetric_speed`=200, `slow_down_layer_time`=0; printer `resonance_avoidance`=0; object `enable_overhang_speed`=0, `wall_loops`=1, `alternate_extra_wall`=0, `top/bottom_shell_layers`=0, `sparse_infill_density`=0 %, `outer_wall_line_width`=line_width, `layer_height`=layer, `brim_type`=outer_and_inner, `brim_width`=5, `brim_object_gap`=0, `precise_z_height`=0; process `timelapse_type`=traditional, `spiral_mode`=1, `max_volumetric_extrusion_rate_slope`=0, `enable_wrapping_detection`=0. Cut height = (end - start + 1)/step. The params are divided by mm³/mm x flow ratio to become speeds.

#### 6.4.3 Pressure advance - "PA Calibration" (:83-335; Plater.cpp:12886-13240)
Group "Extruder type": DDE | Bowden (row). Group "Method": PA Tower | PA Line | PA Pattern (row). "Settings": "Start PA: ", "End PA: ", "PA step: ", "Print numbers" [check], "Accelerations: " (tip "Comma-separated list of printing accelerations"; digits and commas), "Speeds: " (tip "Comma-separated list of printing speeds").

| Method | Start | End | Step | Print numbers | Accel/Speeds |
|---|---|---|---|---|---|
| Tower (default) | 0 | 0.1 | 0.002 | off, disabled | disabled |
| Line | 0 | 0.1 | 0.002 | on, enabled | disabled |
| Pattern | 0 | 0.08 | 0.005 | on, disabled | enabled |
| Bowden, any | 0 | 1.0 | 0.02 (Pattern 0.05) | same | same |

Every change of type or method resets the values. Errors: "Please input valid values:\nStart PA: >= 0.0\nEnd PA: > Start PA\nPA step: >= 0.001"; and if min(accel) <= max(speed): "Acceleration values must be greater than speed values.\nPlease verify the inputs.". Wiki .../pressure_advance_calib. Project "Pressure Advance Test".
All: process `overhang_reverse`=0, `precise_z_height`=0; printer `resonance_avoidance`=0.
- Line: `pressure_advance/pressure_advance_test.drc`; lines are drawn by the G-code writer (GCode.cpp:3031).
- Tower: `tower_with_seam.drc`; filament `slow_down_layer_time`=1; object: `alternate_extra_wall`=0, `outer/inner_wall_speed`=`CalibPressureAdvance::find_optimal_PA_speed(...)`, `seam_position`=back, `wall_loops`=2, `top/bottom_shell_layers`=0, `sparse_infill_density`=0 %, `brim_type`=ear, `brim_object_gap`=0, `brim_ears_max_angle`=135, `brim_width`=6, `seam_slope_type`=none; process `max_volumetric_extrusion_rate_slope`=0, `enable_wrapping_detection`=0; cut to ceil((end-start)/step)+1 mm.
- Pattern: one handle cube per speed x acceleration, arranged over plates, named `pa_pattern_<speed>_<accel>`; settings in Plater.cpp:12911-13110 and `SuggestedConfigCalibPAPattern` (calib.hpp:281: `initial_layer_speed`=30, `line_width`=112.5 %, `initial_layer_line_width`=140 %, `skirt_loops`=0, `wall_loops`=3, `brim_type`=no_brim). Notices: "INFO:\nNo accelerations provided for calibration. Use default acceleration value N mm/s²", "INFO:\nNo speeds provided for calibration. Use default optimal speed N mm/s".

#### 6.4.4 Flow ratio - "Flow Ratio Calibration" (:1455-1546; Plater.cpp:13242-13400)
Group "Calibration Test Type" (one column): Pass 1 (Coarse), Pass 2 (Fine), **YOLO (Recommended)** (default), YOLO (Perfectionist). Group "Top Surface Pattern": combo with 24 px icons: "Archimedean Chords" (`param_archimedeanchords.svg`, default), "Monotonic" (`param_monotonic.svg`). Wiki .../flow_ratio_calib.
Files: `filament_flow/flowrate-test-pass1.3mf`, `flowrate-test-pass2.3mf`, `Orca-LinearFlow.3mf`, `Orca-LinearFlow_fine.3mf`. Projects "Flowrate Test - Pass1|2", "Orca YOLO Flow Calibration" (+ " - Perfectionist version").
Scale: xy = nozzle/0.6 only when > 1.2; z = (first_layer + 9 x layer)/2, layer = nozzle/2, first_layer = max(profile, layer). Per object: 27 keys (Plater.cpp:13296-13322); `print_flow_ratio` from the object name `flowrate_<n>` (leading m = minus): linear (ratio + n)/ratio, else 1 + n/100. Process: `layer_height`, `alternate_extra_wall`=0, `initial_layer_print_height`, `reduce_crossing_wall`=1, `enable_wrapping_detection`=0, `max_volumetric_extrusion_rate_slope`=0. No `Calib_Params`: this one needs only model loading, scaling and settings, so it is possible with today's 3MF loader and `set` commands. [web]

#### 6.4.5 Retraction - "Retraction" (:751-852; Plater.cpp:13557)
"Start retraction length: " 0, "End retraction length: " 2, "Step: " 0.1, mm. Valid: start >= 0, step > 0, end >= start+step; same message as 6.4.2. Wiki .../retraction_calib. `retraction/retraction_tower.drc`; layer 0.05/0.1/0.2 for nozzle <=0.1/<=0.2/else; printer `resonance_avoidance`=0, `use_firmware_retraction`=0; object `wall_loops`=2, `top_shell_layers`=0, `bottom_shell_layers`=3, infill 0 %, `layer_height`, `alternate_extra_wall`=0, `seam_position`=aligned, `wall_sequence`=inner wall/outer wall, `overhang_reverse`=0, `precise_z_height`=0; process `initial_layer_print_height`=layer. Cut at 1.4 + (end-start)/step mm.

#### 6.4.6 Cornering - "Cornering test" (:1269-1451; Plater.cpp:13787)
Group "Test model": Ringing Tower, Fast Tower, SCV-V2. Group "Cornering settings": "Start: ", "End: ". Marlin 2 with `machine_max_junction_deviation` > 0: 0.000 to 0.250 mm, max 0.3, warning above 0.25. Otherwise 1.000 to 15.000 mm/s, max 100, warning above 20. Notes: "Note: Lower values = sharper corners but slower speeds." plus a Marlin 2 / RepRap note depending on `gcode_flavor`. Errors "Please input valid values:\n(0 <= Cornering <= %s)", "NOTE: High values may cause Layer shift (>%s)" (then continues). Wiki .../cornering_calib. Models `input_shaping/ringing_tower.drc`, `input_shaping/fast_tower_test.drc`, `cornering/SCV-V2.drc`. Settings Plater.cpp:13806-13840 (spiral mode, 200 mm/s, 2000 mm/s²).

#### 6.4.7 Input Shaping Frequency - "Input shaping Frequency test" (:857-1070; Plater.cpp:13662)
"Test model": Ringing Tower, Fast Tower. "Input shaper type" (3 columns): Klipper Default, ZV, MZV, ZVD, EI, 2HUMP_EI, 3HUMP_EI; RepRap Default, MZV, ZVD, ZVDD, ZVDDD, EI2, EI3, DAA; Marlin 2 ZV; others Default (Tab.cpp:5280; labels are the raw enum values of `input_shaping_type`, "Disable" left out). Note by flavor: Marlin "Marlin version => 2.1.2\nFixed-Time motion not yet implemented."; Klipper "Klipper version => 0.9.0"; RepRap "RepRap firmware version => 3.4.0\nCheck your firmware documentation for supported shaper types."; else "Please ensure the selected type is compatible with your firmware version.".
"Frequency settings": "X Start / End: " 15 | 110 Hz, "Y Start / End: " 15 | 110 Hz (RepRap: one row "Frequency (Start / End): "), "Damp: " 0.150. Note "Recommended: Set Damp to 0.\nThis will use the printer's default or saved value.". Errors "Please input valid values:\n(0 < FreqStart < FreqEnd < 500)", "Please input a valid damping factor (0 < Damping/zeta factor <= 1)". Wiki .../input_shaping_calib. Settings Plater.cpp:13680-13712 (spiral mode, 200 mm/s, 20000 mm/s², layer 0.2).

#### 6.4.8 Input Shaping Damping - "Input shaping Damp test" (:1075-1264; Plater.cpp:13725)
Same first two groups (default note "Check firmware compatibility."). "Frequency settings": "Frequency X / Y: " 30 | 30 Hz (RepRap: one field "Frequency: "), "Damp Start / End: " 0.000 | 0.400. Note "Note: Use previously calculated frequencies.". Errors "Please input valid values:\n(0 < Freq < 500)", "Please input a valid damping factor (0 <= DampingStart < DampingEnd <= 1)".

#### 6.4.9 VFA - "VFA test" (:641-746; Plater.cpp:13615)
"Start speed: " 40, "End speed: " 200, "Step: " 10, mm/s. Valid: start > 10, step > 0, end >= start+step: "Please input valid values:\nstart > 10\nstep >= 0\nend > start + step". Wiki .../vfa_calib. `vfa/vfa.drc`; speed changes every 5 mm; cut at 5 x ((end-start)/step + 1). Printer `resonance_avoidance`=0, `input_shaping_emit`=1, `input_shaping_type`=Disable; filament `slow_down_layer_time`=0; process `enable_overhang_speed`=0, `timelapse_type`=traditional, `wall_loops`=1, `alternate_extra_wall`=0, `top_shell_layers`=0, `bottom_shell_layers`=1, infill 0 %, `detect_thin_wall`=0, `spiral_mode`=1, `enable_wrapping_detection`=0, `precise_z_height`=0; object brim outer_only 3 mm gap 0.

## 7. Preferences (Preferences.cpp)

Dialog "Preferences", min 640 x 640, caption + close box, no OK/Cancel: every change is saved at once (`app_config`). [web] in localStorage.
- Tab row on top (5 px above/below), Body_14, #6B6B6C, selected bold #363636; line under it #CECECE. Tabs: **General, Control, Graphics, Online, Associate (Windows only), Smart Print, Developer**.
- Page scrolls. Section title: Head_14 with a line, left margin 15, 6 px above/below. Row: left margin 25, label 280 wide Body_14 #363636 (wraps, tooltip = description or label), then 5 px, control: check box 18 px, combo 120 wide, field 120 wide, button 120 x 26. Row gap 4 px. Units and suffix text Body_14 after the control.

"Does nothing in a browser" means: show it only if exact visual parity is wanted; otherwise leave it out.

### 7.1 General
| Section / option | Control, choices | Default (key) | Effect | Tag |
|---|---|---|---|---|
| **Settings** Language | native choice, sorted by English name; labels in own language (한국어, 日本語, Deutsch, Español, Français, 中文(简体), 中文(繁體), italiano, Magyar, Nederlands, Polski, Português (Brasil), Русский, Svenska, Tiếng Việt, Lietuvių, Turkish, Ukrainian, Czech, Catalan, English) | empty = system language (`language`) | unsaved project: "This project has unsaved changes. Do you want to save before continuing?"; then "Switching the language requires application restart.\n\nDo you want to continue?" OK/Cancel; rebuilds the window | [web] |
| Units | Metric (mm, g) / Imperial (in, oz) | Metric (`use_inches`=0) | sizes and weights | [web] |
| Default page | Home / Prepare | Home (`default_page`=0) | page at start | [web] |
| Enable dark mode | check, **Windows only** | off | theme | on Mac follows the system; web: follow `prefers-color-scheme` |
| Allow only one VerSlicer instance | check | on (`single_instance`) | also hides "New Window" | [no] tabs are the browser's |
| Show splash screen | check | on | section 10.1 | [web] |
| Show shared profiles notification | check | on | section 13.5 | [web] |
| Downloads folder: | grey path + button "Browse ..." | OS downloads | target for downloads | [no] browser decides (Chromium: File System Access) |
| **Project** Load behaviour | Load All / Ask When Relevant / Always Ask / Load Geometry Only | Ask When Relevant | opening a 3MF | [web] |
| Maximum recent files | digits, 0-999 | 18 | recent list | [web] |
| Add STL/STEP files to recent files list | check | off | | [web] |
| Don't warn when loading 3MF with modified G-code | check | off | | [web] |
| Show options when importing STEP file | check | off | STEP dialog | [web] the page already converts STEP (`web/src/step.js`) |
| Auto backup | check + field "sec" 97 wide with `loop` icon | on, 10 | recovery copies | [web] IndexedDB |
| **Preset** Remember printer configuration | check | on | per-printer filament/process | [web] |
| Group user filament presets | All / None / By type / By vendor | None (1) | sidebar list | [web] |
| Optimize filaments area height for... | spin 8-99 "filaments" | 10 | sidebar | [web] |
| **Features** Multi device management (Requires restart) | check | on | section 5 tab | [no] |
| Smart Print assistant | check | **off** (`bambu_smart_print_enabled`, AppConfig.cpp:463) | section 9 | [web] |
| AI Coach suggestions | check | on | **no effect**: `is_enabled_for_current_mode()` returns false (AICoachController.cpp:66) | visual only |
| AI Coach: bed layout hints | check | shown off (key not set) | no effect, same reason | visual only |
| Keep Bambu Connect up to date | check | on | installs a Mac app | [no] |
| Quality level for Draco export | field "bits", 0 or 8-30 | 0 | DRC export | [engine] the Draco code is linked, an export command is missing |

### 7.2 Control
| Section / option | Control | Default | Tag |
|---|---|---|---|
| **Behaviour** Auto flush after changing... | All / Color / None (`all`, `color change`, `disabled`) | All | [web] |
| Auto arrange plate after cloning | check | on | [web] |
| **Slicing** Auto slice after changes | check + "sec" field (disabled when off) | off, 1 | [web] |
| Remove mixed temperature restriction | check; asks "Bed Temperature Difference Warning" Yes/No/Cancel with a wiki link; not Yes => off again | off | [web] |
| **Camera** Camera style | Default / Touchpad | Default | [web] |
| Orbit speed multiplier | 0.05-2.0, two decimals | 1.0 | [web] |
| Zoom to mouse position | check | off | [web] |
| Use free camera | check | off | [web] |
| Swap pan and rotate mouse buttons | check | off | [web] |
| Reverse mouse zoom | check | off | [web] |
| **Clear my choice on...** Unsaved projects / Unsaved presets / Synchronizing printer preset | button "Clear" (Alert) each | - | [web] |

### 7.3 Graphics
**Anti-aliasing**: MSAA Multiplier Disabled/2x/4x/8x/16x, default 4x, restart [web] (WebGL allows on/off only; three.js `antialias`, or a multisampled target); FXAA post-processing off [web]. **FPS**: FPS cap spin 0-240 "FPS" "(0 = unlimited)", 0 [web]; Show FPS overlay off [web].

### 7.4 Online
**Connection**: Login region Asia-Pacific/China/Europe/North America/Others (default Asia-Pacific; asks "Changing the region will log out your account." ) [no]; Stealth mode off (disables the two cloud rows below) [no] nothing is sent by the web app anyway; Network test button "Test ..." [no]. **Cloud Providers**: Enable Bambu Cloud on [no]. **Update & sync**: Check for stable updates only off [no, not needed]; Auto sync user presets (Printer/Filament/Process) off [no]; Update built-in Presets automatically. on [web] (profiles come with the site); Use encrypted file for token storage off (Linux on) [no]. **Filament Sync Options**: Filament sync mode "Filament & Color"/"Color only", Filament & Color [no] (AMS). **Network plug-in**: Enable network plug-in on (forced on at start in VerSlicer) [no]; Network plug-in version combo 180 wide: "02.03.00.62 (Latest)", "02.01.01.52", "02.00.02.50", "<legacy> (legacy)" [no].

### 7.5 Associate (Windows only) [no]
Associate 3MF/DRC/STL/STEP files; web links Printables.com, Makerworld.com, Thingiverse.com. Not on macOS. (An installed PWA could use `file_handlers`.)

### 7.6 Smart Print
The panel of section 9 in its "Preferences" layout (adds Connection status, Bambu Lab account, Assistant, Print history, Printer learning).

### 7.7 Developer
**Settings**: Developer mode off (shows the Developer level of settings) [web]; Skip AMS blacklist check off [no]; (Experimental) Keep painted feature after mesh change off [engine]. **Storage**: Allow Abnormal Storage off [no]. **Log Level**: fatal/error/warning/info/debug/trace, info [web, console only]. **Network plug-in**: button "Reload" [no]. The "Debug" group (SSL, host, "Debug save button") is not in release builds.

## 8. Setup wizard, printer and filament selection (WebGuideDialog.cpp, resources/web/guide)

Dialog 820 x 660 (`FromDIP`), centred, content is a web page; page body is capped at 820 x 660. Title "Setup Wizard" for the wizard pages, empty for pages 23 and 24.

### 8.1 Entry points
| From | Page | Notes |
|---|---|---|
| First start (`firstguide.finish` != "1" and only default printers) | 1 | window without close box; section 10 |
| Help > Setup Wizard | 1 | `ShowUserGuide`, GUI_App.cpp:4364 |
| Printer selection "Add/Remove presets", printer list entry (Plater.cpp:1803, PresetComboBoxes.cpp:1067/1092/1625) | 24 | printers only |
| Filament list "Add/Remove" (Plater.cpp:2262, PresetComboBoxes.cpp:930) | 23 | filaments only |

### 8.2 Page order
`1 welcome -> 11 region -> 21 printers -> 22 filaments -> 4orca stealth mode -> 5 plug-in -> finish`. Page 22 shows "Next" and hides "Finish" whenever `network_plugin_install` != '1'; the app sends "true", so 4orca and 5 always follow. Pages 0 (loading), 3 and 31 (improvement program), 6 (plug-in download) are not reached in this flow.

Common look: title area 12 % high, 28 px, #FF8F4A; content 76 %; button row 62 px high, right aligned, 15 px gaps, `ButtonTypeChoice`.

| Page | Content | Buttons | Tag |
|---|---|---|---|
| **1** | logo `resources/web/image/logo.png` 192 px, "Welcome to VerSlicer" (6 mm, orange), "VerSlicer will be setup in several steps. Let's start!" | Get Started | [web] |
| **11** | "Please select your login region"; `earth.png`; list 400 px, border 3 px #C7C7C7, rows 40 px: Asia-Pacific, China, Europe, North America, Others; selected orange | Next | [no] use: region only matters for the Bambu account. Skip this page in the web app or show it without effect |
| **21** | "Printer Selection" (8.3) | Back, Next | [web] |
| **22** | "Filament Selection" (8.4) | Back, Finish/Next | [web] |
| **4orca** | "Stealth Mode"; "This disables all cloud features, including Orca Cloud profile syncing. Users who prefer to work entirely offline can enable this option."; check "Enable Stealth Mode." | Back, Next | [no] nothing to disable |
| **5** | "Proprietary Plugins"; "Some printer vendors require proprietary plugins..."; "Please be aware that these plugins..."; check "Install Bambu Network plug-in" (ignored by VerSlicer, WebGuideDialog.cpp:640) | Back, Finish | [no] native plug-in |

Web app: run 1 -> 21 -> 22 -> finish (set `network_plugin_install:'1', network_plugin_compability:'1'` in the profile object; then page 22 shows "Finish" by itself).

### 8.3 Printer pages (21 wizard, 24 stand-alone)
- Top left (20,14): vendor list button (34 px, sidebar icon). It slides in a 220 px panel titled "Vendors" over a 30 % black cover; clicking a vendor scrolls to it.
- Next to it (66,14): search 34 px, expands on focus; "Search..."; matches every word in name + vendor. Typing anywhere focuses it.
- Top right: three layout buttons: list, small covers, large covers (default). Grid 4 columns (small covers 3).
- Vendor block: sticky banner #F4F4F4 with 2 px orange line, name 17 px ("BBL" is shown as "Bambu Lab", "Custom" as "Custom Printer" and first), "n / total", tri-state check box for the whole vendor.
- Card: 120 px cover, name without the vendor name, orange bar under it when selected (6 px); hover #FFE0CC and orange border, "?" badge with "Nozzle 0.2 · 0.4 · ..." after 0.8 s. A click toggles the whole model with all its nozzles.
- Scrolling snaps to the next row 600 ms after it stops.
- Pictures: `resources/profiles/BBL/<model>_cover.png` (240 px source).
- 21: "Back" -> 1, "Next" -> 22 (nothing happens with no printer selected; the notice "At least one printer must be selected." exists but the code path used does not show it).
- 24: "Create" (opens the Create Printer dialog), "Confirm" (saves, closes), "Cancel".

### 8.4 Filament pages (22 wizard, 23 stand-alone)
Four columns with a search field each: **Printer** (selected models), **Filament type** (order PLA, ABS, PET, TPU, PC first), **Vendor** (Generic first), and the result list. "All" on top of each. Result column: "Filter items" field, state filter (Checked/Unchecked), counter "12 / 300 [25]", "Select visible" (or "Select filtered") + buttons "All" and "Clear all". Items: filament name up to "@", generic first; a filament is offered when one of its compatible printers is selected. Nothing selected at start: the models' default materials are ticked. Finish with none: notice "Error / At least one filament must be selected. / Do you want to use default filament ?" Yes | No.
23 has two tabs instead of a title: "System Filaments" (the columns) and "Custom Filaments": button "Create New" and a list of own filaments with an edit icon (`resources/web/image/edit.svg`); names may start with "[Action Required] ". Buttons "Confirm", "Cancel".

### 8.5 Data and messages
Page => host: `request_userguide_profile`, `save_region {region}`, `save_userguide_models {data:{<model>:{model}}}`, `save_userguide_filaments {data:{filament:[names]}}`, `save_stealth_mode {data.action yes|no}`, `network_plugin_install {data.action}`, `user_guide_finish`, `user_guide_cancel`, `user_guide_create_printer`, `request_custom_filaments`, `create_custom_filament`, `modify_custom_filament {id}`, `close_page`.
Host => page: a direct call `HandleStudio(obj)`: `response_userguide_profile {response}`, `userguide_profile_load_finish`, `update_custom_filaments {data:[{id,name}]}`.
`response` (WebGuideDialog.cpp:1284-1640):
```
{ model:   [{model, name, vendor, nozzle_diameter:"0.4;0.2", materials:"A;B", cover:<path>, nozzle_selected:""|"0.4;0.2"}],
  machine: {<preset>:{model, nozzle}},
  filament:{<preset>:{name, vendor, type, models:"[<model>++<nozzle>][...]", selected:0|1}},
  process:[], region, network_plugin_install, network_plugin_compability, stealth_mode }
```
Build this file at build time from `resources/profiles/*.json` (the web build already makes `web/public/data/printers.json` and `covers/`). [web] No new engine command is needed; the chosen presets are stored in the browser and used to filter the preset lists from the `presets` command.
Saving a model ticks its default materials. After "finish": presets are reloaded, `firstguide.finish`=1, Prepare shows the first chosen printer.

### 8.6 Reuse
All of `resources/web/guide/{1,11,21,22,23,24,4orca,5}`, `guide/css`, `guide/js`, `resources/web/include`, `resources/web/data/text.js`, `resources/web/image` can be used **unchanged** in an iframe 820 x 660, with the same shim as section 3.3 (`window.wx.postMessage`, `IsInSlicer`, dark mode). `cover` must be a URL. Remove `test.js` files from the site. Texts without a `tid` ("Search...", "Vendors", "Nozzle", "Filter items", "Checked", "Unchecked", "Select visible", "Create", "No items") are English in every language on the desktop.

## 9. Smart Print and the assistant

### 9.1 Default state
`bambu_smart_print_enabled` is **false** on a new install (AppConfig.cpp sets the key before BambuSmartPrintService.cpp:840 can set true). Auto-load mode 1 "Brief notification", learning on, safe mode on. Every Smart Print action needs a Bambu Lab printer preset. Rules live in `src/libslic3r/BambuSmartPrint/*.cpp` (7000 lines, no wx): mesh analysis, readiness score, setting suggestions, learning, report export. They are part of the libslic3r source list, so they are compiled into the web engine too; today only `MeshGeometryAnalyzer` and `ChangeEffects` are used (engine.cpp:29-30, command `weak_spots`). [engine] one new command, for example `smart_plan {plate}` returning mesh, score, headline, insights and changes (what `prepare_plate_workflow` in BambuSmartPrintService.cpp builds), gives the web app identical results.

### 9.2 Smart Print page (BambuSmartPrintPanel.cpp:33-380; styles BambuSmartPrintUi.cpp)
White, one scrolling column, side margin 14 (25 in Preferences), cards with 1 px #EEEEEE border, 12 px gaps and padding. Card titles Head_14, hints Body_12 #ACACAC, text Body_13.
1. Header "Smart Print" with line.
2. Warning banner (#FFF8E6 background, 4 px strip and text #E58600) when no Bambu printer is selected: "Smart Print works only with Bambu Lab printer profiles.\n\nSelect a Bambu Lab printer under the printer preset menu. Other vendor profiles (Prusa, Creality, etc.) are not supported."
3. Card "Print readiness": score 26 pt bold "—" + "%", progress bar 12 px high orange, headline ("Load a model on the build plate to analyze"), three chips 88 x 72: Failures, Successes, Recent (30d).
4. Card "Plate workflow" / "Analyze settings, then slice the plate": step 1 "Analyze" / "Check geometry and settings for this plate" [Analyze]; step 2 "Smart slice" / "Apply suggestions and slice the plate" [Slice]; then "Print" (Confirm, full width), and in two columns "All plates", "Quick apply", "Review settings", "Export report". Number badge 26 px orange, buttons 34 high.
5. (Preferences only) Card "Connection status": "Network plug-in:", "Printers found:", "Bambu account:". [no]
6. Card "Model insights" / "Current plate": "No model on plate", or up to 5 rows: High (#E14747) / Medium (#E58600) / Low (orange) + title + text.
7. Warning banner when filament differs: "The filament preset is %s, but the printer has %s loaded." [no] needs the printer.
8. (Preferences only) Card "Bambu Lab account" / "Required to sync printers": status, "Sign in"/"Sign out" [no]. Card "Assistant": check "Enable Smart Print recommendations"; choice "When a model is loaded" 240 wide: "Do not show automatically", "Brief notification (recommended)", "Apply AI recommendations (ChatGPT)"; check "Apply printer learning automatically after failures"; check "Safe mode — limit risky temperature/speed changes"; buttons "Rollback last apply", "Scan Bambu printers" [no], "Load printer profile" [no]. Card "Print history": "View history", "Privacy & data". Card "Printer learning": "No print history for this printer yet — failures and successes improve future suggestions." or "%d jobs tracked · %d%% success · %d failures learned from", with rows to Approve / Dismiss / Turn on.
9. Info text: "Print = full one-click flow. Analyze = preview only. Smart slice = apply + slice." (when off) or "Sign in to Bambu Lab to sync printers and record failures for learning."; then "Setup progress (local):" and seven lines with ✓ or ○: Setup wizard, Network plug-in, Printer bound, First slice, First send, Failure learned, First Reprint.
10. (page only) button "Smart Print settings, account and history…" => Preferences, tab Smart Print.
Enabled: actions need Smart Print on + Bambu printer; "View history" needs Smart Print on.

### 9.3 Flows (BambuSmartPrintService.cpp:1264-1675)
- Off: "Smart Print is turned off.\n\nEnable it to analyze models, suggest settings, and use one-click Print from Smart Print." [Open Smart Print] [Not now].
- No Bambu printer: title "Bambu Lab printer required" [Switch to Bambu profile] [Cancel]. No model: "Load a model on the plate before running analysis.".
- **Analyze** opens the workflow dialog 780 x 660 (BambuSmartPrintWorkflowDialog.cpp): header "Smart Print"; "Print readiness" bar "%d%% — headline"; cards Summary, Suggested material (" · complexity %d/100"), Model insights, "Planned adjustments (%zu)", "Things to watch", closing hint. Buttons: "Not now", "Preview changes" (only with changes), "Apply & slice" or "Got it".
- **Preview changes / Quick apply**: "Setting changes" dialog 760 x 540: "%zu parameters will be updated", "Expected effect:", table Setting 160 | Before 140 | After 140 | Why 180; "OK", or "Reject" / "Approve & apply".
- **Smart slice**: without changes asks "No setting changes are recommended. Slice with current settings?"; else the workflow dialog, then slices; afterwards may show "Smart slice results for the current plate" with "Apply & re-slice".
- **All plates**: dialog 720 x 580 "Batch analysis", "%d plate(s) with models · average readiness %.0f%%", chips Plates / Avg ready / Changes, table Plate 52 | Ready 58 | Changes 68 | Material 72 | Complexity 80; "Close", "Open selected plate".
- **Print** (one click; it switches Smart Print on by itself when it is off, PrintReadinessGate.cpp:75): checks printer, model ("No model on the build plate yet.\n\nLoad the bundled sample cube and try Print again?" [Load sample]; file `resources/models/first_print/starter_cube.stl`), plug-in ([Install plug-in] [Slice only] [Cancel]), device; then analyse, review ("Print without changes" instead of "Not now"), slice, send. Sending is [no]; the "Slice only" end ("Smart Print finished slicing. G-code is ready on this plate...") is [web].
- **Export report**: saves `slicepilot_plate<N>_report.json`. [engine]
- **Print history** dialog 860 x 660: chips Failures, Successes, 30 days; tabs Failures (Time 130, Printer 110, Diagnosis 300) and Successes (Time 130, Printer 120, Job 300); detail text; buttons Helpful, Not helpful, Re-apply fixes, Close. Entries come from the printer [no]; feedback typed in the web app can fill it [web].
- **Privacy & data** dialog 800 x 720: chips Failures, Successes, 30 days, Printers, Disk used; "What stays local" list; Storage [Open folder] [Copy path] [no]; Manage data [View print history] [Clear history] [Clear learning]; check "I understand that deleting Smart Print data cannot be undone"; footer "Import backup…", "Export backup…", "Add MC error code…", "Delete everything", "Close". [web] with browser storage.
- **What VerSlicer learned**: message box; empty text "Nothing learned yet for this printer.\n\nAfter each print, Smart Print records whether it worked...".
- **Print result** question (after a finished print, [no] automatic): "How did the print come out?": It came out well; The first layer came loose; Corners lifted or warped; Strings or blobs between parts; Layers shifted sideways; Rough or wavy walls; Something else. Could be offered after a G-code download. [web]

### 9.4 AI assistant panel (Plater.cpp:14812-14950, Assistant/AssistantChatPanel.cpp)
Opened by the **chat button** in the 3D view (tooltip "Open AI assistant", icon `resources/web/image/canvas_chat[_dark][_hover].svg`; below it the mic button `canvas_mic*.svg`, "Voice input (speech)"; GLCanvas3D.cpp:8750-8830). Same button closes it.
Panel docked at the right edge of the Prepare/Preview area, 340 wide, min 300 x 420, resizable width, caption bar "AI Assistant" with X; not floating. Hidden at start.

From top to bottom, 14 px side margin:
1. Account row, 28 high. Not connected: full-width orange button "Connect ChatGPT" (tip "Opens the browser. Sign in to ChatGPT and allow access."); while waiting "Cancel sign-in". Connected: e-mail or "ChatGPT connected" + small "Sign out" (asks "Remove the saved ChatGPT connection on this Mac?").
2. Row: two buttons side by side **Explain** (tip "Only explains. Nothing in the slicer is changed.") and **Change** (tip "Makes the changes you ask for. You see settings before they are applied."), selected one orange, default Change; model list (hidden until connected); "New chat".
3. 1 px line.
4. Conversation, sticks to the bottom. Bubbles radius 8, padding 12 x 8, max 70 % wide: user right, #FFF0E5 / #3A3028; assistant left, white with 1 px #EEEEEE; system grey text 13 px without border; progress 12 px grey; question with orange border; error with #E58600 border. Pending line "Working" + up to three "·" every 400 ms. Under it quick reply buttons.
   Welcome: not connected "The assistant answers questions about printing and changes settings for you. It uses your ChatGPT Plus or Pro account: press Connect ChatGPT above to start."; Change "Say what you want: rotate it, make it stronger, stop the corners lifting. You see settings before they are applied."; Explain "Ask anything about printing. Nothing will be changed.".
   Quick replies: Change: "Will this print well?", "Make it stronger", "Rotate it 45 degrees". Explain: "What is a brim?", "When do I need supports?", "Why do corners lift?". After a change: "Undo".
5. Job strip (only during a MakerWorld job): "1/6  Search", 2 Import, 3 Analyze, 4 Configure, 5 Slice, 6 Ready; bar 14 px; "Stop".
6. Input 32 high, radius 6, hint "e.g. rotate 45°, scale to 50%, make it stronger, reduce corner warping" or "e.g. What is a brim? When do I need supports?"; button "Mic" ("Listening"); button "Send" (while busy "Stop"). Enter sends.
7. Status line 13 px grey: "Ready", "Loading models…", "Done", "Answer ready", "Cancelled." (hidden until connected).

First use asks once: "AI assistant and your data" (text in AiPrivacyConsent.cpp:46-55) [Agree] [Cancel].
Before settings change: dialog "Apply these changes?" 600 x 460 (AssistantReviewDialog.cpp): warnings, "Settings to change (%zu)", "Also", "Expected effect"; "Don't apply", "Apply" or "Apply & slice".
Explain selected but a change asked: "Explain is selected, so nothing was changed. Choose Change to have it done." + quick reply "Make this change".

Tags: panel, modes, bubbles, review, undo, examples [web]. ChatGPT sign-in [no]: OAuth with a loopback address on the Mac, tokens in a local file, and OpenAI's API with that token is not open to browser pages. The web app's current replacement is the visitor's own Claude key (`web/src/ai.js`); keep it, but put "Connect" in place of "Connect ChatGPT" and say which service it is. Mic: [web] in Chrome and Safari through `SpeechRecognition` (audio may go to the browser maker's server; the desktop uses macOS recognition).

### 9.5 AI Coach cards
The code (AICoach/) is present but **switched off**: `AICoachController::is_enabled_for_current_mode()` returns false (AICoachController.cpp:66). No card is shown. The "Getting started" list (`BeginnerJourney::show_journey_ui` returns false) and the "1 Printer / 2 Plug-in / 3 Connect / 4 Model" setup bar (`SlicePilotSetupHub` is never created) are also never shown. Do not build them.

### 9.6 MakerWorld (MakerWorld/)
Only through the assistant or a pasted link.
- Search results: dialog "MakerWorld models" min 420 x 280, "Choose a model to import into the slicer:", list "1. Title — author (downloads)", "Import into slicer", "Cancel".
- Find and print: dialog "MakerWorld print" 500 x 340, "Choose a model to print", cards with 56 px picture; a countdown on the button "Import and slice \"%s\" (%ds)"; keys 1-9 choose, Enter confirms.
- Link: "Import this MakerWorld model into the slicer?"; other sites "Download a model file from %s and open it in the slicer?\n\nThis address is not on MakerWorld. Open files only from sites you trust.".
[no]: MakerWorld sends no cross-origin permission and downloads need a Bambu login. A direct link to a file on a site that allows cross-origin requests works. [web]

## 10. First run

### 10.1 Splash (GUI_App.cpp:296-405)
360 x 260, white / #2D2D31, no frame: logo `splash_logo.png`/`splash_logo_dark.png` (30 % of the width, at least 88 px, top at 10 %), "VerSlicer" in orange #FF8F4A (Head_24) 8 px below, at 82 % height the action text Body_16 #6B6A6A: in order "Loading configuration", "Loading printer & filament profiles", "Creating main window", "Loading current preset", "Showing main window" (each + dots; GUI_App.cpp:3041, :3218, :3248, :3273, :3287). Closes when the main window appears. Off by Preferences "Show splash screen". [web] fits the wasm loading time.

### 10.2 Order of events on a new install
1. Splash, main window. The language is the system language.
2. Page = "Default page" (Home).
3. (macOS) download of the Bambu network plug-in without asking [no].
4. Setup wizard, section 8, without a close box: it cannot be skipped. If it is closed by code (cancel): info box "Smart Print readiness" with a check list ("Setup was not finished. Smart Print may be limited until you complete: ...", "You can finish setup later from Help → Setup Wizard.") and a Bambu printer is selected.
5. Version check (GitHub) and Bambu Connect check in the background.
6. One time notification "Complete the Setup steps on the Smart Print bar, then press Print." (SlicePilotOnboardingCoordinator.cpp:80-98). That bar does not exist any more: leave this text out of the web app.
7. The AI consent appears only at first use of the assistant.
Later starts go directly to the default page.

## 11. About dialog (AboutDialog.cpp:36-430)

Title "About VerSlicer". Close box only, no OK button. Background window colour. [web]
1. Header 560 x 125 picture: `OrcaSlicer_about.png` (light) or `OrcaSlicer_about_dark.png`. The dark one is chosen by config `dark_color_mode` == "1", which macOS and Linux set from the system theme at start (GUI_App.cpp:2967).
   On the picture, right aligned with 20 px margin, vertically centred: version `VERSLICER_VERSION` (now "3.2.2", version.inc) at 1.85 x normal font, 5 px, "Build <git commit hash>" Body_12; both #949494.
2. 20 px left, 16 px top: five paragraphs 520 px wide, Body_12, rgb(107,107,107), 3 px above and below each:
   - "Speak your intent. Print the result."
   - "3D printing turns ideas into physical objects. Yet achieving the desired result often requires understanding countless settings and technical terms. VerSlicer began with a simple question: "What if you could describe what you want in everyday language and have it reflected directly in your print setup?""
   - "VerSlicer adds an AI assistant to OrcaSlicer's powerful slicing engine. Describe your printing goals through chat or voice, and the assistant interprets your request and applies the relevant settings, connecting your intent with the details of print preparation."
   - "Open-source slicing has grown through the collaboration of countless developers and users. Slic3r laid the foundation; PrusaSlicer, Bambu Studio, and SuperSlicer expanded its capabilities; and OrcaSlicer built on this work with precise print controls and advanced calibration tools."
   - "VerSlicer carries that spirit of collaboration forward. We honor the work and contributions of the projects that came before us as we build an experience that helps more people move beyond complex settings and bring their ideas to life."
3. 24 px, then left: "Copyright © 2026 VerSlicer.\nBased on OrcaSlicer. Original copyright and license notices are preserved." (not translated), below it link https://hsu-lee.github.io/VerSlicer_Web/ in #009789. Right: button "License Info" (Regular/Window), 20 px from the edge. 30 px bottom.
4. "License Info" opens "VerSlicer - License Info": scrolling text min 870 x 520: "License"; "Orca Slicer is licensed under " + link "GNU Affero General Public License, version 3." (https://www.gnu.org/licenses/agpl-3.0.html); "Orca Slicer is based on PrusaSlicer and BambuStudio."; "Libraries"; "This software uses open source components whose copyright and other proprietary rights belong to their respective owners:"; then 36 library names each with its link (list in AboutDialog.cpp:98-137, copy it as data).

Web version: show the web build's version from `version` command (`app`) and the build commit injected by Vite. AGPL: keep a link to the source.

## 12. Keyboard Shortcuts dialog (KBShortcutsDialog.cpp)

Title "Keyboard Shortcuts". Opened by `?` (canvas) and Help menu. [web]
- 1 px line #A6A9AA. Left column 150 wide, #F8F8F8 / #36363C, 20 px top; five entries 28 px high, text at x=22, Body_13; selected: #FFE0CC / #3D2A1F and Head_13. Right: page 870 x 500, scroll area 850 x 450, two columns (key bold, text), 20 px margin, 10 px row gap, 20 px column gap, text #323A3D wrapped at 600.
- Left labels: **Global, Prepare, Toolbar, Objects list, Preview** (page names in code: Global shortcuts, Plater, Gizmo, Objects List, Preview).
- Prefixes: macOS "⌘+", "⌥+", "Shift+"; others "Ctrl+", "Alt+", "Shift+" (GUI.cpp:84-113). C below = ⌘ or Ctrl, A = ⌥ or Alt, S = Shift.

**Global**: C+N New Project; C+O Open Project; C+S Save Project; C+S+S Save Project as; C+I Import geometry data from STL/STEP/3MF/OBJ/AMF files; C+G Export plate sliced file; C+R Slice plate; C+S+G Print plate; C+X Cut; C+C Copy to clipboard; C+V Paste from clipboard; C+P Preferences (the text says P on macOS too, although the real macOS key is ⌘,); mac C+S+M / others C+M Show/Hide 3Dconnexion devices settings dialog; C+Tab Switch table page; mac "fn+⌫" / others Del Delete selected; ? Show keyboard shortcuts list.

**Prepare**: Left mouse button Rotate view / Right mouse button Pan view (swapped when `swap_mouse_buttons`); Mouse wheel Zoom view; A Arrange all objects; S+A Arrange objects on selected plates; Q "Auto orients selected objects or all objects. If there are selected objects, it just orients the selected ones. Otherwise, it will orient all objects in the current project."; S+Q Auto orients all objects on the active plate.; S+Tab Collapse/Expand the sidebar; C+Any arrow Movement in camera space; A+Left mouse button Select a part; C+Left mouse button Select multiple objects; S+Left mouse button Select objects by rectangle; Arrow Up/Down/Left/Right "Move selection 10 mm in positive Y / negative Y / negative X / positive X direction"; S+Any arrow Movement step set to 1 mm; Esc Deselect all; 1-9 Keyboard 1-9: set filament for object/part; C+0..6 Camera view - Default / Top / Bottom / Front / Behind, Camera Angle - Left side / Right side; C+A Select all objects; C+D Delete all; C+Z Undo; C+Y Redo; M Gizmo move; R rotate; S scale; F place face on bed; C cut; B mesh boolean; H FDM paint-on fuzzy skin; L SLA support points; P FDM paint-on seam; T text emboss/engrave; U measure; Y assemble; E brim ears (each "Gizmo ..."); I Zoom in; O Zoom out; V Toggle printable for object/part; Tab Switch between Prepare/Preview.

**Toolbar**: Esc Deselect all; "Shift+" Move: press to snap by 1mm; C+Mouse wheel Support/Color Painting: adjust pen radius; A+Mouse wheel Support/Color Painting: adjust section position.

**Objects list**: 1-9 Set extruder number for the objects and parts; Del Delete objects, parts, modifiers; Esc Deselect all; C+C, C+V, C+X, C+A as above; C+K Clone selected; C+Z, C+Y; Space "Select the object/part and press space to change the name"; Mouse click "Select the object/part and mouse click to change the name".

**Preview**: Arrow Up/Down "Vertical slider - Move active thumb Up/Down"; Arrow Left/Right "Horizontal slider - Move active thumb Left/Right"; L On/Off one layer mode of the vertical slider; C On/Off G-code window; Tab Switch between Prepare/Preview; S+Any arrow, S+Mouse wheel, C+Any arrow, C+Mouse wheel "Move slider 5x faster"; Home / End "Horizontal slider - Move to start position / last position".

Main-window keys not in the list (MainFrame.cpp CHAR_HOOK, about :690-745): mac ⌘M minimise, ⌘Q quit, ⌃⌘F full screen; C+J print host upload queue; C+F settings search in Prepare/Preview.
Browser limits: ⌘N, ⌘T, ⌘W, ⌘Q, ⌘Tab, Ctrl+Tab belong to the browser and cannot be caught in a normal tab ([no] there; ⌘N works in an installed PWA window). ⌘S, ⌘O, ⌘P, ⌘R, ⌘F, ⌘G, ⌘D, ⌘0-6, ⌘I can be caught with preventDefault. [web]

## 13. Notifications in the 3D view (NotificationManager.cpp/.hpp)

### 13.1 Look
Stack at the bottom right of the canvas, growing upward, 10 px apart. Width 25 text lines heights (about 375 px at 15 px), height (lines, at least 2) + 1 line height, radius 4 px, border 1 px. [web]
- Normal: background #FFFFFF / #2D2D31, text #333333 / #E0E0E0, border and left bar (8 px) #FF8F4A; in dark mode the border is #3E3E45. Links orange, hover #FFB07A / #E67A2E. X at the right.
- Warning: same with #F59B16 left bar and border.
- Error and Serious warning: solid #E14747 or #F59B16 background, white text, icon at the left, white X at the right.
- More than 2 lines collapsed: ".. More". Fade out takes 2 s; the mouse over any notification stops all timers.
- Order from the bottom (NotificationManager.hpp:174-196): progress bar, hint, regular, print info, important, warning, serious warning, error on top.

### 13.2 Times
Regular text 10 s; export finished 20 s (0 = stays, on a removable disk); warnings and errors stay until fixed or closed; progress stays.

### 13.3 Prefixes and links
"Error:\n…", "Warning:\n…", "Serious warning:\n…", "WARNING:\n…"; link "Jump to" (selects the object or opens the setting).

### 13.4 Types used outside the editor or generally
| Text | Level | Link | Tag |
|---|---|---|---|
| slicing progress with percentage, cancel; end "Slice ok." | progress | "View all Daily tips" area under it | [web] |
| "Exported successfully\n<path>" | regular 20 s | "Open Folder." | [web] text only, link [no] |
| "Exporting." | regular | - | [web] |
| "Model file downloaded.\n<path>" | regular | - | [web] |
| "Download: <name>" | progress | - | [web] |
| "Your model needs support! Please enable support material." | warning | - | [web] |
| "G-code path overlap" | warning | - | [web] |
| "Preview only mode for gcode file." | - | - | [web] |
| "The network plug-in was not detected. Network related features are unavailable." | - | " Click here to install it." | [no] |
| "3D Mouse disconnected." | regular | - | [no] |
| "Configuration can update now." | important | "Detail." | not needed |
| Print host upload: percentage, "COMPLETED", "ERROR: …", "CANCELED", "Cancel upload ⌘T" | progress | | [no] printer on the LAN |

### 13.5 Shared profiles
After each printer change, if the preference is on: "Shared profiles may be available for this printer." with link "Browse shared profiles" (NotificationManager.cpp:2450). In VerSlicer the address base is empty, so the link leads nowhere (Plater.cpp:9775-9783). Recommendation: do not copy.

### 13.6 Daily tips (DailyTips.cpp, resources/data/hints.ini)
Help > Show Tip of the Day: window in the canvas centre, title "Daily Tips", padding 25, content 400 x 435 (at 15 px font): picture 16:9, bold headline, text (`<b>` = other colour), "For more information, please check out Wiki" when there is a link; footer 30 px with previous / next arrows (38 px) and page number; Esc closes. The same panel sits, collapsed, under the slicing progress ("Daily Tips" / "Collapse"). 37 tips in random order from `hints.ini`; the texts say "OrcaSlicer"/"Orca Slicer". Not shown at start (`show_hints` false). Ship `hints.ini` as data. [web]

## 14. Check for Updates (GUI_App.cpp:5603-5770, ReleaseNote.cpp:237-365)
Reads https://api.github.com/repos/HSU-LEE/VerSlicer/releases; at start silently, from the menu with an answer.
- None: box "Info" "This is the newest version."
- Failure (menu only): "Could not check for updates. Check your internet connection and try again." and two variants (TLS, GitHub limit).
- New: dialog "New version of VerSlicer": 64 px icon, "Click to download new version in default browser: %s" (Head_14), link "Check on Github", release notes 640 x 420 on #F8F8F8, bottom: check "Check for stable updates only", buttons Download, Skip this Version (hidden when opened from the menu), Cancel.
Web app: the service worker has the new version after reload; show "This is the newest version." or reuse the dialog with one button that reloads. [web]

## 15. Open Network Test (NetworkTestDialog.cpp) [no]
1000 x 700: buttons "Start Test Multi-Thread", "Start Test Single-Thread", "Export Log"; Basic Info (version, system version, DNS server); tests "Test VerSlicer (GitHub)", "Test bing.com" with N/A; "Log Info". A page cannot read DNS or cross-origin answers.

## 16. HTML in resources/web: what can be reused

| Folder | Used by | Reuse |
|---|---|---|
| `homepage/` | Home | as is, with the shim of 3.3 |
| `guide/1,11,21,22,23,24,4orca,5`, `guide/css`, `guide/js` | setup wizard, printer and filament selection | as is, with the shim; build the profile JSON |
| `guide/0,3,31,6`, `guide/swiper` | not reached | skip |
| `include/` (global.css, globalapi.js, jQuery, json2, swiper) | all | as is |
| `data/text.js` | all pages, 15 languages | as is |
| `image/` | logos, chat and mic buttons, edit icon | as is |
| `orca/missing_connection.html` + gif + css | Device tab without address | as is |
| `model/` | Project tab | not used in this fork |
| `dialog/ExportPresetDialog`, `dialog/PresetBundleDialog` | File > Export Preset Bundle, Preset Bundle | NOT reviewed here: read their `index.js` messages before reuse |
| `flush/WipingDialog.html` | flushing volumes (editor) | NOT reviewed here (editor area) |

One shim file for all: define `window.wx.postMessage`, make `IsInSlicer()` true, replace `ExecuteDarkMode`, pass `?lang=`. Licence: jQuery and Swiper MIT, the pages AGPL-3.0 like the rest.

## 17. Suggested order
1. Shim + Home + wizard pages (existing HTML, no engine work). 2. Preferences dialog, About, shortcuts, notifications. 3. Calibration menu: Flow ratio first (no engine change), then the `calibrate` command. 4. Assistant panel layout. 5. Smart Print page and dialogs with a `smart_plan` command. 6. Static Device, Multi-device and Calibration tab shells for Bambu printers.

## Appendix K. Strings, English => Korean

Generated from the source files named in each group (`_L`, `_u8L`, `L`, `AiLocale::text`) and `localization/i18n/ko/OrcaSlicer_ko.po`. `\n` = line break. `--` = no Korean translation: the desktop shows English. A string is listed once, in the first group that uses it. HTML pages take their Korean from `resources/web/data/text.js` (`ko_KR`), not from here.


### K. Menus and tabs
Files: MainFrame.cpp:1245-1475, MainFrame.cpp:2600-2655, MainFrame.cpp:3345-3360, MainFrame.cpp:3512-3670, MainFrame.cpp:4358-4430

| English | Korean |
|---|---|
| Device | 장치 |
| Multi-device | 멀티 디바이스 |
| Calibration | 교정 |
| Smart Print | 스마트 프린트 |
| Keyboard Shortcuts | 키보드 단축키 |
| Show the list of keyboard shortcuts | 키보드 단축키 목록 표시 |
| Setup Wizard | 설정 마법사 |
| Show Configuration Folder | 설정 폴더 열기 |
| Show Tip of the Day | 오늘의 팁 표시 |
| Check for Updates | 업데이트 확인 |
| Open Network Test | 네트워크 테스트 열기 |
| &About %s | %s 정보 (&A) |
| Preferences | 기본 설정 |
| Max flowrate | 최대 압출량 |
| Pressure advance | 프레셔 어드밴스 |
| Flow ratio | 압출량 비율 |
| Flow Rate Calibration | 압출량 교정 |
| Retraction | 후퇴 |
| Cornering | 코너링 |
| Cornering calibration | 코너링 보정 |
| Input Shaping Frequency | 입력 셰이핑 주파수 |
| Input Shaping Damping/zeta factor | 입력 셰이핑 감쇠/제타 계수 |
| Input Shaping | 입력 셰이핑 |
| VFA | VFA |
| Calibration Guide | 캘리브레이션 가이드 |
| Analyze current plate | 현재 플레이트 분석 |
| Run Smart Print analysis on the current plate | 현재 플레이트에서 Smart Print 분석 실행 |
| Analyze all plates | 모든 플레이트 분석 |
| Run Smart Print analysis on each plate with models | 모델이 있는 모든 플레이트에서 Smart Print 분석 실행 |
| Smart slice | 스마트 슬라이스 |
| Apply Smart Print suggestions and slice | Smart Print 제안을 적용하고 슬라이스 |
| Sign in to Bambu Lab… | Bambu Lab에 로그인… |
| Log in with your Bambu Lab account to sync printers | 프린터를 동기화하려면 Bambu Lab 계정으로 로그인하세요 |
| Sign out of Bambu Lab | Bambu Lab에서 로그아웃 |
| Log out of your Bambu Lab account | Bambu Lab 계정에서 로그아웃 |
| Allow AI printer control | AI 프린터 제어 허용 |
| Let the AI assistant set nozzle, bed and chamber temperature and print speed on the connected printer | AI 도우미가 연결된 프린터의 노즐·베드·챔버 온도와 출력 속도를 바꾸도록 허용합니다 |
| Undo last AI change | 마지막 AI 변경 되돌리기 |
| Put back the settings from before the assistant's last change | 도우미가 마지막으로 바꾸기 전의 설정으로 되돌립니다 |
| What VerSlicer learned… | VerSlicer가 배운 것… |
| See what Smart Print learned about this printer from past prints | 지난 출력에서 Smart Print가 이 프린터에 대해 배운 것을 봅니다 |
| View failure history | 실패 기록 보기 |
| Browse recorded print failures and feedback | 기록된 출력 실패와 피드백 보기 |
| Privacy and data… | 개인정보 및 데이터… |
| Export or delete local Smart Print data | 로컬 Smart Print 데이터를 내보내거나 삭제합니다 |
| About Smart Print scope… | Smart Print 지원 범위… |
| What Smart Print supports (Bambu Lab printers only) | Smart Print 지원 범위 (Bambu Lab 프린터만) |
| Smart Print does not call cloud AI. Data stays on this PC unless you sign in to Bambu Lab for printer sync. | Smart Print는 클라우드 AI를 호출하지 않습니다. 프린터 동기화를 위해 Bambu Lab에 로그인하지 않는 한 데이터는 이 컴퓨터에만 남습니다. |
| Help | 도움말 |
| File is missing | 파일이 없습니다 |
| The project is no longer available. | 프로젝트를 더 이상 사용할 수 없습니다. |
| Error | 오류 |

### K. Device shell
Files: Monitor.cpp, SelectMachinePop.cpp:300-1050, MediaFilePanel.cpp, Widgets/SideTools.cpp, UpgradePanel.cpp:60-270, StatusPanel.cpp:500-2165

| English | Korean |
|---|---|
| click to add machine | 클릭하여 기기 추가 |
| Storage | 저장 장치 |
| Status | 상태 |
| Assistant(HMS) | 어시스턴트(HMS) |
| Network plug-in v%s | 네트워크 플러그인 v%s |
| Bambu Lab firmware only accepts print jobs and controls (temperature, movement, fans) from other slicers through Bambu Connect. Status shows here as usual. To print, use "Print with Bambu Connect". | Bambu Lab 펌웨어는 다른 슬라이서의 출력 작업과 제어(온도·이동·팬)를 Bambu Connect를 통해서만 받습니다. 상태는 여기에 그대로 표시됩니다. 출력하려면 「Bambu Connect로 출력」을 사용하세요. |
| Open Bambu Connect | Bambu Connect 열기 |
| Dismiss | 닫기 |
| Network plug-in v%s (%s) | 네트워크 플러그인 v%s (%s) |
| Search | 검색 |
| My Device | 내 장치 |
| Other Device | 다른 장치 |
| Online | 온라인 |
| Input access code | 액세스 코드 입력 |
| Can't find my devices? | 내 장치를 찾을 수 없습니까? |
| Log out successful. | 로그아웃에 성공했습니다. |
| Offline | 오프라인 |
| Busy | 사용중 |
| Modifying the device name | 장치 이름 수정 |
| Confirm | 확인 |
| Name is invalid; | 이름이 잘못되었습니다; |
| illegal characters: | 잘못된 문자: |
| illegal suffix: | 잘못된 접미사: |
| The name is not allowed to be empty. | 이름은 비워 둘 수 없습니다. |
| The name is not allowed to start with space character. | 이름은 공백으로 시작할 수 없습니다. |
| The name is not allowed to end with space character. | 이름은 공백으로 끝날 수 없습니다. |
| The name is not allowed to exceed 32 characters. | 이름은 32자를 초과할 수 없습니다. |
| Bind with Pin Code | 핀 코드로 바인딩 |
| Bind with Access Code | 액세스 코드로 바인딩 |
| Year | 년 |
| Month | 월 |
| All Files | 모든 파일 |
| Group files by year, recent first. | 연별 그룹 파일, 최근 파일 순. |
| Group files by month, recent first. | 월별 그룹 파일, 최근 파일 순. |
| Show all files, recent first. | 모든 파일 표시, 최근 파일 순. |
| Timelapse | 타임랩스 |
| Switch to timelapse files. | 타임랩스 파일로 전환합니다. |
| Video | 비디오 |
| Switch to video files. | 비디오 파일로 전환합니다. |
| Model | 모델 |
| Switch to 3MF model files. | -- |
| Delete | 삭제 |
| Delete selected files from printer. | 선택된 파일을 프린터에서 삭제합니다. |
| Download | 다운로드 |
| Download selected files from printer. | 선택된 파일을 프린터에서 다운로드합니다. |
| Select | 선택 |
| Batch manage files. | 파일을 일괄 관리합니다. |
| Refresh | 새로 고침 |
| Reload file list from printer. | 프린터에서 파일 목록을 다시 로드합니다. |
| No printers. | 프린터 없음. |
| Please confirm if the printer is connected. | 프린터가 연결되어 있는지 확인하세요. |
| Initializing... | 초기화 중... |
| Connecting... | 연결 중... |
| Please check the network and try again. You can restart or update the printer if the issue persists. | 네트워크를 확인하고 다시 시도해 보세요. 문제가 지속되면 프린터를 다시 시작하거나 업데이트할 수 있습니다. |
| Loading file list... | 파일 목록 로드 중... |
| No files | 파일 없음 |
| Load failed | 로드 실패 |
| Download failed | 다운로드 실패 |
| Cancel | 취소 |
| Browsing file in storage is not supported in current firmware. Please update the printer firmware. | 현재 펌웨어에서는 저장 장치의 파일 탐색이 지원되지 않습니다. 프린터 펌웨어를 업데이트하세요. |
| The printer is currently busy downloading. Please try again after it finishes. | 프린터가 현재 다운로드 중입니다. 다운로드가 완료된 후 다시 시도하세요. |
| Please enter the IP of printer to connect. | 연결할 프린터의 IP를 입력하세요. |
| LAN Connection Failed (Failed to view sdcard) | LAN 연결 실패 (sdcard를 볼 수 없음) |
| Browsing file in storage is not supported in LAN Only Mode. | LAN 전용 모드에서는 저장 장치의 파일 탐색이 지원되지 않습니다. |
| Connection Failed. Please check the network and try again | 연결에 실패했습니다. 네트워크를 확인한 후 다시 시도하세요 |
| Delete files | 파일 삭제 |
| Do you want to delete the file '%s' from printer? | 프린터에서 '%s' 파일을 삭제하시겠습니까? |
| Delete file | 파일 삭제 |
| Print | 출력 |
| Fetching model information... | 모델 정보 가져오는 중... |
| Failed to fetch model information from printer. | 프린터에서 모델 정보를 가져오지 못했습니다. |
| Failed to parse model information. | 모델 정보를 구문 분석하지 못했습니다. |
| The .gcode.3mf file contains no G-code data. Please slice it with VerSlicer and export a new .gcode.3mf file. | .gcode.3mf 파일에 G-code 데이터가 없습니다. VerSlicer로 슬라이스해서 새 .gcode.3mf 파일을 내보내세요. |
| File '%s' was lost! Please download it again. | '%s' 파일이 손실되었습니다! 다시 다운로드하세요. |
| No printer | 프린터 없음 |
| Failed to connect to the server | 서버 연결 실패 |
| Check the status of current system services | 현재 시스템 서비스 상태 확인 |
| code | 코드 |
| Failed to connect to cloud service | 클라우드 서비스에 연결하지 못했습니다 |
| Please click on the hyperlink above to view the cloud service status | 클라우드 서비스 상태를 보려면 위의 하이퍼링크를 클릭하세요 |
| Failed to connect to the printer | 프린터 연결 실패 |
| Connection to printer failed | 프린터 연결 실패 |
| Please check the network connection of the printer and VerSlicer. | 프린터와 VerSlicer의 네트워크 연결을 확인하세요. |
| Model: | 모델: |
| Serial: | 시리얼: |
| Version: | 버전: |
| Update firmware | 펌웨어 업데이트 |
| Release Note | 릴리스 노트 |
| Printing Progress | 출력 진행률 |
| N/A | N/A |
| Parts Skip | 파트 건너뛰기 |
| Pause | 일시 정지 |
| Resume | 계속 |
| Stop | 정지 |
| Layer: N/A | 레이어: N/A |
| Click to view thermal preconditioning explanation | 열 사전 조건 설명을 보려면 클릭하세요 |
| Clear | 지우기 |
| You have completed printing the mall model, \nbut the synchronization of rating information has failed. | 쇼핑몰 모델 출력이 완료되었으나,\n등급 정보 동기화에 실패했습니다. |
| Retry | 재시도 |
| How do you like this printing file? | 이 출력 파일이 마음에 드시나요? |
| (The model has already been rated. Your rating will overwrite the previous rating.) | (해당 모델은 이미 평가되었습니다. 귀하의 평가가 이전 평가를 덮어쓰게 됩니다.) |
| Rate | 평가 |
| Camera | 카메라 |
| Go Live | 실시간 |
| Camera Setting | 카메라 설정 |
| Switch Camera View | 카메라 보기 전환 |
| Control | 제어 |
| Printer Parts | 프린터 부품 |
| Print Options | 출력 옵션 |
| Safety Options | 안전 옵션 |
| Lamp | 조명 |
| Bed | 베드 |
| Left | 왼쪽 |
| Right | 오른쪽 |
| Extruder | 압출기 |
| Debug Info | 디버그 정보 |
| Filament loading... | 필라멘트 로딩 중... |

### K. Multi-device
Files: MultiMachine.cpp, MultiMachinePage.cpp, MultiMachineManagerPage.cpp, MultiTaskManagerPage.cpp, SendMultiMachinePage.cpp

| English | Korean |
|---|---|
| Idle | 대기 중 |
| Printing | 출력 중 |
| Upgrading | 업그레이드 하기 |
| Incompatible | 호환되지 않음 |
| Syncing | 동기화 |
| Printing Finish | 출력 완료 |
| Printing Failed | 출력 실패 |
| Printing Pause | 출력 일시중지 |
| Prepare | 준비 하기 |
| Slicing | 슬라이싱 |
| Pending | 대기중 |
| Sending | 전송중 |
| Sending Finish | 보내기 완료 |
| Sending Cancel | 보내기 취소 |
| Sending Failed | 전송 실패 |
| Print Success | 출력 성공 |
| Print Failed | 출력 실패 |
| Removed | 삭제됨 |
| Task Sending | 작업 전송중 |
| Task Sent | 작업 전송됨 |
| Edit multiple printers | 여러 프린터 편집 |
| Select connected printers (0/6) | 연결된 프린터 선택 (0/6) |
| Select Connected Printers (%d/6) | 연결된 프린터 선택 (%d/6) |
| The maximum number of printers that can be selected is %d | 선택할 수 있는 최대 프린터 수는 %d입니다 |
| No task | 작업 없음 |
| View | 시점 |
| Edit Printers | 프린터 편집 |
| Device Name | 장치 이름 |
| Task Name | 작업 이름 |
| Device Status | 장치 상태 |
| Actions | 동작 |
| Please select the devices you would like to manage here (up to 6 devices) | 여기에서 관리할 장치를 선택하세요 (최대 6개 장치) |
| Add | 추가 |
| Go | -- |
| Task Status | 작업 상태 |
| Info | 정보 |
| Sent Time | 전송한 시간 |
| There are no tasks to be sent! | 전송할 작업이 없습니다! |
| No historical tasks! | 작업 내역이 없습니다! |
| Loading... | 로딩 중... |
| No AMS | AMS 없음 |
| AMS | AMS |
| Send to Multi-device | 여러 장치로 보내기 |
| Untitled | 제목 없음 |
| Preparing print job | 출력 작업 준비 중 |
| Abnormal print file data. Please slice again | 비정상적인 출력 파일 데이터입니다. 다시 슬라이스하세요 |
| There is no device available to send printing. | 출력을 전송할 수 있는 장치가 없습니다. |
| The number of printers in use simultaneously cannot be equal to 0. | 동시에 사용 중인 프린터의 수는 0과 같을 수 없습니다. |
| Filament | 필라멘트 |
| Use External Spool | 외부 스풀 사용 |
| Use AMS | AMS 사용 |
| Select Printers | 프린터 선택 |
| AMS Status | AMS 상태 |
| Printing Options | 출력 옵션 |
| Bed Leveling | 베드 레벨링 |
| Flow Dynamic Calibration | 압출량 동적 보정 |
| Send Options | 전송 옵션 |
| Send to | 받는사람 |
| printers at the same time. (It depends on how many devices can undergo heating at the same time.) | 프린터를 동시에 사용할 수 있습니다. (동시에 가열할 수 있는 장치 수에 따라 다릅니다.) |
| Wait | 대기 |
| minute each batch. (It depends on how long it takes to complete the heating.) | 분 단위로 배치합니다. (가열을 완료하는 데 걸리는 시간에 따라 다릅니다.) |
| Send | 전송 |
| The name length exceeds the limit. | 이름 길이가 제한을 초과합니다. |

### K. Calibration tab
Files: CalibrationWizardPage.cpp, CalibrationWizardStartPage.cpp:1-300, CalibrationWizardCaliPage.cpp, CalibrationWizardPresetPage.cpp, CalibrationWizardSavePage.cpp, CalibrationWizard.cpp

| English | Korean |
|---|---|
| Flow Dynamics Calibration | 동적 압출량 교정 |
| Max Volumetric Speed Calibration | 최대 압출 속도 교정 |
| Manage Result | 결과 관리 |
| Manual Calibration | 수동 교정 |
| Result can be read by human eyes. | 결과를 눈으로 직접 보아야 합니다. |
| Auto-Calibration | 자동 교정 |
| We would use Lidar to read the calibration result | 라이다를 사용하여 교정 결과를 읽습니다 |
| Start Calibration | 교정 시작 |
| Prev | 이전 |
| Recalibration | 재교정 |
| Next | 다음 |
| Calibrate | 교정 |
| Finish | 완료 |
| Wiki Guide | 위키 가이드 |
| How to use calibration result? | 교정 결과를 어떻게 사용하나요? |
| You could change the Flow Dynamics Calibration Factor in material editing | 재료 편집에서 동적 압출량 교정 계수를 변경할 수 있습니다 |
| The current firmware version of the printer does not support calibration.\nPlease upgrade the printer firmware. | 프린터의 현재 펌웨어 버전은 교정을 지원하지 않습니다.\n프린터 펌웨어를 업그레이드하세요. |
| Calibration not supported | 교정이 지원되지 않음 |
| Error code | 오류 코드 |
| Error desc | 오류 설명 |
| Extra info | 추가 정보 |
| When do you need Flow Dynamics Calibration | 동적 압출량 교정이 필요한 경우 |
| We now have added the auto-calibration for different filaments, which is fully automated and the result will be saved into the printer for future use. You only need to do the calibration in the following limited cases:\n1. If you introduce a new filament of different brands/models or the filament is damp;\n2. If the nozzle is worn out or replaced with a new one;\n3. If the max volumetric speed or print temperature is changed in the filament setting. | 이제 필라멘트별 자동 보정이 추가되었습니다. 완전히 자동으로 진행되며 결과는 다음에 쓸 수 있게 프린터에 저장됩니다. 아래 경우에만 보정하면 됩니다:\n1. 다른 브랜드/모델의 새 필라멘트를 쓰거나 필라멘트가 습기를 먹었을 때\n2. 노즐이 닳았거나 새 노즐로 바꿨을 때\n3. 필라멘트 설정에서 최대 체적 속도나 출력 온도를 바꿨을 때 |
| About this calibration | 교정 정보 |
| Please find the details of Flow Dynamics Calibration from our wiki.\n\nUsually the calibration is unnecessary. When you start a single color/material print, with the "flow dynamics calibration" option checked in the print start menu, the printer will follow the old way, calibrate the filament before the print; When you start a multi color/material print, the printer will use the default compensation parameter for the filament during every filament switch which will have a good result in most cases.\n\nPlease note that there are a few cases that can make the calibration results unreliable, such as insufficient adhesion on the build plate. Improving adhesion can be achieved by washing the build plate or applying glue. For more information on this topic, please refer to our Wiki.\n\nThe calibration results have about 10 percent jitter in our test, which may cause the result not exactly the same in each calibration. We are still investigating the root cause to do improvements with new updates. | 우리 위키에서 동적 압출량 교정에 대한 자세한 내용을 찾아보세요.\n\n일반적으로 교정은 필요하지 않습니다. 출력 시작 메뉴에서 "동적 압출량 교정" 옵션을 선택한 상태에서 단일 색상/재료 출력을 시작하면 프린터는 이전 방식을 따르며 출력 전에 필라멘트를 교정합니다. 다중 색상/재료 출력을 시작하면 프린터는 모든 필라멘트 전환 중에 필라멘트에 대한 기본 보상 매개변수를 사용하므로 대부분의 경우 좋은 결과를 얻을 수 있습니다.\n\n교정 결과를 신뢰할 수 없게 만드는 몇 가지 경우가 있습니다. 텍스처 플레이트를 사용하여 보정을 수행합니다. 빌드 플레이트의 접착력이 좋지 않습니다. (빌드 플레이트를 세척하거나 풀을 바르십시오!) ...위키에서 자세한 내용을 확인할 수 있습니다.\n\n테스트에서 교정 결과에는 약 10%의 오차가 있으며, 이로 인해 각 교정에서 결과가 정확히 동일하지 않을 수 있습니다. 새로운 업데이트로 개선하기 위해 근본 원인을 계속 조사하고 있습니다. |
| When to use Flow Rate Calibration | 압출량 교정을 사용해야 하는 경우 |
| After using Flow Dynamics Calibration, there might still be some extrusion issues, such as:\n1. Over-Extrusion: Excess material on your printed object, forming blobs or zits, or the layers seem thicker than expected and not uniform\n2. Under-Extrusion: Very thin layers, weak infill strength, or gaps in the top layer of the model, even when printing slowly\n3. Poor Surface Quality: The surface of your prints seems rough or uneven\n4. Weak Structural Integrity: Prints break easily or don't seem as sturdy as they should be | 동적 압출량 교정을 사용한 후에도 다음과 같은 압출 문제가 여전히 발생할 수 있습니다.\n1. 과다 압출: 출력된 객체에 재료가 너무 많아 얼룩이나 잡티가 형성되거나 레이어가 예상보다 두껍고 균일하지 않은 것처럼 보입니다.\n2. 과소 압출: 레이어가 매우 얇거나 충전 강도가 약하거나 천천히 출력할 때에도 모델 상단 레이어에 틈이 있습니다.\n3. 표면 품질 불량: 출력물의 표면이 거칠거나 울퉁불퉁해 보입니다.\n4. 약한 구조적 완전성: 출력물이 쉽게 부러지거나 예상만큼 튼튼해 보이지 않습니다. |
| In addition, Flow Rate Calibration is crucial for foaming materials like LW-PLA used in RC planes. These materials expand greatly when heated, and calibration provides a useful reference flow rate. | 또한 RC 비행기에 사용되는 LW-PLA와 같은 발포 재료에는 압출량 교정이 중요합니다. 이러한 물질은 가열되면 크게 팽창하며 교정은 유용한 기준 압출량을 제공합니다. |
| Flow Rate Calibration measures the ratio of expected to actual extrusion volumes. The default setting works well in Bambu Lab printers and official filaments as they were pre-calibrated and fine-tuned. For a regular filament, you usually won't need to perform a Flow Rate Calibration unless you still see the listed defects after you have done other calibrations. For more details, please check out the wiki article. | 압출량 교정은 예상되는 압출량과 실제 압출량의 비율을 측정합니다. 기본 설정은 사전 보정되고 미세 조정된 뱀부랩 프린터 및 공식 필라멘트에서 잘 작동합니다. 일반 필라멘트의 경우 일반적으로 다른 교정을 수행한 후에도 나열된 결함이 표시되지 않는 한 압출량 교정을 수행할 필요가 없습니다. 자세한 내용은 위키를 확인하시기 바랍니다. |
| Auto Flow Rate Calibration utilizes Bambu Lab's Micro-Lidar technology, directly measuring the calibration patterns. However, please be advised that the efficacy and accuracy of this method may be compromised with specific types of materials. Particularly, filaments that are transparent or semi-transparent, sparkling-particled, or have a high-reflective finish may not be suitable for this calibration and can produce less-than-desirable results.\n\nThe calibration results may vary between each calibration or filament. We are still improving the accuracy and compatibility of this calibration through firmware updates over time.\n\nCaution: Flow Rate Calibration is an advanced process, to be attempted only by those who fully understand its purpose and implications. Incorrect usage can lead to sub-par prints or printer damage. Please make sure to carefully read and understand the process before doing it. | 자동 압출량 교정은 뱀부랩의 마이크로 라이다 기술을 활용하여 교정 패턴을 직접 측정합니다. 그러나 특정 유형의 재료를 사용하면 이 방법의 효율성과 정확성이 저하될 수 있다는 점에 유의하시기 바랍니다. 특히, 투명 또는 반투명, 반짝이는 입자 또는 고반사 마감 처리된 필라멘트는 이 교정에 적합하지 않을 수 있으며 바람직하지 않은 결과를 생성할 수 있습니다.\n\n교정 결과는 각 교정 또는 필라멘트마다 다를 수 있습니다. 우리는 시간이 지남에 따라 펌웨어 업데이트를 통해 이 교정의 정확성과 호환성을 계속 개선하고 있습니다.\n\n주의: 압출량 교정은 목적과 의미를 완전히 이해하는 사람만이 시도할 수 있는 고급 프로세스입니다. 잘못 사용하면 수준 이하의 출력이나 프린터 손상이 발생할 수 있습니다. 반드시 절차를 주의 깊게 읽고 이해하신 후 진행하시기 바랍니다. |
| Preset | 사전 설정 |
| Record Factor | 계수 기록 |
| Cancel print | 출력 취소 |
| Are you sure you want to cancel this print? | 이 출력을 취소하겠습니까? |
| Downloading... | 다운로드 중... |
| Cloud Slicing... | 클라우드 슬라이싱... |
| In Cloud Slicing Queue, there are %s tasks ahead. | 클라우드 슬라이싱 대기열에는 %s개의 작업이 앞에 있습니다. |
| Layer: %s | 레이어: %s |
| Layer: %d/%d | 레이어: %d/%d |
| Calibration1 | 교정1 |
| Calibration2 | 교정2 |
| Calibration Type | 교정 유형 |
| Complete Calibration | 교정 완료 |
| Fine Calibration based on flow ratio | 압출량비율에 따른 미세 교정 |
| Please input a valid value (0.0 < flow ratio < 2.0) | 유효한 값을 입력하세요(0.0 < 압출량비율 < 2.0) |
| Title | 제목 |
| A test model will be printed. Please clear the build plate and place it back to the hot bed before calibration. | 테스트 모델이 출력됩니다. 교정 전에 빌드 플레이트를 청소하고 히트 베드에 다시 올려놓으십시오. |
| Nozzle temperature | 노즐 온도 |
| Printing Parameters | 출력 매개변수 |
| Bed temperature | 베드 온도 |
| Max volumetric speed | 최대 압출 속도 |
| mm³ | mm³ |
| Synchronize nozzle and AMS information | 노즐과 AMS 정보 동기화 |
| Please connect the printer first before synchronizing. | 동기화하기 전에 먼저 프린터를 연결하세요. |
| left | 왼쪽 |
| right | 오른쪽 |
| Printer %s nozzle information has not been set. Please configure it before proceeding with the calibration. | 프린터 %s의 노즐 정보가 설정되지 않았습니다. 보정하기 전에 설정하세요. |
| AMS and nozzle information are synced | AMS와 노즐 정보가 동기화되었습니다 |
| Nozzle Diameter | 노즐 직경 |
| Nozzle Flow | 노즐 유량 |
| Nozzle Info | 노즐 정보 |
| Left Nozzle | 왼쪽 노즐 |
| Right Nozzle | 오른쪽 노즐 |
| Plate Type | 플레이트 타입 |
| Filament position | 필라멘트 위치 |
| Filament For Calibration | 교정할 필라멘트 |
| Synchronize filament list from AMS | AMS에서 필라멘트 목록 동기화 |
| Tips for calibration material:\n- Materials that can share same hot bed temperature\n- Different filament brand and family (Brand = Bambu, Family = Basic, Matte) | 교정 재료에 대한 팁:\n- 동일한 히트베드 온도를 공유할 수 있는 소재\n- 다양한 필라멘트 브랜드 및 제품군(브랜드 = 뱀부, 제품군 = 기본, 메트) |
| Line | 선 |
| Pattern | 패턴 |
| Method | 방법 |
| %s is not compatible with %s | %s은(는) %s과(와) 호환되지 않습니다 |
| TPU is not supported for Flow Dynamics Auto-Calibration. | TPU는 동적 압출량 자동 교정에서 지원되지 않습니다. |
| Invalid recommended nozzle temperature range. The lower bound must be lower than the upper bound. | 추천 노즐 온도 범위가 올바르지 않습니다. 하한이 상한보다 낮아야 합니다. |
| Selected nozzle temperatures are incompatible. For multi-material printing, each filament's nozzle temperature must be within the recommended nozzle temperature range of the other filaments. Otherwise, nozzle clogging or printer damage may occur. | 선택한 노즐 온도가 서로 맞지 않습니다. 여러 재료로 출력할 때는 각 필라멘트의 노즐 온도가 다른 필라멘트의 추천 노즐 온도 범위 안에 있어야 합니다. 그렇지 않으면 노즐이 막히거나 프린터가 손상될 수 있습니다. |
| Sync AMS and nozzle information | AMS와 노즐 정보 동기화 |
| No login account, only printers in LAN mode are displayed. | 로그인 계정이 없으며 LAN 모드의 프린터만 표시됩니다 |
| Connecting to server... | 서버에 연결 중 |
| Cannot send a print job while the printer is updating firmware. | 프린터가 펌웨어를 업데이트하는 동안 출력 작업을 보낼 수 없습니다 |
| The printer is executing instructions. Please restart printing after it ends. | 프린터가 명령을 실행하고 있습니다. 종료 후 출력을 다시 시작하세요 |
| The printer is busy with another print job. | 프린터가 다른 출력 작업을 수행 중입니다 |
| Storage needs to be inserted before printing via LAN. | LAN으로 출력하려면 먼저 저장 장치를 넣어야 합니다. |
| Storage is not available or is in read-only mode. | 저장 장치를 사용할 수 없거나 읽기 전용입니다. |
| Storage needs to be inserted before printing. | 출력하려면 먼저 저장 장치를 넣어야 합니다. |
| Cannot send the print job to a printer whose firmware is required to get updated. | 펌웨어를 업데이트해야 하는 프린터로 출력 작업을 보낼 수 없습니다. |
| Connecting to printer... | 프린터에 연결하는 중... |
| Calibration only supports cases where the left and right nozzle diameters are identical. | 보정은 왼쪽과 오른쪽 노즐 지름이 같을 때만 지원합니다. |
| From k Value | K 값에서 |
| To k Value | K 값으로 |
| Step value | 단계 값 |
| The nozzle diameter has been synchronized from the printer Settings | 노즐 직경이 프린터 설정에서 동기화되었습니다 |
| From Volumetric Speed | 압출 속도에서 |
| To Volumetric Speed | 압출 속도로 |
| Step | 단계 |
| mm³/s | mm³/s |
| We found the best Flow Dynamics Calibration Factor | 최고의 동적 압출량 교정 계수를 찾았습니다 |
| Part of the calibration failed! You may clean the plate and retry. The failed test result would be dropped. | 교정의 일부가 실패했습니다! 플레이트를 청소하고 다시 시도할 수 있습니다. 실패한 테스트 결과는 삭제됩니다. |
| *We recommend you to add brand, materia, type, and even humidity level in the Name | *이름에 브랜드, 재질, 유형, 습도까지 추가하는 것이 좋습니다 |
| Factor K | K 계수 |
| Factor N | N 계수 |
| Name | 이름 |
| Failed | 실패 |
| Please input a valid value (K in %.1f~%.1f) | 유효한 값을 입력하세요 (%.1f~%.1f 사이의 K) |
| Please enter the name you want to save to printer. | 프린터에 저장할 이름을 입력하세요. |
| The name cannot exceed 40 characters. | 이름은 40자를 초과할 수 없습니다. |
| Left extruder | 왼쪽 압출기 |
| Right extruder | 오른쪽 압출기 |
| Standard | 표준 |
| High Flow | 고유량 |
| Please find the best line on your plate | 당신의 플레이트에서 가장 좋은 선을 찾아보세요 |
| Please find the corner with the perfect degree of extrusion | 완벽한 돌출 정도를 가진 코너를 찾아주세요. |
| Input Value | 입력값 |
| Save to Filament Preset | 필라멘트 사전 설정에 저장 |
| We found the best flow ratio for you | 당신에게 가장 적합한 압출량 비율을 찾았습니다 |
| Flow Ratio | 압출량 비율 |
| Please enter the name of the preset you want to save. | 저장하고 싶은 사전 설정의 이름을 입력해주세요. |
| Please find the best object on your plate | 당신의 플레이트에서 가장 좋은 객체를 찾아보세요 |
| Fill in the value above the block with smoothest top surface | 가장 매끄러운 윗면을 가진 블록 위의 값을 입력하세요 |
| Skip Calibration2 | 교정2 건너뛰기 |
| flow ratio : %s  | 압출량 비율 : %s  |
| Please choose a block with smoothest top surface. | 상단 표면이 가장 매끄러운 블록을 선택하세요. |
| Please input a valid value (0 <= Max Volumetric Speed <= 60) | 유효한 값을 입력하세요(0 <= 최대 압출 속도 <= 60) |
| Please input valid values:\nStart value: >= %.1f\nEnd value: <= %.1f\nEnd value: > Start value\nValue step: >= %.3f | 유효한 값을 입력하세요:\n시작 값: >= %.1f\n종료 값: <= %.1f\n종료 값: > 시작 값\n값 단계: >= %.3f) |
| The name cannot be empty. | 이름은 비워둘 수 없습니다. |
| The selected preset: %s was not found. | 선택한 사전 설정: %s을 찾을 수 없습니다. |
| The name cannot be the same as the system preset name. | 이름은 시스템 사전 설정 이름과 동일할 수 없습니다. |
| The name is the same as another existing preset name | 이름이 기존의 다른 사전 설정 이름과 동일합니다 |
| create new preset failed. | 새 사전 설정을 생성하지 못했습니다. |
| Could not find parameter: %s. | 매개변수를 찾을 수 없습니다: %s. |
| Are you sure to cancel the current calibration and return to the home page? | 현재 교정을 취소하고 홈 페이지로 돌아가시겠습니까? |
| No Printer Connected! | 연결된 프린터가 없습니다! |
| Printer is not connected yet. | 프린터가 아직 연결되지 않았습니다. |
| Please select filament to calibrate. | 교정할 필라멘트를 선택하세요. |
| The input value size must be 3. | 입력 값 크기는 3이어야 합니다. |
| This machine type can only hold 16 history results per nozzle. You can delete the existing historical results and then start calibration. Or you can continue the calibration, but you cannot create new calibration historical results.\nDo you still want to continue the calibration? | 이 기계 유형은 노즐당 16개의 기록 결과만 보유할 수 있습니다. 기존 기록 결과를 삭제한 후 교정을 시작할 수 있습니다. 또는 교정을 계속할 수 있지만 새로운 교정 기록 결과를 생성할 수는 없습니다.\n그래도 교정을 계속하시겠습니까? |
| Only one of the results with the same name: %s will be saved. Are you sure you want to override the other results? | 같은 이름(%s)의 결과는 하나만 저장됩니다. 다른 결과를 덮어쓸까요? |
| There is already a historical calibration result with the same name: %s. Only one of the results with the same name is saved. Are you sure you want to override the historical result? | 동일한 이름을 가진 기록 교정 결과가 이미 있습니다: %s. 동일한 이름의 결과 중 하나만 저장됩니다. 과거 결과를 재정의하시겠습니까? |
| Within the same extruder, the name(%s) must be unique when the filament type, nozzle diameter, and nozzle flow are the same.\nAre you sure you want to override the historical result? | 같은 압출기 안에서 필라멘트 종류, 노즐 지름, 노즐 유량이 같으면 이름(%s)은 고유해야 합니다.\n기존 결과를 덮어쓸까요? |
| This machine type can only hold %d history results per nozzle. This result will not be saved. | 이 기계 유형은 노즐당 %d개의 기록 결과만 보유할 수 있습니다. 이 결과는 저장되지 않습니다. |
| The failed test result has been dropped. | 실패한 테스트 결과가 삭제되었습니다. |
| Flow Dynamics Calibration result has been saved to the printer. | 동적 압출량 교정 결과가 프린터에 저장되었습니다 |
| Internal Error | 내부 오류 |
| Please select at least one filament for calibration | 교정을 위해 하나 이상의 필라멘트를 선택하세요 |
| Flow rate calibration result has been saved to preset. | 압출량 교정 결과가 사전 설정에 저장되었습니다 |
| Max volumetric speed calibration result has been saved to preset. | 최대 압출 속도 교정 결과가 사전 설정에 저장되었습니다 |

### K. Calibration dialogs
Files: calib_dlg.cpp, Plater.cpp:12886-13110

| English | Korean |
|---|---|
| PA Calibration | PA 교정 |
| Extruder type | 압출기 타입 |
| DDE | 다이렉트 |
| Bowden | 보우덴 |
| PA Tower | PA 타워 |
| PA Line | PA 선 |
| PA Pattern | PA 패턴 |
| Start PA:  | 시작 PA:  |
| End PA:  | 종료 PA:  |
| PA step:  | PA 단계:  |
| Accelerations:  | 가속:  |
| Speeds:  | 속도:  |
| Print numbers | 출력 수 |
| Settings | 설정 |
| Comma-separated list of printing accelerations | 쉼표로 구분된 출력 가속 목록 |
| Comma-separated list of printing speeds | 쉼표로 구분된 출력 속도 목록 |
| Please input valid values:\nStart PA: >= 0.0\nEnd PA: > Start PA\nPA step: >= 0.001 | 유효한 값을 입력하세요:\nPA 시작: >= 0.0\nPA 종료: > PA 시작\nPA 단계: >= 0.001) |
| Acceleration values must be greater than speed values.\nPlease verify the inputs. | 가속도 값은 속도 값보다 커야 합니다.\n입력값을 확인하세요. |
| Temperature calibration | 온도 교정 |
| Filament type | 필라멘트 유형 |
| PLA | PLA |
| ABS/ASA | ABS/ASA |
| PETG | PETG |
| PCTG | PCTG |
| TPU | TPU |
| PA-CF | PA-CF |
| PET-CF | PET-CF |
| Custom | 사용자 정의 |
| Start temp:  | 시작 온도:  |
| End temp:  | 종료 온도:  |
| Temp step:  | 온도 단계:  |
| Please input valid values:\nStart temp: <= 500\nEnd temp: >= 155\nStart temp >= End temp + 5 | 올바른 값을 입력하세요:\n시작 온도: <= 500\n끝 온도: >= 155\n시작 온도 >= 끝 온도 + 5 |
| Max volumetric speed test | 최대 압출 속도 테스트 |
| Start volumetric speed:  | 시작 압출 속도:  |
| End volumetric speed:  | 종료 압출 속도:  |
| Please input valid values:\nstart > 0\nstep >= 0\nend > start + step | 유효한 값을 입력하세요:\n시작 > 0\n단계 >= 0\n끝 > 시작 + 단계) |
| VFA test | VFA 테스트 |
| Start speed:  | 시작 속도:  |
| End speed:  | 종료 속도:  |
| mm/s | mm/s |
| Please input valid values:\nstart > 10\nstep >= 0\nend > start + step | 유효한 값을 입력하세요:\n시작 > 10\n단계 >= 0\n끝 > 시작 + 단계) |
| Start retraction length:  | 후퇴 시작 길이:  |
| End retraction length:  | 후퇴 종료 길이:  |
| mm | mm |
| Input shaping Frequency test | 입력 셰이핑 주파수 테스트 |
| Test model | 테스트 모델 |
| Ringing Tower | 링잉 타워 |
| Fast Tower | 빠른 타워 |
| Input shaper type | 입력 셰이퍼 종류 |
| Please ensure the selected type is compatible with your firmware version. | 선택한 종류가 펌웨어 버전과 호환되는지 확인하세요. |
| Marlin version => 2.1.2\nFixed-Time motion not yet implemented. | Marlin 버전 => 2.1.2\nFixed-Time 모션은 아직 구현되지 않았습니다. |
| Klipper version => 0.9.0 | Klipper 버전 => 0.9.0 |
| RepRap firmware version => 3.4.0\nCheck your firmware documentation for supported shaper types. | RepRap 펌웨어 버전 => 3.4.0\n지원하는 셰이퍼 종류는 펌웨어 문서를 확인하세요. |
| Frequency (Start / End):  | 주파수 (시작 / 끝):  |
| Start / End | 시작 / 끝 |
| Frequency settings | 주파수 설정 |
| Hz | Hz |
| RepRap firmware uses the same frequency range for both axes. | RepRap 펌웨어는 두 축에 같은 주파수 범위를 씁니다. |
| Damp:  | 감쇠:  |
| Recommended: Set Damp to 0.\nThis will use the printer's default or saved value. | 권장: 감쇠를 0으로 설정하세요.\n프린터의 기본값이나 저장된 값을 씁니다. |
| Please input valid values:\n(0 < FreqStart < FreqEnd < 500) | 올바른 값을 입력하세요:\n(0 < 시작 주파수 < 끝 주파수 < 500) |
| Please input a valid damping factor (0 < Damping/zeta factor <= 1) | 올바른 감쇠 계수를 입력하세요 (0 < 감쇠/제타 계수 <= 1) |
| Input shaping Damp test | 입력 셰이핑 감쇠 테스트 |
| Check firmware compatibility. | 펌웨어 호환성을 확인하세요. |
| Frequency:  | 주파수:  |
| Frequency | 주파수 |
| Damp | 감쇠 |
| RepRap firmware uses the same frequency for both axes. | RepRap 펌웨어는 두 축에 같은 주파수를 씁니다. |
| Note: Use previously calculated frequencies. | 참고: 이전에 계산한 주파수를 쓰세요. |
| Please input valid values:\n(0 < Freq < 500) | 올바른 값을 입력하세요:\n(0 < 주파수 < 500) |
| Please input a valid damping factor (0 <= DampingStart < DampingEnd <= 1) | 올바른 감쇠 계수를 입력하세요 (0 <= 시작 감쇠 < 끝 감쇠 <= 1) |
| Cornering test | 코너링 테스트 |
| SCV-V2 | SCV-V2 |
| Start:  | 시작:  |
| End:  | 끝:  |
| Cornering settings | 코너링 설정 |
| Note: Lower values = sharper corners but slower speeds. | 참고: 값이 낮을수록 모서리는 날카롭지만 속도는 느려집니다. |
| Marlin 2 Junction Deviation detected:\nTo test Classic Jerk, set 'Maximum Junction Deviation' in Motion ability to 0. | Marlin 2 Junction Deviation 감지:\nClassic Jerk를 테스트하려면 모션 능력의 '최대 Junction Deviation'을 0으로 설정하세요. |
| Marlin 2 Classic Jerk detected:\nTo test Junction Deviation, set 'Maximum Junction Deviation' in Motion ability to a value > 0. | Marlin 2 Classic Jerk 감지:\nJunction Deviation을 테스트하려면 모션 능력의 '최대 Junction Deviation'을 0보다 큰 값으로 설정하세요. |
| RepRap detected: Jerk in mm/s.\nVerSlicer will convert the values to mm/min when necessary. | RepRap 감지: 저크 단위는 mm/s입니다.\n필요하면 VerSlicer가 값을 mm/min으로 바꿉니다. |
| Please input valid values:\n(0 <= Cornering <= %s) | 올바른 값을 입력하세요:\n(0 <= 코너링 <= %s) |
| NOTE: High values may cause Layer shift (>%s) | 참고: 값이 크면 층 밀림이 생길 수 있습니다 (>%s) |
| Flow Ratio Calibration | 유량 비율 보정 |
| Calibration Test Type | 보정 테스트 종류 |
| Pass 1 (Coarse) | 1차 (대략) |
| Pass 2 (Fine) | 2차 (세밀) |
| YOLO (Recommended) | YOLO (권장) |
| YOLO (Perfectionist) | YOLO (완벽주의) |
| Top Surface Pattern | 상단 표면 패턴 |
| Archimedean Chords | 아르키메데스 코드 |
| Monotonic | 단조 |
| INFO: | 정보: |
| No accelerations provided for calibration. Use default acceleration value  | 보정을 위해 가속도가 제공되지 않습니다. 기본 가속도 값 사용  |
| mm/s² | mm/s² |
| No speeds provided for calibration. Use default optimal speed  | 보정을 위한 속도가 제공되지 않습니다. 기본 최적 속도 사용  |

### K. Preferences
Files: Preferences.cpp

| English | Korean |
|---|---|
| This project has unsaved changes. Do you want to save before continuing? | 이 프로젝트에 저장하지 않은 변경이 있습니다. 계속하기 전에 저장할까요? |
| Save | 저장 |
| Switching the language requires application restart.\n | 언어를 전환하려면 애플리케이션을 다시 시작해야 합니다.\n |
| Do you want to continue? | 계속하시겠습니까? |
| Language selection | 언어 선택 |
| Switching application language | 응용 프로그램 언어 전환 |
| Switching application language while some presets are modified. | 일부 사전 설정이 수정되는 동안 응용 프로그램 언어를 전환합니다. |
| Asia-Pacific | 아시아 태평양 |
| China | 중국 |
| Europe | 유럽 |
| North America | 북아메리카 |
| Others | 기타 |
| Changing the region will log out your account.\n | 지역을 변경하면 계정에서 로그아웃됩니다.\n |
| Region selection | 지역 선택 |
| sec | 초 |
| The period of backup in seconds. | 백업 기간(초)입니다. |
| Bed Temperature Difference Warning | 베드 온도 차이 경고 |
| Using filaments with significantly different temperatures may cause:\n• Extruder clogging\n• Nozzle damage\n• Layer adhesion issues\n\nContinue with enabling this feature? | 온도 차이가 큰 필라멘트를 함께 쓰면 다음 문제가 생길 수 있습니다:\n• 압출기 막힘\n• 노즐 손상\n• 층 접착 문제\n\n이 기능을 켤까요? |
| Click Wiki for help. | 도움말은 위키를 클릭하세요. |
| Browse | 탐색 |
| Choose folder for downloaded items | 내려받은 항목을 저장할 폴더 선택 |
| Choose Download Directory | 다운로드 폴더 선택 |
| Associate | 링크 |
| with %s so that it can open models from | %s과(와) 연결해 다음에서 모델을 열 수 있게 |
| Current Association:  | 현재 연결:  |
| Current Instance | 현재 인스턴스 |
| Current Instance Path:  | 현재 인스턴스 경로:  |
| None | 없음 |
| General | 일반 |
| Language | 언어 |
| Metric | 미터법 |
| Imperial | 야드파운드법 |
| Units | 단위 |
| Home | 홈 |
| Default page | 기본 페이지 |
| Set the page opened on startup. | 시작 시 열리는 페이지를 설정합니다. |
| Enable dark mode | 다크 모드 사용 |
| Allow only one %s instance | %s 하나만 실행 |
| On OSX there is always only one instance of app running by default. However it is allowed to run multiple instances of same app from the command line. In such case this settings will allow only one instance. | OSX에서는 기본적으로 항상 하나의 앱 인스턴스만 실행됩니다. 그러나 명령줄에서 동일한 앱의 여러 인스턴스를 실행할 수 있습니다. 그러한 경우 이 설정은 하나의 인스턴스만 허용합니다. |
| If this is enabled, when starting %s and another instance is already running, that instance will be reactivated instead. | 켜면 %s을(를) 실행할 때 이미 실행 중인 창이 있으면 그 창을 다시 띄웁니다. |
| Show splash screen | 시작 화면 표시 |
| Show the splash screen during startup. | 시작 화면을 표시합니다. |
| Show shared profiles notification | 공유 프로필 알림 표시 |
| Show a notification with a link to browse shared profiles when the selected printer is changed. | 선택한 프린터가 바뀌면 공유 프로필을 둘러볼 수 있는 링크와 함께 알림을 보여줍니다. |
| Use window buttons on left side | 창 버튼을 왼쪽에 표시 |
| (Requires restart) | (다시 시작 필요) |
| Downloads folder | 다운로드 폴더 |
| Target folder for downloaded items | 내려받은 항목을 저장할 폴더 |
| Project | 프로젝트 |
| Load All | 모두 로드 |
| Ask When Relevant | 관련성 있는 경우 질문 |
| Always Ask | 항상 물어보세요 |
| Load Geometry Only | 형상만 로드 |
| Load behaviour | 행동 로드 |
| Should printer/filament/process settings be loaded when opening a 3MF file? | .3mf를 열 때 프린터/필라멘트/프로세스 설정이 로드되어야 합니까? |
| Maximum recent files | 최근 파일 최대 개수 |
| Maximum count of recent files | 최근 파일 최대 개수 |
| Add STL/STEP files to recent files list | STL/STEP 파일을 최근 파일 목록에 추가 |
| Don't warn when loading 3MF with modified G-code | 수정된 Gcode로 3MF를 로드할 때 경고 없음 |
| Show options when importing STEP file | STEP 파일을 가져올 때 옵션 표시 |
| If enabled, a parameter settings dialog will appear during STEP file import. | 켜면 STEP 파일을 가져올 때 매개변수 설정 창이 나타납니다. |
| Auto backup | 자동 백업 |
| Backup your project periodically for restoring from the occasional crash. | 간헐적인 충돌로부터 복원하기 위해 주기적으로 프로젝트를 백업하세요. |
| Remember printer configuration | 프린터 구성 기억 |
| If enabled, VerSlicer will remember and switch filament/process configuration for each printer automatically. | 켜면 VerSlicer가 프린터별 필라멘트/프로세스 설정을 기억하고 자동으로 바꿉니다. |
| Group user filament presets | 사용자 필라멘트 프리셋 묶기 |
| Group user filament presets based on selection | 선택한 기준으로 사용자 필라멘트 프리셋을 묶습니다 |
| All | 모두 |
| By type | 종류별 |
| By vendor | 제조사별 |
| Optimize filaments area height for... | 필라멘트 영역 높이 최적화 기준... |
| filaments | 필라멘트 |
| Optimizes filament area maximum height by chosen filament count. | 고른 필라멘트 수에 맞춰 필라멘트 영역의 최대 높이를 최적화합니다. |
| Features | 기능 |
| Multi device management | 다중 장치 관리 |
| With this option enabled, you can send a task to multiple devices at the same time and manage multiple devices. | 활성화하면 여러 장치에 동시에 작업을 보내고 여러 장치를 관리할 수 있습니다. |
| Smart Print assistant | Smart Print 도우미 |
| Analyze plates, learn from Bambu Lab print failures, and suggest settings. Open the Smart Print tab in the toolbar or Preferences → Smart Print for full controls. | 플레이트를 분석하고, Bambu Lab 출력 실패에서 배우고, 설정을 제안합니다. 전체 설정은 도구 막대의 Smart Print 탭이나 환경설정 → 스마트 프린트에서 여세요. |
| AI Coach suggestions | AI 코치 제안 |
| Show non-intrusive tips in the bottom-right corner (recommended off in Expert mode). | 오른쪽 아래에 방해되지 않는 팁을 보여줍니다 (전문가 모드에서는 끄기를 권장). |
| AI Coach: bed layout hints | AI 코치: 베드 배치 안내 |
| Suggest auto-arrange when the build plate has a lot of free space (Advanced mode). | 빌드 플레이트에 빈 공간이 많으면 자동 배치를 제안합니다 (고급 모드). |
| Keep Bambu Connect up to date | Bambu Connect 자동 업데이트 |
| Check Bambu Lab's update server at launch and install new Bambu Connect versions automatically. | 시작할 때 Bambu Lab 업데이트 서버를 확인하고 새 Bambu Connect 버전을 자동으로 설치합니다. |
| Filament Grouping | 필라멘트 그룹핑 |
| Pop up to select filament grouping mode | 필라멘트 그룹 방식 선택 창 띄우기 |
| Quality level for Draco export | Draco 내보내기 품질 |
| bits | 비트 |
| Controls the quantization bit depth used when compressing the mesh to Draco format.\n0 = lossless compression (geometry is preserved at full precision). Valid lossy values range from 8 to 30.\nLower values produce smaller files but lose more geometric detail; higher values preserve more detail at the cost of larger files. | 메시를 Draco 형식으로 압축할 때 쓰는 양자화 비트 수를 정합니다.\n0 = 무손실 압축 (형상을 원래 정밀도로 유지). 손실 압축은 8~30 사이 값을 씁니다.\n값이 낮을수록 파일이 작아지지만 형상 디테일이 더 많이 사라지고, 높을수록 디테일을 더 지키는 대신 파일이 커집니다. |
| Behaviour | 동작 |
| Color | 색상 |
| Auto flush after changing... | 변경 후 자동 플러시... |
| Auto calculate flushing volumes when selected values changed | 선택한 값이 바뀌면 플러시 양을 자동으로 계산 |
| Auto arrange plate after cloning | 복제 후 플레이트 자동 정렬 |
| Auto slice after changes | 변경 후 자동 슬라이스 |
| If enabled, %s will re-slice automatically whenever slicing-related settings change. | 켜면 슬라이스 관련 설정이 바뀔 때마다 %s이(가) 자동으로 다시 슬라이스합니다. |
| Delay in seconds before auto slicing starts, allowing multiple edits to be grouped. Use 0 to slice immediately. | 자동 슬라이스를 시작하기 전 기다리는 시간(초)입니다. 여러 수정을 한 번에 묶을 수 있습니다. 0이면 바로 슬라이스합니다. |
| Remove mixed temperature restriction | 혼합 온도 제한 해제 |
| With this option enabled, you can print materials with a large temperature difference together. | 켜면 온도 차이가 큰 재료도 함께 출력할 수 있습니다. |
| Default | 기본값 |
| Touchpad | 터치패드 |
| Camera style | 카메라 스타일 |
| Select camera navigation style.\nDefault: LMB+move for rotation, RMB/MMB+move for panning.\nTouchpad: Alt+move for rotation, Shift+move for panning. | 카메라 탐색 스타일을 선택합니다.\n기본값: 회전의 경우 LMB+이동, 패닝의 경우 RMB/MMB+이동.\n터치패드: 회전하려면 Alt+이동, 패닝하려면 Shift+이동. |
| Orbit speed multiplier | 회전 속도 배율 |
| Multiplies the orbit speed for finer or coarser camera movement. | 카메라 회전 속도를 곱해 더 세밀하게 또는 더 빠르게 움직입니다. |
| Zoom to mouse position | 마우스 위치로 확대 |
| Zoom in towards the mouse pointer's position in the 3D view, rather than the 2D window center. | 2D 윈도우 중앙이 아닌 3D 보기에서 마우스 포인터의 위치로 확대합니다. |
| Use free camera | 자유로운 카메라 앵글 사용 |
| If enabled, use free camera. If not enabled, use constrained camera. | 활성화된 경우 자유로운 카메라 앵글을 사용합니다. 활성화되지 않은 경우 제한된 카메라 앵글을 사용합니다. |
| Swap pan and rotate mouse buttons | 이동과 회전 마우스 버튼 바꾸기 |
| If enabled, swaps the left and right mouse buttons pan and rotate functions. | 켜면 왼쪽과 오른쪽 마우스 버튼의 이동과 회전 기능을 바꿉니다. |
| Reverse mouse zoom | 역방향 마우스 줌 |
| If enabled, reverses the direction of zoom with mouse wheel. | 활성화되면 마우스 휠을 사용하여 확대/축소 방향을 반대로 바꿉니다. |
| Clear my choice on... | 내 선택 초기화... |
| Unsaved projects | 저장하지 않은 프로젝트 |
| Clear my choice on the unsaved projects. | 저장되지 않은 프로젝트에서 내 선택을 지웁니다. |
| Unsaved presets | 저장하지 않은 프리셋 |
| Clear my choice on the unsaved presets. | 저장되지 않은 사전 설정에서 선택을 취소합니다. |
| Synchronizing printer preset | 프린터 프리셋 동기화 |
| Clear my choice for synchronizing printer preset after loading the file. | 파일을 불러온 뒤 프린터 프리셋 동기화에 대한 내 선택을 초기화합니다. |
| Graphics | 그래픽 |
| Anti-aliasing | 안티앨리어싱 |
| MSAA Multiplier | MSAA 배율 |
| Set the Multi-Sample Anti-Aliasing level.\nHigher values result in smoother edges, but the impact on performance is exponential.\nLower values improve performance, at the cost of jagged edges.\nIf disabled, its recommended to enable FXAA to reduce jagged edges with minimal performance impact.\n\nRequires application restart. | 멀티 샘플 안티앨리어싱 수준을 정합니다.\n값이 높을수록 가장자리가 부드럽지만 성능 부담은 기하급수적으로 커집니다.\n값이 낮을수록 성능은 좋아지지만 가장자리가 거칠어집니다.\n끈 경우 성능 부담이 적은 FXAA를 켜서 계단 현상을 줄이는 것을 권장합니다.\n\n앱을 다시 시작해야 적용됩니다. |
| Disabled | 비활성 |
| FXAA post-processing | FXAA 후처리 |
| Applies Fast Approximate Anti-Aliasing as a screen-space pass.\nUseful for disabling or reducing the MSAA setting to improve performance.\n\nTakes effect immediately. | 화면 공간에서 빠른 근사 안티앨리어싱을 적용합니다.\nMSAA를 끄거나 낮춰 성능을 높일 때 유용합니다.\n\n바로 적용됩니다. |
| FPS | FPS |
| FPS cap | FPS 제한 |
| (0 = unlimited) | (0 = 무제한) |
| Limits viewport frame rate to reduce GPU load and power usage.\nSet to 0 for unlimited frame rate. | 화면 프레임 수를 제한해 GPU 부담과 전력 사용을 줄입니다.\n0이면 무제한입니다. |
| Show FPS overlay | FPS 표시 |
| Displays current viewport FPS in the top-right corner. | 화면 오른쪽 위에 현재 FPS를 표시합니다. |
| Connection | 연결 |
| Login region | 로그인 지역 |
| Stealth mode | 스텔스 모드 |
| This disables all cloud services e.g. Cloud and Bambu Cloud. This stops the transmission of data to Bambu's cloud services too. Users who don't use BBL machines or use LAN mode only can safely turn on this function. | 클라우드와 Bambu Cloud 같은 모든 클라우드 서비스를 끕니다. Bambu 클라우드 서비스로 데이터를 보내는 것도 멈춥니다. BBL 프린터를 쓰지 않거나 LAN 모드만 쓴다면 켜도 됩니다. |
| Network test | 네트워크 테스트 |
| Test | 테스트 |
| Cloud Providers | 클라우드 제공자 |
| Enable Bambu Cloud | Bambu Cloud 사용 |
| Allow logging into Bambu Cloud alongside Cloud. When enabled, a Bambu login section appears on the homepage. | Cloud와 함께 Bambu Cloud 로그인을 허용합니다. 켜면 홈 화면에 Bambu 로그인 영역이 나타납니다. |
| Update & sync | 업데이트 및 동기화 |
| Check for stable updates only | 안정적인 업데이트만 확인 |
| Auto sync user presets (Printer/Filament/Process) | 사용자 사전 설정 자동 동기화(프린터/필라멘트/프로세스) |
| Update built-in Presets automatically. | 기본 제공 사전 설정을 자동으로 업데이트합니다. |
| Use encrypted file for token storage | 토큰을 암호화된 파일에 저장 |
| Store authentication tokens in an encrypted file instead of the system keychain. (Requires restart) | 인증 토큰을 시스템 키체인 대신 암호화된 파일에 저장합니다. (다시 시작 필요) |
| Filament Sync Options | 필라멘트 동기화 옵션 |
| Filament sync mode | 필라멘트 동기화 방식 |
| Choose whether sync updates both filament preset and color, or only color. | 동기화할 때 필라멘트 프리셋과 색을 모두 바꿀지, 색만 바꿀지 고르세요. |
| Filament & Color | 필라멘트 및 색 |
| Color only | 색만 |
| Network plug-in | 네트워크 플러그인 |
| Enable network plug-in | 네트워크 플러그인 사용 |
| Network plug-in version | 네트워크 플러그인 버전 |
| Select the network plug-in version to use | 사용할 네트워크 플러그인 버전 선택 |
| (Latest) | (최신) |
| Warning | 경고 |
| Network plug-in switched successfully. | 네트워크 플러그인을 바꿨습니다. |
| Success | 성공 |
| Failed to load network plug-in. Please restart the application. | 네트워크 플러그인을 불러오지 못했습니다. 앱을 다시 시작하세요. |
| Restart Required | 다시 시작 필요 |
| You've selected network plug-in version %s.\n\nWould you like to download and install this version now?\n\nNote: The application may need to restart after installation. | 네트워크 플러그인 버전 %s을(를) 선택했습니다.\n\n지금 이 버전을 내려받아 설치할까요?\n\n참고: 설치 후 앱을 다시 시작해야 할 수 있습니다. |
| Download Network Plug-in | 네트워크 플러그인 내려받기 |
| Downloading Network Plug-in | 네트워크 플러그인 다운로드 중 |
| Associate files to %s | 파일을 %s과(와) 연결 |
| Associate 3MF files to %s | 3MF 파일을 %s과(와) 연결 |
| If enabled, sets %s as default application to open 3MF files. | 켜면 3MF 파일을 여는 기본 앱을 %s(으)로 설정합니다. |
| Associate DRC files to %s | DRC 파일을 %s과(와) 연결 |
| If enabled, sets %s as default application to open DRC files. | 켜면 DRC 파일을 여는 기본 앱을 %s(으)로 설정합니다. |
| Associate STL files to %s | STL 파일을 %s과(와) 연결 |
| If enabled, sets %s as default application to open STL files. | 켜면 STL 파일을 여는 기본 앱을 %s(으)로 설정합니다. |
| Associate STEP files to %s | STEP 파일을 %s과(와) 연결 |
| If enabled, sets %s as default application to open STEP files. | 켜면 STEP 파일을 여는 기본 앱을 %s(으)로 설정합니다. |
| Associate web links to %s | 웹 링크를 %s과(와) 연결 |
| Developer | 개발자 |
| Developer mode | -- |
| Skip AMS blacklist check | AMS 블랙리스트 확인 건너뛰기 |
| (Experimental) Keep painted feature after mesh change | (실험적) 메시가 바뀐 뒤에도 칠한 내용 유지 |
| Attempt to keep painted features (color/seam/support/fuzzy etc.) after changing the object mesh (such as cut/reload from disk/simplify/fix etc.)\nHighly experimental! Slow and may create artifact. | 객체 메시를 바꾼 뒤(자르기/디스크에서 다시 불러오기/단순화/수리 등)에도 칠한 내용(색/솔기/서포트/퍼지 등)을 유지하려고 시도합니다.\n매우 실험적인 기능입니다! 느리고 결함이 생길 수 있습니다. |
| Allow Abnormal Storage | 비정상 저장 장치 허용 |
| This allows the use of Storage that is marked as abnormal by the Printer.\nUse at your own risk, can cause issues! | 프린터가 비정상으로 표시한 저장 장치도 쓸 수 있게 합니다.\n문제가 생길 수 있으니 주의해서 쓰세요! |
| Log Level | 로그 수준 |
| fatal | 치명적 |
| error | 오류 |
| warning | 경고 |
| info | 정보 |
| debug | 디버그 |
| trace | 추적 |
| Reload | 다시 불러오기 |
| Reload the network plug-in without restarting the application | 앱을 다시 시작하지 않고 네트워크 플러그인을 다시 불러옵니다 |
| Network plug-in reloaded successfully. | 네트워크 플러그인을 다시 불러왔습니다. |
| Failed to reload network plug-in. Please restart the application. | 네트워크 플러그인을 다시 불러오지 못했습니다. 앱을 다시 시작하세요. |
| Reload Failed | 다시 불러오기 실패 |
| Debug | 디버그 |
| Sync settings | 동기화 설정 |
| User sync | 사용자 동기화 |
| Preset sync | 사전 설정 동기화 |
| Preferences sync | 기본 설정 동기화 |
| View control settings | 시점 컨트롤 설정 |
| Rotate view | 시점 회전 |
| Pan view | 시점 이동 |
| Zoom view | 시점 확대/축소 |
| Other | 기타 |
| Mouse wheel reverses when zooming | 확대/축소 시 마우스 휠이 반전됩니다 |
| Enable SSL(MQTT) | SSL(MQTT) 활성화 |
| Enable SSL(FTP) | SSL(FTP) 활성화 |
| Internal developer mode | 내부 개발자 모드 |
| Host Setting | 호스트 설정 |
| DEV host: api-dev.bambu-lab.com/v1 | DEV host: api-dev.bambu-lab.com/v1 |
| QA  host: api-qa.bambu-lab.com/v1 | QA  host: api-qa.bambu-lab.com/v1 |
| PRE host: api-pre.bambu-lab.com/v1 | PRE host: api-pre.bambu-lab.com/v1 |
| Product host | 제품 호스트 |
| Debug save button | 디버그 저장 버튼 |
| Save debug settings | 디버그 설정 저장 |
| DEBUG settings have been saved successfully! | 디버그 설정이 성공적으로 저장되었습니다! |
| Cloud environment switched, please login again! | 클라우드 환경 전환, 다시 로그인해주세요! |

### K. Wizard host
Files: WebGuideDialog.cpp

| English | Korean |
|---|---|
| [Action Required]  | [조치 필요]  |
| [Action Required] | [조치 필요] |
| The configuration package is changed in previous Config Guide | 이전 구성 가이드에서 구성 패키지가 변경되었습니다 |
| Configuration package changed | 구성 패키지가 변경됨 |
| Setup was not finished. Smart Print may be limited until you complete:\n\n | 설정이 끝나지 않았습니다. 다음을 마치기 전까지 Smart Print가 제한될 수 있습니다:\n\n |
| Bambu Lab printer profile selected\n | Bambu Lab 프린터 프로필 선택\n |
| Network plug-in installed (for printer connection & failure learning)\n | 네트워크 플러그인 설치 (프린터 연결과 실패 학습용)\n |
| Smart Print enabled (Preferences or Smart Print tab)\n\n | Smart Print 켜기 (환경설정 또는 Smart Print 탭)\n\n |
| You can finish setup later from Help → Setup Wizard. | 설정은 나중에 도움말 → 설정 마법사에서 마칠 수 있습니다. |
| Smart Print readiness | Smart Print 준비 상태 |
| Network plug-in installation failed. Install later under Preferences → Online. | 네트워크 플러그인을 설치하지 못했습니다. 나중에 환경설정 → 온라인에서 설치하세요. |
| Required for Bambu printer connection and Smart Print failure learning. | Bambu 프린터 연결과 Smart Print 실패 학습에 필요합니다. |
| Downloading network plug-in… | 네트워크 플러그인 내려받는 중… |
| Installing network plug-in… | 네트워크 플러그인 설치 중… |

### K. Smart Print
Files: BambuSmartPrint/BambuSmartPrintBatchDialog.cpp, BambuSmartPrint/BambuSmartPrintCompareDialog.cpp, BambuSmartPrint/BambuSmartPrintDeviceSummary.cpp, BambuSmartPrint/BambuSmartPrintHistoryDialog.cpp, BambuSmartPrint/BambuSmartPrintPanel.cpp, BambuSmartPrint/BambuSmartPrintPrivacyDialog.cpp, BambuSmartPrint/BambuSmartPrintService.cpp, BambuSmartPrint/BambuSmartPrintUi.cpp, BambuSmartPrint/BambuSmartPrintWorkflowDialog.cpp, BambuSmartPrint/FirstPrintExperience.cpp, BambuSmartPrint/PrintFeedbackPrompt.cpp, BambuSmartPrint/PrintPlannerGui.cpp, BambuSmartPrint/PrintReadinessGate.cpp, BambuSmartPrint/SlicePilotBindWizard.cpp, BambuSmartPrint/SlicePilotNetworkSetup.cpp, BambuSmartPrint/SlicePilotOnboardingCoordinator.cpp, BambuSmartPrint/SlicePilotOnboardingFunnel.cpp, BambuSmartPrint/SlicePilotSetupHub.cpp, BambuSmartPrint/SlicePilotSimpleLayout.cpp, BambuSmartPrint/SmartPrintOrchestrator.cpp

| English | Korean |
|---|---|
| All plates | 모든 플레이트 |
| Batch analysis | 일괄 분석 |
| %d plate(s) with models · average readiness %.0f%% | 모델이 있는 플레이트 %d개 · 평균 준비도 %.0f%% |
| Summary | 요약 |
| Plates | 플레이트 |
| Avg ready | 평균 준비도 |
| Changes | 변경 |
| Plate | 플레이트 |
| Ready | 준비됨 |
| Material | 재료 |
| Complexity | 복잡도 |
| Close | 닫기 |
| Open selected plate | 선택한 플레이트 열기 |
| Lowest readiness: plate %d.  | 준비도가 가장 낮은 플레이트: %d.  |
| Most suggested changes: plate %d.  | 제안된 변경이 가장 많은 플레이트: %d.  |
| Total adjustments across project: %zu. | 프로젝트 전체 조정: %zu건. |
| Selected: plate %d. | 선택: 플레이트 %d. |
| Setting changes | 설정 변경 |
| No differences between before and after | 변경 전후에 차이가 없습니다 |
| %zu parameters will be updated | 매개변수 %zu개가 바뀝니다 |
| Expected effect: | 예상 효과: |
| No changes | 변경 없음 |
| The current configuration already matches the suggested profile. | 현재 설정이 이미 제안된 프로필과 같습니다. |
| OK | 확인 |
| Setting | 설정 |
| Before | 이전 |
| After | 이후 |
| Why | 이유 |
| Reject | 거절 |
| Approve & apply | 승인 후 적용 |
| Per-printer learning from local history | 로컬 기록으로 프린터별 학습 |
| Select a printer to see learning stats from past prints. | 프린터를 선택하면 지난 출력의 학습 통계를 볼 수 있습니다. |
| Smart Print has diagnosis and fix suggestions for a recent print failure. | Smart Print에 최근 출력 실패에 대한 진단과 수정 제안이 있습니다. |
| %zu print failures queued — open Smart Print to review. | 출력 실패 %zu건이 대기 중입니다 — Smart Print를 열어 확인하세요. |
| Smart Print is off — enable it under Preferences → Smart Print or the Prepare bar. | Smart Print가 꺼져 있습니다 — 환경설정 → 스마트 프린트 또는 준비 막대에서 켜세요. |
| Select a Bambu Lab printer profile to use Smart Print on this device. | 이 장치에서 Smart Print를 쓰려면 Bambu Lab 프린터 프로필을 선택하세요. |
| Select a printer to see learning stats. | 프린터를 선택하면 학습 통계를 볼 수 있습니다. |
| History: %d%% success (%d/%d jobs) | 기록: 성공률 %d%% (%d/%d개 작업) |
|  (%d in last 30 days) |  (최근 30일 %d개) |
| Adhesion learning active (%d) | 접착 학습 활성 (%d) |
| (no job name) | (작업 이름 없음) |
| Print history | 출력 기록 |
| Failures and successes stored locally to improve future recommendations | 다음 추천을 개선하기 위해 실패와 성공을 이 컴퓨터에 저장합니다 |
| Overview | 개요 |
| Stored on this device | 이 장치에 저장됨 |
| Failures | 실패 |
| Successes | 성공 |
| 30 days | 30일 |
| Time | 시간 |
| Printer | 프린터 |
| Diagnosis | 진단 |
| Job | 작업 |
| Select a row to see details and give feedback. | 행을 선택하면 자세한 내용을 보고 의견을 남길 수 있습니다. |
| Helpful | 도움이 됨 |
| Not helpful | 도움이 안 됨 |
| Re-apply fixes | 수정 다시 적용 |
| Select a failure to see details and give feedback. | 실패를 선택하면 자세한 내용을 보고 의견을 남길 수 있습니다. |
| Select a success to see job details. | 성공을 선택하면 작업 정보를 볼 수 있습니다. |
| HMS codes: | HMS 코드: |
| Your feedback: | 내 의견: |
| Smart Print no longer changes settings because of this kind of problem. Press Helpful to turn it on again. | 이제 이런 문제로는 Smart Print가 설정을 바꾸지 않습니다. 다시 켜려면 '도움이 됨'을 누르세요. |
| Printer: %s\nJob: %s\nCompleted: %s | 프린터: %s\n작업: %s\n완료: %s |
| The current settings already include these fixes. | 현재 설정에 이미 이 수정이 들어 있습니다. |
| Plate workflow | 플레이트 작업 순서 |
| Analyze settings, then slice the plate | 설정을 분석한 뒤 플레이트를 슬라이스합니다 |
| Analyze | 분석 |
| Check geometry and settings for this plate | 이 플레이트의 형상과 설정을 점검합니다 |
| Apply suggestions and slice the plate | 제안을 적용하고 플레이트를 슬라이스합니다 |
| Slice | 슬라이스 |
| Quick apply | 빠른 적용 |
| Review settings | 설정 검토 |
| Export report | 보고서 내보내기 |
| Connection status | 연결 상태 |
| Smart Print learning from failures needs a Bambu printer on the network | Smart Print가 실패에서 배우려면 네트워크에 Bambu 프린터가 있어야 합니다 |
| Network plug-in: | 네트워크 플러그인: |
| Printers found: | 찾은 프린터: |
| Bambu account: | Bambu 계정: |
| Model insights | 모델 분석 |
| Current plate | 현재 플레이트 |
| No model on plate | 플레이트에 모델이 없습니다 |
| Bambu Lab account | Bambu Lab 계정 |
| Required to sync printers | 프린터 동기화에 필요합니다 |
| Sign in | 로그인 |
| Sign out | 로그아웃 |
| Assistant | 도우미 |
| Enable Smart Print recommendations | 스마트 프린트 권장 사용 |
| Show readiness hints and suggested setting changes for the current plate | 현재 플레이트의 준비 상태 힌트와 설정 변경 제안을 표시합니다 |
| When a model is loaded | 모델을 불러왔을 때 |
| Do not show automatically | 자동으로 표시하지 않음 |
| Brief notification (recommended) | 간단한 알림 (권장) |
| Apply AI recommendations (ChatGPT) | AI 추천 적용 (ChatGPT) |
| How the assistant responds after you load a model on the plate | 플레이트에 모델을 불러온 뒤 도우미가 반응하는 방식 |
| Apply printer learning automatically after failures | 실패 후 프린터 학습 내용을 자동 적용 |
| Apply per-printer tuning learned from past failures when a new diagnosis is shown | 새 진단이 나오면 지난 실패에서 배운 프린터별 조정을 적용합니다 |
| Safe mode — limit risky temperature/speed changes | 안전 모드 — 위험한 온도·속도 변경 제한 |
| Cap aggressive suggestions that could affect print stability | 출력 안정성에 영향을 줄 수 있는 과한 제안을 제한합니다 |
| Rollback last apply | 마지막 적용 되돌리기 |
| Scan Bambu printers | Bambu 프린터 검색 |
| Load printer profile | 프린터 프로필 불러오기 |
| View history | 기록 보기 |
| Privacy & data | 개인정보 및 데이터 |
| Printer learning | 프린터 학습 |
| Smart Print settings, account and history… | Smart Print 설정, 계정, 기록… |
| No print history for this printer yet — failures and successes improve future suggestions. | 이 프린터의 출력 기록이 아직 없습니다 — 실패와 성공 기록이 쌓이면 제안이 더 정확해집니다. |
| %d jobs tracked · %d%% success · %d failures learned from | 작업 %d개 기록 · 성공률 %d%% · 실패에서 학습 %d건 |
| \n%d learned change(s) wait for your approval below. | \n배운 설정 변경 %d개가 아래에서 승인을 기다립니다. |
| \n%d Smart Print suggestions applied on this printer. | \n이 프린터에 Smart Print 제안 %d개를 적용했습니다. |
| Slower first layer, warmer bed, wider brim | 첫 층 느리게, 베드 더 따뜻하게, 브림 더 넓게 |
| A little more retraction | 리트랙션을 조금 더 |
| Warmer bed | 베드 더 따뜻하게 |
| Slower outer walls | 외벽 느리게 |
| Approve | 승인 |
| Turned off: %s | 꺼짐: %s |
| Turn on | 켜기 |
| Load a model on the build plate to analyze | 빌드 플레이트에 모델을 올리면 분석합니다 |
| Suggested %s - complexity %d/100 | 추천 %s - 복잡도 %d/100 |
| The filament preset is %s, but the printer has %s loaded. | 필라멘트 프리셋은 %s인데 프린터에는 %s가 들어 있습니다. |
| Print = full one-click flow. Analyze = preview only. Smart slice = apply + slice. | 출력 = 원클릭 전체 과정. 분석 = 미리보기만. 스마트 슬라이스 = 적용 + 슬라이스. |
| Print on the Prepare bar runs analyze, apply, slice, and send. Analyze previews without slicing. | 준비 막대의 출력은 분석, 적용, 슬라이스, 전송을 차례로 실행합니다. 분석은 슬라이스 없이 미리보기만 합니다. |
| Sign in to Bambu Lab to sync printers and record failures for learning. | Bambu Lab에 로그인하면 프린터를 동기화하고 학습용 실패 기록을 남깁니다. |
| Setup progress (local): | 설정 진행 상황 (로컬): |
| Not installed — use Preferences → Online | 설치되지 않음 — 환경설정 → 온라인을 사용하세요 |
| Selected: %s | 선택됨: %s |
| None selected — use Scan Bambu printers | 선택된 프린터 없음 — Bambu 프린터 검색을 사용하세요 |
| Device manager unavailable | 장치 관리자를 사용할 수 없습니다 |
| Not signed in | 로그인하지 않음 |
| %llu B | %llu B |
| %.1f KB | %.1f KB |
| %.1f MB | %.1f MB |
| %.2f GB | %.2f GB |
| Smart Print data | Smart Print 데이터 |
| Local learning only — your print history never leaves this computer | 이 컴퓨터에서만 학습합니다 — 출력 기록은 밖으로 나가지 않습니다 |
| Smart Print improves recommendations from failures, successes, and per-printer profiles stored on disk. No cloud AI or telemetry is used for this data. | Smart Print는 디스크에 저장된 실패, 성공, 프린터별 프로필로 추천을 개선합니다. 이 데이터에는 클라우드 AI나 사용 통계 수집을 쓰지 않습니다. |
| Some Smart Print data could not be loaded. Details are shown below. | 일부 Smart Print 데이터를 불러오지 못했습니다. 자세한 내용은 아래에 있습니다. |
| On this device | 이 장치에서 |
| Live counts from your local database | 로컬 데이터베이스의 실시간 개수 |
| Printers | 프린터 |
| Disk used | 사용 중인 용량 |
| What stays local | 이 컴퓨터에만 남는 것 |
| Everything below is stored under your VerSlicer data folder | 아래 항목은 모두 VerSlicer 데이터 폴더에 저장됩니다 |
| Print failures & diagnoses | 출력 실패와 진단 |
| Error codes, suggested fixes, and your helpful / not helpful feedback. | 오류 코드, 제안된 수정, 도움이 됨 / 안 됨 의견. |
| Successful print snapshots | 성공한 출력 기록 |
| Printer, job name, and a settings snapshot to compare future jobs. | 프린터, 작업 이름, 이후 작업과 비교할 설정 기록. |
| Per-printer learning | 프린터별 학습 |
| Small setting adjustments learned from repeated outcomes on each printer. | 각 프린터에서 반복된 결과로 배운 작은 설정 조정. |
| Not collected here: cloud AI uploads, anonymous telemetry, or your Bambu account password. | 여기서는 수집하지 않음: 클라우드 AI 업로드, 익명 사용 통계, Bambu 계정 암호. |
| Open the folder or copy paths for backup scripts | 백업 스크립트용으로 폴더를 열거나 경로를 복사하세요 |
| Open folder | 폴더 열기 |
| Copy path | 경로 복사 |
| Manage data | 데이터 관리 |
| Review history or remove specific categories | 기록을 확인하거나 특정 항목만 삭제 |
| Export creates a timestamped folder you can archive or move to another PC. | 내보내기는 날짜가 붙은 폴더를 만듭니다. 보관하거나 다른 PC로 옮길 수 있습니다. |
| Selective delete keeps other categories intact; “Delete everything” clears all local Smart Print data. | 선택 삭제는 다른 항목을 그대로 둡니다. "모두 삭제"는 이 컴퓨터의 Smart Print 데이터를 전부 지웁니다. |
| View print history | 출력 기록 보기 |
| Clear history | 기록 지우기 |
| Clear learning | 학습 지우기 |
| I understand that deleting Smart Print data cannot be undone | Smart Print 데이터를 삭제하면 되돌릴 수 없다는 것을 이해했습니다 |
| Import backup… | 백업 가져오기… |
| Export backup… | 백업 내보내기… |
| Add MC error code… | MC 오류 코드 추가… |
| Delete everything | 모두 삭제 |
| Storage path copied to clipboard. | 저장 경로를 클립보드에 복사했습니다. |
| Could not access the clipboard. | 클립보드에 접근할 수 없습니다. |
| Delete all failure and success history?\n\nPrinter learning profiles will be kept. | 실패와 성공 기록을 모두 지울까요?\n\n프린터 학습 프로필은 유지됩니다. |
| Print history cleared. | 출력 기록을 지웠습니다. |
| Delete all per-printer learning profiles?\n\nFailure and success history will be kept. | 프린터별 학습 프로필을 모두 지울까요?\n\n실패와 성공 기록은 유지됩니다. |
| Printer learning cleared. | 프린터 학습을 지웠습니다. |
| Select a Smart Print backup folder to import | 가져올 Smart Print 백업 폴더를 선택하세요 |
| Merge with existing data?\n\nYes = keep everything here and add what is only in the backup.\nNo = replace the data here with the backup. | 기존 데이터와 합칠까요?\n\n예 = 여기 있는 데이터를 모두 유지하고 백업에만 있는 것을 추가합니다.\n아니요 = 여기 있는 데이터를 백업으로 바꿉니다. |
| Smart Print data imported successfully. | Smart Print 데이터를 가져왔습니다. |
| Import failed:\n\n%s | 가져오기 실패:\n\n%s |
| Choose where to save a Smart Print backup | Smart Print 백업을 저장할 위치를 선택하세요 |
| Backup saved to:\n\n%s | 백업을 저장했습니다:\n\n%s |
| Open the backup folder now? | 백업 폴더를 지금 열까요? |
| Export failed:\n\n%s | 내보내기 실패:\n\n%s |
| Error code as shown on the printer (for example 0300-4000), or its number: | 프린터에 표시된 오류 코드(예: 0300-4000) 또는 숫자: |
| Add error catalog entry | 오류 카탈로그 항목 추가 |
| Enter a code like 0300-4000 or a positive number. | 0300-4000 같은 코드나 양수를 입력하세요. |
| Failure category | 실패 분류 |
| Category | 분류 |
| Short title shown in diagnosis: | 진단에 표시할 짧은 제목: |
| Description for users: | 사용자에게 보여줄 설명: |
| Description | 설명 |
| Error catalog updated. Future failures with this MC code will use the new mapping. | 오류 카탈로그를 업데이트했습니다. 이 MC 코드의 실패에는 이제 새 정보가 쓰입니다. |
| Could not update catalog:\n\n%s | 카탈로그를 업데이트하지 못했습니다:\n\n%s |
| Check the confirmation box before deleting all Smart Print data. | Smart Print 데이터를 모두 삭제하려면 먼저 확인란을 체크하세요. |
| Permanently delete the print history, failure logs, printer learning, the undo list and your custom error catalog?\n\nThis cannot be undone. | 출력 기록, 실패 로그, 프린터 학습, 되돌리기 목록, 직접 추가한 오류 목록을 영구히 삭제할까요?\n\n되돌릴 수 없습니다. |
| All Smart Print data has been removed from this computer. | 이 컴퓨터의 Smart Print 데이터를 모두 지웠습니다. |
| Some Smart Print files could not be deleted:\n\n%s | 일부 Smart Print 파일을 삭제하지 못했습니다:\n\n%s |
| Some Smart Print data could not be loaded:\n\n%s | 일부 Smart Print 데이터를 불러오지 못했습니다:\n\n%s |
| Custom error catalog: %s (%s) | 사용자 오류 카탈로그: %s (%s) |
| Custom error catalog: not created yet (%s) | 사용자 오류 카탈로그: 아직 없음 (%s) |
| Learned from this printer: %1%. | 이 프린터에서 배운 점: %1% 때문입니다. |
| Smart Print works only with Bambu Lab printer profiles.\n\nSelect a Bambu Lab printer under the printer preset menu. Other vendor profiles (Prusa, Creality, etc.) are not supported. | Smart Print는 Bambu Lab 프린터 프로필에서만 동작합니다.\n\n프린터 프리셋 메뉴에서 Bambu Lab 프린터를 선택하세요. 다른 제조사 프로필(Prusa, Creality 등)은 지원하지 않습니다. |
| Smart Print could not save local data:\n\n%s\n\nCheck disk space and folder permissions. New history may not persist until this is fixed. | Smart Print가 로컬 데이터를 저장하지 못했습니다:\n\n%s\n\n디스크 공간과 폴더 권한을 확인하세요. 해결될 때까지 새 기록이 남지 않을 수 있습니다. |
| Printer learning data could not be loaded (backup created). | 프린터 학습 데이터를 불러오지 못했습니다 (백업을 만들었습니다). |
| Smart Print had trouble loading saved data:\n\n | Smart Print가 저장된 데이터를 불러오는 중 문제가 있었습니다:\n\n |
| New sessions may start with empty history for affected files. | 해당 파일은 새 세션에서 빈 기록으로 시작할 수 있습니다. |
| %s Smart Print | %s Smart Print |
| Smart Print is turned off.\n\nEnable it to analyze models, suggest settings, and use one-click Print from Smart Print. | Smart Print가 꺼져 있습니다.\n\n켜면 모델을 분석하고, 설정을 제안하고, Smart Print에서 원클릭 출력을 쓸 수 있습니다. |
| Enable Smart Print | Smart Print 켜기 |
| Open Smart Print | 스마트 프린트 열기 |
| Not now | 나중에 |
| The printer has %s loaded, but the filament preset is "%s".\n\nSwitch to "%s"? | 프린터에는 %s가 들어 있는데 필라멘트 프리셋은 "%s"입니다.\n\n"%s"(으)로 바꿀까요? |
| Filament does not match | 필라멘트가 맞지 않음 |
| Switch preset | 프리셋 바꾸기 |
| Keep | 유지 |
| Print failed. See what went wrong and which settings may help. | 출력에 실패했습니다. 무엇이 문제였고 어떤 설정이 도움이 될지 확인하세요. |
| %zu prints failed. See what went wrong and which settings may help. | 출력 %zu개가 실패했습니다. 무엇이 문제였고 어떤 설정이 도움이 될지 확인하세요. |
| Show details | 자세히 보기 |
| Could not show settings preview:\n\n%s | 설정 미리보기를 보여줄 수 없습니다:\n\n%s |
| Safe mode blocked some risky changes: | 안전 모드가 위험한 변경 일부를 막았습니다: |
| Smart Print — Safe mode | Smart Print — 안전 모드 |
| These settings could not be changed with the presets selected now: | 지금 선택된 프리셋에서는 다음 설정을 바꿀 수 없었습니다: |
| The last change was made while other presets were selected. Select them, then undo again: | 마지막 변경은 다른 프리셋에서 이루어졌습니다. 다음 프리셋을 선택한 뒤 다시 되돌리세요: |
| The settings from before the last change are back. | 마지막 변경 전의 설정으로 되돌렸습니다. |
| Part of the change was made in these presets and is still there: | 변경의 일부는 다음 프리셋에 있어 그대로 남아 있습니다: |
| There is no change to undo. | 되돌릴 변경이 없습니다. |
| Select a printer in the Device tab first. | 먼저 장치 탭에서 프린터를 선택하세요. |
| The printer has not reported its model yet. Wait until it is connected, then try again. | 프린터가 아직 모델을 알려주지 않았습니다. 연결된 뒤 다시 시도하세요. |
| No profile for %s is installed. Add this printer in the printer list, then try again. | %s 프로필이 설치되어 있지 않습니다. 프린터 목록에서 이 프린터를 추가한 뒤 다시 시도하세요. |
| Loaded printer profile: %s | 프린터 프로필을 불러왔습니다: %s |
| Smart Print: %d%% ready — %zu suggested change(s). Open Smart Print when you want to review. | Smart Print: 준비도 %d%% — 제안된 변경 %zu건. 확인하려면 Smart Print를 여세요. |
| Smart Print could not complete this action:\n\n%s | Smart Print가 이 작업을 끝내지 못했습니다:\n\n%s |
| No project is open. | 열린 프로젝트가 없습니다. |
| Bambu Lab printer required | Bambu Lab 프린터가 필요합니다 |
| Switch to Bambu profile | Bambu 프로필로 전환 |
| Load a model on the plate before running analysis. | 분석하기 전에 플레이트에 모델을 올리세요. |
| Smart Print analysis failed:\n\n%s | Smart Print 분석 실패:\n\n%s |
| Smart Print analysis failed due to an unexpected error. | 예상하지 못한 오류로 Smart Print 분석에 실패했습니다. |
| Enable Smart Print in Preferences first. | 먼저 환경설정에서 Smart Print를 켜세요. |
| Load a model before running analysis. | 분석하기 전에 모델을 불러오세요. |
| No plates with models to analyze. | 분석할 모델이 있는 플레이트가 없습니다. |
| Smart Print could not analyze all plates:\n\n%s | Smart Print가 모든 플레이트를 분석하지 못했습니다:\n\n%s |
| Smart Print could not analyze all plates due to an unexpected error. | 예상하지 못한 오류로 Smart Print가 모든 플레이트를 분석하지 못했습니다. |
| Enable Smart Print first. | 먼저 Smart Print를 켜세요. |
| Load a model on the plate first. | 먼저 플레이트에 모델을 올리세요. |
| No setting changes to apply — current plate already looks good. | 적용할 설정 변경이 없습니다 — 현재 플레이트는 이미 괜찮아 보입니다. |
| Quick apply failed:\n\n%s | 빠른 적용 실패:\n\n%s |
| Load a model on the plate before exporting a report. | 보고서를 내보내기 전에 플레이트에 모델을 올리세요. |
| Export Smart Print report | Smart Print 보고서 내보내기 |
| JSON files (*.json)\|*.json | JSON 파일 (*.json)\|*.json |
| Report saved to:\n%s | 보고서를 저장했습니다:\n%s |
| Could not save report:\n%s | 보고서를 저장하지 못했습니다:\n%s |
| Unknown error | 알 수 없는 오류 |
| Print failed | 출력 실패 |
| %s — %zu fix(es) ready | %s — 수정 %zu건 준비됨 |
| Smart Print finished slicing. G-code is ready on this plate.\n\nInstall the Bambu Network plug-in and bind a printer to send jobs. | Smart Print가 슬라이스를 마쳤습니다. 이 플레이트의 G-code가 준비되었습니다.\n\n작업을 보내려면 Bambu 네트워크 플러그인을 설치하고 프린터를 연결하세요. |
| Smart Print is already running. Wait for the current step to finish. | Smart Print가 이미 실행 중입니다. 현재 단계가 끝날 때까지 기다리세요. |
| Wait for the current slice or export to finish before starting Smart Print. | Smart Print를 시작하기 전에 진행 중인 슬라이스나 내보내기가 끝날 때까지 기다리세요. |
| Could not analyze the current plate. | 현재 플레이트를 분석하지 못했습니다. |
| The plate could not be sliced, so nothing was sent. Finish editing the model, check the messages in the 3D view, then press Print again. | 플레이트를 슬라이스하지 못해 아무것도 보내지 않았습니다. 모델 편집을 마치고 3D 화면의 메시지를 확인한 뒤 다시 출력을 누르세요. |
| Smart Print could not finish one-click Print:\n\n%s | Smart Print가 원클릭 출력을 끝내지 못했습니다:\n\n%s |
| Smart Print could not finish one-click Print due to an unexpected error. | 예상하지 못한 오류로 Smart Print가 원클릭 출력을 끝내지 못했습니다. |
| Load a model on the plate before using Smart slice. | 스마트 슬라이스를 쓰기 전에 플레이트에 모델을 올리세요. |
| No setting changes are recommended. Slice with current settings? | 추천할 설정 변경이 없습니다. 현재 설정으로 슬라이스할까요? |
| %s — Smart slice | %s — 스마트 슬라이스 |
| Smart slice failed:\n\n%s | 스마트 슬라이스 실패:\n\n%s |
| Smart slice failed due to an unexpected error. | 예상하지 못한 오류로 스마트 슬라이스에 실패했습니다. |
| Could not open print history:\n\n%s | 출력 기록을 열지 못했습니다:\n\n%s |
| Could not open privacy dialog:\n\n%s | 개인정보 창을 열지 못했습니다:\n\n%s |
| Cloud login disabled (stealth mode). | 클라우드 로그인이 꺼져 있습니다 (Stealth Mode). |
| Bambu Lab cloud is off — enable it under Preferences → Online. | Bambu Lab 클라우드가 꺼져 있습니다 — 환경설정 → 온라인에서 켜세요. |
| Bambu Network plug-in not installed. | Bambu 네트워크 플러그인이 설치되지 않았습니다. |
| Not signed in to Bambu Lab. | Bambu Lab에 로그인하지 않았습니다. |
| Signed in to Bambu Lab. | Bambu Lab에 로그인했습니다. |
| Signed in as %s | %s(으)로 로그인됨 |
| Stealth mode is enabled. Disable it in Preferences to use Bambu Lab cloud login. | Stealth Mode가 켜져 있습니다. Bambu Lab 클라우드 로그인을 쓰려면 환경설정에서 끄세요. |
| Turn on “Enable Bambu Cloud” under Preferences → Online, then sign in again. | 환경설정 → 온라인에서 "Bambu Cloud 사용"을 켠 뒤 다시 로그인하세요. |
| Network services are not available. | 네트워크 서비스를 사용할 수 없습니다. |
| Slice this plate for slice-aware analysis (unsupported islands, bridges). | 슬라이스하면 슬라이스 기반 분석(지지되지 않는 섬, 브릿지)을 할 수 있습니다. |
| Smart Print workflow failed:\n\n%s | Smart Print 작업 흐름 실패:\n\n%s |
| Smart Print workflow failed due to an unexpected error. | 예상하지 못한 오류로 Smart Print 작업 흐름에 실패했습니다. |
| The last print did not finish successfully. I can suggest safer settings. | 지난 출력이 성공적으로 끝나지 않았습니다. 더 안전한 설정을 제안할 수 있습니다. |
| Smart Print: slicing failed after applying suggested settings. Check the notifications panel for details. | Smart Print: 제안된 설정을 적용한 뒤 슬라이스에 실패했습니다. 알림 패널에서 자세한 내용을 확인하세요. |
| Unsupported slice area: %.0f%% | 지지되지 않는 슬라이스 영역: %.0f%% |
| Unsupported islands: %d | 지지되지 않는 섬: %d |
| Longest bridge: %.1f mm | 가장 긴 브릿지: %.1f mm |
| Smart slice finished. Slice analysis suggests additional changes — preview and apply to re-slice, or dismiss to keep current settings. | 스마트 슬라이스를 마쳤습니다. 슬라이스 분석에서 추가 변경을 제안합니다 — 미리보기 후 적용해 다시 슬라이스하거나, 닫고 현재 설정을 유지하세요. |
| Smart slice finished. No further setting changes from slice analysis; review geometry risks below. | 스마트 슬라이스를 마쳤습니다. 슬라이스 분석에서 추가로 바꿀 설정은 없습니다. 아래 형상 위험 요소를 확인하세요. |
| Load a model, then press Print | 모델을 불러온 뒤 출력을 누르세요 |
| Press Print when ready | 준비되면 출력을 누르세요 |
| Load the suggested filament, then Print | 제안된 필라멘트를 넣은 뒤 출력하세요 |
| Ready to Print | 출력 준비 완료 |
| Print OK — %s | 출력 가능 — %s |
| Print OK — minor tweaks suggested | 출력 가능 — 작은 조정 제안 |
| Review before Print — %s | 출력 전 확인 — %s |
| Review before Print — higher failure risk | 출력 전 확인 — 실패 위험 높음 |
| Smart Print: analyzing model… | Smart Print: 모델 분석 중… |
| Smart Print: applying suggested settings… | Smart Print: 제안된 설정 적용 중… |
| Smart Print: slicing… | Smart Print: 슬라이스 중… |
| Smart Print: sending to printer… | Smart Print: 프린터로 보내는 중… |
| ~%s | ~%s |
| ~%.0fg | ~%.0fg |
| Print readiness | 출력 준비도 |
| Recent (30d) | 최근 (30일) |
| %d%% — %s | %d%% — %s |
| High | 높음 |
| Medium | 중간 |
| Low | 낮음 |
| Review diagnosis and suggested fixes | 진단 결과와 제안된 수정을 검토하세요 |
| Smart slice results for the current plate | 현재 플레이트 스마트 슬라이스 결과 |
|  · complexity %d/100 |  · 복잡도 %d/100 |
| Suggested material | 추천 재료 |
| This failure is not fully mapped in the error catalog. Verify HMS codes on the printer before applying fixes. | 이 실패는 오류 카탈로그에 완전히 등록되어 있지 않습니다. 수정을 적용하기 전에 프린터의 HMS 코드를 확인하세요. |
| Failure diagnosis | 실패 진단 |
| Details | 세부 사항 |
| Confidence | 신뢰도 |
| %d%% | %d%% |
| Improve future diagnosis | 다음 진단 개선 |
| Add MC error codes under Smart Print → Privacy & data. HMS codes are listed below when available. | Smart Print → 개인정보 및 데이터에서 MC 오류 코드를 추가하세요. HMS 코드가 있으면 아래에 표시됩니다. |
| Planned adjustments (%zu) | 예정된 조정 (%zu) |
| Things to watch | 주의할 점 |
| %zu setting change(s) suggested. Preview the diff before applying. | 설정 변경 %zu건이 제안되었습니다. 적용 전에 미리보기로 확인하세요. |
| No setting changes recommended. You can close this dialog and continue slicing. | 추가 설정 변경은 없습니다. 닫고 슬라이스를 계속하셔도 됩니다. |
| Print without changes | 변경 없이 출력 |
| Preview changes | 변경 미리보기 |
| Apply & re-slice | 적용 후 다시 슬라이스 |
| Got it | 알겠습니다 |
| Apply fixes & slice | 수정 적용 후 슬라이스 |
| Apply & slice | 적용 후 슬라이스 |
| Sample model not found:\n%s | 예제 모델을 찾을 수 없습니다:\n%s |
| Press Print to start Smart Print.\n\nLoad the bundled sample cube now, or import your own model. | 출력을 누르면 Smart Print가 시작됩니다.\n\n지금 기본 예제 큐브를 불러오거나, 직접 모델을 가져오세요. |
| First print | 첫 출력 |
| Load sample | 예제 불러오기 |
| slower first layer | 더 느린 첫 층 |
| warmer bed | 더 높은 베드 온도 |
| wider brim | 더 넓은 브림 |
| more retraction | 더 긴 리트랙션 |
| slower outer walls | 더 느린 외벽 |
| Print finished. Tell VerSlicer how it came out so the next one is better. | 출력이 끝났습니다. 결과를 알려주시면 다음 출력이 더 좋아집니다. |
| How did it come out? | 결과가 어땠나요? |
| It came out well | 잘 나왔어요 |
| How did the print come out? | 출력 결과가 어땠나요? |
| How did "%s" come out? | "%s" 출력 결과가 어땠나요? |
| Print result | 출력 결과 |
| Thanks. Recorded as a good print for this printer. | 감사합니다. 이 프린터의 성공한 출력으로 기록했습니다. |
| Recorded. Next time Smart Print will suggest a %s for this printer, and the review will say it was learned from this print. | 기록했습니다. 다음부터 Smart Print가 이 프린터에 %s 설정을 제안하고, 검토 창에 이번 출력에서 배운 것이라고 표시합니다. |
| Recorded. The setting change learned from it waits for your approval in Preferences → Smart Print. | 기록했습니다. 여기서 배운 설정 변경은 환경설정 → Smart Print에서 승인을 기다립니다. |
| Recorded. This problem does not change settings by itself; it counts toward this printer's history, which the assistant reads. | 기록했습니다. 이 문제는 설정을 직접 바꾸지는 않지만, 어시스턴트가 참고하는 이 프린터의 기록에 반영됩니다. |
| No setting changes are pending — review model insights below. | 추가 설정 변경은 없습니다. 아래 모델 인사이트를 확인해 주세요. |
| Smart Print: %d%% estimated ready. Open Smart Print for details. | Smart Print: 예상 준비도 %d%%. 자세한 내용은 Smart Print를 여세요. |
| Steep overhangs were found on this model. Turning on supports can improve print success. | 급한 오버행이 있습니다. 서포트를 켜면 출력 성공률이 높아질 수 있습니다. |
| Turn on supports | 서포트 켜기 |
| A wider brim helps tall prints stay stable on the bed. | 넓은 브림은 키가 큰 출력물이 베드에서 흔들리지 않게 도와줍니다. |
| This model is tall. A brim can help keep it stable on the bed. | 모델이 높습니다. 브림을 추가하면 베드에서 더 안정적으로 출력할 수 있습니다. |
| Apply | 적용 |
| Safer first-layer settings can reduce the risk of the print coming loose. | 첫 층 설정을 안전하게 바꾸면 출력물이 떨어질 위험을 줄일 수 있습니다. |
| The first layer may not stick well with the current settings. I can suggest safer values. | 현재 설정으로는 첫 레이어 접착이 약할 수 있습니다. 더 안전한 값을 제안할 수 있습니다. |
| Apply suggestions | 제안 적용 |
| Use %s preset | %s 프리셋 사용 |
| Fix filament preset | 필라멘트 프리셋 수정 |
| No compatible Bambu Lab printer profile was found. | 호환되는 Bambu Lab 프린터 프로필을 찾지 못했습니다. |
| No model on the build plate yet.\n\nLoad the bundled sample cube and try Print again? | 빌드 플레이트에 아직 모델이 없습니다.\n\n기본 예제 큐브를 불러와 다시 출력할까요? |
| Sample model | 예제 모델 |
| The Bambu Network plug-in is not installed.\n\nYou can slice and save G-code now, or install the plug-in to send to the printer. | Bambu 네트워크 플러그인이 설치되지 않았습니다.\n\n지금 슬라이스해 G-code를 저장하거나, 플러그인을 설치해 프린터로 보낼 수 있습니다. |
| Install plug-in | 플러그인 설치 |
| Slice only | 슬라이스만 |
| No printer is selected in the Device tab.\n\nBind or select your printer, then press Print again. | 장치 탭에서 선택한 프린터가 없습니다.\n\n프린터를 연결하거나 선택한 뒤 다시 출력을 누르세요. |
| Printer not connected | 프린터가 연결되지 않음 |
| Open Device tab | 장치 탭 열기 |
| Connect your printer | 프린터 연결 |
| Choose how to connect your Bambu Lab printer.\nA connected printer enables send and Smart Print failure learning. | Bambu Lab 프린터를 연결할 방법을 고르세요.\n프린터를 연결하면 출력을 보낼 수 있고 Smart Print가 실패에서 학습합니다. |
| Sign in with Bambu account | Bambu 계정으로 로그인 |
| Pick from network scan | 네트워크 검색에서 선택 |
| Open Device tab (LAN / advanced) | 장치 탭 열기 (LAN / 고급) |
| Install the Bambu Network plug-in first. | 먼저 Bambu 네트워크 플러그인을 설치하세요. |
| No printers found on the network.\n\nMake sure your printer is on and signed in to the same account, or use LAN mode from the Device tab. | 네트워크에서 프린터를 찾지 못했습니다.\n\n프린터가 켜져 있고 같은 계정으로 로그인되어 있는지 확인하거나, 장치 탭에서 LAN 모드를 쓰세요. |
| No printers found | 프린터를 찾지 못함 |
| Select a printer: | 프린터 선택: |
| Network scan | 네트워크 검색 |
| VerSlicer works best with the Bambu Network plug-in for sending prints.\n\nInstall it now? You can still slice and export G-code without it. | 출력을 보내려면 Bambu 네트워크 플러그인이 있는 것이 가장 좋습니다.\n\n지금 설치할까요? 플러그인이 없어도 슬라이스와 G-code 내보내기는 할 수 있습니다. |
| Bambu Network plug-in | Bambu 네트워크 플러그인 |
| Install now | 지금 설치 |
| Later | 나중에 |
| Complete the Setup steps on the Smart Print bar, then press Print. | Smart Print 막대의 설정 단계를 마친 뒤 출력을 누르세요. |
| Setup wizard | 설정 마법사 |
| Printer bound | 프린터 연결됨 |
| First slice | 첫 슬라이스 |
| First send | 첫 전송 |
| Failure learned | 실패 학습됨 |
| First Reprint | 첫 재출력 |
| 1 Printer | 1 프린터 |
| 2 Plug-in | 2 플러그인 |
| 3 Connect | 3 연결 |
| 4 Model | 4 모델 |
| Print (%d/4 ready) | 출력 (%d/4 준비) |
| Set up printer | 프린터 설정 |
| No printer is connected yet.\n\nConnect your Bambu printer to send jobs and enable failure learning. | 아직 연결된 프린터가 없습니다.\n\nBambu 프린터를 연결하면 작업을 보내고 실패 학습을 쓸 수 있습니다. |
| Connect printer | 프린터 연결 |
| %d/4 setup steps | 설정 %d/4단계 |

### K. Assistant and MakerWorld
Files: Assistant/AssistantChatPanel.cpp, Assistant/ChatGptAccountBar.cpp, Assistant/AiPrivacyConsent.cpp, Assistant/AssistantReviewDialog.cpp, Assistant/AssistantLearningSummary.cpp, GLCanvas3D.cpp:8745-8850, MakerWorld/MakerWorldImportFlow.cpp, MakerWorld/MakerWorldPickDialog.cpp, MakerWorld/MakerWorldPrintOfferDialog.cpp, libslic3r/BambuSmartPrint/PrintFeedback.cpp

| English | Korean |
|---|---|
| Agree to the AI assistant data notice first. Send your message again to see it. | AI 도우미 개인정보 안내에 동의해야 사용할 수 있습니다. 메시지를 다시 보내면 안내가 열립니다. |
| Connect ChatGPT with the button above. | 먼저 위의 「ChatGPT 계정 연결」을 눌러 주세요. |
| Allow ChatGPT plan use in the browser. A Plus or Pro account is required. | 브라우저에서 ChatGPT 사용 허용을 눌러 주세요. Plus 또는 Pro 계정이어야 합니다. |
| ChatGPT sign-in expired. Press Connect again. | 로그인 시간이 지났거나 만료되었습니다. 「ChatGPT 계정 연결」을 다시 눌러 주세요. |
| Could not save the ChatGPT sign-in on this Mac. | 이 Mac에 로그인 정보를 저장하지 못했습니다. |
| You've hit your ChatGPT usage limit. Try again later or choose another model. | ChatGPT 사용 한도에 도달했습니다. 잠시 후 다시 시도하거나 다른 모델을 골라 주세요. |
| Your ChatGPT connection is no longer valid. Sign out, then connect again. | ChatGPT 연결이 더 이상 유효하지 않습니다. 「해제」 후 다시 연결해 주세요. |
| ChatGPT is having a temporary problem. Try again in a moment. | ChatGPT 서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요. |
| This ChatGPT plan has no models VerSlicer can use. A Plus or Pro plan is required. | 이 ChatGPT 요금제에서는 VerSlicer가 쓸 수 있는 모델이 없습니다. Plus 또는 Pro 요금제가 필요합니다. |
| Request cancelled. | 요청을 취소했습니다. |
| Couldn't start the sign-in. Restart VerSlicer and connect again. | 로그인 창을 열지 못했습니다. VerSlicer를 다시 시작한 뒤 연결해 주세요. |
| Can't reach ChatGPT. Check your internet connection. | ChatGPT에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요. |
| That ChatGPT model is not available. Choose another one. | 고른 ChatGPT 모델을 쓸 수 없습니다. 다른 모델을 선택해 주세요. |
| Request timed out. Try again in a moment. | 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요. |
| Got an empty reply. Try sending again. | 빈 응답이 왔습니다. 다시 보내 보세요. |
| Couldn't talk to ChatGPT. Check the account connection and your network. | ChatGPT와 통신하지 못했습니다. 계정 연결과 인터넷을 확인해 주세요. |
| See above for the explanation. To apply automatically, try a direct request like “turn on brim”. | 위 설명을 참고하세요. 자동으로 적용하려면 “브림 켜줘”처럼 직접 요청해 보세요. |
| See above for context. It wasn't applied automatically — select a model on the plate and try again. | 위 설명을 참고하세요. 자동으로 적용되지 않았습니다 — 플레이트에서 모델을 선택하고 다시 시도하세요. |
| Part of the reply couldn't be processed. Try sending your question again. | 답변 일부를 처리하지 못했습니다. 질문을 다시 보내 보세요. |
| Couldn't understand the reply. Try a short request like “turn on brim”. | 답변을 이해하지 못했습니다. “브림 켜줘”처럼 짧게 요청해 보세요. |
| Something went wrong. Try again in a moment. | 문제가 생겼습니다. 잠시 후 다시 시도하세요. |
| That wasn't applied yet. Put a model on the plate, or try a clearer request like “turn on brim”. | 아직 적용되지 않았습니다. 플레이트에 모델을 올리거나 “브림 켜줘”처럼 더 분명하게 요청해 보세요. |
| That wasn't applied yet. Say the result you want, like “turn on brim”. | 아직 적용되지 않았습니다. “브림 켜줘”처럼 원하는 결과를 말해 보세요. |
| Nothing was applied. Put a model on the plate and try again. | 적용된 것이 없습니다. 플레이트에 모델을 올리고 다시 시도하세요. |
| Nothing was applied. Try a more specific request. | 적용된 것이 없습니다. 더 구체적으로 요청해 보세요. |
| Cancelled — nothing was changed. | 취소했습니다 — 아무것도 바뀌지 않았습니다. |
| Preview only — close the compare dialog to finish or cancel. | 미리보기만 — 비교 창을 닫아 완료하거나 취소하세요. |
| (Question mode — suggested changes were not applied.) | (「설명만」이라서 제안한 변경은 적용하지 않았습니다.) |
| Settings were already at the requested values — nothing changed. | 설정이 이미 요청한 값이라 바뀐 것이 없습니다. |
| Nothing was applied. Select a model on the plate and try again. | 적용된 것이 없습니다. 플레이트에서 모델을 선택하고 다시 시도하세요. |
| Enabled brim — extra plastic around the bottom for better adhesion. | 브림을 켰습니다 — 바닥 둘레에 재료를 더해 접착력을 높입니다. |
| Enabled tree supports for overhanging parts. | 튀어나온 부분에 트리 서포트를 켰습니다. |
| Adjusted print speed. | 출력 속도를 조정했습니다. |
| Adjusted infill and walls to make the part stronger. | 더 튼튼하도록 채우기와 벽을 조정했습니다. |
| Turned brim off. | 브림을 껐습니다. |
| Rotated the selected model. | 선택한 모델을 회전했습니다. |
| Resized the model. | 모델 크기를 조정했습니다. |
| Re-arranged models on the build plate. | 빌드 플레이트의 모델을 다시 배치했습니다. |
| Arranged models by object. | 객체 단위로 모델을 배치했습니다. |
| Split the model into separate objects. | 모델을 개별 객체로 나눴습니다. |
| Added a new build plate. | 새 빌드 플레이트를 추가했습니다. |
| Drilled a hole in the model. | 모델에 구멍을 뚫었습니다. |
| Added a handle to the model. | 모델에 손잡이를 추가했습니다. |
| Added reinforcement ribs. | 보강 리브를 추가했습니다. |
| Modified model geometry. | 모델 형상을 수정했습니다. |
| Repaired the mesh. | 메쉬를 수리했습니다. |
| Mirrored the model. | 모델을 대칭으로 만들었습니다. |
| Started slicing the current plate. | 현재 플레이트 슬라이스를 시작했습니다. |
| Adjusted settings to reduce stringing. | 실 생김을 줄이도록 설정을 조정했습니다. |
| Adjusted layer height. | 레이어 높이를 조정했습니다. |
| Adjusted print temperature. | 출력 온도를 조정했습니다. |
| Moved the model. | 모델을 옮겼습니다. |
| Deleted the selected model. | 선택한 모델을 삭제했습니다. |
| Print settings updated. | 출력 설정을 바꿨습니다. |
| Done | 완료 |
| Answer ready | 답변 준비됨 |
| AI Assistant | AI 도우미 |
| System | 시스템 |
| ChatGPT signed out. | ChatGPT 연결이 해제되었습니다. |
| Explain | 설명만 |
| Only explains. Nothing in the slicer is changed. | 설명만 합니다. 슬라이서는 아무것도 바꾸지 않습니다. |
| Change | 바꾸기 |
| Makes the changes you ask for. You see settings before they are applied. | 요청한 대로 바꿉니다. 설정은 적용하기 전에 먼저 보여 드립니다. |
| New chat | 새 대화 |
| ChatGPT model | ChatGPT 모델 |
| Mic | 음성 |
| Working | 작업 중 |
| The assistant is still working. Ask this again when it is done. | 도우미가 아직 작업 중입니다. 끝난 뒤에 다시 물어보세요. |
| The assistant answers questions about printing and changes settings for you. It uses your ChatGPT Plus or Pro account: press Connect ChatGPT above to start. | 도우미가 출력에 대한 질문에 답하고 설정을 대신 바꿔 드립니다. ChatGPT Plus 또는 Pro 계정을 사용합니다. 위의 ChatGPT 연결을 눌러 시작하세요. |
| Say what you want: rotate it, make it stronger, stop the corners lifting. You see settings before they are applied. | 원하는 것을 말하세요. 돌려줘, 더 튼튼하게, 모서리가 안 뜨게처럼요. 설정은 적용하기 전에 먼저 보여 드립니다. |
| Ask anything about printing. Nothing will be changed. | 출력에 대해 무엇이든 물어보세요. 아무것도 바꾸지 않습니다. |
| e.g. rotate 45°, scale to 50%, make it stronger, reduce corner warping | 예: 45도 회전, 50%로 축소, 더 튼튼하게, 모서리 들뜸 줄이기 |
| e.g. What is a brim? When do I need supports? | 예: 브림이 뭐예요? 서포트는 언제 필요해? |
| Will this print well? | 이거 잘 뽑힐까? |
| Make it stronger | 더 튼튼하게 해줘 |
| Rotate it 45 degrees | 45도 돌려줘 |
| What is a brim? | 브림이 뭐야? |
| When do I need supports? | 서포트는 언제 필요해? |
| Why do corners lift? | 모서리는 왜 들떠? |
| Put the last settings back. | 마지막으로 바꾼 설정을 되돌렸습니다. |
| Connect a ChatGPT account. | ChatGPT 계정을 연결하세요. |
| Loading models… | 모델을 불러오는 중… |
| You | 나 |
| Question (explain only — do not change slicer settings):\n | 질문 (설명만, 슬라이서 변경 금지):\n |
| Explain is selected, so the model was not loaded. Choose Change to load it. | 「설명만」이 선택되어 있어 모델을 불러오지 않았습니다. 불러오려면 「바꾸기」를 선택하세요. |
| Explain is selected, so nothing was changed. Choose Change to have it done. | 「설명만」이 선택되어 있어 아무것도 바꾸지 않았습니다. 바꾸려면 「바꾸기」를 선택하세요. |
| Make this change | 이대로 바꾸기 |
| Preparing and applying changes… | 변경안을 만들고 바로 적용합니다… |
| Preparing an answer… | 답변을 준비하고 있습니다… |
| Stopped here. | 여기서 멈췄습니다. |
| Cancelled. | 취소했습니다. |
| Listening | 듣는 중 |
| Voice input is only available on macOS. | 음성 입력은 macOS에서만 사용할 수 있습니다. |
| Voice text is in the box. Check it, then send. | 음성 내용이 입력창에 들어갔습니다. 확인한 뒤 보내세요. |
| Processing voice… | 음성을 처리하는 중… |
| Listening… Tap Mic again when you are done. | 듣는 중… 다 말했으면 음성 버튼을 다시 누르세요. |
| ChatGPT is not connected yet. Your text stays in the box while the browser opens. | 아직 ChatGPT가 연결되지 않았습니다. 입력한 문장은 남겨 두고, 브라우저에서 로그인을 진행합니다. |
| This only needs an answer. Nothing will be changed. | 답변만 필요한 질문입니다. 아무것도 바꾸지 않습니다. |
| Undo | 실행 취소 |
| Couldn't finish that. Try saying what you want a bit more specifically. | 완료하지 못했습니다. 원하는 것을 조금 더 구체적으로 말해 보세요. |
| OK. | 확인했습니다. |
| Retrying… | 다시 시도하는 중… |
| Ready — %u model(s) | 준비됨 — 모델 %u개 |
| Couldn't process the AI reply. Try sending again. | AI 응답을 처리하지 못했습니다. 다시 보내 보세요. |
| Connect ChatGPT | ChatGPT 계정 연결 |
| ChatGPT connected | ChatGPT 연결됨 |
| Remove the ChatGPT connection on this Mac. | 이 Mac에서 ChatGPT 연결을 지웁니다. |
| Opens the browser. Sign in to ChatGPT and allow access. | 브라우저가 열립니다. ChatGPT에 로그인하고 허용을 누르세요. |
| Remove the saved ChatGPT connection on this Mac? | 이 Mac에 저장된 ChatGPT 연결을 지울까요? |
| Sign out of ChatGPT | ChatGPT 연결 해제 |
| Cancel sign-in | 로그인 취소 |
| Waiting for the browser… | 브라우저에서 로그인 중… |
| The browser will open. Sign in to ChatGPT and allow VerSlicer. Come back here when it finishes. | 브라우저가 열립니다. ChatGPT에 로그인하고, VerSlicer 사용 허용을 누르세요. 이 창으로 돌아오면 연결이 끝납니다. |
| Sign-in cancelled. Press Connect ChatGPT to try again. | 로그인을 취소했습니다. 다시 하려면 ChatGPT 연결을 누르세요. |
| Your ChatGPT account is on the Free plan. The VerSlicer AI assistant needs a ChatGPT Plus or Pro plan, so requests will not work with this account.\n\nUpgrade your plan on chatgpt.com, then sign out and connect again. | ChatGPT 계정이 무료(Free) 플랜입니다. VerSlicer AI 도우미는 ChatGPT Plus 또는 Pro 플랜이 필요하므로 이 계정으로는 요청이 동작하지 않습니다.\n\nchatgpt.com에서 플랜을 업그레이드한 뒤, 연결을 해제하고 다시 연결해 주세요. |
| ChatGPT Plus or Pro is required | ChatGPT Plus 또는 Pro가 필요합니다 |
| See ChatGPT plans | ChatGPT 플랜 보기 |
| This ChatGPT account is on the Free plan. The AI assistant needs ChatGPT Plus or Pro. | 이 ChatGPT 계정은 무료 플랜입니다. AI 도우미는 ChatGPT Plus 또는 Pro가 필요합니다. |
| The AI assistant uses OpenAI's ChatGPT. When you use it, the following is sent to OpenAI under your ChatGPT account:\n\n• What you type or say\n• Plate state: model names, sizes and rotation; current printer, filament and print settings\n• Printer error codes and alerts (when you ask about a failed print)\n\nModel files (STL/3MF) and G-code are not sent. Voice input uses macOS speech recognition. Your sign-in is stored only on this Mac, in a file only your user account can read; there is no VerSlicer server.\n\nAgree and use the AI assistant? | AI 도우미는 OpenAI의 ChatGPT를 사용합니다. 사용하면 다음 정보가 내 ChatGPT 계정으로 OpenAI에 전송됩니다.\n\n• 입력하거나 말한 요청 문장\n• 플레이트 상태: 모델 이름·크기·회전, 현재 프린터·필라멘트·출력 설정\n• 프린터 오류 코드와 알림(출력 실패를 물어볼 때)\n\n모델 파일(STL/3MF) 자체와 G-code는 보내지 않습니다. 음성 입력은 macOS 음성 인식을 사용합니다. 로그인 정보는 이 Mac에서 내 사용자 계정만 읽을 수 있는 파일에만 저장되며 VerSlicer 서버는 없습니다.\n\n동의하고 AI 도우미를 사용할까요? |
| AI assistant and your data | AI 도우미 개인정보 안내 |
| Agree | 동의 |
| Apply these changes? | 이렇게 바꿀까요? |
| Settings to change (%zu) | 바꿀 설정 (%zu) |
| Also | 함께 하는 일 |
| Expected effect | 예상 효과 |
| Don't apply | 그만두기 |
| the first layer coming loose from the bed | 첫 층이 베드에서 떨어지는 문제 |
| filament problems (tangles, jams, run-outs) | 필라멘트 문제 (엉킴, 걸림, 소진) |
| nozzle or bed temperature faults | 노즐이나 베드 온도 오류 |
| mechanical problems (collisions, motion errors) | 기계 문제 (충돌, 동작 오류) |
| G-code errors | G-code 오류 |
| lost connection | 연결 끊김 |
| prints you stopped yourself | 직접 멈춘 출력 |
| other causes | 기타 원인 |
| %1% prints recorded, %2% succeeded (%3%%%). | 출력 %1%번 기록, %2%번 성공 (%3%%%). |
| Most failures were caused by %1% (%2% times). | 실패 원인은 주로 %1%였습니다 (%2%번). |
| %1% lesson(s) are waiting for your approval in Smart Print. | 승인을 기다리는 학습 %1%건이 Smart Print에 있습니다. |
| You reported %1% problem(s) after prints finished. | 출력이 끝난 뒤 문제를 %1%번 알려주셨습니다. |
| You marked %1% suggestion(s) as helpful. | 제안 %1%건을 도움이 됨으로 표시했습니다. |
| Nothing learned yet for this printer.\n\nAfter each print, Smart Print records whether it worked. When a print fails, it learns small setting changes (for example a slower first layer) and uses them in the next suggestions for this printer. | 아직 이 프린터에 대해 배운 것이 없습니다.\n\n출력할 때마다 Smart Print가 성공 여부를 기록합니다. 출력이 실패하면 작은 설정 변경(예: 첫 층 속도 낮추기)을 배워 이 프린터의 다음 제안에 반영합니다. |
| Adjusted for this printer: | 이 프린터에 맞게 조정한 것: |
| because %s | %s 때문 |
| These are applied to Smart Print suggestions for this printer. Clear them in Smart Print → Privacy and data. | 이 조정은 이 프린터의 Smart Print 제안에 적용됩니다. Smart Print → 개인정보 및 데이터에서 지울 수 있습니다. |
| What VerSlicer learned | VerSlicer가 배운 것 |
| Open AI assistant | AI 도우미 열기 |
| Voice input error:  | 음성 입력 오류:  |
| Listening… Tap mic again when done speaking. | 듣는 중… 말을 마치면 마이크를 다시 누르세요. |
| Voice input (speech) | 음성 입력 |
| The slicer is not ready to slice. Try again. | 슬라이서가 슬라이스할 준비가 되지 않았습니다. 다시 시도하세요. |
| The slicer is no longer available. | 슬라이서를 더 이상 사용할 수 없습니다. |
| Slicing failed. Adjust the model or settings and try again. | 슬라이싱에 실패했습니다. 모델이나 설정을 조정한 뒤 다시 시도해 주세요. |
| Slicing finished. Check the preview, then press the Print button to send it to your printer. | 슬라이스가 끝났습니다. 미리보기를 확인한 뒤 화면의 출력 버튼을 눌러 프린터로 보내세요. |
| Another MakerWorld import is already in progress. | 다른 MakerWorld 가져오기가 이미 진행 중입니다. |
| Resolving download… | 다운로드 링크 확인 중… |
| Downloading model… | 모델을 내려받는 중… |
| Downloading "%s" from MakerWorld… | MakerWorld에서 "%s" 내려받는 중… |
| Bambu Cloud login is required to download this model. Open login now? | 이 모델을 내려받으려면 Bambu Cloud 로그인이 필요합니다. 지금 로그인 창을 열까요? |
| MakerWorld | MakerWorld |
| Open model page in browser? | 브라우저에서 모델 페이지를 열까요? |
| Selected: %s (id %s). Choose Change to import. | 선택: %s (id %s). 가져오려면 「바꾸기」를 고르세요. |
| Invalid model selection. | 잘못된 모델 선택입니다. |
| Model loaded from MakerWorld. | MakerWorld에서 모델을 불러왔습니다. |
| Import failed: %s | 가져오기 실패: %s |
| Import failed. | 가져오기에 실패했습니다. |
| Slicing… | 슬라이싱 중… |
| Import "%s" from MakerWorld into the slicer? | MakerWorld의 "%s"을(를) 슬라이서로 가져올까요? |
| Import cancelled. | 가져오기를 취소했습니다. |
| With Explain you can search and pick a model. Choose Change to import into the plate. | 「설명만」에서는 모델을 검색하고 고를 수 있습니다. 플레이트로 가져오려면 「바꾸기」를 고르세요. |
| A model chooser is already open. | 모델 선택 창이 이미 열려 있습니다. |
| Searching MakerWorld… | MakerWorld 검색 중… |
| Application configuration is not ready. Restart the slicer and try again. | 앱 설정이 준비되지 않았습니다. 슬라이서를 다시 시작한 뒤 시도하세요. |
| Open MakerWorld search in browser? | 브라우저에서 MakerWorld 검색을 열까요? |
|  (from featured list) |  (추천 목록에서) |
| Found %d models on MakerWorld%s. Choose one in the dialog. | MakerWorld에서 모델 %d개를 찾았습니다%s. 창에서 하나를 고르세요. |
| Search cancelled. | 검색을 취소했습니다. |
| Choose Change to import a MakerWorld model. | MakerWorld 모델을 가져오려면 「바꾸기」를 고르세요. |
| Importing from MakerWorld… | MakerWorld에서 가져오는 중… |
| Preparing MakerWorld import… | MakerWorld 가져오기 준비 중… |
| Import this MakerWorld model into the slicer? | 이 MakerWorld 모델을 슬라이서로 가져올까요? |
| Download a model file from %s and open it in the slicer?\n\nThis address is not on MakerWorld. Open files only from sites you trust. | %s에서 모델 파일을 내려받아 슬라이서에서 열까요?\n\nMakerWorld 주소가 아닙니다. 믿을 수 있는 사이트의 파일만 여세요. |
| Choose Change to search MakerWorld and print. | MakerWorld를 검색하고 출력하려면 「바꾸기」를 고르세요. |
| No models found on MakerWorld. | MakerWorld에서 모델을 찾지 못했습니다. |
| MakerWorld results:\n | MakerWorld 검색 결과:\n |
| Print cancelled. | 출력을 취소했습니다. |
| MakerWorld models | MakerWorld 모델 |
| Choose a model to import into the slicer: | 슬라이서로 가져올 모델을 고르세요: |
| Import into slicer | 슬라이서로 가져오기 |
| MakerWorld print | MakerWorld 출력 |
| Choose a model to print | 출력할 모델을 선택하세요 |
| Models found on MakerWorld. When the timer ends, the highlighted model is imported and sliced. You start the print yourself. | MakerWorld에서 찾은 모델입니다. 시간이 끝나면 강조된 모델을 가져와 슬라이스합니다. 출력은 직접 시작합니다. |
| Import and slice | 가져와서 슬라이스 |
| Import and slice "%s" (%ds) | "%s" 가져와서 슬라이스 (%d초) |
| Import and slice "%s" | "%s" 가져와서 슬라이스 |
| The first layer came loose | 첫 층이 떨어졌어요 |
| Corners lifted or warped | 모서리가 들뜨거나 휘었어요 |
| Strings or blobs between parts | 실이 늘어지거나 덩어리가 생겼어요 |
| Layers shifted sideways | 층이 옆으로 밀렸어요 |
| Rough or wavy walls | 벽면이 거칠거나 울퉁불퉁해요 |
| Something else | 기타 문제 |
| the printer reported temperature faults %1% time(s) | 프린터가 온도 오류를 %1%번 보고했기 |
| the first layer came loose %1% time(s) | 첫 층이 %1%번 떨어졌기 |
| there was stringing or a filament problem %1% time(s) | 실 늘어짐이나 필라멘트 문제가 %1%번 있었기 |
| layers shifted or walls came out rough %1% time(s) | 층 밀림이나 거친 벽면이 %1%번 있었기 |

### K. About, shortcuts, splash
Files: AboutDialog.cpp, KBShortcutsDialog.cpp, GUI_App.cpp:296-405

| English | Korean |
|---|---|
| License Info | 라이선스 정보 |
| Copyright | 저작권 |
| License | 라이센스 |
| Orca Slicer is licensed under  | Orca Slicer의 라이선스는 다음과 같습니다  |
| GNU Affero General Public License, version 3 | GNU Affero 일반 공용 라이선스, 버전 3 |
| Orca Slicer is based on PrusaSlicer and BambuStudio | Orca Slicer는 PrusaSlicer와 BambuStudio를 기반으로 합니다 |
| Libraries | 라이브러리 |
| This software uses open source components whose copyright and other proprietary rights belong to their respective owners | 이 소프트웨어는 저작권 및 기타 소유권이 해당 소유자에게 속한 오픈 소스 구성 요소를 사용합니다 |
| About %s | %s 정보 |
| Orca Slicer  | Orca Slicer  |
| Speak your intent. Print the result. | 원하는 걸 말하세요. 그대로 출력됩니다. |
| 3D printing turns ideas into physical objects. Yet achieving the desired result often requires understanding countless settings and technical terms. VerSlicer began with a simple question: "What if you could describe what you want in everyday language and have it reflected directly in your print setup?" | 3D 프린팅은 아이디어를 실제 물건으로 만들어 줍니다. 하지만 원하는 결과를 얻으려면 수많은 설정과 전문 용어를 이해해야 할 때가 많습니다. VerSlicer는 단순한 질문에서 시작했습니다: "원하는 것을 평소 쓰는 말로 설명하면 그대로 출력 설정에 반영되면 어떨까?" |
| VerSlicer adds an AI assistant to OrcaSlicer's powerful slicing engine. Describe your printing goals through chat or voice, and the assistant interprets your request and applies the relevant settings, connecting your intent with the details of print preparation. | VerSlicer는 OrcaSlicer의 강력한 슬라이싱 엔진에 AI 도우미를 더했습니다. 채팅이나 음성으로 출력 목표를 말하면 도우미가 요청을 이해하고 알맞은 설정을 적용해, 의도와 출력 준비의 세부 사항을 이어 줍니다. |
| Open-source slicing has grown through the collaboration of countless developers and users. Slic3r laid the foundation; PrusaSlicer, Bambu Studio, and SuperSlicer expanded its capabilities; and OrcaSlicer built on this work with precise print controls and advanced calibration tools. | 오픈소스 슬라이서는 수많은 개발자와 사용자의 협업으로 성장해 왔습니다. Slic3r가 기초를 놓았고, PrusaSlicer, Bambu Studio, SuperSlicer가 기능을 넓혔으며, OrcaSlicer는 정밀한 출력 제어와 고급 보정 도구로 그 위에 쌓아 올렸습니다. |
| VerSlicer carries that spirit of collaboration forward. We honor the work and contributions of the projects that came before us as we build an experience that helps more people move beyond complex settings and bring their ideas to life. | VerSlicer는 그 협업의 정신을 이어 갑니다. 앞선 프로젝트들의 작업과 기여를 존중하며, 더 많은 사람이 복잡한 설정을 넘어 자신의 아이디어를 현실로 만들 수 있도록 돕고자 합니다. |
| Version | 버전 |
| Global | 전역 |
| Toolbar | 도구 모음 |
| Objects list | 객체 목록 |
| Preview | 미리 보기 |
| Shift+ | Shift+ |
| New Project | 새 프로젝트 |
| Open Project | 프로젝트 열기 |
| Save Project | 프로젝트 저장 |
| Save Project as | 프로젝트 다른 이름으로 저장 |
| Import geometry data from STL/STEP/3MF/OBJ/AMF files | STL/STEP/3MF/OBJ/AMF 파일에서 형상 데이터 가져오기 |
| Export plate sliced file | 플레이트 슬라이스 파일 내보내기 |
| Slice plate | 플레이트 슬라이스 |
| Print plate | 플레이트 출력 |
| Cut | 잘라내기 |
| Copy to clipboard | 클립보드로 복사 |
| Paste from clipboard | 클립보드에서 붙여넣기 |
| Show/Hide 3Dconnexion devices settings dialog | 3D 연결 장치 설정 표시/숨기기 대화상자 |
| Tab | 탭 |
| Switch table page | 테이블 페이지 전환 |
| Delete selected | 선택된 항목 지우기 |
| Del | Del |
| Show keyboard shortcuts list | 키보드 단축키 목록 보기 |
| Global shortcuts | 전역 단축키 |
| Left mouse button | 마우스 왼쪽 버튼 |
| Right mouse button | 마우스 오른쪽 버튼 |
| Mouse wheel | 마우스 휠 |
| Arrange all objects | 모든 객체 정렬 |
| Arrange objects on selected plates | 선택한 플레이트의 객체 정렬 |
| Auto orients selected objects or all objects. If there are selected objects, it just orients the selected ones. Otherwise, it will orient all objects in the current project. | 선택한 객체 또는 모든 객체의 방향을 자동으로 조정합니다. 선택한 객체가 있는 경우 선택한 객체만 조정되고, 그렇지 않은 경우 프로젝트의 모든 객체가 조정됩니다. |
| Auto orients all objects on the active plate. | 현재 플레이트에 있는 모든 객체의 방향을 자동으로 지정합니다. |
| Collapse/Expand the sidebar | 사이드바 접기/펼치기 |
| Any arrow | -- |
| Movement in camera space | 카메라 공간에서 이동 |
| Select a part | 부품 선택 |
| Select multiple objects | 여러 객체 선택 |
| Select objects by rectangle | 사각형으로 객체 선택 |
| Arrow Up | 화살표 위로 |
| Move selection 10 mm in positive Y direction | 선택 항목을 +Y 방향으로 10mm 이동 |
| Arrow Down | 화살표 아래로 |
| Move selection 10 mm in negative Y direction | 선택 항목을 -Y 방향으로 10mm 이동 |
| Arrow Left | 화살표 왼쪽으로 |
| Move selection 10 mm in negative X direction | 선택 항목을 -X 방향으로 10mm 이동 |
| Arrow Right | 화살표 오른쪽으로 |
| Move selection 10 mm in positive X direction | 선택 항목을 +X 방향으로 10mm 이동 |
| Movement step set to 1 mm | 1mm로 이동 |
| Esc | Esc |
| Deselect all | 모든 선택 취소 |
| Keyboard 1-9: set filament for object/part | 키보드 1-9: 객체/부품에 필라멘트 할당 |
| Camera view - Default | 카메라 시점 - 기본 |
| Camera view - Top | 카메라 시점 - 위 |
| Camera view - Bottom | 카메라 시점 - 아래 |
| Camera view - Front | 카메라 시점 - 앞 |
| Camera view - Behind | 카메라 시점 - 뒤 |
| Camera Angle - Left side | 카메라 각도 - 좌측 |
| Camera Angle - Right side | 카메라 각도 - 우측 |
| Select all objects | 모든 객체 선택 |
| Delete all | 모두 삭제 |
| Redo | 다시 실행 |
| Gizmo move | 변형도구 이동 |
| Gizmo rotate | 변형도구 회전 |
| Gizmo scale | 변형도구 배율 |
| Gizmo place face on bed | 변형도구 바닥면 선택 |
| Gizmo cut | 변형도구 잘라내기 |
| Gizmo mesh boolean | 변형도구 합집합/차집합/교집합 |
| Gizmo FDM paint-on fuzzy skin | -- |
| Gizmo SLA support points | 변형도구 서포트 칠하기 |
| Gizmo FDM paint-on seam | 변형도구 재봉선 칠하기 |
| Gizmo text emboss/engrave | 변형도구 - 텍스트 엠보싱/인그레이빙 |
| Gizmo measure | 변형도구 측정 |
| Gizmo assemble | 변형도구 병합 |
| Gizmo brim ears | 변형도구 브림 귀 |
| Zoom in | 확대 |
| Zoom out | 축소 |
| Toggle printable for object/part | -- |
| Switch between Prepare/Preview | 준비 하기/미리 보기 전환 |
| Plater | 출력판 |
| Move: press to snap by 1mm | 이동: 눌러서 1mm씩 이동 |
| Support/Color Painting: adjust pen radius | 서포트/색상 칠하기: 펜 반경 조정 |
| Support/Color Painting: adjust section position | 서포트/색상 칠하기: 단면 위치 조정 |
| Gizmo | 변형도구 |
| Set extruder number for the objects and parts | 객체 및 부품에 대한 압출기 번호 설정 |
| Delete objects, parts, modifiers | 객체, 부품, 수정자 삭제 |
| Clone selected | 선택된 객체 복제 |
| Space | 스페이스 |
| Select the object/part and press space to change the name | 객체/부품을 선택하고 스페이스바를 눌러 이름을 변경합니다 |
| Mouse click | 마우스 클릭 |
| Select the object/part and mouse click to change the name | 객체/부품을 선택하고 마우스를 클릭하여 이름을 변경합니다 |
| Objects List | 객체 목록 |
| Vertical slider - Move active thumb Up | 수직 슬라이더 - 활성 레이어 위로 이동 |
| Vertical slider - Move active thumb Down | 수직 슬라이더 - 활성 레이어 아래로 이동 |
| Horizontal slider - Move active thumb Left | 수평 슬라이더 - 활성 라인 왼쪽으로 이동 |
| Horizontal slider - Move active thumb Right | 수평 슬라이더 - 활성 라인 오른쪽으로 이동 |
| On/Off one layer mode of the vertical slider | 수직 슬라이더의 한 레이어 모드 켜기/끄기 |
| On/Off G-code window | Gcode 창 켜기/끄기 |
| Move slider 5x faster | 슬라이더를 5배 빠르게 이동 |
| Horizontal slider - Move to start position | 수평 슬라이더 - 시작 위치로 이동 |
| End | 끝 |
| Horizontal slider - Move to last position | 수평 슬라이더 - 마지막 위치로 이동 |
| Loading configuration | 구성 파일 로드 중 |

### K. Notifications, tips, updates, network test
Files: NotificationManager.cpp, NotificationManager.hpp, SlicingProgressNotification.cpp, DailyTips.cpp, ReleaseNote.cpp:230-365, GUI_App.cpp:5603-5760, GUI_App.cpp:3140-3155, NetworkTestDialog.cpp

| English | Korean |
|---|---|
| More | 더보기 |
| Open Folder. | 폴더 열기. |
| Safely remove hardware. | 하드웨어를 안전하게 제거합니다. |
| Ejecting. | -- |
| ERROR | 오류 |
| COMPLETED | 완료됨 |
| CANCELED | 취소됨 |
| Cancel upload | 업로드 취소 |
| Jump to | 다음으로 이동 |
| Error: | 오류: |
| Warning: | 경고: |
| Exported successfully | 내보내기 성공. |
| Model file downloaded. | 모델 파일이 다운로드되었습니다. |
| Don't show again | 다시 표시하지 않음 |
| Shared profiles may be available for this printer. | 이 프린터용 공유 프로필이 있을 수 있습니다. |
| Browse shared profiles | 공유 프로필 둘러보기 |
| Serious warning: | 심각한 경고: |
|  (Repair) |  (수리) |
|  Click here to install it. |  설치하려면 여기를 클릭하세요. |
| WARNING: | 경고: |
| Your model needs support! Please enable support material. | 모델에 서포트가 필요합니다! 서포트를 활성화하세요. |
| G-code path overlap | Gcode 경로 겹침 |
| Click here to regroup | 재그룹핑하려면 여기를 클릭하세요 |
| 3D Mouse disconnected. | 3D 마우스가 분리됨. |
| Configuration can update now. | 구성을 지금 업데이트할 수 있습니다. |
| Detail. | 세부 사항. |
| Integration was successful. | 통합에 성공했습니다. |
| Integration failed. | 통합에 실패했습니다. |
| Undo integration was successful. | 통합 실행 취소에 성공했습니다. |
| New network plug-in available. | 새로운 네트워크 플러그인을 사용할 수 있습니다. |
| New printer config available. | 새로운 프린터 구성을 사용할 수 있습니다. |
| The number of user presets cached in the cloud has exceeded the upper limit, newly created user presets can only be used locally. | 클라우드에 캐시된 사용자 사전 설정 수가 상한을 초과했습니다.새로 생성된 사용자 사전 설정은 로컬에서만 사용할 수 있습니다. |
| Undo integration failed. | 통합 실행 취소에 실패했습니다. |
| Exporting. | 내보내는중. |
| Software has New version. | 새 버전의 소프트웨어가 있습니다. |
| Goto download page. | 다운로드 페이지로 이동합니다. |
| Slice ok. | 슬라이스 완료. |
| View all Daily tips | 모든 일일 팁 보기 |
| For more information, please check out Wiki | 더 자세한 내용은 위키를 확인해주세요 |
| Wiki | 위키 |
| Collapse | 무너짐 |
| Daily Tips | 일일 팁 |
| New version of VerSlicer | VerSlicer 새 버전 |
| Check on Github | GitHub에서 확인 |
| Skip this Version | 이 버전 건너뛰기 |
| Could not check for updates: the secure connection to GitHub could not be verified. Check the date and time on this Mac. On a company or school network that inspects traffic, use another network. | 업데이트를 확인하지 못했습니다. GitHub와의 보안 연결을 확인할 수 없습니다. 이 Mac의 날짜와 시간을 확인하세요. 통신을 검사하는 회사나 학교 네트워크라면 다른 네트워크를 사용하세요. |
| Could not check for updates: GitHub allows only a limited number of checks per hour. Try again later. | 업데이트를 확인하지 못했습니다. GitHub는 한 시간에 확인할 수 있는 횟수를 제한합니다. 나중에 다시 시도하세요. |
| Could not check for updates. Check your internet connection and try again. | 업데이트를 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요. |
| This is the newest version. | 최신 버전입니다. |
| Network Test | 네트워크 테스트 |
| Start Test Multi-Thread | 멀티스레드 테스트 시작 |
| Start Test Single-Thread | 단일 스레드 테스트 시작 |
| Export Log | 로그 내보내기 |
| Basic Info | 기본 정보 |
| %s Version: | %s 버전: |
| System Version: | 시스템 버전: |
| DNS Server: | DNS 서버: |
| Test VerSlicer (GitHub) | VerSlicer 테스트 (GitHub) |
| Test VerSlicer (GitHub): | VerSlicer 테스트 (GitHub): |
| Test bing.com | 테스트 Bing.com |
| Test bing.com: | 테스트 Bing.com: |
| Log Info | 로그 정보 |

### K. Daily tips (resources/data/hints.ini, 37 entries)
Translated: 35.

| English | Korean |
|---|---|
| Precise wall\nDid you know that turning on precise wall can improve precision and layer consistency? | 정밀한 벽\n정밀한 벽을 켜면 정밀도와 레이어 일관성이 향상될 수 있다는 사실을 알고 계셨나요? |
| Sandwich mode\nDid you know that you can use sandwich mode (inner-outer-inner) to improve precision and layer consistency if your model doesn't have very steep overhangs? | 샌드위치 모드\n모델에 가파른 오버행이 없는 경우 샌드위치 모드(내부-외부-내부)를 사용하여 정밀도와 레이어 일관성을 향상시킬 수 있다는 것을 알고 계셨나요? |
| Chamber temperature\nDid you know that OrcaSlicer supports chamber temperature? | 챔버 온도\nOrcaSlicer가 챔버 온도 설정을 지원한다는 사실을 알고 계셨나요? |
| Calibration\nDid you know that calibrating your printer can do wonders? Check out our beloved calibration solution in OrcaSlicer. | 보정\n프린터를 보정하면 놀라운 효과를 얻을 수 있다는 사실을 알고 계셨나요? 많은 사랑을 받고 있는 OrcaSlicer의 보정 솔루션을 확인해 보세요. |
| Auxiliary fan\nDid you know that OrcaSlicer supports Auxiliary part cooling fan? | 보조 팬\n오르카슬라이서가 보조 부품 냉각 팬을 지원한다는 사실을 알고 계셨나요? |
| Air filtration/Exhaust Fan\nDid you know that OrcaSlicer can support Air filtration/Exhaust Fan? | 공기 여과/배기 팬\n오르카 슬라이서가 공기 여과/배기 팬을 지원한다는 사실을 알고 계셨나요? |
| G-code window\nYou can turn on/off the G-code window by pressing the <b>C</b> key. | Gcode 창\n<b>C</b> 키를 눌러 Gcode 창을 켜거나 끌 수 있습니다. |
| Switch workspaces\nYou can switch between <b>Prepare</b> and <b>Preview</b> workspaces by pressing the <b>Tab</b> key. | 작업 공간 전환\n<b>Tab</b> 키를 눌러 <b>준비</b> 작업 공간과 <b>미리 보기</b> 작업 공간 사이를 전환할 수 있습니다. |
| How to use keyboard shortcuts\nDid you know that Orca Slicer offers a wide range of keyboard shortcuts and 3D scene operations? | 키보드 단축키를 사용하는 방법\nOrca Slicer는 다양한 키보드 단축키와 3D 장면 작업을 제공합니다. |
| Reverse on odd\nDid you know that <b>Reverse on odd</b> feature can significantly improve the surface quality of your overhangs? | -- |
| Cut Tool\nDid you know that you can cut a model at any angle and position with the cutting tool? | 절단 도구\n절단 도구로 원하는 각도와 위치에서 모델을 자를 수 있다는 사실을 알고 계셨나요? |
| Fix Model\nDid you know that you can fix a corrupted 3D model to avoid a lot of slicing problems on the Windows system? | 모델 수정\nWindows 시스템에서 많은 슬라이싱 문제를 피하기 위해 손상된 3D 모델을 수정할 수 있다는 것을 알고 계섰나요? |
| Timelapse\nDid you know that you can generate a timelapse video during each print? | 타임랩스\n각 출력 중에 타임랩스 비디오를 생성할 수 있다는 것을 알고 계섰나요? |
| Auto-Arrange\nDid you know that you can auto-arrange all the objects in your project? | 자동 정렬\n프로젝트의 모든 객체를 자동 정렬할 수 있다는 것을 알고 계섰나요? |
| Auto-Orient\nDid you know that you can rotate objects to an optimal orientation for printing with a simple click? | 자동 방향 지정\n간단한 클릭만으로 객체를 최적의 출력 방향으로 회전할 수 있다는 것을 알고 계셨나요? |
| Lay on Face\nDid you know that you can quickly orient a model so that one of its faces sits on the print bed? Select the "Place on face" function or press the <b>F</b> key. | 면에 위치\n모델의 바닥 표면을 빠르게 지정하여 출력 베드에 놓을 수 있다는 것을 알고 계셨나요? 면에 배치 기능을 선택하십시오. 또는<b>F</b> 키를 누르세요. |
| Object List\nDid you know that you can view all objects/parts in a list and change settings for each object/part? | 객체 목록\n목록의 모든 객체/부품을 보고 각 객체/부품에 대한 설정을 변경할 수 있다는 것을 알고 계섰나요? |
| Search Functionality\nDid you know that you use the Search tool to quickly find a specific Orca Slicer setting? | 검색 기능\n검색 도구를 사용하여 원하는 Orca Slicer 설정을 빠르게 찾을 수 있다는 사실을 알고 계섰나요? |
| Simplify Model\nDid you know that you can reduce the number of triangles in a mesh using the Simplify mesh feature? Right-click the model and select Simplify model. | 모델 단순화\n메시 단순화 기능을 사용하여 메시의 삼각형 수를 줄일 수 있다는 것을 알고 계셨나요? 모델을 마우스 오른쪽 버튼으로 클릭하고 모델 단순화를 선택하세요. |
| Slicing Parameter Table\nDid you know that you can view all objects/parts on a table and change settings for each object/part? | 슬라이싱 매개변수 테이블\n테이블의 모든 객체/부품을 보고 각 객체/부품에 대한 설정을 변경할 수 있다는 것을 알고 계섰나요? |
| Split to Objects/Parts\nDid you know that you can split a big object into small ones for easy colorizing or printing? | 객체/부품으로 분할\n쉽게 색칠하거나 출력하기 위해 큰 객체를 작은 객체로 나눌 수 있다는 것을 알고 계섰나요? |
| Subtract a Part\nDid you know that you can subtract one mesh from another using the Negative part modifier? That way you can, for example, create easily resizable holes directly in Orca Slicer. | 부품 빼기\n네거티브 부분 수정자를 사용하여 하나의 메시를 다른 메시에서 뺄 수 있다는 것을 알고 계섰나요? 예를 들어, 이렇게 하면 Orca Slicer에서 직접 쉽게 크기 조정이 가능한 구멍을 만들 수 있습니다. |
| STEP\nDid you know that you can improve your print quality by slicing a STEP file instead of an STL?\nOrca Slicer supports slicing STEP files, providing smoother results than a lower resolution STL. Give it a try! | STEP\nSTL 대신 STEP 파일을 슬라이싱하여 출력 품질을 향상시킬 수 있다는 사실을 알고 계섰나요?\nOrca Slicer는 STEP 파일 슬라이싱을 지원하며, 저해상도 STL을 사용할 때 보다 더 부드러운 결과를 얻을 수 있습니다. 시도해 보세요! |
| Z seam location\nDid you know that you can customize the location of the Z seam, and even paint it on your print, to have it in a less visible location? This improves the overall look of your model. Check it out! | Z 재봉선 위치\nZ 재봉선의 위치를 사용자 정의하고 출력물에 칠하여 잘 보이지 않는 위치에 배치할 수 있다는 사실을 알고 계섰나요? 이렇게 하면 모델의 전반적인 모양이 향상됩니다. 확인해 보세요! |
| Fine-tuning for flow rate\nDid you know that flow rate can be fine-tuned for even better-looking prints? Depending on the material, you can improve the overall finish of the printed model by doing some fine-tuning. | 압출량 미세 조정\n더 보기 좋은 출력물을 위해 압출량을 미세 조정할 수 있다는 사실을 알고 계셨나요? 재료에 따라 약간의 미세 조정을 통해 출력된 모델의 전체적인 마감을 개선할 수 있습니다. |
| Split your prints into plates\nDid you know that you can split a model that has a lot of parts into individual plates ready to print? This will simplify the process of keeping track of all the parts. | 출력을 플레이트로 분할\n부품이 많은 모델을 출력할 준비가 된 개별 플레이트로 분할할 수 있다는 사실을 알고 계섰나요? 이렇게 하면 모든 부품을 추적하는 프로세스가 간소화됩니다. |
| Speed up your print with Adaptive Layer Height\nDid you know that you can print a model even faster, by using the Adaptive Layer Height option? Check it out! | 적응형 레이어 높이로 출력 속도를 높이세요\n적응형 레이어를 사용하면 모델을 더욱 빠르게 프린트할 수 있다는 사실을 알고 계셨나요? 레이어 높이 옵션을 확인해 보세요! |
| Support painting\nDid you know that you can paint the location of your supports? This feature makes it easy to place the support material only on the sections of the model that actually need it. | 서포트 칠하기\n서포트의 위치를 칠할 수 있다는 것을 알고 계섰나요? 이 기능을 사용하면 실제로 필요한 모델 부위에만 서포트 재료를 쉽게 배치할 수 있습니다. |
| Different types of supports\nDid you know that you can choose from multiple types of supports? Tree supports work great for organic models, while saving filament and improving print speed. Check them out! | 다양한 유형의 서포트\n여러 유형의 서포트 중에서 선택할 수 있다는 것을 알고 계섰나요? 트리 서포트는 필라멘트를 절약하고 출력 속도를 향상시키면서 유기 모델에 적합합니다. 확인해 보세요! |
| Printing Silk Filament\nDid you know that Silk filament needs special consideration to print it successfully? Higher temperature and lower speed are always recommended for the best results. | 실크 필라멘트 출력\n실크 필라멘트를 성공적으로 출력하려면 특별한 주의가 필요하다는 사실을 알고 계셨나요? 최상의 결과를 얻으려면 항상 더 높은 온도와 더 낮은 속도를 권장합니다. |
| Brim for better adhesion\nDid you know that when printed models have a small contact interface with the printing surface, it's recommended to use a brim? | 접착력이 더 좋아지는 브림\n모델을 출력할 때 베드 표면과의 접촉면이 작을 경우 브림을 사용하는 것이 권장된다는 사실을 알고 계섰나요? |
| Set parameters for multiple objects\nDid you know that you can set slicing parameters for all selected objects at once? | 여러 객체에 대한 매개변수 설정\n선택한 모든 객체에 대한 슬라이싱 매개변수를 한 번에 설정할 수 있다는 사실을 알고 계섰나요? |
| Stack objects\nDid you know that you can stack objects as a whole one? | 객체 쌓기\n물건을 통째로 쌓을 수 있다는 사실을 알고 계섰나요? |
| Flush into support/objects/infill\nDid you know that you can reduce wasted filament by flushing it into support/objects/infill during filament change? | 서포트/객체/채우기에 내보내기\n필라멘트를 교체하는 동안 낭비되는 필라멘트를 서포트/객체/채우기 출력에 활용할 수 있다는 사실을 알고 계섰나요? |
| Improve strength\nDid you know that you can use more wall loops and higher sparse infill density to improve the strength of the model? | 강도 향상\n더 많은 외벽과 더 높은 드문 채우기 밀도를 사용하여 모델의 강도를 높일 수 있다는 사실을 알고 계섰나요? |
| When do you need to print with the printer door opened?\nDid you know that opening the printer door can reduce the probability of extruder/hotend clogging when printing lower temperature filament with a higher enclosure temperature? More info about this in the Wiki. | -- |
| Avoid warping\nDid you know that when printing materials that are prone to warping such as ABS, appropriately increasing the heatbed temperature can reduce the probability of warping? | 뒤틀림 방지\nABS와 같이 뒤틀림이 발생하기 쉬운 소재를 출력할 때, 히트베드 온도를 적절하게 높이면 뒤틀림 가능성을 줄일 수 있다는 사실을 알고 계셨나요? |
