# 02 - Left sidebar of the Prepare tab (VerSlicer desktop, for the web rebuild)

Repository root `/home/user/VerSlicer`. A `file:line` without a directory is in `src/slic3r/GUI/`. Sizes are `FromDIP` values = CSS px (`em` = 10 px). Icons are in `resources/images/`, `.svg` unless noted. Strings: **English** / Korean from `localization/i18n/ko/OrcaSlicer_ko.po`; `--` = no Korean, the desktop shows English.

Tags: **[web]** possible with today's engine, **[engine]** needs a new or extended command in `web/engine/src/engine.cpp`, **[no]** impossible in a browser (reason given). A list of all engine work is in section 13, desktop defects and dead code in section 14.

Fork facts that decide what is visible:

- Only Bambu Lab printers can be used. Other vendors' printer presets are made invisible at every preset load (`GUI_App.cpp:8234`, `src/libslic3r/SlicePilot/SlicePilotRestrictions.cpp:53-73`), and selecting one shows an error and restores the list (`Plater.cpp:9683-9690`): **"%s supports Bambu Lab printers only. Please select a Bambu Lab printer profile."** / "%s은(는) Bambu Lab 프린터만 지원합니다. Bambu Lab 프린터 프로필을 선택하세요." (%s = VerSlicer). The web app offers all vendors today (`web/README.md:45`); a true copy offers the 12 Bambu models. Owner decision.
- So `is_bbl_vendor()` is always true. `use_bbl_network()` = BBL vendor and preset option `bbl_use_printhost` off (`PresetBundle.cpp:628`); no bundled preset turns it on. Consequence: sync buttons and plate selector always shown, "Connection" button hidden.
- The top page tabs "Prepare" and "Preview" share the same sidebar.

## 1. Frame, scrolling, collapsing

| Item | Value | Source |
|---|---|---|
| Side | Docked left of the 3D view. User can drag it to the right side or float it as its own window; top and bottom docking off | Plater.cpp:5144-5153 |
| Width | 390 on first start (39 em). Resizable by dragging the border between sidebar and canvas; no minimum in code. Width, side, floating and collapsed state are saved in app config `window_layout` on exit and restored | 1724, 5153, 5169-5198, 7695-7703 |
| Border (sash) | wxAUI default thickness (code sets none). Colour light #CECECE, dark #262E30 | 10715-10723 |
| Caption bar | none | 5147, 5192-5194 |
| Background | #FFFFFF / dark #2D2D31 | 1741 |
| Shown on | Prepare and Preview; hidden in G-code-only mode; a floating sidebar hides on all other top tabs | 5815-5842, 9308-9310, 10450-10452 |

**The sidebar as a whole does not scroll.** Fixed heads stack on top; only two parts scroll: the filament rows (section 6.1) and the settings page (settings-page spec). In Objects mode the object list and the settings page share the remaining height 2 : 3 (`Plater.cpp:2367, 2380`).

Vertical order (`m_scrolled_sizer`, 1722-2392):

1. Printer title bar (30 high)
2. Line #CECECE / #54545B
3. Printer content (collapsible)
4. Line #A6A9AA / #2D2D29
5. Filament title bar (30 high)
6. Line #CECECE / #54545B
7. Filament rows (collapsible, 9 px above and below)
8. Line #A6A9AA / #2D2D29
9. Process title bar (30 high)
10. Line #CECECE / #54545B
11. *Objects mode only:* object search box, object list, height-range table
12. Settings area: preset row, page tabs, page (process preset row: section 9)

### 1.1 Collapsing the sidebar [web]

- Button on the canvas: item `collapse_sidebar`, icon `collapse`, one-item vertical toolbar in the top corner of the 3D view that touches the sidebar (top left when docked left, top right when docked right). Icon size = half the canvas toolbar icon size, border 4, background `toolbar_background.png` / `toolbar_background_dark.png`. The icon does not flip. Not drawn when the sidebar floats (`Plater.cpp:11310-11356`, `GLCanvas3D.cpp:7945, 9005-9022`).
- Tooltip: **"Collapse sidebar [Shift+Tab]"** or, when collapsed, **"Expand sidebar [Shift+Tab]"** / "사이드바 접기 [Shift+탭]", "사이드바 확장 [Shift+탭]" (`Plater.cpp:5797-5813`).
- Shortcut on all systems: Shift+Tab while the canvas has the focus (`GLCanvas3D.cpp:3728`).
- Hides at once, no animation. State survives a restart.

### 1.2 Collapsing a block [web]

- Click on the **printer** title bar (not on its buttons) shows or hides the printer content (`Plater.cpp:1822-1825`).
- Click on the **filament** title bar does the same for the filament rows, but only if the click is left of "Flushing volumes" when that button is visible, otherwise left of (add button x - 30) (2152-2159).
- The **process** title bar does not collapse.
- No arrow or other mark shows the state. State is not saved: both blocks are open at start.

## 2. Colours, type, shared widgets

Light => dark map: `Widgets/StateColor.cpp:8-52`. Colours used here:

| Use | Light | Dark |
|---|---|---|
| Brand (hover and focus borders, confirm button) | #FF8F4A | #E67A2E |
| Brand hover | #FFB07A | #E67A2E |
| Warning border of the flush button | #FF6F00 | #D15B00 |
| Focused combo or card background | #FFF0E5 | #3A3028 |
| Selected or hovered search row | #FFE0CC | #3D2A1F |
| Panel background | #FFFFFF | #2D2D31 |
| Title bar gradient top => bottom | #F8F8F8 => #F1F1F1 | #36363C => #36363B |
| Input, combo, card border | #DBDBDB | #4A4A51 |
| Combo text | #262E30 | #EFEFF0 |
| Disabled combo: background, text | #F0F0F1, #6B6B6B | #333337, #818183 |
| Regular button bg / hover | #DFDFDF / #D4D4D4 | #3E3E45 / #4D4D54 |
| Switch track | #D9D9D9 | #2D2D32 |
| Modified text | #F1754E | #F1754E |

- Font: "HarmonyOS Sans SC"; "NanumGothic" when the system language is Korean (`Widgets/Label.cpp:13-38`, files in `resources/fonts/`). Body_10, Body_12, Body_13, Body_14 = regular 10, 12, 13, 14 px. Default label = Body_14.
- Icons: all sidebar icons are 16 x 16 unless noted. In SVG files, line colour #949494 is drawn as #7C8282 in light mode and stays #949494 in dark; #FF8F4A becomes #E67A2E in dark (`BitmapCache.cpp:327-351`).
- **Icon button** (`ScalableButton`, wxExtensions.cpp:989): 16 px icon, no border, no text, background = title bar colour, no hover drawing. Tooltip where listed.
- **Card** (`StaticBox`): 1 px border, radius 6 here. Badge = `badge` icon 18 x 18 in the top right corner, drawn over the content (`Widgets/StaticBox.cpp:121-131, 234`).

### 2.1 Combo box (closed) [web] - `Widgets/ComboBox.cpp`, `Widgets/TextInput.cpp`

Square corners, 1 px border #DBDBDB, on hover #FF8F4A, background white, focused #FFF0E5. **The arrow is at the left**: 5 px, icon `drop_down` 16 x 16, 3 px, then the text left-aligned, Body_14 (Windows: 13 in filament combos), cut with "..." 5 px before the right edge. Vertically centred.

Mouse: click opens, second click closes. Keys: Enter or Space opens and closes; Up/Left and Down/Right change the selection **at once** without opening and fire the change; Tab moves the focus. The mouse wheel does not change the value. The list closes when its scrolling parent moves.

### 2.2 Popup list [web] - `Widgets/DropDown.cpp`

- Border 1 px #DBDBDB, square corners, background white / #2D2D31. Opens 6 px below the combo; above it when there is no room.
- Row: height = max(text height, icon height) + 10. Content from the left: 5 px, tick column (`checked` 16 px, only the selected row, 5 px gap), optional icon + 5 px, text. Icon column width is shared by all rows.
- Width = widest row, at least the combo width. Preset combos in the sidebar: at most 2 x the combo width, longer text gets "..." and the full text as tooltip.
- At most 15 rows, plus half a row when there are more. Then a bar 4 px wide, radius 2, light grey, 2 px from the right. Scroll by wheel or by dragging the list itself.
- **Group header row**: not selectable, text 3 px smaller, #ACACAC, then 8 px and a horizontal line #A6A9AA to the right edge minus 8 (231-274).
- **Submenu row**: group name and `hms_arrow` 16 px at the right. Hovering opens a second list at the right edge (6 px overlap), its first row level with the hovered row; same style, max 15 rows. The tick appears only inside the submenu.
- Hovered row: outline 1 px #FF8F4A, inset 4 px left/right and 1 px top/bottom, no fill. Selected row: filled #3A3F43 with border #2B2F33 in **both** modes (see 14.1). Text #363636 / #B2B3B5; disabled row #909090.
- Row tooltip = the preset's `description`.

## 3. Printer title bar - Plater.cpp:1764-1830

Height 30, gradient. Left margin 8, right margin 8. Left to right:

| # | Item | Icon | Text / tooltip | Visible | Action |
|---|---|---|---|---|---|
| 1 | Icon | `printer` | - | always | none (empty handler) |
| 2 | Title, 5 px after the icon | - | **Printer** / 프린터 | always | click bubbles to the bar: collapse |
| - | stretch | | | | |
| 3 | Connection, 18 px right margin | `monitor_signal_strong` | tip **Connection** / 연결 | only when the preset has `bbl_use_printhost` on (715, 2546-2557) | opens dialog 3.1. [web], but useless in a browser |
| 4 | Sync printer, 18 px right margin | `printer_sync_not` (grey) or `printer_sync_ok` (orange) | tip **Synchronize nozzle information and the number of AMS** / 노즐 정보와 AMS 수 동기화 | hidden exactly when 3 is shown (717) | section 5 [no] |
| 5 | Settings | `settings` | no tooltip | always | printer wizard, section 11 [web] |

3.1 The connection dialog is a stub in this fork (`PhysicalPrinterDialog.cpp:10-32`): title **Printer connection** / 프린터 연결, and at once an info box titled **Connection** with OK: **"%s connects to Bambu Lab printers via the network plugin. Use Send to Printer or the Device tab."** / "%s은(는) 네트워크 플러그인으로 Bambu Lab 프린터에 연결합니다. 프린터로 보내기나 장치 탭을 쓰세요."

Button 4 is disabled while slicing runs in the background (`update_sync_ams_btn_enable`, 1712; bound to the AMS button).

## 4. Printer content - Plater.cpp:660-730, 1837-2145

Padding 9 top and bottom, 12 left and right. One row, 60 high, gaps 4:

```
[ printer card (stretches)            ] 4 [ nozzle 70x60 ] 4 [ plate 70x60 ]
[ left nozzle group (half) ] 4 [ right nozzle group (half) ]     <- two-nozzle printers only, 2 px below
```

### 4.1 Printer card [web] - 1849-1953

- Min 70 x 60, stretches. Radius 6, border #DBDBDB. Inside: 10 px, picture 40 x 40, 2 px, combo (no border of its own, max 30 high, stretches), 4 px, pencil button, 10 px. All centred vertically.
- **Picture**: `resources/profiles/BBL/<printer_model>_cover.png`; fallback `printer_placeholder.png` (4122-4164). Web: `web/public/data/covers`.
- The picture hides itself when space is short (1857-1868). With `need = width of the selected text + 95`: hide if (need < 235 and need > card width) or (card width < 235 and need > 235); show again if card width > need or card width >= 235. At the default 390 sidebar the card is 218 wide with a single-nozzle printer.
- Click anywhere on card or picture opens the combo.
- **Hover** (card, picture, combo, pencil): border #FF8F4A and the pencil appears. **Leave**: border #DBDBDB, pencil gone. The pencil takes no space while hidden, so the text area grows. **Focus** in the combo: whole card #FFF0E5 with border #FF8F4A.
- **Pencil**: icon `edit`, tooltip **Click to edit preset** / 클릭하여 사전 설정 편집. Opens the Printer settings window (`switch_to_tab`, PresetComboBoxes.cpp:978): a separate modal dialog, 750 x 600, resizable, title **Printer settings** / 프린터 설정 (ParamsDialog.cpp:17-27, ParamsPanel.cpp:623). Its content is in the settings-page spec.
- **Text**: system preset = model name only ("Bambu Lab X1 Carbon"), user preset = preset name. Unsaved changes add "* " in front (GUI_App.cpp:7545). Combo tooltip = full preset name ("Bambu Lab X1 Carbon 0.4 nozzle").
- **Badge** when the connected printer is the same model [no].

#### Printer list - PresetComboBoxes.cpp:1105-1494

Order of groups; a group without entries is left out:

1. **Project-inside presets** / 프로젝트 내부 사전 설정: one submenu **"Project "** / 프로젝트.
2. **User presets** / 사용자 사전 설정: flat, sorted by name without regard to case.
3. **Bundle presets** / 번들 프리셋: one submenu per bundle, **Unspecified** / 지정 안 됨 when it has no name. [no] in practice: bundles come from the cloud account.
4. **System presets** / 시스템 사전 설정: flat, **one row per printer model**, not per nozzle. Case-sensitive order: Bambu Lab A1, A1 mini, H2D, H2D Pro, H2S, P1P, P1S, P2S, X1, X1 Carbon, X1E, X2D. Only models ticked in the wizard.
5. **Unsupported presets** (Korean empty): submenu "Unsupported ", disabled rows. Only with the developer preference `show_unsupported_presets`; off by default. Same for filaments.
6. Two command rows (normal style, always last), literal dashes included (Linux: `-- ... --`):
   - **`--Select/Remove printers (system presets) --`** / 프린터 선택/제거(시스템 사전 설정): printer wizard, section 11.
   - **`--Create printer --`** / 프린터 생성: dialog **Create Printer/Nozzle** / 프린터/노즐 생성 (`CreatePresetsDialog.cpp:1573`). On success: lists reload, success dialog, its OK opens the printer settings window (`Plater.cpp:2431-2447`). [engine]
   A command row restores the previous selection first.

No icons in this list. The "My Printer" group of connected machines exists in code but its call is commented out (1306).

#### Choosing a printer - Plater.cpp:9591-9805

1. A model row picks the system preset of that model for the **current nozzle size**; if there is none, the first of the model (`PresetBundle.cpp:3731`).
2. Unsaved changes in the printer preset, or in a process or filament preset that does not fit the new printer: dialog 10.1. Cancel keeps the old printer.
3. Printer changes; process and filaments switch to compatible ones; objects keep their place relative to the plate centre and the view recentres.
4. When `auto_calculate_flush` = "all" (default) and the preset really changed: all flush volumes are recalculated.
5. Plate list and plate are restored for that printer (4.3); all plates lose their slice result.

Tags: list, choice, selection [web]; remembered per-printer process, filaments, colours, plate (app config, `PresetBundle.cpp:2905-2925`) [web] in page storage.

### 4.2 Nozzle card, single-nozzle printers [web] - 1955-2028, 2700-2795

- 70 x 60, radius 6. Three equal rows, 2 px gap, centred:
  1. **Nozzle** / 노즐, Body_10
  2. combo, 66 x 26, no border: diameter text, e.g. `0.4`
  3. material, Body_10, 56 wide, centred, "..." when long, tooltip = full text: **Hardened Steel** / 경화강, **Stainless Steel** / 스테인레스 스틸, **Tungsten Carbide** / 텅스텐 카바이드, **Brass** / 황동, or `-` without tooltip. From `nozzle_type[0]` of the printer preset.
- Same hover, focus and click-anywhere behaviour as the printer card.
- Values: all `printer_variant` of the current model, sorted as text: 0.2, 0.4, 0.6, 0.8. A diameter of the preset that is not in the list is added at the end.
- Shown only when the printer has one nozzle (726).
- Choosing a size selects the matching system or user preset of the same model (1358-1410), with dialog 10.1 when there are unsaved changes. Same size: nothing. No match: box **Warning** / 경고, **Configuration incompatible** / 호환되지 않는 구성, OK.
- Badge when it matches the connected printer [no].

### 4.3 Plate card [web] - 2030-2107

- 70 x 60. Left a combo cut to **its arrow only** (18 wide), right the plate picture 40 x 40; 2 px margins.
- Not shown for printers without plate choice (724, 2620); always shown for Bambu.
- Click on card or picture opens the list. Hover border and focus as above.

| Value (`BedType`) | English | Korean | Picture |
|---|---|---|---|
| 1 | Smooth Cool Plate | 부드러운 쿨 플레이트 | bed_cool.png |
| 2 | Engineering Plate | 엔지니어링 플레이트 | bed_engineering.png |
| 3 | Smooth High Temp Plate | 부드러운 고온 플레이트 | bed_high_templ.png |
| 4 | Textured PEI Plate | 텍스처 PEI 플레이트 | bed_pei.png |
| 5 | Textured Cool Plate | 텍스처 쿨 플레이트 | bed_pei_cool.png |
| 6 | Cool Plate (SuperTack) | 쿨 플레이트(슈퍼택) | bed_cool_supertack.png |

(labels PrintConfig.cpp:1043-1061, pictures Plater.cpp:340-347; engine values are "Cool Plate", "Engineering Plate", "High Temp Plate", "Textured PEI Plate", "Textured Cool Plate", "Supertack Plate")

- Left out per model (`not_support_bed_type` in `resources/profiles/BBL/machine/<model>.json`): A1 mini: 1, 2. H2D, H2D Pro, H2S, P2S: 1, 5. All others show six (X2D names "Cool Plate", which matches no label, so it hides nothing). The web engine's `state` does not send this list: read it from the profile file. [web]
- Default for a printer never used before (`Preset.cpp:941-969`): X1 Carbon, X1, X1E = 1; all others = 3; if that one is not in the list, the first entry. Afterwards the last choice **per printer** is restored (app config `curr_bed_type`, `Plater.cpp:2596-2612`).
- Choosing: writes project option `curr_bed_type`, marks the project changed, stores it for this printer; only plates whose own plate type is "Default" lose their slice result (9540-9589). Engine: `set_options {scope:"project"}` touches all plates; fine.

**Large preview on hover over the picture** (2396-2422, `ImageDPIFrame.cpp`): after 400 ms (20 ticks of 20 ms) a borderless panel, 270 wide, 3 px right of the card, top-aligned with it. 1 px border #DBDBDB, white / #2D2D31; plate name Head_14 bold centred, 10 px margin; picture 240 x 240 (`big_` + picture name) with 10 px margin. Not while the list is open. Closes on leaving the picture, on click, or when the pointer is far away. On closing, the plate combo gets the focus.

### 4.4 Two-nozzle printers (H2D, H2D Pro, X2D) - 1141-1356, 700-710

The nozzle card is hidden. Below the row, two groups side by side (4 px gap), each a labelled box: 1 px border, radius 6, title cut into the top border at x = 10.

- Titles: **Left Nozzle** / 왼쪽 노즐, **Right Nozzle** / 오른쪽 노즐. X2D: left **Auxiliary Nozzle** / --, right **Main Nozzle** / -- (`resources/printers/N6.json:99`). Title Body_10. Badge at the right end of the title line when equal to the connected printer [no].
- Row 1: label **AMS** (Body_14), edit button 2 px after it (icon `dot`, becomes `edit` while the pointer is anywhere in the group), then either **Not installed** / 미설치 centred, or up to 4 half-slots of AMS pictures: a 4-slot AMS 52 x 32 (`four_slot_ams_item`), a 1-slot AMS 28 x 32 (`single_slot_ams_item`), `_dark` variants, 1 px gaps. More than fit: 14 px buttons `page_up` / `page_down`. 
- Row 2: **Diameter** / 직경 (80 wide), then a diameter combo with border that fills the rest. "Flow" exists but is hidden (`label_flow->Hide()`, 1237).
- Diameter change [web]: if both sides differ, box titled **Switch diameter** / 지름 바꾸기: "The software does not support using different diameter of nozzles for one print. If the left and right nozzles are inconsistent, we can only proceed with single-head printing. Please confirm which nozzle you would like to use for this project." / "한 출력에 지름이 다른 노즐을 함께 쓸 수 없습니다. 왼쪽과 오른쪽 노즐이 다르면 한쪽 헤드로만 출력할 수 있습니다. 이 프로젝트에 쓸 노즐을 확인하세요." Buttons **"Left nozzle: 0.4mm"** / 왼쪽 노즐 and **"Right nozzle: 0.6mm"** / 오른쪽 노즐 (closing = nothing changes). Then as in 4.2.
- **AMS count popup** (edit button; 1010-1110) [web] for the counts, stored in app config `extruder_ams_count`; the effect on filament grouping needs [engine] (not in `state` or `set_options`). Opens 12 px below the group. Text (Body_14, wraps at 280) **Set the number of AMS installed on the nozzle.** / 노즐에 설치된 AMS 수를 설정하세요. Box #F8F8F8 with two rows: picture `ams_4_tray` 44 px, **AMS(4 slots)** / AMS (4슬롯), number field 60 wide, 0 to (4 - other side); picture `ams_1_tray`, **AMS(1 slot)** / AMS (1슬롯), 0 to (8 - other side). Applies at once. Default 0.

## 5. Printer sync button - Plater.cpp:1412-1530, 3921-4019, SyncAmsInfoDialog.cpp:3286-3370 - all [no]

Reason: reads nozzle and AMS data from a printer on the local network or from the Bambu account through the native network plugin. A browser page cannot open that connection. For parity, show the button in the state "not connected" and answer a click with the message below without its "Device Page" button.

- No printer connected: warning titled **Sync printer information** / 프린터 정보 동기화: **"VerSlicer can't connect to %s. Please check if the printer is powered on and connected to the network."** / "VerSlicer가 %s에 연결할 수 없습니다. 프린터가 켜져 있고 네트워크에 연결되어 있는지 확인하세요." (%s = model without "Bambu Lab"). Buttons OK and **Device Page** / 장치 페이지 (17557-17582).
- Other model connected: "The currently selected machine preset is inconsistent with the connected printer type.\nAre you sure to continue syncing?" / "선택한 프린터 프리셋이 연결된 프린터 종류와 다릅니다.\n그래도 동기화할까요?" Yes / No; Yes selects the connected model.
- Success: dark floating note right of the sidebar (5 px), 370 wide (320 for two nozzles), icon `completed` 25 px, **Successfully synchronized nozzle information.** / 노즐 정보를 동기화했습니다. or **Successfully synchronized nozzle and AMS number information.** / 노즐과 AMS 수 정보를 동기화했습니다. Buttons **Continue to sync filaments** / 필라멘트 동기화 계속 and **Cancel** / 취소. Fades after 2.5 s unless hovered.
- Icon: `printer_sync_ok` when model, nozzle and AMS counts match, else `printer_sync_not`. After a new connection it blinks between both 6 times, every 0.5 s (732-742).

## 6. Filament block - Plater.cpp:2147-2294, 2449-2533

### 6.0 Title bar

Height 30, same gradient. Left to right:

| # | Item | Icon | Text / tooltip | Visible | Action | Tag |
|---|---|---|---|---|---|---|
| 1 | Icon, 8 px left | `filament` | - | always (`pellets` for pellet printers: never for Bambu) | none | [web] |
| 2 | Title, 5 px after | - | **Filament** / 필라멘트 (2580-2586). "Project Filaments" is only the text before the first preset load | always | collapse | [web] |
| - | stretch | | | | | |
| 3 | Flush button | - | **Flushing volumes** / 버리기 볼륨 | 2 or more filaments | dialog 7 | [web] |
| 4 | Remove, 10 px left margin | `delete_filament` | **Remove last filament** / 마지막 필라멘트 제거 | 2 or more filaments | 6.4 | [web] |
| 5 | Add, 10 px | `add_filament` | **Add one filament** / 필라멘트 한개 추가 | always | 6.3 | [web] |
| 6 | AMS sync, 18 px | `ams_fila_sync` | **Synchronize filament list from AMS** / AMS에서 필라멘트 목록 동기화 | always for Bambu presets | section 8 | [no] |
| 7 | Settings, 18 px, 8 px right | `settings` | **Set filaments to use** / 사용할 필라멘트 설정 | always | filament wizard, section 11 | [web] |

Order on screen: Flushing volumes, minus, plus, AMS, gear. Add sits right of remove so that it does not move when remove disappears.

Flush button: padding 8 x 3, radius 8, Body_10, 1 px border. Two looks (3888-3896, Button.cpp:160-240):
- values are the defaults: orange button, bg and border #FF8F4A, text #FEFEFE, hover #FFB07A;
- values changed (`is_flush_config_modified`, WipeTowerDialog.cpp:202-229: any multiplier not exactly 1, or any cell not equal to the calculated default x multiplier): grey button #DFDFDF, text #262E30, border **#FF6F00**. Because the default multiplier is 0.3 (PrintConfig.cpp:6638), **this grey-with-orange-border look is what a new project shows**.

### 6.1 Rows

- Two columns of equal width; filament 1 left, 2 right, 3 left and so on. With a single filament the row takes the full width. Odd count: empty space at the lower right.
- Row 34 high: [12 px, left column only] swatch 20 x 20, 5 px, combo 30 high (stretches; 2 px margin included in the gaps), 5 px, menu button 16, 12 px.
- Scroll area: max height = ceil(N / 2) rows, N = preference `filaments_area_preferred_count`, default 10 = 5 rows = 170 px; min 8, max 99 (2936-2951, AppConfig.cpp:201). Vertical scroll in 5 px steps. Shrinks to its content.
- Maximum 64 filaments (`MAXIMUM_EXTRUDER_NUMBER`, libslic3r.h:65). The web engine stops at 16 [engine].

### 6.2 Swatch (colour button) - PresetComboBoxes.cpp:853-897, wxExtensions.cpp:538-790

- 20 x 20, square corners, slot number centred, 12 px or smaller to fit.
- One colour: filled; number white when luminance < 0.51, else black; 1 px grey (#808080) border when R, G, B are all > 224; fully transparent = `transparent` tile with black number.
- Several colours (FilamentBitmapUtils.cpp): sorted by hue; 2 or 3 vertical stripes, 4 quarters, 5 or more or "gradient" = left-to-right gradient; number white with a 1 px #262E30 outline.
- Tooltip **Click to select filament color** / 필라멘트 색상 선택.
- Click, two cases by the shown name:
  - name starts with "Bambu": official colour picker, 6.2.1;
  - otherwise: system colour dialog titled **Please choose the filament colour** / 필라멘트 색을 고르세요, starting at the current colour, with saved custom colours (wxExtensions.cpp:593). Web: `<input type="color">`. [web]
- Effect: `filament_colour` = first colour, `filament_multi_colour` = all colours separated by spaces, `filament_colour_type` = "0" gradient, "1" otherwise; project marked changed; flush volumes to and from this slot recalculated unless `auto_calculate_flush` = "disabled" (1559-1590, Plater.cpp:10640). Single colour = `set_color` [web]; several colours [engine] (`fill_colors` overwrites them).

#### 6.2.1 Official colour picker - FilamentPickerDialog.cpp

Borderless rounded window 10 px right of the sidebar, 80 px below its top; can be dragged by empty areas; modal. A click outside flashes it 5 times (opacity 120/255, 50 ms steps). Content, 10 px margin:

1. Preview 50 x 50, 12 px, right of it in bold the colour name + "(code)", e.g. "Jade White (10100)", in a thin box; below it the filament type in #808080. Without an official name: the hex value, **Multiple Color** / 여러 색, or **Null Color** / 색 없음.
2. **Official Filament** / 공식 필라멘트 in #808080, then a 1 px line #EEEEEE.
3. Grid, 9 columns, 30 x 30 buttons with 24 x 24 swatch, 2 px gaps, at most 7 rows, then it scrolls. Tooltip = colour name in the app language. Selected: 2 px border #FF8F4A.
4. Full-width button **"+ More Colors"** / + 더 많은 색 (grey, 32 high): system colour dialog.
5. **OK** / 확인 (orange) and **Cancel** / 취소, 100 x 32.

Data: `resources/profiles/BBL/filament/filaments_color_codes.json` (294 colours, 44 filaments; `fila_id`, `fila_color_code`, `fila_color[]`, `fila_color_name{ko,en,...}`, `fila_color_type`: 单色 single, 多拼色 multi, 渐变色 gradient). Match by the preset's `filament_id`. If there is no data, the system dialog opens. [web] page, [engine] for `filament_id` in `presets`.

### 6.3 Add filament [web] - 3272-3335

New slot at the end with the **same preset as the last slot** and the next colour of this fixed list, cycling per app run (5688-5712): #FF8F4A, #F4E2C1, #ED1C24, #FFB07A, #F26722, #FFEB31, #7841CE, #115877, #ED1E79, #2EBDEF, #345B2F, #800080, #FA8173, #800000, #F7B763, #A4C41E. The first slot of a new project is #FFB07A (`PresetBundle.cpp:2790`). Then the flush volumes of the new slot are calculated. The engine uses another palette (`engine.cpp:521`): send `set_color` after `set_filament_count`.

If a sliced `.gcode.3mf` is open, add and remove first show **Warning**: "After completing your operation, %s project will be closed and create a new project." / "작업을 마치면 %s 프로젝트를 닫고 새 프로젝트를 만듭니다." (OK only), then start a new project and stop.

### 6.4 Remove filament - 3278-3308, 16813-16867

Minus removes the **last** slot, no question asked; undo is by project undo only. Effects: slots behind move up; objects, parts, painted areas and tool-change G-code that used it go to filament 1 or, for "Merge with", to the chosen one; `support_filament` and `support_interface_filament` are reset to default or moved up. Last slot [web] with `set_filament_count` (painted areas are not remapped by it); any other slot, and merging [engine].

### 6.5 Filament combo

- Text: preset alias ("Bambu PLA Basic"). A leading "Bambu" is replaced by the picture `BambuStudioBlack` (14 px): shown as [logo] PLA Basic. Unsaved changes: "* " in front, then no logo.
- Tooltip: full preset name; if `filament_notes` is filled, a new line and the notes, cut to 197 characters + "..." (301-326).
- Badge [no]: only after AMS sync.

**List** (1105-1494), groups in this order:

1. [no] **AMS filament** / AMS 필라멘트, or **Left filaments** / 왼쪽 필라멘트 and **Right filaments** / 오른쪽 필라멘트: slots of the connected AMS, icon 24 x 16 (32 when a name is longer than 3) in the slot colour with its name ("A1", "HT-A", "Ext").
2. **Project-inside presets** / 프로젝트 내부 사전 설정: submenu "Project " / 프로젝트.
3. **User presets** / 사용자 사전 설정: by preference `group_filament_presets`: "1" flat (default), "0" one submenu **"Custom "** / 사용자 정의, "2" submenus by filament type, "3" by vendor; **Unspecified** / 지정 안 됨 when empty. Sorted by type or vendor, then name; flat = by name.
4. **Bundle presets** / 번들 프리셋: submenu per bundle [no].
5. **System presets** / 시스템 사전 설정: **one submenu per vendor** ("Bambu", "Generic", then others). "Bambu Lab" is shown as "Bambu".
   Order: first these names: Bambu PLA Basic, PLA Matte, PETG HF, ABS, PLA Silk, PLA-CF, PLA Galaxy, PLA Metal, PLA Marble, PETG-CF, PETG Translucent, ABS-GF. Then vendor: empty, Bambu, Generic, all others. Then type: PLA, PETG, ABS, TPU, others. Then name. The first rule compares full preset names, which end in "@BBL ...", so in practice vendor, type, name decide. Submenus appear in the order of their first preset.
6. **Unsupported presets**: see 4.1.
7. **`--Add/Remove filaments --`** / 필라멘트 추가/제거: filament wizard, section 11.

Rows have a 16 x 16 square in the preset's `default_filament_colour` when it has one (690-714); grey border when all channels > 224. [engine] (not in `presets`; also `description`).

Only presets that are visible (ticked in the wizard) and fit the printer and process. A selected one is always listed.

**Choosing** (`Plater.cpp:9647-9665, 9793`): sets the slot; if the preset has a `default_filament_colour`, **the slot takes that colour** (`update_ams_color`, 229-293); flush volumes of the slot are recalculated when `auto_calculate_flush` = "all"; the filament lists in the process settings (support filament etc.) refresh; all plates lose their slice result. With one filament only, the filament preset is also selected for editing, so unsaved changes bring dialog 10.1; with several, no question.

### 6.6 Row menu (icon `menu_filament`, tooltip "Click to edit preset") - 2480-2493, GUI_Factories.cpp:1636-1679

Native menu, 10 px below the button, no icons for the first two:

| Item | Korean | Enabled | Action |
|---|---|---|---|
| **Edit** | 편집 | always | opens the window **Material settings** / 재료 설정 (750 x 600) with this slot's preset [web] |
| **Delete** | 삭제 | 2 or more filaments | removes **this** slot (6.4), no question [engine] |
| **Merge with** > | 병합 | 2 or more | submenu: every other slot, icon = numbered colour swatch, text = preset alias; moves everything to that slot and removes this one [engine] |

There is no right-click menu on the rows, cards or title bars.

## 7. Flushing volumes dialog [web] with one [engine] gap - WipeTowerDialog.cpp:202-604, `resources/web/flush/WipingDialog.html`

The desktop shows a web page in a dialog. **The HTML, CSS and JS can be taken over as they are** (with `resources/web/include/global.css`); only the `window.wipingDialog.postMessage` bridge must be replaced: messages `init`, `updateMatrix {extruder_id}`, `storeData {raw_matrix, flush_multiplier}`, `quit`, answers `buildTable(json)`, `buildText(json)`, `updateTable(matrix, extruder_id)`.

Title **Flushing volumes for filament change** / 필라멘트 교체를 위한 버리기 볼륨. Resizable, modal. Content width about (n + 1) x 60 + 100, height (n + 1) x 30 + 2 + 235 + 16 to 80; the table area is at most 1000 x 500 and scrolls. Esc closes. Order:

1. Grey box (#EEEEEE / #4C4C55, 12 px): **"VerSlicer would re-calculate your flushing volumes everytime the filaments color changed or filaments changed. You could disable the auto-calculate in VerSlicer > Preferences"** / "필라멘트 색이나 필라멘트가 바뀔 때마다 VerSlicer가 플러시 양을 다시 계산합니다. 자동 계산은 VerSlicer > 환경설정에서 끌 수 있습니다"
2. Button **Re-calculate** / 다시 계산 (orange, 24 high, radius 12): fills the table with calculated values for the shown nozzle. Beside it, for two nozzles only, a list **Left extruder** / 왼쪽 압출기, **Right extruder** / 오른쪽 압출기.
3. Table. Corner "from/to" (not translated); numbered colour squares 16 x 16, radius 4, text black or white by luminance 0.5; head row and first column stay in view. Cells 40 x 25, number fields without arrows; diagonal is 0 and read-only. Shown value = round(raw x multiplier). Rows alternate #FFFFFF / #EEEEEE (dark #2D2D31 / #4C4C55).
   Colour of a value: red when below the minimum or above the maximum, orange when different from the calculated default, normal otherwise. Input is limited to 0..20000 (`g_max_flush_volume`).
4. **Flushing volume (mm³) for each filament pair.** / 각 필라멘트 쌍에 대한 버리기 볼륨(mm³).
5. **Suggestion: Flushing Volume in range [min, 900]** / 제안: [min, 900] 범위의 버리기 볼륨. min is calculated per nozzle; 900 is fixed in the page. Red when a value is out of range.
6. **Multiplier** / 승수: number field 60 wide, step 0.1, limited to 0..3; orange text when not 1. Changing it recalculates all shown cells at once.
7. **The multiplier should be in range [0, 3].** / 승수는 [0, 3] 범위에 있어야 합니다. in #666.
8. **OK** / 확인 (orange) and **Cancel** / 취소, 100 x 32.

OK stores raw values (limited to 20000 / multiplier) in `flush_volumes_matrix` and the factors in `flush_multiplier` (project options), marks the project changed and the slice result old. Default multiplier 0.3; without filament data all pairs are 280.

Calculation: `Sidebar::auto_calc_flushing_volumes_internal` (4207-4300) = engine `auto_flush_volumes` (`engine.cpp:534`): to a support filament 230, from a support filament at least 700. Rules when it runs (preference **Auto flush after changing...** / 변경 후 자동 플러시..., `auto_calculate_flush`): "all" (default) on colour, filament, printer or retraction-when-cut change; "color change" only on colour; "disabled" never, except for a newly added slot. The engine always calculates: needs a switch [engine]. Gap [engine]: a command that returns the default matrix and minimum per nozzle without storing them (for Re-calculate, orange marks and the button look in 6.0).

The canvas warning about a flushing volume of zero has a link that opens the same dialog (`GLCanvas3D.cpp:10086-10095`).

## 8. AMS filament sync - Plater.cpp:3566-3806, SyncAmsInfoDialog.cpp - all [no]

Reason: needs the live AMS list of a connected printer (network plugin). Flow, for completeness: warnings as in 5, plus "There are no filaments on the printer. Please load the filaments on the printer first." and "The filaments on the printer are all unknown types. ..."; dialog **Synchronize AMS Filament Information** / AMS 필라멘트 정보 동기화 with the tabs **Mapping** / 매핑 and **Overwriting** / 덮어쓰기, two checkboxes, buttons **Synchronize now** / 지금 동기화 and **Cancel** / 취소 (or **Later** / 나중에); then the filament rows get a badge and the floating note **Successfully synchronized color and type of filament from printer.** / 프린터에서 필라멘트 색과 종류를 동기화했습니다. With no printer selected the desktop button does nothing at all (3568-3570), which is also the exact state in a browser; showing the message of section 5 instead would be kinder.

## 9. Process title bar and preset row

### 9.1 Title bar - ParamsPanel.cpp:251-308, 406-445

Height 30, same gradient, does not collapse. Left to right:

| # | Item | Size, gaps | Behaviour | Tag |
|---|---|---|---|---|
| 1 | Icon `process` | 8 px left | none | [web] |
| 2 | **Process** / 프로세스 | 5 px | none | [web] |
| 3 | Switch **Global** / 전역, **Objects** / 객체 | 18 px left, max width 120 | 9.2 | [web] |
| 4 | Orange arrow `tips_arrow` | 5 px | hidden; blinks beside the switch (300 ms, 11 steps) when the app switches to Objects by itself | [web] |
| - | stretch (at least 10 px) | | | |
| 5 | Icon `advanced`, tooltip **Cycle settings visibility** / 설정 표시 범위 순환 | 5 px right | next step: Simple, Advanced, Expert, Simple | [web] |
| 6 | Three-step slider | 48 x 20, 18 px right | 9.3 | [web] |
| 7 | Icon `table`, tooltip **View all object's settings** / 모든 객체 설정 보기 | 18 px right | opens the object table (object-list spec) | [web] |
| 8 | Icon `compare`, tooltip **Compare presets** / 사전 설정 비교 | 8 px right | 10.3 | [engine] |

There is no search or save button in this bar: the search button is commented out (289-291); both are in the preset row 9.4.

### 9.2 Global / Objects switch - Widgets/SwitchButton.cpp

Pill, Body_12. Both halves as wide as the longer label + 12; height = text + 8. Track #D9D9D9; thumb #FF8F4A with text #FFFFFE; other label #6B6B6B. The whole control toggles on click. If any object or part has own settings and Global is active, the word "Objects" is drawn in **#F1754E** (709-739).

- **Global** (default): process settings of the project; object list and its search box hidden.
- **Objects**: object search box and object list appear above; the settings below are those of the selection, first match of part, height range, object, plate; the settings area is **hidden when nothing with own settings is selected** (580-606).
- The app switches to Objects by itself, e.g. after "edit settings" of an object, and to Global when a global option is searched.

### 9.3 Settings-level slider - Widgets/SwitchButton.cpp:220-400

48 x 20 pill, three stops. Track #666970, border #75787F (hover #7A7D84, focus #FF8F4A), pressed #5A5D64. Filled from the left to the thumb in #FF8F4A. White round thumb, border #DDDFE3. Dots at the two free stops: #B7EBE3 left of the thumb, #B5B7BD right of it. These colours are the same in dark mode. Click picks the third that was clicked. Cursor: hand.

Tooltips: **Simple settings** / 간단 설정, **Advanced settings** / 고급 설정, **Expert settings** / 전문가 설정. Default **Advanced** (MainFrame.cpp:329). Saved as app config `user_mode` = simple, advanced, expert. Applies everywhere at once: pages, search, filament and printer windows (which carry the same pair of controls in their preset row, Tab.cpp:416-433). Developer mode: slider disabled, icon does nothing.

### 9.4 Preset row - Tab.cpp:226-443 (same in the filament and printer windows)

White, 30 high, 9 px above and below, 12 px at the sides. **[undo] 5 [combo, stretches] 10 [save] 10 [delete] 18 [search]**. Below it: the page tabs, 6 px, the page.

| Item | Icon | Tooltip | Behaviour | Tag |
|---|---|---|---|---|
| Undo | `dot` when saved, `undo` (#FF6F00) when changed | **Click to reset all settings to the last saved preset.** / 모든 설정을 마지막으로 저장한 사전 설정으로 되돌립니다. (none when saved) | drops all unsaved changes at once, no question (1131-1215) | [web] `reset_options` |
| Combo | - | full label | 9.5 | [web] |
| Save | `save` | **Save current Process** / 현재 프로세스 저장 (title: Process, Filament / 필라멘트, Machine / 장치) | 10.2 | [web] |
| Delete | `cross` | **Delete this preset** / 이 사전 설정 삭제 | only for user presets; 10.4 | [web] |
| Search | `search` | **Search in preset** / 사전 설정에서 찾기 | 9.6 | [web] |

A click on empty space of the row returns to the last page.

### 9.5 Process combo - PresetComboBoxes.cpp:1599-1861

At least 200 x 30, square border. Text = full preset name, "* " in front when changed. Groups, all flat, sorted by name: **Project-inside presets**, **User presets**, **Bundle presets** (submenus), **System presets**. No icons, no command rows. Only visible presets that fit the printer; the selected one always. Rows of the current preset get the "* " live while editing. Choosing: dialog 10.1 when there are unsaved changes, also for a filament that would no longer fit. In the filament window the list has the preset's colour squares.

### 9.6 Search in preset [web] - Tab.cpp:362-383, Search.cpp:200-300, 395-410, 575-760

The button replaces undo, combo, save, delete and search by one field: 1 px border #FF8F4A, radius 5, icon `search`, hint **"Search in preset..."** / 사전 설정에서 찾기..., focus set. A list opens directly below: 380 x 400, border 1 px #EEEEEE, white, 10 px padding, scroll bar 6 px #C4C4C4. Rows 30 high, text 14 px from x = 20, `page : group : setting` with matched letters bold, hover #FFE0CC / #3D2A1F.

- Empty text: all settings of this tab type at the current level, sorted by label. Otherwise fuzzy match on the translated label (score above 90), best first.
- Click: list closes, the page with that setting opens and the setting is highlighted. Click outside or focus loss closes and restores the row. No keyboard selection.

### 9.7 Object search box (Objects mode) [web] - Plater.cpp:2310-2358, Search.cpp:815-1050

Above the object list, full width, square, 1 px #CECECE (orange while open), icon `search`, hint **"Search plate, object and part."** / 플레이트, 객체 및 부품을 검색합니다., Body_13. Focus opens a list below: 410 x 450, same rows; a click selects the item in the object list. Cmd+F (macOS) or Ctrl+F focuses it on Prepare and Preview, only while it is visible (MainFrame.cpp:734). In Global mode that shortcut does nothing. The object list itself is in the object-list spec.

## 10. Dialogs opened from here

### 10.1 Unsaved changes - UnsavedChangesDialog.cpp:795-1075, 1418-1481; Tab.cpp:6214

Title **Transfer or discard changes** / 변경 사항 폐기 또는 유지. White, about 530 wide.

1. Text (13 px): **You have changed some settings of preset "%1%".** / 사전 설정 "%1%"의 일부 설정을 변경했습니다. and on the next line
   - with Transfer: **You can save or discard the preset values you have modified, or choose to transfer the values you have modified to the new preset.** / 수정한 사전 설정 값을 저장하거나 삭제하거나, 수정한 값을 새 사전 설정으로 전송하도록 선택할 수 있습니다.
   - without: **You can save or discard the preset values you have modified.** / 수정한 사전 설정 값을 저장하거나 삭제할 수 있습니다.
2. Table 490 x 374: **Settings** / 설정 (190), **Old Value** / 이전 값 (150), **New Value** / 새로운 값 (150); rows 24 high, grouped by page (#EEEEEE) and group. Surface #F8F8F8.
3. **Help** link, right: **Transfer** / 이전 (orange), **Discard** / 폐기, **Save** / 저장, 100 x 32, 10 px apart. Closing = cancel, the old preset stays.

Transfer is missing when the printer changes, and when the new filament has another `filament_type` (Tab.cpp:5945-5968). Save asks for a name with 10.2 when the preset cannot be overwritten. All [web]: `base_config`, `config`, `save_preset`, then `select_*` and `set_options`.

### 10.2 Save preset - SavePresetDialog.cpp

Title **Save preset** / 사전 설정 저장. Label **Save Process as** / 프로세스을(를) 다음으로 저장; field 360 x 24; message line in #FF6F00; two radio buttons **User Preset** / 사용자 사전 설정 (default), **Preset Inside Project** / 프로젝트 내부 사전 설정 (disabled when the name exists); in developer mode a checkbox **Detach from parent** / 부모에서 분리; **OK**, **Cancel**.

Suggested name: system preset "<name> - Copy" (복사), user preset its own name. Checked while typing, first match wins; all but the "exists" case disable OK:

| Case | English | Korean |
|---|---|---|
| any of `<>[]:/\|?*"` | Name is invalid; / illegal characters: <>[]:/\|?*" | 이름이 잘못되었습니다; / 잘못된 문자: |
| contains "* " | Name is invalid; / illegal suffix: | 이름이 잘못되었습니다; / 잘못된 접미사: |
| Default Setting, Default Filament, Default Printer | Name is unavailable. | 이름을 사용할 수 없습니다. |
| system preset | Overwriting a system profile is not allowed. | 시스템 사전 설정은 덮어쓸 수 없습니다 |
| exists (OK allowed) | Preset "%1%" already exists. / Please note that saving will overwrite this preset. | %1% 사전 설정이 이미 있습니다. (second line: the Korean is marked fuzzy, so English is shown) |
| exists, other printer (OK allowed) | Preset "%1%" already exists and is incompatible with the current printer. | %1% 사전 설정이 이미 있으며 현재 프린터와 호환되지 않습니다. |
| empty | The name is not allowed to be empty. | 이름은 비워 둘 수 없습니다. |
| starts with a space | The name is not allowed to start with space character. | 이름은 공백으로 시작할 수 없습니다. |
| ends with a space | The name is not allowed to end with space character. | 이름은 공백으로 끝날 수 없습니다. |
| is an alias | The name cannot be the same as a preset alias name. | 이름은 사전 설정의 별칭 이름과 같을 수 없습니다. |

A new filament preset made from a system one is bound to the current printer (Tab.cpp:6654). User preset [web]; "Preset Inside Project" and "Detach" [engine].

### 10.3 Compare presets - UnsavedChangesDialog.cpp:1891-2320

Not modal, resizable, at least 800 x 300. Title **Compare presets**. Bold line **Select presets to compare** / 비교할 사전 설정 선택. Rows printer, filament, process: left combo (350), button `equal` / `not_equal` / `question` (click copies the left choice to the right), right combo (350). Both sides start with the current presets. Combos here: groups **System presets** first, then **User presets**, **Incompatible presets** / 호환되지 않는 사전 설정; full names.

Checkbox **Show all presets (including incompatible)** / 모든 사전 설정 표시(호환되지 않는 설정 포함). Table (only when there are differences): name, **Left Preset Value** / 왼쪽 프리셋 값, **Right Preset Value** / 오른쪽 프리셋 값, grouped preset > page > group. Checkbox **Transfer values from left to right** / 왼쪽에서 오른쪽으로 값 전송: adds a tick column and buttons **Transfer** / 이전, **Cancel** / 취소. When the current preset has changes and is not the right one: **You can only transfer to current active profile because it has been modified.** / 현재 활성 프로필이 수정되었으므로 현재 활성 프로필로만 전송할 수 있습니다.

[engine]: needs the values of any preset by name; `config` and `base_config` give only the selected one.

### 10.4 Delete preset [web] - Tab.cpp:6746-6875

Title **Delete Preset** / 사전 설정 삭제. **Are you sure to Delete the selected preset?** / 선택한 사전 설정을 삭제로 설정하시겠습니까? For a filament without parent: **"Are you sure to delete the selected preset?\nIf the preset corresponds to a filament currently in use on your printer, please reset the filament information for that slot."** / "선택한 사전 설정을 삭제하시겠습니까?\n..." Yes / No, No is the default. Afterwards the parent preset is selected, or the next visible one when there is no parent. A preset that others inherit from: error **Presets inherited by other presets cannot be deleted!** / 다른 프리셋에 상속된 프리셋은 삭제할 수 없습니다! + list, OK.

## 11. Wizard entries - GUI_App.cpp:8798-8848, WebGuideDialog.cpp:240-265

| Entry | Page |
|---|---|
| Gear in the printer title; "Select/Remove printers" | `resources/web/guide/24`: **Printer Selection** / 프린터 선택: search, three view sizes, cards with cover and one checkbox per nozzle; **Create**, **Confirm** / 수락, **Cancel** / 취소. At least one: "At least one printer must be selected." / "하나 이상의 프린터를 선택해야 합니다." |
| Gear in the filament title; "Add/Remove filaments" | `resources/web/guide/23`: tabs **System Filaments**, **Custom Filaments**; four columns printer, type, vendor, filament with checkboxes and search; **Confirm**, **Cancel**. At least one: "At least one filament must be selected." / "하나 이상의 필라멘트를 선택해야 합니다.", "Do you want to use default filament ?" / "기본 필라멘트를 사용하시겠습니까?" |

820 x 660, modal, no title text, Esc cancels. Only the vendor BBL and the Orca filament library are offered (WebGuideDialog.cpp:1333, 1354). Confirm changes what the combos list and reloads the presets. Both are HTML pages with a message bridge, so their markup can be reused. Which presets are visible: [web] if the page filters the lists itself; the engine shows all (`engine.cpp:448`). Details belong to the pages/wizard spec (part 07).

## 12. Shortcuts and remembered values

| Keys | Action |
|---|---|
| Shift+Tab (canvas focused), all systems | collapse / expand the sidebar |
| Cmd+F / Ctrl+F on Prepare or Preview | focus the object search box, Objects mode only |
| Enter, Space, arrows, Tab in a combo | see 2.1 |
| Esc | closes dialogs 7 and 11 |

| Preference (app config) | Default |
|---|---|
| `user_mode` | advanced |
| `filaments_area_preferred_count` ("Optimize filaments area height for...", 8-99) | 10 |
| `group_filament_presets` ("Group user filament presets": All 0, None 1, By type 2, By vendor 3) | 1 |
| `auto_calculate_flush` ("Auto flush after changing...": All, Color, None) | all |
| `show_unsupported_presets` | off |
| `sync_ams_filament_mode`, `enable_append_color_by_sync_ams`, `enable_merge_color_by_sync_ams` | 0, on, off |
| `window_layout`; per printer: process, filaments, colours, plate, flush matrix and multiplier | - |

## 13. Engine work this area needs

1. Remove slot *i*, and merge slot *i* into *j* (objects, parts, painted areas, tool changes, support filament options, flush matrix): `MenuFactory` Delete and Merge with.
2. Flush defaults without storing: `{nozzle}` => calculated matrix, minimum volume. Plus a switch for automatic calculation (all, color change, disabled).
3. Values of any preset by scope and name (Compare presets).
4. `presets` list: add `filament_id`, `default_filament_colour`, `description`, `is_project_embedded`, `inherits`, `printer_variant`.
5. `set_color` with several colours and gradient flag.
6. `save_preset` into the project, and detached from its parent.
7. Create printer / nozzle preset.
8. Filament limit 16 => 64.
9. AMS counts per nozzle for two-nozzle printers.

## 14. Desktop defects and dead code

1. Selected row in every popup list is #3A3F43 with #363636 text in light mode: nearly unreadable (`DropDown.cpp:44-47`). The rest of the design uses #FFE0CC / #3D2A1F for selected items. Copying it exactly copies the fault; ask the owner.
2. Level slider: pressed fill `wxColour(0xD96E28)` is read as BGR and flashes blue #286ED9 (`SwitchButton.cpp:303`). Disabled colours are old teal tones.
3. The plate list is rebuilt only when the **number** of plates changes (`Plater.cpp:2888-2893`): from A1 mini to H2D (both 4) the wrong list stays. Rebuild it on every printer change instead.
4. The new-project flush button always shows the "changed" look (default multiplier 0.3, see 6.0).
5. The first filament sort rule (6.5) compares names without "@BBL ..." to full names and so never matches.
6. After "Search in preset" closes, the delete button is shown even for system presets (`Tab.cpp:340`) until the next update.
7. Not reachable in this fork; do not build: single-nozzle group with "Flow", "Sync info" text button, "My Printer" group, physical printers, `show_add_menu`, `show_edit_menu`, "Pellets" title, SLA combos, slice/export buttons in the sidebar, incompatible-preset flags.
