# 01 Main window frame: title bar, menus, tabs, slice/print buttons, layout, palette, widgets

Source root for citations: `src/slic3r/GUI/` unless a longer path is given. `MF` = `MainFrame.cpp`, `TB` = `BBLTopbar.cpp`, `NB` = `Notebook.cpp`, `W/` = `Widgets/`.
Tags: **[web]** possible now, **[engine]** needs a new engine command, **[no]** impossible in a browser.
Sizes are DIP = CSS px at 100 %. `em` = 10 px (MF `em_unit()` = `max(10, 10*scale)`, GUI_Utils.hpp:113), so `36*em/10` = 36 px.
`…` after a label in this file stands for `dots`, which is **three ASCII dots `...`** (GUI_App.hpp:152). Labels that contain a real `…` character are marked (U+2026).
Korean: `localization/i18n/ko/OrcaSlicer_ko.po`; every frame string is translated, no fuzzy entries.

Contents: 0 traps, 1 layout, 2 title bar, 3 menus, 4 shortcuts, 5 tab strip, 6 slice/print buttons, 7 palette and tokens, 8 typography, 9 widgets, 10 frame dialogs, 11 web gaps.

---

## 0. Traps: what the source seems to say but the running app does not do

1. **No "Smart Print" tab.** The page is created with a tab button (MF:1372-1382), then `SlicePilotSimpleLayout::apply()` hides that button right after start (MF:540-543, `BambuSmartPrint/SlicePilotSimpleLayout.cpp:83-85`). Smart Print lives in the Prepare sidebar strip, and in the macOS menu bar.
2. **"Simple layout" no longer exists.** `is_enabled()` always returns false (SlicePilotSimpleLayout.cpp:40-45). Do not build the 3-tab variant.
3. **Every launch resets the settings mode to Advanced**: `apply()` posts `save_mode(comAdvanced)` (SlicePilotSimpleLayout.cpp:95-99). The Simple/Advanced/Expert switch works during a session but does not survive a restart.
4. **"Multi-device" tab is ON by default**: this fork sets `enable_multi_machine` = true (`src/libslic3r/AppConfig.cpp:267-268`).
5. **The chevron is on the LEFT of the Slice/Print label**, not on the right (MF:1879-1887).
6. **The orange palette replaces Orca teal, except two icons**: `check_on_focused.svg` and `check_half_focused.svg` are still filled `#4db6ac` (teal). A hovered or focused *checked* checkbox really turns teal on the desktop.
7. **The selected row in open drop-downs is dark grey in light mode too** (`#3A3F43` fill, `#363636` text): W/DropDown.cpp:44-47 replaced Orca's light tint. It is close to unreadable. See 9.5 for the choice to make.
8. **Status-bar help strings are never shown.** `append_menu_item` passes a description, but the frame has no status bar. Do not render them (a `title` attribute would be an addition).
9. Dead code: `BBLTopbar` publish/store/open buttons and logo (TB:286-289, 306-307, 345-355), publish menu, `init_menubar_as_gcodeviewer` (`#if 0`, MF:3737), `Show &Wireframe` menu item, `ButtonsListCtrl::OnPaint` (paint binding commented out, NB:57-58), settings layouts `New`/`Dlg`.
10. macOS has **no** `BBLTopbar`. It exists only on Windows/Linux (`#ifndef __APPLE__`, MF:352-361).

---

## 1. Window and layout

### 1.1 Window [web]
| Property | Value | Source |
|---|---|---|
| Minimum size | 760 x 490 (`76em x 49em`) | GUI_App.cpp:4227-4230, MF:573 |
| First-run size | 1200 x 800, centred on the display, not maximised | MF:574, GUI_App.cpp:4530-4549, 8934-8941 |
| Later runs | position, size and maximised flag restored from app config `window_mainframe` (`x; y; w; h; max`), clipped to the display, x/y at most 80 % across/down | GUI_App.cpp:8924-8980, GUI_Utils.cpp:375-389 |
| Style | macOS: native title bar with traffic lights. Win/Linux: borderless with own top bar and 5 px invisible resize edges (Linux) | MF:279-283, 133 |
| Background | `#FFFFFF` / dark `#2D2D31` | MF:1251, 1343 |
| Tooltips | stay until the mouse leaves (`SetAutoPop(32767)`) | MF:522 |

Web: enforce the minimum with `min-width:760px; min-height:490px` on the app root (scroll below it). The browser owns position and size.

### 1.2 Vertical stack
```
macOS                                         Windows / Linux
[ system menu bar, outside the window ]       [ BBLTopbar            30 px, full width ]
[ native title bar, colour #222224     ]      [ tab strip            36 px, full width ]
[ tab strip            36 px, full width ]    [ page                 fills the rest    ]
[ page                 fills the rest    ]
```
No padding, no border, no gap between rows (Notebook border 0, NB:258; `m_btn_margin` 0, NB:34). No status bar. On macOS an empty `panel_topbar` (`#262E30`) is added with an empty sizer, so it has no height (MF:356-360, 532).

The page is one of the tabs of section 5. Prepare and Preview are the **same** `Plater` page (sidebar + 3D canvas); only the canvas panel changes.

### 1.3 Startup
- Splash 360 x 260, centred, no border; background `#FFFFFF`/`#2D2D31`; logo `splash_logo.png` / `splash_logo_dark.png`, square, size `max(88, 30 % of width)` = 108 px, top at `max(20, 10 % of height)` = 26 px; below it (+8 px) "VerSlicer" 24 px bold `#FF8F4A`/`#E67A2E`; status line 16 px at 82 % of the height, `#6B6A6A`/`#909090` (GUI_App.cpp:296-409). Status texts: "Loading configuration…", "Creating main window…", "Loading current preset…", "Showing main window…" (ko 구성 파일 로드 중 / 메인 창 만드는 중 / 현재 프리셋 불러오는 중 / 메인 창 표시 중). Preference `show_splash_screen`, default on. **[web]** use it as the engine loading screen.
- First tab: **Home**. If preference `default_page` = "1" then **Prepare**. Default "0" (GUI_App.cpp:858-861, AppConfig.cpp `default_page`).
- A new project named "Untitled" is created (Plater.cpp:12258-12259).

### 1.4 Closing the window (MF:581-640) [web, partly]
Order of checks: (a) a gizmo in editing mode blocks closing; (b) unsaved project → dialog 10.1; (c) modified presets → "Application is closing" / "Closing Application while some presets are modified."; (d) running upload queue. Browser: only the generic `beforeunload` prompt is possible; text and three buttons cannot be customised **[no]** for the exact dialog.

---

## 2. Title bar

### 2.1 macOS title bar
- Transparent native title bar over window colour `rgb(34,34,36)` = **`#222224`**, same in light and dark (`src/slic3r/Utils/MacDarkMode.mm:45-51`). Standard macOS height (28 px) and traffic lights; no buttons, no menus.
- Title text: system title font, centred, **white** (`#FFFFFF`); dark grey (`NSColor.darkGrayColor`, `#555555`) in full screen (MacDarkMode.mm:70-85, 168-179).
- Title string = project name only, no app name (Plater.cpp:10997-11030):
  - new project: `Untitled` (ko 제목 없음)
  - opened/saved: file name without extension
  - unsaved changes: `*` in front, no space: `*Untitled`

### 2.2 Windows / Linux top bar `BBLTopbar` (TB:244-405)
Height 30 px. Background `#3B4446` / dark `#2D2D30`. All icons 18 x 18, white strokes. Left to right:

| # | Item | Icon (`resources/images/*.svg`) | Text | Space after | Action | Tag |
|---|---|---|---|---|---|---|
| – | spacer | | | 5 | | |
| 1 | File menu | `topbar_file` | `File` (파일) | 5 | opens File menu under the button, left aligned, y = bar height − 2 | [web] |
| 2 | Drop-down menu | `topbar_dropdown` | none | 5 | opens the top menu: Edit ▸, View ▸, Preferences, Preset Bundle, Help ▸ | [web] |
| – | separator | | | 5 + 10 | | |
| 3 | Save | `topbar_save` | none | 10 | save project | [web] |
| 4 | Undo | `topbar_undo`, disabled `topbar_undo_inactive` | none | 10 | undo | [web] |
| 5 | Redo | `topbar_redo`, disabled `topbar_redo_inactive` | none | 10 | redo | [web] |
| 6 | Calibration | `calib_sf`, disabled `calib_sf_inactive` | `Calibration` (교정) | 25 | opens the Calibration menu | [engine] |
| 7 | Title | | project title | 25 | takes all free width; drag moves the window, double click maximises | [web] text only |
| 8 | Minimise | `topbar_min` | | 4 | iconize | [no] |
| 9 | Maximise / restore | `topbar_max` / `topbar_win` when maximised | | 4 | toggle | [web] via Fullscreen API |
| 10 | Close | `topbar_close` | | | close (1.4) | [no] a page cannot close its tab |

- Linux option `window_buttons_on_left` = true puts Close, Max, Min first (spacing 4, 4, 15) (TB:259-287).
- Button drawing (TB:130-229): icon 3 px from the left edge, text 3 px after the icon, both vertically centred, text white, disabled text = system grey. Hover, pressed, checked and "menu open" all fill the full rectangle with **`#FF8F4A`** / dark `#E67A2E`; no radius.
- Undo, Redo and Calibration are enabled only on the **Prepare** tab, disabled on every other tab (MF:1297-1303, TB:453-467). They do not follow the undo stack: with nothing to undo they stay enabled and do nothing.
- No tooltips are set on any top-bar button.
- Title text `#ACACAC` / dark `#65656A`, centred; when too long: left aligned at +4 px, ellipsis at the end (TB:58-87). String: project name, `*` prefix when dirty, `VerSlicer` when empty. The OS window title is `<name> - VerSlicer`.
- Clicking the File or drop-down button while its menu is open closes the menu and does not reopen it (TB:798-807).

### 2.3 Which one to build
A page cannot fill the macOS system menu bar **[no]**, so on every OS the menus must be inside the page. `BBLTopbar` is the program's own in-window solution (30 px bar, File + drop-down button, save/undo/redo, calibration, title): use it on all platforms, and set `document.title` to the string rules above. Minimise and close have no browser equivalent; leave them out. The macOS-only **Smart Print** menu has no home in the Windows layout: add it to the drop-down menu between View and Preferences so that no function is lost (this position is a decision, not copied from the source).

---

## 3. Menus

### 3.1 Menu bar order
- **macOS**: Apple menu (`VerSlicer`), `File`, `Edit`, `View`, `Calibration`, `Smart Print`, `Help` (MF:3499-3669). ko: 파일, 편집, 시점, 교정, 스마트 프린트, 도움말.
- **Windows/Linux**: top bar `File` button; drop-down button with `Edit` ▸, `View` ▸, `Preferences`, `Preset Bundle`, `Help` ▸; `Calibration` button (MF:3365-3486). **No Smart Print menu.**

Appearance: native OS menus. Separators are native. Icons 16 x 16 in front of the text where listed; macOS shows only icons for which the call passes a name (Import Zip, Import Configs and all Export items); a disabled item's icon is drawn in grey (wxExtensions.cpp:55-61). For the page: Windows/Linux icons from the "Icon" column.

Apple menu on macOS (MF:3324-3360): `About VerSlicer` (ko `VerSlicer 정보`), `Preferences` ⌘, (기본 설정), then the entries macOS/wxWidgets add themselves (Services, Hide, Hide Others, Show All, Quit ⌘Q). Exact text of those comes from wxWidgets 3.3.2, which is not in the repository.

macOS label rule (MF:2599-2606): items that would steal keys from text fields get no accelerator; the key is written in the label after a hyphen: `Undo - ⌘+Z`. Items with a real accelerator show it in the right column.

### 3.2 File (MF:2772-2913; Preset Bundle on macOS MF:3489-3498)
Condition names: **idle** = not slicing (MF:1636-1648); **addable** = idle and no G-code-only / sliced-3MF project open (MF:1650-1653); **hasObj** = project has at least one object.

| Label | ko | macOS key | Win/Linux key | Icon (Win/Linux) | Enabled | Action | Tag |
|---|---|---|---|---|---|---|---|
| New Window *(macOS only)* | 새로운 창 | | – | | only if preference `single_instance` = false; default true, so **greyed** | starts a second program | [web] `window.open` |
| New Project | 새 프로젝트 | ⌘N | Ctrl+N | none | idle | 10.1, then empties the project, goes to Prepare, camera "topfront", zoom to bed, name "Untitled" (Plater.cpp:12212) | [web] |
| Open Project… | 프로젝트 열기 | ⌘O | Ctrl+O | `menu_open` | idle | file dialog, title "Choose one file (3MF):", `*.3mf` | [web] |
| Recent files ▸ | 최근 파일 | | | | idle and list not empty | up to **18** entries (preference `max_recent_count`, 0-999), newest first, `1 /full/path`, `2 …`. Missing file: 10.3 | [web] with stored copies or file handles; a page never sees full paths |
| Save Project | 프로젝트 저장 | ⌘S | Ctrl+S | `menu_save` | project is dirty, no gizmo editing, not G-code-only/sliced-3MF (MF:1655) | saves to the project file; if it has none, acts as Save as | [web] |
| Save Project as… | 프로젝트 다른 이름으로 저장 | ⇧⌘S | Ctrl+Shift+S | `menu_save` | same without the dirty test (MF:1662) | dialog "Save file as:", `<project>.3mf` | [web] |
| ――― | | | | | | | |
| Import ▸ | 가져오기 | | | | | see 3.3 | |
| Export ▸ | 내보내기 | | | | | see 3.4 | |
| ――― | | | | | | | |
| Quit | 종료 | (⌘Q in Apple menu) | | `menu_exit` | always | 1.4 | [no] |
| ――― *(macOS only)* | | | | | | | |
| Preset Bundle *(macOS here; Win/Linux in the drop-down menu)* | 프리셋 번들 | | | | always | opens the Preset Bundle dialog | [engine] import/share needs commands |

### 3.3 File ▸ Import (MF:2841-2860)
| Label | ko | macOS | Win/Linux | Icon | Enabled | Action | Tag |
|---|---|---|---|---|---|---|---|
| Import 3MF/STL/STEP/SVG/OBJ/AMF… | 3MF/STL/STEP/SVG/OBJ/AMF 가져오기 | ⌘I | Ctrl+I | `menu_import` | addable | multi-select dialog "Choose one or more files (3MF/STEP/STL/SVG/OBJ/AMF):"; on macOS "(3MF/STEP/STL/SVG/OBJ/AMF/USD*/ABC/PLY):". Filter `.3mf .stl .oltp .stp .step .svg .amf .obj .drc`, macOS also `.usd .usda .usdc .usdz .abc .ply` (GUI_App.cpp:491-497) | [web]; USD/ABC [no], macOS ModelIO only |
| Import Zip Archive… | ZIP 압축파일 가져오기 | | | `menu_import` | addable | picks a `.zip`, then a tree dialog to choose files | [web] unzip in JS |
| Import Configs… | 설정 가져오기 | | | `menu_import` | always | dialog "Select profile to load:", multi-select, `*.json;*.zip;*.orca_printer;*.orca_bundle;*.orca_filament`; result dialog 10.4 | [engine] |

### 3.4 File ▸ Export (MF:2863-2903)
| Label | ko | Key | Icon | Enabled | Action | Tag |
|---|---|---|---|---|---|---|
| Export all objects as one STL… | 모든 객체를 하나의 STL로 내보내기 | | `menu_export_stl` | hasObj | dialog "Export STL file:", `<project>.stl` | [engine] `export_stl` takes one object |
| Export all objects as STLs… | 모든 객체를 여러 STL로 내보내기 | | `menu_export_stl` | hasObj | folder dialog "Choose a directory", one file per object | [web] loop + zip |
| Export all objects as one DRC… | 모든 객체를 하나의 DRC로 내보내기 | | `menu_export_stl` | hasObj | "Export Draco file:", quality from preference `drc_bits` | [engine] |
| Export all objects as DRCs… | 모든 객체를 DRC로 내보내기 | | `menu_export_stl` | hasObj | folder | [engine] |
| Export Generic 3MF… | 일반 3MF 내보내기 | | `menu_export_sliced_file` | hasObj | 3MF without production extension | [engine] flag on `export_3mf` |
| Export plate sliced file… | 플레이트 슬라이스 파일 내보내기 | ⌘G / Ctrl+G | `menu_export_sliced_file` | **gcodeReady** | dialog "Save Sliced file as:", `*.gcode.3mf` | [web] `export_3mf {gcode:true}` |
| Export all plate sliced file… | 모든 플레이트의 슬라이스 파일 내보내기 | | `menu_export_sliced_file` | **allGcodeReady** | same for all plates | [engine] keeps one sliced plate only |
| Export G-code… | Gcode 내보내기 | | `menu_export_gcode` | **gcodeReady** | saves plain `.gcode` | [web] |
| Export toolpaths as OBJ… | 툴 경로를 OBJ로 내보내기 | | `menu_export_toolpaths` | Preview shown, loaded, has toolpaths (MF:1693) | "Export OBJ file:" | [engine] |
| Export Preset Bundle… | 프리셋 번들 내보내기 | | `menu_export_config` | always | Export Preset Bundle dialog | [web] zip of user presets |

- **gcodeReady** (MF:1716): Bambu Lab printer selected, hasObj, no export running, current plate sliced without error, nothing outside the plate.
- **allGcodeReady** (MF:1739): same for every plate.
- The desktop refuses export for non-Bambu printers: "VerSlicer supports Bambu Lab printers only. Please select a Bambu Lab printer profile." (Plater.cpp:15306-15308, 15420-15422). The web app offers all brands today; copying this rule would remove a feature. Decide with the owner; the default suggested here is to drop only the printer-brand test.

### 3.5 Edit (MF:2917-3110)
**ctrlText**: when a text field has the focus, Cut/Copy/Paste/Select all act on that field (MF:2711-2763) and are enabled.
`sel` = Prepare tab shown and something selected. `obj` = Prepare tab and at least one object.

| Label (macOS label) | ko | macOS key | Win/Linux key | Icon (Win/Linux) | Enabled | Tag |
|---|---|---|---|---|---|---|
| Undo (`Undo - ⌘+Z`) | 실행 취소 | ⌘Z | Ctrl+Z | `menu_undo` | 3D view shown and undo stack not empty | [web] |
| Redo (`Redo - ⌘+Y`) | 다시 실행 | ⌘Y | Ctrl+Y | `menu_redo` | same for redo | [web] |
| ――― | | | | | | |
| Cut (`Cut - ⌘+X`) | 잘라내기 | ⌘X | Ctrl+X | `menu_cut` | ctrlText or sel | [engine] clipboard of objects |
| Copy (`Copy - ⌘+C`) | 복사 | ⌘C | Ctrl+C | `menu_copy` | ctrlText or sel | [engine] |
| Paste (`Paste - ⌘+V`) | 붙여넣기 | ⌘V | Ctrl+V | `menu_paste` | ctrlText or clipboard not empty in 3D view | [engine] pastes new objects; `duplicate` only adds copies of the same object |
| Delete selected *(Win/Linux only; `#if 0` on macOS)* | 선택된 항목 지우기 | (⌫ works in the canvas) | Del | `menu_remove` | sel | [web] |
| Delete all | 모두 삭제 | ⌘D | Ctrl+D | `menu_remove` | obj | [web] `clear` |
| ――― | | | | | | |
| Clone selected | 선택된 객체 복제 | ⌘K | (no label; Ctrl+K works in the canvas) | `menu_remove` | obj and selection not empty; opens the Clone dialog | [web] |
| ――― | | | | | | |
| Duplicate Current Plate | 현재 플레이트 복제 | | | `menu_remove` | always | [engine] |
| ――― | | | | | | |
| Select all (`Select all - ⌘+A` on macOS, key column on Win/Linux) | 모두 선택 | ⌘A | Ctrl+A | | ctrlText or obj | [web] |
| Deselect all (`Deselect all - Esc`) | 모든 선택 취소 | Esc | Esc | | sel | [web] |

(The desktop really uses `menu_remove` for Delete all, Clone selected and Duplicate Current Plate.)

### 3.6 View (MF:2686-2709, 3139-3245)
**canView** = Prepare or Preview is the current tab (MF:1813).

| Label | ko | Key (⌘ / Ctrl) | Type | Default | Enabled | Action | Tag |
|---|---|---|---|---|---|---|---|
| Default View | 기본 보기 | 0 | | | canView | camera from front, 45° above, zoom to bed (`plate`, Camera.cpp:138) | [web] |
| Top | 위 | 1 | | | canView | from +Z, Y up | [web] |
| Bottom | 아래 | 2 | | | canView | from −Z, −Y up | [web] |
| Front | 앞 | 3 | | | canView | from −Y | [web] |
| Rear | 뒤 | 4 | | | canView | from +Y | [web] |
| Left (context "Camera") | 왼쪽 | 5 | | | canView | from −X | [web] |
| Right (context "Camera") | 오른쪽 | 6 | | | canView | from +X | [web] |
| ――― | | | | | | | |
| Use Perspective View | 원근법 보기 사용 | | radio | **on** | always | `use_perspective_camera` = true | [web] |
| Use Orthogonal View | 평행 투영 보기 사용 | | radio | off | always | = false | [web] |
| Auto Perspective | 자동 시점 | | check | off | canView | `auto_perspective`: standard side views switch to orthographic, Default View back to perspective | [web] |
| ――― | | | | | | | |
| Show &G-code Window (macOS `Show G-code Window - C`) | Gcode 창 표시 | C | check | off | Preview only | `show_gcode_window` | [web] |
| Show 3D Navigator | 3D 내비게이터 표시 | | check | **on** | canView | `show_3d_navigator` | [web] |
| Show Gridlines | 그리드 라인 표시 | | check | **on** | canView | `show_plate_gridlines` | [web] |
| Reset Window Layout | 창 레이아웃 재설정 | | | | canView and sidebar allowed | sidebar back to its default dock, expanded (Plater.cpp:5843) | [web] |
| ――― | | | | | | | |
| Show &Labels | 이름표 보기 | E | check | off | Prepare 3D view | `show_labels` | [web] |
| Show &Overhang | 오버행 보기 | | check | off | Prepare 3D view | `show_overhang` | [web] |
| Show Selected Outline (beta) | 선택된 개요 표시(실험적) | | check | off | Prepare | `show_outline` | [web] |

`&` marks the Windows/Linux mnemonic letter and is not displayed; Korean strings carry `(&G)`, `(&L)`, `(&O)`, displayed without the `&` or stripped by wxWidgets. The same holds for `%s 정보 (&A)`.
All toggles persist in app config and are applied at once.

### 3.7 Preferences and Preset Bundle on Windows/Linux (MF:3371-3388)
`Preferences` Ctrl+P (기본 설정) and `Preset Bundle` (프리셋 번들), always enabled, no icon, no separator around them. **[web]** / **[engine]** as in 3.2.

### 3.8 Calibration (Win/Linux MF:3395-3487, macOS MF:3507-3602)
All items are enabled only while the **Prepare** 3D view is shown.

| Label | ko | Opens |
|---|---|---|
| Temperature | 온도 | temperature tower dialog |
| Max flowrate | 최대 압출량 | max volumetric speed dialog |
| Pressure advance | 프레셔 어드밴스 | PA dialog |
| Flow ratio | 압출량 비율 | flow rate wizard dialog |
| Retraction | 후퇴 | retraction dialog |
| Cornering | 코너링 | cornering dialog |
| Input Shaping ▸ Input Shaping Frequency | 입력 셰이핑 ▸ 입력 셰이핑 주파수 | dialog |
| Input Shaping ▸ Input Shaping Damping/zeta factor | 입력 셰이핑 감쇠/제타 계수 | dialog |
| VFA | VFA | VFA dialog |
| Calibration Guide | 캘리브레이션 가이드 | browser: `https://www.orcaslicer.com/wiki/calibration_guide` |

No separators, icons or keys. Tests need new engine commands **[engine]** (`calib.cpp` generation and model setup); the Guide link is **[web]**.

### 3.9 Smart Print, macOS only (MF:3604-3665)
| Label (U+2026 where shown) | ko | Enabled | Action | Tag |
|---|---|---|---|---|
| Analyze current plate | 현재 플레이트 분석 | always | rule analysis of the plate | [engine] `weak_spots` covers a part |
| Analyze all plates | 모든 플레이트 분석 | always | same per plate | [engine] |
| Smart slice | 스마트 슬라이스 | always | applies suggestions, slices | [engine] |
| ――― | | | | |
| Sign in to Bambu Lab… | Bambu Lab에 로그인… | always | account login | [no] account login through the native plug-in |
| Sign out of Bambu Lab | Bambu Lab에서 로그아웃 | only when logged in | | [no] |
| ――― | | | | |
| Allow AI printer control *(check)* | AI 프린터 제어 허용 | always | lets the assistant control the printer | [no] printer LAN/cloud access |
| Undo last AI change | 마지막 AI 변경 되돌리기 | always | rolls back the last assistant change | [web] snapshots |
| What VerSlicer learned… | VerSlicer가 배운 것… | always | dialog | [web] from locally kept history |
| View failure history | 실패 기록 보기 | always | dialog | [web] local history only |
| ――― | | | | |
| Privacy and data… | 개인정보 및 데이터… | always | export/delete local data | [web] |
| About Smart Print scope… | Smart Print 지원 범위… | always | info box titled "Smart Print": "Smart Print works only with Bambu Lab printer profiles.\n\nSelect a Bambu Lab printer under the printer preset menu. Other vendor profiles (Prusa, Creality, etc.) are not supported.\n\nSmart Print does not call cloud AI. Data stays on this PC unless you sign in to Bambu Lab for printer sync." | [web] |

### 3.10 Help (MF:2608-2653)
| Label | ko | Action | Tag |
|---|---|---|---|
| Keyboard Shortcuts (key `?`; macOS label `Keyboard Shortcuts - ?`) | 키보드 단축키 | dialog, section 4.3 | [web] |
| Setup Wizard | 설정 마법사 | printer/filament guide | [web] |
| ――― | | | |
| Show Configuration Folder | 설정 폴더 열기 | opens the data folder in Finder/Explorer | [no] no file system; nearest: export of user data |
| Show Tip of the Day | 오늘의 팁 표시 | opens the daily tip panel in the canvas | [web] |
| Check for Updates | 업데이트 확인 | version check | [no] meaningless: a page is always the current version |
| Open Network Test | 네트워크 테스트 열기 | ping/HTTP test dialog | [no] raw network and Bambu hosts without CORS |
| About VerSlicer *(Win/Linux; macOS in the Apple menu)* | VerSlicer 정보 | About dialog | [web] |

### 3.11 Dock icon menu, macOS (MF:231-248)
`New Window`, only when `single_instance` = false (default: empty). **[no]**

---

## 4. Keyboard shortcuts at frame level

### 4.1 Frame handler (MF:692-757), works on every tab
`C` = ⌘ on macOS, Ctrl elsewhere.

| Keys | Action | Condition | Browser |
|---|---|---|---|
| C+N | new project | none | **[no]** in a normal tab: browser takes it (works in an installed PWA window) |
| C+O | open project | | [web] with `preventDefault` |
| C+S / C+Shift+S | save / save as | 3.2 | [web] |
| C+I | import | addable | [web] |
| C+R | **slice plate** (always the current plate, whatever the button shows), then Preview tab | Slice button enabled | [web] must block page reload |
| C+G | export plate sliced file | gcodeReady | [web] |
| C+Shift+G | print: Bambu Connect if preferred, else Print plate (Bambu), else send G-code | Print button enabled | [no] printing itself; [web] file hand-over |
| C+J | shows the print host upload queue window | | [no] |
| C+F | focus the settings search in the sidebar | Prepare or Preview | [web] |
| ⌘, (macOS) / Ctrl+P (others) | Preferences | | [web] |
| ⌘M, ⌘H, ⌘Q, ⌃⌘F | minimise, hide, quit, full screen (macOS) | | OS-owned; full screen [web] |
| Ctrl+Tab | next tab page | (Notebook.hpp:272-278) | [no] browser tab switch |

### 4.2 Canvas keys that change the frame (GLCanvas3D.cpp:3278-3575, 3723-3731)
| Keys | Action |
|---|---|
| Tab (on release, no modifier) | switch Prepare ↔ Preview |
| Shift+Tab | collapse / expand the sidebar |
| C+0 … C+6 | camera views of 3.6; C+7 = view the current plate |
| C+E | labels on/off |
| C+A / C+Shift+A | select all on the current plate / all objects |
| C+X, C+C, C+V, C+Z, C+Y, C+D, C+K | cut, copy, paste, undo, redo, delete all, clone |
| Del (macOS also ⌫) | delete selection |
| Esc | close arrange/orient menu, else deselect |
| ? | Keyboard Shortcuts dialog |
| C | G-code window on/off |
| A / Shift+A | arrange all / selected plate |
| Q / Shift+Q | auto orient selection or all / active plate |
| I / O | zoom in / out |
| V | toggle printable |
| 1-9 | filament for the selection (1 waits 500 ms for a second digit: 10-16) |
| + / − | more / fewer copies (Prepare) |
| F5 | reload the Device page |

In a browser C+1…6 and C+0 collide with tab switching and zoom reset; `preventDefault` works in some browsers only, so keep the menu entries as the reliable way.

### 4.3 Keyboard Shortcuts dialog (KBShortcutsDialog.cpp) [web]
Title "Keyboard Shortcuts". Top line 1 px `#A6A9AA`. Left column `#F8F8F8`/`#36363C`, starts 20 px from the top, five buttons 150 x 28, text at 22 px, 13 px font: `Global`, `Prepare`, `Toolbar`, `Objects list`, `Preview`. Selected: background `#FFE0CC`/`#3D2A1F`, bold. Right: 12 px gap, page 870 x 500, scroll area 850 x 450; two-column grid, padding 20, row gap 10, column gap 20; key bold, description wraps at 600; text `#323A3D`/`#E5E5E4`. Prefix strings: `⌘+`/`Ctrl+`, `⌥+`/`Alt+`, `Shift+`. Row texts in order: KBShortcutsDialog.cpp:164-309 (copy from there; the list is the complete and official one).

---

## 5. Tab strip

### 5.1 Tabs and order (MF:1320-1396, 1028-1029, 1399-1475)
| # | Tab | ko | Icon 20x20 | Shown when | Page | Tag |
|---|---|---|---|---|---|---|
| 0 | *(icon only)* Home | | `tab_home_active` | always | web page: recent files etc. | [web] |
| 1 | Prepare | 준비 하기 | `tab_3d_active` | always | Plater, 3D editor | [web] |
| 2 | Preview | 미리 보기 | `tab_preview_active` | always | Plater, G-code preview | [web] |
| 3 | Device | 장치 | `tab_monitor_active` | always; Bambu printer → monitor page, other printer → its web interface in an embedded view | | [no] LAN/cloud printer access; other hosts' pages block framing or are plain HTTP |
| 4 | Multi-device | 멀티 디바이스 | `tab_monitor_active` (same icon) | Bambu printer and `enable_multi_machine` (default on) | | [no] |
| 5 | Calibration | 교정 | `tab_calibration_active` | Bambu printer | calibration wizard on the printer | [no] for printer-driven calibration; manual tests [engine] |
| – | Smart Print | 스마트 프린트 | `tab_smart_print_active` | **hidden** (trap 1) | | |

- "Bambu printer" = vendor Bambu Lab, and (Bambu network used, or the printer's web UI address is empty) (`src/libslic3r/PresetBundle.cpp:628-647`). Switching between a Bambu and another printer adds/removes tabs 3-5 at once.
- For a browser: keep the tabs that the desktop shows. A tab that cannot work should still exist and say why on its page.

### 5.2 Look (NB:18-250)
| Property | Value |
|---|---|
| Strip | height 36, background `#3B4446` / dark `#2D2D30`, no border, no underline |
| Button | 136 x 36, icon-only 40 x 36; no gap, no radius, no border |
| Content | icon 20, gap 5, text ` Prepare` (a leading space belongs to the label); icon+text centred as a group; padding 10/8; grows if the text needs more |
| Font | 14 px regular (selected too) |
| Text / icon | `#FEFEFE` / `#FFFFFF` strokes, in all states and both modes |
| Normal | background `#3B4446` / dark `#2D2D30` |
| Hover | `#6B6B6B` / dark `#818183` |
| Selected (also hovered) | `#FF8F4A` / dark `#E67A2E` |
| Pressed / disabled | no separate look |

### 5.3 Compact labels (`fit_tab_labels`, MF:1477-1500) [web]
On window resize, tab change Prepare/Preview, printer change and any change of the Slice/Print label: first show all labels; then, from the **last tab to the second**, turn labels into icon-only (40 px) until the gap between the last tab and the Slice chevron is more than 15 px. Home is always 40 px. Runs only while Slice/Print are visible.

### 5.4 What selecting a tab does (MF:1258-1322, 1032-1050)
- **Prepare**: if a G-code-only or sliced 3MF file is open, the tab does not change and dialog 10.2 asks to close it. Else: refresh the plater, show the 3D editor.
- **Preview**: shows the preview and **starts slicing the current plate** if it has printable objects that fit, no export is running and no valid result exists (`no_slice` = false: Plater.cpp:5396, 9223-9305). An empty plate shows an empty preview.
- Slice/Print buttons are visible **only on Prepare and Preview** (`Plater::Show` → `show_option`, Plater.cpp:12186-12191, MF:1221-1243).
- Focus moves to the page.

---

## 6. Slice and Print buttons

### 6.1 Position and geometry (MF:1859-1899, 2386-2436)
Right end of the tab strip, vertically centred, 24 px high in the 36 px strip:
```
… stretch … [v|Slice plate) 15 [v|Print plate) 38 → right window edge
            24 ^ 2 px gap
```
| Part | Geometry |
|---|---|
| Chevron button | 24 x 24, left corners radius 12, right corners square; icon `sidebutton_dropdown` 14 px, drawn 2 px right of centre |
| Label button | height 24, width = text width + 38; text starts 15 px from the left edge (23 px free on the right); left corners square, right corners radius 12; 14 px regular |
| Gap chevron–label | 2 px (1 + 1), strip colour shows through |
| Gap Slice group–Print group | 15 px |
| Right margin | 38 px (two spacers of 19: MF:1896 and 2239) |

### 6.2 Colours (W/SideButton.cpp:28-43; same for fill and 1 px border)
| State | Light | Dark | Text light | Text dark |
|---|---|---|---|---|
| Normal | `#FF8F4A` | `#E67A2E` | `#FEFEFE` | `#FEFEFE` |
| Hover | `#FF9F7A` | `#FF9F7A` | `#FEFEFE` | `#FEFEFE` |
| Pressed | `#FF8246` | `#FF8246` | `#FEFEFE` | `#FEFEFE` |
| Disabled | `#6B6B6B` | `#818183` | `#ACACAC` | `#65656A` |

Chevron buttons are always enabled. A click counts when the mouse is released inside the button. No tooltip.

### 6.3 Pop-up list (W/SideMenuPopup.cpp)
A column of the same orange buttons, square corners, no gap, no shadow, no border. Width = widest item. Item: height = text height + 10; text left at 15 px (macOS 35), width = text + 38 (macOS + 58). Opens 6 px below the **label** button, left edge = label button's left edge (macOS 20 px further left); shifted left to stay on screen. Closes on choice or outside click.
Choosing an item **does not run it**: it only becomes the button's new label and action.

**Slice list** (MF:2003-2038): `Slice all` (모두 슬라이스), `Slice plate` (플레이트 슬라이스). Start value: `Slice plate`. Not remembered between runs.

**Print list, Bambu Lab printer** (MF:2075-2227), in this order:
| # | Label | ko | Shown when | Click on the button then does | Tag |
|---|---|---|---|---|---|
| 1 | Print with Bambu Connect | Bambu Connect로 출력 | Bambu network used (normal case) | writes `.gcode.3mf` and opens `bambu-connect://import-file?path=…` | [no] needs a local file path; nearest: save the file and tell the user to drop it on Bambu Connect |
| 2 | Print plate | 플레이트 출력 | always | send dialog for the current plate | [no] LAN/cloud plug-in |
| 3 | Print all | 모두 출력 | Bambu network, or host type SimplyPrint | send dialog, all plates | [no] |
| 4 | Send | 전송 | Bambu network | send file to printer storage | [no] |
| 5 | Send all | 모두 전송 | Bambu network | same, all plates | [no] |
| 6 | Send to Multi-device | 여러 장치로 보내기 | `enable_multi_machine` (default on) | multi-device send dialog | [no] |
| 7 | Export plate sliced file | 플레이트 슬라이스 파일 내보내기 | always | save `.gcode.3mf` | [web] |
| 8 | Export all sliced file | 모든 슬라이스 파일 내보내기 | always | save all plates | [engine] |
| 9 | Export G-code file | Gcode 파일 내보내기 | always | save `.gcode` | [web] |

**Print list, other printers** (MF:2044-2072): `Print` (출력) [no: host upload to a LAN address], `Export G-code file` [web].

### 6.4 Which action is preselected (MF:4244-4285, Plater.cpp:2535-2580)
Set again on every printer change:
- Bambu printer: **Print with Bambu Connect**; if the user once chose "Print plate" (`print_button_mode` = `plate`): **Print plate**. Choosing item 1 stores `bambu_connect`.
- Other printer without a host address: **Export G-code file**; with an address: **Print**.
- Bambu printer set to use a print host: Print plate (address set) or Export G-code file (no address).

### 6.5 Enabled rules
**Slice** (MF:2244-2288, Plater.cpp:7500-7516)
| | enabled |
|---|---|
| any | never while slicing; never with a G-code-only or sliced 3MF file open |
| Slice all | otherwise always, even with empty plates or valid results |
| Slice plate | plate has no valid result, and can be sliced: at least one printable object, none partly outside the plate, filament allowed there, settings valid, no export running |

So after a successful slice the Slice plate button turns grey until something changes.

**Print** (MF:2290-2384). `allView` = the Preview shows "all plates" statistics.
| Selected action | enabled when |
|---|---|
| Print with Bambu Connect; Export plate sliced file | plate sliced, G-code check without error, nothing outside, at least one printable object, not allView |
| Print plate | not allView, and: Bambu printer with Smart Print on (default) → at least one object **even if not sliced**; otherwise sliced and valid |
| Send; Send to Multi-device | plate sliced and valid, not allView |
| Print all; Send all | all plates sliced and valid |
| Export all sliced file | all plates sliced and exportable |
| Export G-code file | plate has a slice result, not allView |
| Print (host upload) | slice result, host address set, not allView |

### 6.6 Click on Slice (MF:1938-1963)
1. Leave the active gizmo; update the project.
2. Bambu printer with exactly 2 nozzles and filament grouping "Custom Mode" (Linux: always, because it has no hover panel): dialog "Filament grouping" (필라멘트 그룹핑), 580 px wide; cancel stops here (FilamentMapDialog.cpp:39-117). **[engine]** grouping per plate.
3. Slice plate or all; go to the Preview tab. Slice all starts with plate 1 and then shows all-plate statistics (Plater.cpp:10304-10325). [web] for one plate; **[engine]** for "all", results of several plates must be kept.

The button text does not change while slicing; progress is a canvas notification.

### 6.7 Hover panel on Slice, only Bambu printers with more than one nozzle (MF:1900-1936, FilamentGroupPopup.cpp) [engine]
Opens on hover (not while the slice list is open; not on Linux), also over a disabled button. Position: y = button top + 1.25 x height, x = button left − (chevron width + 228). Closes 300 ms after the mouse leaves both. Margins 16 horizontal, 15 vertical; 12 px between options; radio icon 16 (`radio_on`, `radio_off`, `radio_disabled`, `*_hover`), 4 px gap, label 14 px (bold when chosen) `#262E30`; detail 12 px `#6B6B6B`, wrap 320.
1. `Filament-Saving Mode`: "Generates filament grouping for the left and right nozzles based on the most filament-saving principles to minimize waste."
2. `Convenience Mode`: "Generates filament grouping for the left and right nozzles based on the printer's actual filament status, reducing the need for manual filament adjustment." Disabled (`#ACACAC`, suffix "(Sync with printer)") without a synced printer, which is always the case in a browser.
3. `Custom Mode`: "Manually assign filament to the left or right nozzle"

Bottom row links: `Video tutorial` left, `Wiki Guide` right. ko: 필라멘트 절약 모드 / 편의 모드 / 사용자 정의 모드 / 동영상 안내 / 위키 가이드.

---

## 7. Colours

### 7.1 How dark mode works
- **macOS follows the system** (`AppleInterfaceStyle`, GUI_App.cpp:3822-3831) and changes live. Windows/Linux: preference `dark_color_mode` ("0" light, "1" dark, default light). Web: `prefers-color-scheme`, plus the preference "Enable dark mode".
- Widgets state the **light** colour; `StateColor::darkModeColorFor()` swaps exact matches through one table (W/StateColor.cpp:8-51). Colours not in the table are the same in both modes.
- **Icons** (BitmapCache.cpp:325-352, applied to the SVG text): SVG colours are replaced as text while loading. Dark: `#262E30`→`#EFEFF0`, `#323A3D`→`#B3B3B5`, `#808080`→`#818183`, `#CECECE`→`#54545B`, `#6B6B6B`→`#818182`, `#909090`→`#FFFFFF`, `#FF8F4A`→`#E67A2E`, `#F1F1F1`→`#36363B`, `#DBDBDB`→`#4A4A51`, `#F0F0F1`→`#333337`. Light: `#949494`→`#7C8282`. The replacements written with quotes in the source (`"\"#FF8F4A\""`) match only `fill="#FF8F4A"` attributes, not `style="fill:#FF8F4A"`; so in dark mode `check_on`, `radio_on` keep `#FF8F4A`, while `toggle_on`, borders and `#262E30` do change.

### 7.2 Full light → dark table (W/StateColor.cpp:8-51)
| Light | Dark | Use |
|---|---|---|
| `#FF8F4A` | `#E67A2E` | brand orange |
| `#FFB07A` | `#E67A2E` | brand hover |
| `#1F8EEA` | `#2778D2` | blue |
| `#FF6F00` | `#D15B00` | secondary / modified, warning |
| `#D01B1B` | `#BB2A3A` | red |
| `#262E30` | `#EFEFF0` | main text, input text |
| `#323A3D` | `#E5E5E4` | softer text |
| `#323A3C` | `#E5E5E6` | search list text |
| `#303A3C` | `#E5E5E5` | object table header text |
| `#363636` | `#B2B3B5` | setting labels, sidebar tab text, drop-down text |
| `#2C2C2E` | `#B3B3B4` | text |
| `#6B6B6A` | `#B3B3B5` | unit text beside inputs |
| `#6B6A6A` | `#909090` | dimmed button text |
| `#6B6B6B` | `#818183` | disabled text |
| `#ACACAC` | `#65656A` | disabled text on boxes |
| `#9E9E9E` | `#53545A` | |
| `#000000` | `#FFFFFE` | black text |
| `#2B3436` | `#808080` | old icon fill |
| `#FFFFFF` | `#2D2D31` | window background |
| `#FEFFFF` | `#242428` | side tab bar background |
| `#F8F8F8` | `#36363C` | sidebar title bar top, dialog side column |
| `#F1F1F1` | `#36363B` | sidebar title bar bottom, row highlight |
| `#F4F4F4` | `#36363D` | |
| `#F0F0F1` | `#333337` | disabled control background |
| `#EEEEEE` | `#4C4C55` | separator and title lines |
| `#E8E8E8` | `#3E3E45` | segmented control background |
| `#DFDFDF` | `#3E3E45` | button background |
| `#D4D4D4` | `#4D4D54` | button hover |
| `#D9D9D9` | `#2D2D32` | labelled switch track |
| `#DBDBDB` | `#4A4A51` | input and combo border |
| `#CECECE` | `#54545B` | panel border |
| `#A6A9AA` | `#2D2D29` | dialog top line |
| `#ABABAB` | `#ABABAB` | |
| `#3B4446` | `#2D2D30` | top bar and tab strip |
| `#FFE0CC` | `#3D2A1F` | selected list tab background |
| `#FFF0E5` | `#3A3028` | focused combo background |
| `#EBF9F0` | `#293F34` | |
| `#DBFDD5`, `#EDFAF2`, `#D7E8DE` | `#3B3B40`, `#3A3028`, `#1F2B27` | unused leftovers |

App label colours (GUI_App.cpp:3858-3876): modified setting `#F1754E` (both); system value `#363636`/`#B2B3B5`; default label `#363636`/`#FAFAFA`; row highlight `#F1F1F1`/`#36363B`; selected native button `#CECECE`/`#54545B`.

### 7.3 Design tokens for CSS
```css
:root {
  color-scheme: light;
  /* brand */
  --vs-brand:#FF8F4A;            --vs-brand-hover:#FFB07A;
  --vs-side-hover:#FF9F7A;       --vs-side-pressed:#FF8246;   /* Slice/Print, not mapped in dark */
  --vs-on-brand:#FEFEFE;         --vs-secondary:#FF6F00;
  --vs-alert:#E14747;            --vs-on-alert:#FFFFFD;       /* not mapped */
  --vs-danger:#D01B1B;           --vs-info:#1F8EEA;
  --vs-modified:#F1754E;         --vs-focus-ring-confirm:#FFC89A;
  /* frame */
  --vs-mac-titlebar:#222224;     --vs-bar:#3B4446;
  --vs-bar-hover:#6B6B6B;        --vs-bar-text:#FEFEFE;       --vs-bar-title:#ACACAC;
  --vs-side-disabled:#6B6B6B;    --vs-side-disabled-text:#ACACAC;
  /* surfaces */
  --vs-bg:#FFFFFF;               --vs-bg-sidetab:#FEFFFF;
  --vs-bg-title-top:#F8F8F8;     --vs-bg-title-bottom:#F1F1F1;
  --vs-bg-disabled:#F0F0F1;      --vs-bg-selected:#FFE0CC;    --vs-bg-focus:#FFF0E5;
  --vs-segment:#E8E8E8;          --vs-switch-track:#D9D9D9;
  /* text */
  --vs-text:#262E30;             --vs-text-soft:#323A3D;      --vs-text-label:#363636;
  --vs-text-unit:#6B6B6A;        --vs-text-dim:#6B6A6A;       --vs-text-disabled:#6B6B6B;
  --vs-text-faint:#ACACAC;       --vs-icon-line:#7C8282;
  /* lines */
  --vs-border:#DBDBDB;           --vs-panel-border:#CECECE;
  --vs-separator:#EEEEEE;        --vs-dialog-line:#A6A9AA;
  /* buttons */
  --vs-btn:#DFDFDF;              --vs-btn-hover:#D4D4D4;
  /* open drop-down list: same in both modes on the desktop, see 9.5 */
  --vs-drop-checked:#3A3F43;     --vs-drop-checked-border:#2B2F33;

  /* sizes */
  --vs-topbar-h:30px;  --vs-tab-h:36px;  --vs-tab-w:136px;  --vs-tab-w-icon:40px;
  --vs-side-h:24px;    --vs-side-r:12px; --vs-side-group-gap:15px; --vs-side-right:38px;
  --vs-r-window-btn:12px; --vs-r-compact:8px; --vs-r-choice:4px; --vs-r-group:3px;
  --vs-dialog-gap:10px;
  --vs-font:"HarmonyOS Sans SC","NanumGothic",sans-serif;
  --vs-font-ko:"NanumGothic","HarmonyOS Sans SC",sans-serif;
}
@media (prefers-color-scheme: dark) { :root {
  color-scheme: dark;
  --vs-brand:#E67A2E;            --vs-brand-hover:#E67A2E;    --vs-secondary:#D15B00;
  --vs-danger:#BB2A3A;           --vs-info:#2778D2;           --vs-focus-ring-confirm:#E67A2E;
  --vs-bar:#2D2D30;              --vs-bar-hover:#818183;      --vs-bar-title:#65656A;
  --vs-side-disabled:#818183;    --vs-side-disabled-text:#65656A;
  --vs-bg:#2D2D31;               --vs-bg-sidetab:#242428;
  --vs-bg-title-top:#36363C;     --vs-bg-title-bottom:#36363B;
  --vs-bg-disabled:#333337;      --vs-bg-selected:#3D2A1F;    --vs-bg-focus:#3A3028;
  --vs-segment:#3E3E45;          --vs-switch-track:#2D2D32;
  --vs-text:#EFEFF0;             --vs-text-soft:#E5E5E4;      --vs-text-label:#B2B3B5;
  --vs-text-unit:#B3B3B5;        --vs-text-dim:#909090;       --vs-text-disabled:#818183;
  --vs-text-faint:#65656A;       --vs-icon-line:#949494;
  --vs-border:#4A4A51;           --vs-panel-border:#54545B;
  --vs-separator:#4C4C55;        --vs-dialog-line:#2D2D29;
  --vs-btn:#3E3E45;              --vs-btn-hover:#4D4D54;
} }
```
State priority in every widget: disabled, pressed, hover, focused, normal (first match in the list wins, W/StateColor.cpp:261-280). Unless a widget opts out, **keyboard focus uses the hover colour** (`takeFocusedAsHovered`). There are no transitions or shadows.

---

## 8. Typography (W/Label.cpp:13-39, 86-127)
- Family **HarmonyOS Sans SC**; when the *system* language is Korean: **NanumGothic**. Files: `resources/fonts/HarmonyOS_Sans_SC_{Regular,Bold}.ttf` (8 MB each), `NanumGothic-{Regular,Bold}.ttf` (4 MB each). OFL text: `resources/fonts/OFL.txt`. Subset them to woff2 for the web; check the HarmonyOS licence before serving that font. Two weights only: 400 and 700.
- Sizes: `Head_n` = n px bold (10-16, 18, 20, 24, 32, 48), `Body_n` = n px regular (8-16). On macOS n is the point size = n CSS px. On Windows/Linux the code uses `int(n*4/5)` pt, about the same px.
- Defaults: UI, buttons, tabs, inputs, lists 14; units, captions, switches 12; dialog check text 13; Label widget colour `#262E30`.
- Links (`HyperLink`): 14 bold, underlined, `#FF8F4A`, hover `#FFB07A`, hand cursor, tooltip = URL. These two colours are set directly and stay the same in dark mode unless a dark pass over the dialog maps them (W/HyperLink.cpp).

---

## 9. Widgets

### 9.1 `Button` (W/Button.cpp:176-262)
| Type | Min size | Padding (x, y) | Radius | Font | Used for |
|---|---|---|---|---|---|
| Compact | content | 8, 3 | 8 | 10 | tight places |
| Window | 58 x 24 | 10, 8 | 12 | 12 | normal window buttons |
| Choice | 100 x 32 | 12, 8 | 4 | 14 | dialog buttons |
| Parameter | 120 x 26 | 10, 8 | 4 | 14 | beside parameter boxes |
| Expanded | full x 32 | 12, 8 | 4 | 14 | full-width buttons |

Border 1 px. The minimum height is the exact height. Icon 20 px default, 5 px before the text, content centred, ellipsis when too long (tooltip then shows the full label).

| Style | Normal / pressed bg | Hover bg | Disabled bg | Text | Hover text | Disabled text | Border on focus (light / dark) |
|---|---|---|---|---|---|---|---|
| Regular | `#DFDFDF` | `#D4D4D4` | `#DFDFDF` | `#262E30` | `#262E30` | `#6B6A6A` | `#FF8F4A` / `#E67A2E` |
| Confirm | `#FF8F4A` | `#FFB07A` | `#DFDFDF` | `#FEFEFE` | `#FEFEFE` | `#6B6A6A` | `#FFC89A` / `#E67A2E` |
| Alert | `#DFDFDF` | `#E14747` | `#DFDFDF` | `#262E30` | `#FFFFFD` | `#6B6A6A` | `#FF8F4A` / `#E67A2E` |
| Disabled look | `#DFDFDF` | `#DFDFDF` | `#DFDFDF` | `#6B6A6A` | `#262E30` | `#6B6A6A` | `#DFDFDF` / `#3E3E45` |

(light values; dark through 7.2.) Without focus the border has the **normal** background colour, also while hovering (the hover border rule can never match: `Hovered | ~Focused`), so a hovered Confirm button shows a thin darker edge. In dark mode Confirm has no visible hover change.
Unstyled `Button`: white, hover light grey `#C0C0C0`, text black, radius 8, border 1 px `#CECECE`.
Keys: Space/Enter press, arrows/Tab move the focus.

### 9.2 `TextInput` (W/TextInput.cpp)
Height = text line + 8 (about 25). Radius 0 unless the caller sets one. Border 1 px `#DBDBDB`; hover **and focus** `#FF8F4A`; disabled `#DBDBDB`. Background white, disabled `#F0F0F1`. Text 14 px `#262E30`, disabled `#6B6B6B`. Unit label right, inside the box, 12 px `#6B6B6B`. Optional icon 16 px at x = 5. Text starts at x = 5 + icon; 10 px kept free on the right. Commit on Enter and on losing focus. No focus ring (removed on macOS).

### 9.3 `SpinInput` (W/SpinInput.cpp)
Same colours as TextInput; digits only. Up/down buttons are on the **left**, at x = 3, icons `spin_inc` / `spin_dec` 6 px high, a 1 px separator line between them in the border colour; text after them (+6); unit at the right edge −5. Hold: first repeat after about 400 ms, then every 100 ms. ↑/↓ keys step. Wheel does nothing.

### 9.4 `ComboBox` closed (W/ComboBox.cpp:33-90)
Read-only type: a TextInput whose **arrow icon is on the left** (`drop_down` 16 px at x = 5), text 14 px at about x = 24, `#262E30`. If the item has an icon, it replaces the arrow. Background white, focused `#FFF0E5`/`#3A3028`, disabled `#F0F0F1`. Border as TextInput. Click opens/closes; Space/Enter open; arrow keys change the value directly; wheel does nothing (event commented out).

### 9.5 `DropDown` list (W/DropDown.cpp)
- Opens 6 px below the box (6 px above if there is no room). Width = box width, at least 120 plus padding. Border 1 px `#DBDBDB`, radius 0, background white/`#2D2D31`, no shadow.
- Row height = text height + 10 (at least icon + 10). At most **15 rows**, then 15.5 rows with a 4 px thumb (`#C0C0C0`, radius 2) at the right edge; drag or wheel scrolls.
- Row: 5 px, check mark `checked` 16 px (selected row only, space always kept), 5 px, optional icon + 5 px, text 14 px `#363636`, disabled `#909090`. Too long: ellipsis, tooltip with the full text.
- Hover: 1 px `#FF8F4A` outline, inset 4 px left/right and 1 px top/bottom, no fill.
- Selected row: fill `#3A3F43`, outline `#2B2F33`, same inset, **in both modes**. In light mode that puts `#363636` text on `#3A3F43`. Exact parity means copying this; the readable choice in light mode is `--vs-bg-selected` `#FFE0CC` (Orca's original idea in this palette). Report it as a desktop bug either way.
- Groups: row with arrow `hms_arrow` 16 px right; hover opens a second list beside it, overlapping by 6 px.
- Split row: text 3 pt smaller `#ACACAC`, 8 px, line `#A6A9AA`.

### 9.6 `CheckBox` 18 x 18 (W/CheckBox.cpp)
SVGs `check_on`, `check_off`, `check_half`, each with `_disabled` and `_focused` (hover uses `_focused`). Box 15 x 15, radius 1.5. On: `#FF8F4A` + white mark. Off: 1 px `#DBDBDB`; hover/focus off: `#FF8F4A` at 50 %. Hover/focus on: `#4db6ac` (trap 6). Disabled: `#F0F0F1` fill, `#DBDBDB` border, mark `#262E30` 50 %. A click on a half-checked box clears the half state.

### 9.7 `SwitchButton` (W/SwitchButton.cpp)
- Plain: `toggle_on` / `toggle_off`, 24 x 14 drawing at 16 px height (about 27 x 16). Track 20 x 14 radius 4, `#FF8F4A` or `#949494` at 70 %; thumb 10 x 10 radius 3 `#E6E6E6`.
- With two labels (e.g. Global/Objects): pill; thumb = widest text + 12, text height + 6; track = thumb + text + 10, thumb height + 2; full radius; track `#D9D9D9`, thumb `#FF8F4A`; active text `#FFFFFE`, other `#6B6B6B`; 12 px.

### 9.8 `ModeSwitchButton`, Simple/Advanced/Expert (W/SwitchButton.cpp:220-396)
48 x 20 pill, hand cursor, three positions; a click selects the third of the width that was hit. Same colours in both modes:
track `#666970` (pressed `#5A5D64`), border 1 px `#75787F`, hover `#7A7D84`, focus `#FF8F4A`; filled part from the left to the thumb's centre + 2: `#FF8F4A` (pressed: the source writes `wxColour(0xD96E28)`, which wx reads as BGR, so it is **blue `#286ED9`** on screen); thumb white, 12 px, border `#DDDFE3`; dots at the two free positions, radius 1: passed `#B7EBE3`, ahead `#B5B7BD`. Disabled: track `#D0D0D4`, fill `#9EBEB9`, thumb `#FAFAFA`.
Tooltips: `Simple settings` (간단 설정), `Advanced settings` (고급 설정), `Expert settings` (전문가 설정). Start value Advanced (trap 3).

### 9.9 `MultiSwitchButton` (W/SwitchButton.cpp:398-440)
Segments with equal width, radius 10, height at least 20, padding 10, 6; off `#E8E8E8` with `#6B6B6B` text, on `#FF8F4A` with `#FFFFFE` text; 12 px.

### 9.10 Radio (W/RadioBox.cpp, W/RadioGroup.cpp)
18 px SVGs `radio_on`, `radio_off`, `radio_on_hover`, `radio_off_hover`, `radio_disabled`. Ring r 7, dot r 5.5 `#FF8F4A`, ring `#949494`, hover ring `#FF8F4A`. Group: label 14 px `#363636`, padding 5, 2, 1 px `#FF8F4A` box around the focused label, 10 px between columns, 4 px above and below each row; arrow keys cycle.

### 9.11 Other
| Widget | Look | Source |
|---|---|---|
| `StaticBox` (panel) | radius 8, border 1 px `#CECECE`, disabled `#F0F0F1`; optional vertical gradient between two colours; badge `badge` 18 px top right | W/StaticBox.cpp |
| `LabeledStaticBox` / `StaticGroup` | border 1 px `#DBDBDB`, radius 3, title 14 bold `#363636` at x = 10 sitting on the top line, its background 7 px wider | W/LabeledStaticBox.cpp |
| `StaticLine` | 1 px `#EEEEEE`; optional 18 px icon and 14 px label in front, 5 px gaps | W/StaticLine.cpp |
| `TabCtrl` (sidebar tabs) | bottom line 1 px `#CECECE`; selected tab bold with a 3 px `#FF8F4A` underline, radius 1, the width of the text; tab text `#6B6B6C`; first tab at x = 10; spacing 2 + 2, shrinks and scrolls when narrow | W/TabCtrl.cpp |
| `ProgressBar` | height at least 14, radius half; track `#E9E9E9`, fill `#FF8F4A`, disabled `#FF6F00`; `42%` centred, 12 bold `#909090` | W/ProgressBar.cpp/.hpp |
| Popups | close on outside click and when the window loses focus | W/PopupWindow.cpp |

### 9.12 `DialogButtons` (W/DialogButtons.cpp)
Row of Choice buttons, right aligned, 10 px between, above, below and at the right; optional number of buttons at the left edge. Confirm style goes to the primary button: the only one, or OK / Yes / Apply / Confirm / Save. Alert style: Remove, Delete, Abort, Stop, Reset, Clear, Exit, Quit (not when it is the only button). ←/→ move between buttons and wrap. The primary button gets the focus if nothing else has it.

### 9.13 `MessageDialog` frame (MsgDialog.cpp:28-69, 201-229; MsgDialog.hpp:73-75)
Icon 64 px at 25 px from the left, 20 px from the top; 20 px gap; text 14 px. Buttons in the order OK, Yes, No, Cancel, right aligned, 10 px margins; OK/Yes Confirm style, the rest Regular. Icons: `info`, `question`, `exclamation` (warning and error; error in grey), `completed`. Optional "don't ask" checkbox + 13 px text in the button row, starting under the message text.

---

## 10. Dialogs opened by the frame [web]
1. **Unsaved project** (Plater.cpp:14960-14998), before new, open and close: title `VerSlicer - Save`; "This project has unsaved changes. Do you want to save before continuing?" (이 프로젝트에 저장하지 않은 변경이 있습니다. 계속하기 전에 저장할까요?); Yes / No / Cancel, question icon; checkbox "Remember my choice." (선택 기억하기.), stored as `save_project_choise`. Afterwards, with modified presets: "Creating a new project": "Some presets are modified.\nYou can keep the modified presets to the new project, discard or save changes as new presets."
2. **Leave preview-only mode** (MF:1503-1526): title "Warning"; "`<file>` will be closed before creating a new model. Do you want to continue?"; Yes / No. Yes → new project.
3. **Recent file gone** (MF:4381-4408): title "Error"; "The project is no longer available."; OK. (The code removes the entry only on "Yes", which this dialog does not have, so the entry stays.)
4. **Import configs** (MF:3862-3905): conflict: title "Overwrite config", "A config exists with the same name: %s, do you want to overwrite it?", Yes / No / Yes to All / No to All, default No. Result: title "Import result", "There is %d config imported. (Only non-system and compatible configs)" / "There are %d configs imported. …"; if none: "\nHint: Make sure you have added the corresponding printer before importing the configs."
5. **Cloud sync question** (MF:4523) "Synchronization": **[no]** account.
6. **Save failed** (Plater.cpp:12447): title "Save project"; "Failed to save the project.\nPlease check whether the folder exists online or if other programs open the project file."; OK, warning icon.

---

## 11. Gap list

New engine commands needed for this area:
1. Keep the slice result of **every** plate (today one, `m_sliced_plate`): Slice all, Export all sliced file, all-plate statistics.
2. `export_3mf` for all sliced plates, and a "generic 3MF" flag.
3. `export_stl` for all objects in one file; Draco export (one / many).
4. `export_toolpaths_obj`.
5. `duplicate_plate`.
6. Object clipboard: copy, cut, paste as **new** objects, across plates.
7. Preset import from `.json`, `.zip`, `.orca_printer`, `.orca_filament`, `.orca_bundle`.
8. Calibration tests: temperature, max flow, PA, flow ratio, retraction, cornering, 2 x input shaping, VFA.
9. Filament-to-nozzle grouping per plate (2-nozzle Bambu printers).
10. Smart Print analysis per plate and smart slice.

Already covered by existing commands: new (`clear`), open/import (`load_file`), undo/redo/snapshot, delete, clone (`duplicate`), plates add/rename/remove, slice one plate, export one sliced plate, STL per object, presets.

Impossible in a browser: Device and Multi-device tabs, Print / Send actions and upload queue, Bambu Connect hand-over with a path, Bambu Lab sign-in, AI printer control, configuration folder, update check, network test, system menu bar and Dock menu, quit/minimise, ⌘N/Ctrl+N and Ctrl+Tab in a normal tab, custom text in the close warning, USD/Alembic import.
