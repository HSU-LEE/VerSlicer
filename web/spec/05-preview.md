# 05 Preview tab

Sources (all under `src/`): GCV = `slic3r/GUI/GCodeViewer.cpp`, IMS = `slic3r/GUI/IMSlider.cpp`, CNV = `slic3r/GUI/GLCanvas3D.cpp`, PRE = `slic3r/GUI/GUI_Preview.cpp`, PLT = `slic3r/GUI/Plater.cpp`, IGW = `slic3r/GUI/ImGuiWrapper.cpp`, VGI = `libvgcode/src/ViewerImpl.cpp`, ENG = `web/engine/src/engine.cpp`.

Marks: **[web]** possible with today's engine. **[engine]** needs new data or a new command (section 14). **[no]** impossible in a browser.
Korean is from `localization/i18n/ko/OrcaSlicer_ko.po`, quoted as it is, odd wording included.

All sizes are CSS px at 100 % (the desktop multiplies by the Retina factor). **Everything here is drawn inside the 3D canvas, not as window widgets.** The two sliders have an extra scale of **0.6** (`GCODE_VIEWER_SLIDER_SCALE`, GCodeViewer.hpp:33; applied CNV:7921). Slider sizes below are already multiplied by 0.6. W, H = canvas width and height.

## 0. Common look

- Font 15 px (`em_unit 10 × 1.5`, CNV:7056-7068). `HarmonyOS_Sans_SC_Regular/Bold.ttf`; in Korean `NanumGothic-Regular/Bold.ttf` (IGW:2796-2811). Line height 15 px. Files in `resources/fonts`.
- Default ImGui spacing where nothing else is said: item spacing 8×4, frame padding 4×3, table cell padding 4×2.
- Legend, G-code window and position window are **dark in both themes**: background `#1A1A1A` at 80 %, radius 8, no border, white text. Only the sliders, their menus and dialogs, the plate list and the canvas background change with the theme.
- Brand orange `#FF8F4A`. A few places in this fork still use the old teal `#009687`; they are marked "teal". An identical copy must keep them.
- Canvas background: light `#E7E7E7`, dark `#54545A`. It never turns red: the program has a red `#C0310A` for paths that leave the plate (CNV:98-101, 7592-7618), but nothing calls `enable_dynamic_background()`.

### Layout (CNV:7856, GCV:1506-1574)

| Item | Place |
|---|---|
| Plate list | top left, x 5, y 0 (y = collapse-button height + 5 when the sidebar is docked left) |
| Legend | right edge at W − 98.4, top 4, max height 0.75 H |
| G-code window | right edge at W − 98.4, top = legend height + 8, height = H − 78 − (legend height + 2) |
| Layer slider | right edge of the canvas, 98.4 wide, 0.8 H high, vertically centred |
| One-layer button | bottom right corner |
| Moves slider | bottom centre, 38.4 high, width = W − 2·max(67.8, 0.2 W) |
| Position window | bottom centre, its bottom edge at H − 38 (just above the moves slider) |
| 3D navigator, canvas menu | bottom left, as in Prepare |
| Notifications | bottom right; margins right 98.4 and bottom 38.4 when G-code is loaded, else 10 and 10 (CNV:2177-2189) |

Preview has **no main toolbar, no gizmos, no assembly button, no object picking, no context menu on the model** (PRE:270-288). The sidebar and its collapse button stay as in Prepare. Undo/redo is disabled here.

## 1. Entering and leaving the tab [web]

- Tab label "Preview" / "미리 보기", icon `tab_preview_active` (MainFrame.cpp:1029). `Tab` switches Prepare/Preview.
- **Opening Preview slices the current plate** if it has printable objects, everything fits and nothing is running (PLT:9234-9305). If another plate is being sliced, that plate becomes the current one. The tab is never greyed out for "not sliced". (The web page now disables it until there is a result: change that.)
- Slicing is refused with an error for non-Bambu printers: "%s supports Bambu Lab printers only. Please select a Bambu Lab printer profile." (PLT:16315-16318).
- Before a result exists: bed, the current plate and the model as translucent shells (alpha 0.5, native colours). No legend, no position window. Both sliders and the one-layer button are still drawn (GCV:1511-1514); with nothing ever loaded, both thumbs sit at the bottom with the label "0".
- After slicing the shells stay **around** the toolpaths at alpha 0.2 (PRE:746-747, GLCanvas3D.hpp:1012); modifiers and the prime tower have no shell (GCV:2185-2216).
- Only the current plate is drawn, without plate icons (CNV:2052).
- The camera is shared with Prepare. Orbit centre = centre of the current plate (CNV:4585-4589).
- Preference "Auto slice after changes" / "변경 후 자동 슬라이스" (default off, delay field default 1 s): in Preview, a changed setting re-slices after the delay (Preferences.cpp:1550, PLT:7845-7906).

## 2. Legend window (GCV:3036-4492)

### 2.1 Top bar [web]

Window padding is 0; content uses 4 px spacers. From the left at x = 8:

1. **Fold button** 20×20 (icon 16, padding 2, radius 3). Transparent, hover and press `#54545A`. Icon `im_fold.svg` when open, `im_unfold.svg` when folded. Toggles the fold.
2. **G-code window button**, same style, icon `im_code.svg`. Toggles the G-code window; no pressed state.
3. **View type combo**. Closed width 198, height 21, radius 3, border 1 px invisible until hover, then teal. Background black 30 %. The **arrow is on the left** in a 21 px box, then the text. Popup: black 80 %, no scrolling, all items visible. Chosen item: teal background; hovered item: teal 1 px border, no fill.

There are no tooltips on any of these. Below: bold line **"Slicing results"** / "슬라이스 결과". When folded, only the bar and this line stay, and the window keeps its width. Choosing a view type unfolds the legend (GCV:3366). Fold state is not saved.

### 2.2 View types, in combo order (GCV:1051-1067, 67-105)

| # | English | Korean | Mark | Title line in the legend (bold, separator below) | Korean title | Decimals |
|---|---|---|---|---|---|---|
| 1 | Summary | 요약 | [web] | none | | |
| 2 | Line Type | 선 유형 | [web] | column headers, 2.4 | | |
| 3 | Filament | 필라멘트 | [web], columns [engine] | column headers, 2.5 | | |
| 4 | Speed | 속도 | [engine] | Speed (mm/s) | 속도 (mm/s) | 0 |
| 5 | Actual Speed | 실제 속도 | [web] | Actual Speed (mm/s) | 실제 속도 (mm/s) | 0 |
| 6 | Acceleration | 가속도 | [engine] | Acceleration (mm/s²) | 가속도 (mm/s²) | 0 |
| 7 | Jerk | 저크 | [engine] | Jerk (mm/s) | 저크 (mm/s) | 1 |
| 8 | Layer Height | 레이어 높이 | [web] | Layer Height (mm) | 레이어 높이(mm) | 2 |
| 9 | Line Width | 선 너비 | [web] | Line Width (mm) | 선 너비(mm) | 2 |
| 10 | Flow | 압출량 | [engine] | Volumetric flow rate (mm³/s) | 압출 압출량 (mm³/s) | 2 |
| 11 | Actual Flow | 실제 흐름 | [web] | Actual volumetric flow rate (mm³/s) | 실제 체적 유량 (mm³/s) | 2 |
| 12 | Layer Time | 레이어 시간 | [web] | Layer Time | 레이어 시간 | 1 |
| 13 | Layer Time (log) | 레이어 시간 (log) | [web] | Layer Time (log) | 레이어 시간 (log) | 1 |
| 14 | Fan Speed | 팬 속도 | [web] | Fan Speed (%) | 팬 속도 (%) | 0 |
| 15 | Temperature | 온도 | [web] | Temperature (°C) | 온도 (℃) | 0 |
| 16 | Pressure Advance | 압력 어드밴스 | [engine] | Pressure Advance | 압력 어드밴스 | 3 |

"Tool" / "툴" exists in the code but is **hidden**: it is added after the combo texts are built (GCV:1076-1077). The list does not depend on the user mode.

Default (GCV:1017-1023, 1302-1314, 1413-1423): **Line Type**. On every new result where more than one filament extrudes: switched to **Filament**. If the view was Filament and the new result uses one filament: back to Line Type. Otherwise the user's choice is kept. Not saved between runs.

On choosing a type: hidden line types become visible again **only when Line Type is chosen** (`reset_visible`); options (travel, …) keep their state; the moves slider is recomputed.

### 2.3 Rows [web]

Row = 9 px coloured square (10.5 px cell, at x + 12, y + 3), then text; vertical spacing 6. Rows with an action are clickable over the **whole width**, hover shows a 1 px teal border without fill. The eye icon is at the right end: `im_visible.svg` (orange) or `im_hidden.svg` (grey). The text of a hidden row stays white.

**Range rows** (GCV:3183-3203): highest value at the top. One distinct value: one row, colour 1. Two: two rows (colour 11, colour 1). More: always 11 rows, evenly spaced (log-spaced for Layer Time (log)). Discrete squares, not a gradient. No units on rows.

Palette, low to high (ColorRange.hpp): `#0B2C7A #135985 #1C8891 #04D60F #AAF200 #FCF903 #F5CE0A #E38820 #D16830 #C2523C #942616`. Path colour = linear RGB mix between neighbours at `t = (v − min) / ((max − min) / 10)`; log view: `t = ln(v/min) / (ln(max/min) / 10)` (ColorRange.cpp:18-85).

What counts for min/max (VGI:1817-1878):
- Height, width, flow, actual flow, fan, temperature: extrusions only, rounded to 2 decimals (2 significant digits below 0.095; VGI:42-62). Width and both flows leave out role Custom unless Custom is visible.
- Speed, actual speed, acceleration, jerk: extrusions, plus travels if Travel is on, plus wipes if Wipe is on. Not rounded.
- Pressure advance: extrusions with value ≥ 0. Layer times: every layer.
- Hidden line types still count. Recomputed when a visibility changes.

**Views 4-7 only** have a second block: headers "Options" / "옵션" (the "Display" header is a blank 16 px slot), then one row without a square: **"Travel"** / "이동" with an eye. Toggles travels, off by default.

### 2.4 Line Type view (GCV:3515-3555, 3680-3719) [web]

Headers (bold): **Line Type** 선 유형, **Time** 시간, **%**, **Usage** 사용량 (over two columns), blank eye slot. Columns: name, time, percent, length, weight, eye. Column distance 12.

- Time: `short_time`, empty if 0. Percent of the total time: `0`, `<0.1` (when ≤ 0.1 %), else `%.1f`; no % sign in rows. Length `%.2fm`, weight `%.2fg`, no space (inches: `%.2fin`, `%.2foz`).
- Only line types that occur, in this order. All visible at first. Click toggles.

| Order | id in the engine | English | Korean | Colour |
|---|---|---|---|---|
| 1 | 0 | Undefined | 정의되지 않음 | `#E6B3B3` |
| 2 | 1 | Inner wall | 내벽 | `#FFE64D` |
| 3 | 2 | Outer wall | 외벽 | `#FF7D38` |
| 4 | 3 | Overhang wall | 오버행 벽 | `#1F1FFF` |
| 5 | 4 | Sparse infill | 드문 채우기 | `#B03029` |
| 6 | 5 | Internal solid infill | 꽉찬 내부 채우기 | `#9654CC` |
| 7 | 6 | Top surface | 상단 표면 | `#F04040` |
| 8 | 8 | Ironing | 다림질 | `#FF8C69` |
| 9 | 9 | Bridge | 브릿지 | `#4D80BA` |
| 10 | 11 | Gap infill | 간격 채우기 | `#FFFFFF` |
| 11 | 12 | Skirt | 스커트 | `#00876E` |
| 12 | 14 | Support | 서포트 | `#00FF00` |
| 13 | 15 | Support interface | 서포트 접점 | `#008000` |
| 14 | 17 | Prime tower | 프라임 타워 | `#B3E3AB` |
| 15 | 18 | Custom | 사용자 정의 | `#5ED194` |
| 16 | 7 | Bottom surface | 하단 표면 | `#665CC7` |
| 17 | 10 | Internal Bridge | 내부 브릿지 | `#4D80BA` |
| 18 | 13 | Brim | 브림 | `#003B6E` |
| 19 | 16 | Support transition | 서포트 전환 | `#004000` |
| 20 | 19 | Multiple | 다수 | `#808080` |

(Colours VGI:285-308, names ExtrusionEntity.cpp:583-606, ids ExtrusionEntity.hpp:20-43. `ROLE_COLOR` in `web/src/toolpaths.js` differs in every entry.)

Then the **options** that occur in the G-code, in this order:

| English | Korean | Colour | Default | Extra |
|---|---|---|---|---|
| Travel | 이동 | `#38489B` | off | time and % |
| Wipe | 노즐 청소 | `#FFFF00` | off | |
| Retract | 후퇴 | `#CD22D6` | off | |
| Unretract | 후퇴 취소 | `#49ADCF` | off | |
| Seams | 재봉선 | `#E6E6E6` | **on** | |
| Filament Changes | 필라멘트 변경 | `#C1BE63` | off | |

Colour change, pause and custom G-code moves have no row and are never drawn (Settings.hpp:33-47, GCV:3651-3673). Visibility lasts for the session.

### 2.5 Filament view (GCV:3612-3647, 3833-3966, 4474-4483)

Headers: **Filament**, **Model** 모델, then only if some filament has it: **Support** 서포트, **Flushed** 버리기, **Tower** 타워; and **Total** 합계 if any of those three is shown. [engine] for the split; today the engine gives only totals.

- One row per filament that extrudes: square in the filament colour, number (1-based), values `%.2f m` + line break + `%.2f g`. With only the Model column, one line: `%.2f m    %.2f g`. No eye; clicking does nothing.
- More than one filament: 1 px line, then a "Total" row without a square.
- Then text lines: "Filament change times: N" 필라멘트 변경 시간 [web], "Tool changes: N" 툴 교체 [engine], "Cost: %.2f" 비용 [web].
- After the time block (2.7): headers "Options", then eye rows for **all** options from 2.4 without values.

Path colours: the filament colour; each RGB channel is raised to at least 48 (`LibVGCodeWrapper.cpp:58-65`). **A layer with a pause or custom G-code is painted all grey `#404040`** in the Filament and Summary views (VGI:1541-1546). Travels use the filament colour too in these two views.

### 2.6 Summary view (GCV:3811-3832) [web]

"Total: %.2f m / %.2f g" 합계, "Cost: %.2f" 비용, "Total time: …" 시간 합계. Then the time block below. Paths are coloured as in Filament.

### 2.7 Blocks below the rows, every view

1. **Custom G-code table** (GCV:4277-4346), only if the plate has any: headers "Custom G-code" 사용자 정의 Gcode, "Layer" 레이어, "Time" 시간; one line per entry: "Pause" 일시 정지, "Template" 탬플릿, "Tool Change" 툴체인지 or "Custom" 사용자 정의; layer number (1-based); summed time of all layers before it. [engine] to know the entries.
2. **Time block** (GCV:4349-4472). Bold title with separator: Line Type view "Total Estimation" 추정치 합계; other views "Time Estimation" 추정 시간. " [Normal mode]" [일반 모드] is added when the stealth time exists and differs. Lines "label:" + value in one column:
   - Line Type view only: "Total Filament" 총 필라멘트 `%.2f m   %.2f g`; "Model Filament" 모델 필라멘트 (total minus support, flush and tower) [engine]; "Cost" 비용 `%.2f`, no currency.
   - "Prepare time" 준비 시간, only if not 0. "Model printing time" 모델 출력 시간 = total − prepare. "Total time" 시간 합계.
   - Button "Show stealth mode" 스텔스 모드 표시 / "Show normal mode" 일반 모드 표시, only if both times exist and differ (printer setting `silent_mode`). Button `#C16737`, hover `#EEEEEE`. Changes all times, the layer time colours and the log. [engine]
3. **Settings** block "Settings / Printer / Print settings / Filament": only when a bare .gcode file is open, in the Line Type view (GCV:4219-4276). [engine], needs reading G-code files.
4. **Filament Grouping** (2.8).

Not shown, though the code is there: the event table with remaining time and duration (commented out, GCV:4112-4143), and travel/wipe/options titles.

Time text `short_time` (Utils.hpp:492-535): `1d2h3m`, `2h3m` (rounded to minutes from 1 h), `3m4s`, `4s`, `<1s`, `0s`.
Units: preference `use_inches` (default metric) switches to in / oz everywhere in the legend.

### 2.8 Filament Grouping, printers with two nozzles only (GCV:2745-3034) [engine]

Shown in Summary and Filament, when the Bambu printer has more than one nozzle (GCV:1317-1319, 4485).

- Bold "Filament Grouping" 필라멘트 그룹핑, right-aligned link "Why this grouping" 이 그룹핑의 이유 (opens the wiki), separator.
- Two boxes side by side, 49 % each, white 5 % background: "Left nozzle" 왼쪽 노즐, "Right nozzle" 오른쪽 노즐. In each, filaments 4 per row, gap 18: `outlined_rect.svg` tinted with the colour, number in it (white if grey value < 80, else black), type below. Support PLA/PA/ABS as "Sup.PLA" and so on.
- "Please place filaments on the printer based on grouping result." 그룹핑 결과에 따라 프린터에 필라멘트를 배치하세요. Dashed line (5 on, 3 off).
- If not optimal, in orange `#FF8000`: "Tips:", "Current grouping of slice result is not optimal.", and one of "Increase %1%g filament and %2% changes compared to optimal grouping." / "Increase %1%g filament and save %2% changes …" / "Save %1%g filament and increase %2% changes …".
- Else, if it saves something, in white: "Save %1%g filament and %2% changes compared to a printer with one nozzle." or the two mixed forms.
- Links (orange, underlined): "Set to Optimal" 최적으로 설정 (only if not optimal; asks "Automatically re-slice according to the optimal filament grouping, and the grouping results will be displayed after slicing." OK / Cancel, then slices), "Regroup filament" 필라멘트 재그룹핑 (filament map dialog), right: "Wiki Guide" 위키 가이드.

## 3. How paths are drawn [web]

- Extrusion: 3D bead, line width × height, centred half a height below the move's Z. Travels and wipes: 0.1 mm beads (Types.hpp:20-32), not lines.
- Options: double cones (diamonds) at the move's end, size = line width and height × 0.75 on macOS, × 1.5 elsewhere (Shaders.hpp, `scaling_factor`).
- Light: ambient 0.2 + emission 0.15 + top diffuse 0.48 from (−0.457, 0.457, 0.762) + front diffuse 0.12 from (0.699, 0.140, 0.699) + small top specular (0.075, exponent 20), in view space (Shaders.hpp:15-42).
- Travel colour `#38489B`, except in views 4-7, where travels and wipes follow the range, and in Filament/Summary (2.5).
- **Top layer only** (`seq_top_layer_only`, default on, no control in Preferences; AppConfig.cpp:198): the moves slider covers only the moves of the **top shown layer**. While it is not at its end, all lower layers turn `#404040` (VGI:1227-1239). At its end they get their colours back.
- Layer Z = Z of the last extrusion of the layer that is not role Custom (Layers.cpp:15-40).

## 4. Layer slider, right edge (IMS:865-1096)

### 4.1 Geometry and colours [web]

| Part | Light | Dark | Size |
|---|---|---|---|
| Strip | `#FFFFFF` | `#414147` | 14.4 wide, fully round; centre 20.4 from the canvas edge |
| Groove in the strip | `#CECECE` | `#2D2D31` | 7.2 wide; starts and ends 36 from the slider window's top and bottom |
| Shown range | `#FF8F4A` | same | 7.2, between the thumbs |
| Thumb | ring as strip, fill `#FF8F4A` | same | Ø 14.4, ring 1.2 |
| Plus on the **active** thumb | as strip | same | two lines 7.2 long, 0.6 thick |
| Labels | as strip, text `#FF8F4A` | same | 63 × 32.4, radius 1.2, small triangle toward the thumb |

Label = two centred lines: layer number (1-based) and height `%.2f` (no unit) (IMS:1606-1615). The upper label's bottom edge is at its thumb's centre, the lower label's top edge at its thumb's centre; the gap to the thumb is 5.4.

### 4.2 Behaviour [web]

- Two thumbs, lower and upper. One is **active**: the upper at first; clicking a thumb makes it active. Both get an orange disc, only the active one the plus.
- Pressing or dragging anywhere in the slider area (from 21 px right of its window's left edge) moves the **active** thumb there. If the thumbs would cross, the other one is pushed along.
- Hovering: two grey ticks `#909090` at the mouse height left and right of the strip (from 8.4 to 13.2 from the centre) and a tooltip with the **time at which that layer ends** (`1h2m3s`, always with seconds up to a day).
- Tooltip: `#1A1A1A` 80 %, white, padding 3.6×1.8, radius 1.8.
- Any layer change puts the moves slider at its end (or keeps it at its start if it was there; GCV:1747-1754).
- After re-slicing: full range if the top height changed; else each thumb keeps its height, and a thumb at an end stays there (PRE:530-585).
- Mouse wheel over the slider: ±1 layer, with Shift or Ctrl ±5; on macOS Shift or the physical Control key (IMS:1481-1537).

### 4.3 One-layer mode [web]

- Button in the bottom right corner, 33.6 px (window 45.6 wide). Icons `one_layer_off[_hover][_dark].svg`, `one_layer_on[_hover][_dark].svg`; the hover icons are teal. No tooltip. Key `L`.
- On: only one layer is shown. Goes to the last one-layer position, or the middle layer the first time; if the upper thumb was not at the top, it keeps that layer (IMS:451-476).
- Off: full range again, position remembered.
- Look: one thumb with a plus, 15.6 left of the strip; an orange line 16.8 × 1.2 across the strip; label 53.4 wide, centred at the thumb's left, no triangle.
- A re-slice with a new full range turns it off.

### 4.4 Menu on the plus, add [engine]

**Opens with a right click on the active thumb** (IMS:980-985, 1057-1061); a left click closes it. Touch has no counterpart on the desktop; a long press is the natural one. Not available for a bare G-code file or a project without models (GCV:1425-1430).

Popup: background `#FFFFFF` / `#2D2D31`, radius 2.4, padding 6, no border; text `#323A3D` / white 88 %; hovered row teal with white text; disabled grey.

| Item | Korean | Tooltip | Korean |
|---|---|---|---|
| Add Pause | 일시 정지 추가 | Insert a pause command at the beginning of this layer. | 이 레이어의 시작 부분에 일시 정지 명령을 삽입합니다. |
| Add Custom G-code | 사용자 정의 Gcode 추가 | Insert custom G-code at the beginning of this layer. | 이 레이어의 시작 부분에 사용자 정의 Gcode를 삽입합니다. |
| Add Custom Template | 사용자 정의 템플릿 추가 | Insert template custom G-code at the beginning of this layer. | 이 레이어의 시작 부분에 사용자 정의 템플릿 Gcode를 삽입합니다. |
| Jump to Layer | 다음 레이어로 이동 | none | |
| Change Filament ▸ | 필라멘트 변경 | on sub-items: Change filament at the beginning of this layer. | 이 레이어의 시작 부분에서 필라멘트를 변경합니다. |

- First three disabled when the plate prints "By object".
- Add Custom Template only if the printer's `template_custom_gcode` is not empty.
- Change Filament only with more than one filament; disabled if the plate's objects use different filaments, in spiral vase mode, or By object (PRE:476-516, IMS:322-342). Sub-items "Filament 1", "Filament 2", … 필라멘트 with an 8.4 px colour square at the right.
- The tick goes to the layer of the active thumb. Jump to Layer is [web].

### 4.5 Menu on the plus, layer that has a tick (IMS:1416-1470) [engine]

Pause: "Delete Pause" 일시 정지 삭제. Template: "Delete Custom Template" 사용자 정의 템플릿 삭제. Custom: "Edit Custom G-code" 사용자 정의 Gcode 편집, "Delete Custom G-code" 사용자 정의 Gcode 삭제. Filament: "Change Filament" ▸, "Delete Filament Change" 필라멘트 변경 삭제. This menu has no Jump to Layer.

### 4.6 Ticks on the slider (IMS:569-823) [engine]

- Two grey lines as in 4.2. Left: label block `#FF6F00`, white text, padding 2.4×1.2, radius 1.2: "Pause" 일시 정지, "Custom" 사용자 정의, "Template" 탬플릿, and **"Color"** 색상 for a filament change. Right, 8.4 px: `im_gcode_pause.svg` or `im_gcode_custom.svg` (custom and template; none for a filament change).
- With the active thumb on a tick, `im_slider_delete.svg` replaces the right icon; a left click on it deletes the tick.
- Hover box 31.2 × 9.6, `#DBFDE7` light, `#414147` dark. A click jumps the active thumb to the tick. Tooltip: end time of the layer below, new line, then `Pause: "<G-code>"` 일시 정지:, `Custom G-code: "<text>"` 사용자 정의 Gcode:, `Custom Template: "<G-code>"` 사용자 정의 템플릿: or "Change Filament".
- With a filament change the orange range is replaced by colour bands over the whole groove: first filament at the bottom, new colour from each tick upwards.

### 4.7 Dialog "Custom G-code" 사용자 정의 Gcode (IMS:1172-1247) [engine]

Modal in the canvas centre, title bar `#F5F5F5` / `#36363C`, padding 12×6. Text "Enter Custom G-code used on current layer:" 현재 레이어에 사용될 사용자 정의 Gcode 입력:. Text field, 6 lines (90 px), focused, prefilled when editing, at most 1023 bytes; Enter makes a new line. Buttons **OK** 확인 (disabled while empty) and **Cancel** 취소; Esc cancels. OK: `#FF8F4A`, hover `#FFB07A`; dark `#E67A2E`, hover `#FF9F5A`; radius 7.2. Cancel: white / transparent with border.

### 4.8 Dialog "Jump to Layer" 다음 레이어로 이동 (IMS:1254-1332) [web]

Same style. "Please enter the layer number (1 - N):" 레이어 번호를 입력하세요. One-line field. OK is disabled when empty, not digits only, or out of range. Enter = OK, Esc = Cancel. Moves the active thumb. It goes to a **layer number; there is no jump to a height** in this fork.

### 4.9 What a tick changes (PLT:5352-5374, GCode.cpp:4110-4185)

- Kept per plate as `{print_z, type, extruder, color, extra}`, saved in the project. The slice result becomes invalid and the Slice button active again; the old paths stay on screen until the next slice.
- In the G-code: pause = `machine_pause_gcode`, template = `template_custom_gcode` (both with placeholders), custom = the text; each at the start of the layer.
- Ticks above the new top layer are removed (PRE:417-433). All ticks are removed when the plate prints By object, or when spiral vase is switched. Filament ticks are removed when a change is no longer allowed (IMS:236-289).

## 5. Moves slider, bottom (IMS:488-567) [web]

- Horizontal strip in the colours of 4.1, groove 7.2 high, centre 20.4 above the canvas bottom; from 6 px inside the window's left to 48 px before its right.
- One thumb Ø 14.4, no plus. Orange from the left end to the thumb. Label to its right (gap 7.2, box padding 3×1.2, triangle to the left): **one number, the step index** counted from 0. No other text.
- Steps = G-code lines of the top shown layer that are visible; a G2/G3 arc is one step; lines of hidden types at the ends are left out (GCV:1699-1755).
- Press or drag anywhere on it. Wheel as in 4.2.

## 6. Tool marker [web]

Appears once the moves slider has left the end for the first time, then stays until the next result (GCV:1530, 1335). Model: the printer's hotend STL (`resources/profiles/<vendor>/<hotend_model>`, for Bambu `BBL/bbl-3dp-hotend.stl`, else `resources/profiles/hotend.stl`), turned upside down, tip 0.5 mm above the current point, white at 50 %, scale 1 in mm (GCV:211-253). The STL has to be shipped with the web app.

## 7. Position window (GCV:303-715)

Visible together with the marker. Radius 8, padding 10, bottom centre.

**Folded (default)** [web]: button 20×20 at the left (`im_fold.svg`; `im_unfold.svg` when open), then two lines:
- `X 123.456  Y 123.456  Z 1.200`: letters `#FF3C5B`, `#64C818`, `#2F88E9`; 3 decimals, 2 if any value > 999, 1 if > 9999. Columns have a fixed width.
- `Speed: 200` 속도: (0 decimals, no unit) and, at a fixed column, the detail of the view:

| View | Detail | Korean label |
|---|---|---|
| Line Type | line type or move name; "N/A" for no move | |
| Layer Height | `Height: %.2f` or N/A | 높이: |
| Line Width | `Width: %.2f` or N/A | 너비: |
| Flow | `Flow: %.2f` or N/A | 압출량: |
| Fan Speed | `Fan: %.0f` | 팬: |
| Temperature | `Temperature: %.0f` | 온도: |
| Layer Time (both) | `Layer Time: %.1f` | 레이어 시간: |
| Filament | `Color: N` | 색상: |
| Acceleration | `Acceleration: %.0f` | 가속도: |
| Jerk | `Jerk: %.1f` | 저크: |
| Pressure Advance | `PA: %.4f` | PA: |
| Summary, Speed, Actual Speed, Actual Flow | nothing | |

Move names: Retract 후퇴, Unretract 후퇴 취소, Seam 재봉선, Tool Change 툴체인지, Color Change 색상 변경, Pause Print 인쇄 일시 중지, Custom G-code, Travel 이동, Wipe 노즐 청소, Extrude 압출, Unknown 알 수 없는. Here role 10 is "Internal bridge" and 0 is "Unknown". In views other than Line Type a seam shows the values of the move before it.

**Unfolded** [engine] for some rows: a table above the two lines, labels in orange, two equal columns:
Type 유형 · Line Type 선 유형 · Width 너비 `%.3f mm` · Height 높이 `%.3f mm` · Layer 레이어 · Speed 속도 `%.1f mm/s` · Acceleration 가속도 `%.0f mm/s²` · Jerk 저크 `%.1f mm/s` · Flow rate 압출량 `%.3f mm³/s` · Fan speed 팬 속도 `%.0f %` · Temperature 온도 `%.0f °C` · Pressure Advance `%.4f` · Time 시간 `<elapsed d h m s> (%.3fs)` (elapsed time at the move, its own time).
Line type, width, height and flow are "N/A" for moves without extrusion.

Then a small orange button "Show" 보이기 / "Hide" 숨기기 with the text "Actual speed profile" 실제 속도 프로파일, a separator, and the two lines. Enabled for extrusions, travels and wipes. It opens a second window left of this one (gap 5):
- Plot, 135 high, width at least 240 (16:9): actual speed along the G-code line; line `#CCCCCC` 2 px, hovered part orange; horizontal lines at the palette values (50 %, 3 px); vertical grey 50 % lines at the points, orange 50 % for points inside the move.
- Table "Position (mm)" 위치 `%.3f`, "Speed (mm/s)" 속도 `%.1f`; rows of inner points have an orange 15 % background, others grey; the hovered part's two rows are orange. Equal speeds in a row are merged (0.1 mm/s). Scrolls when higher than the canvas − 8. [web]: the engine already sends every point's actual speed.

Both open states last for the session only.

## 8. G-code window (GCV:717-927) [web]

- **Off by default** (`show_gcode_window`, saved). Toggled by the legend's code button, key `C`, and View menu "Show G-code Window" / "Gcode 창 표시" (enabled in Preview only).
- As many lines as fit; the current line in the middle. Width follows the content.
- Per line: right-aligned line number `#EB8143`, command `#CCCC00`, parameters white, comment `#B3B3B3`. A comment starts at the last `;`. Lines longer than 55 characters are cut to 52 + `...`.
- The current line (that of the moves slider) has a 1 px frame `#C16737`. No scrolling, no selection, no clicks.
- The AI coach could hide this window and the legend, but the coach is switched off in this fork (`is_enabled_for_current_mode()` returns false, AICoachController.cpp:66). Ignore it.

## 9. Plate list, left (CNV:8238-8616)

- Always shown, also with one plate (not for a bare G-code file, nor an exported sliced file with one plate; PLT:9311-9322). Window 126 wide, padding 8, gap 4, radius 14; background white 70 % / `#212126` 50 %. Buttons 110×110 with a 100×100 picture. Max height H − 133 with the 3D navigator, H − 101 without. The 10 px scrollbar shows only while the mouse is over the list; the window is then 10 wider, radius 4.
- **Plate button** [web]: isometric picture of the plate, number (18 px) at top left, text `#4D4D4D` / `#E6E6E6`. 2 px frame: selected `#99999E` / `#808085`, hover `#ABABAB` (60 % in dark). State on the picture:
  - not sliced: veil `#E0E0E6` 85 % / `#333338` 75 %
  - slicing: the veil goes away from top to bottom with the percentage
  - sliced: no veil (black or white 4 %)
  - failed: red veil, red disc Ø 28 `#E14A4A` with an exclamation mark
- Click (ignored while slicing): selects the plate, camera to "topfront" on it, slices it if it has no valid result. Results of other plates are kept, so switching back is instant. [engine]: the web engine keeps one result only.
- **All-plates button** on top, only with more than one non-empty plate [engine]. Pictures `im_all_plates_idle / _slicing / _failed / _stats[_dark].svg`; two centred text lines at 60 % height; 5 px progress bar, `#FF8F4A` on `#808080`.

| State | Line 1 | Line 2 |
|---|---|---|
| idle, not all sliced | Slice all 모두 슬라이스 | `1 / 3` |
| slicing | Slicing: N 슬라이싱 | `1 / 3` |
| failed (bar `#E14A4A`, not clickable) | Failed 실패 | `1 / 3` |
| all sliced | All Plates 전체 플레이트 | Stats 통계 |

  Click selects it and slices all plates. "Slice all" from the main button also selects it.

### Statistics of All Plates (GCV:2436-2743) [engine]

With the all-plates button selected and everything sliced, **the whole preview (plate, paths, legend, sliders) disappears** and a window stands in the centre: at least 340 wide, radius 8, dark, no title. Headers and rows as in the Filament view, summed over all plates (Filament, Model, Support, Flushed, Tower, Total; no total row). Then bold "Total Estimation" 추정치 합계, "Total time:" 시간 합계, "Total cost:" 총 비용. Clicking a plate leaves it.

## 10. Warnings in Preview (CNV:6597-6605, 9739-10125)

Notifications, bottom right. Prefix "Error:" 오류: or "Serious warning:" 심각한 경고: + line break. They stay until the cause is gone.

| Text | Korean | When | Kind | Mark |
|---|---|---|---|---|
| A G-code path goes beyond the max print height. | Gcode 경로가 출력 최대 높이를 넘어갑니다. | top layer higher than the printer | error | [web] |
| A G-code path goes beyond the plate boundaries. | Gcode 경로가 플레이트 경계를 넘어갑니다. | paths off the plate, height fine | error, red background | [web] |
| Conflicts of G-code paths have been found at layer %d, Z = %.2lfmm. Please separate the conflicted objects farther (%s <-> %s). | 레이어 %d, Z = %.2lf mm에서 Gcode 경로 충돌이 발견되었습니다. 충돌하는 객체를 더 멀리 분리하세요 (%s <-> %s). | objects collide | serious; link "Jump to [name]" 다음으로 이동 → Prepare, object selected | [engine] |
| Filament %s is placed in the %s, but the generated G-code path exceeds the printable range of the %s. (plural: Filaments %s are …) | 필라멘트 %s이(가) %s에 배치되었지만 생성된 G-code 경로가 %s의 인쇄 가능 범위를 초과합니다. | two nozzles; %s = "left nozzle" 왼쪽 노즐 / "right nozzle" 오른쪽 노즐 | error; link "Click here to regroup" 재그룹핑하려면 여기를 클릭하세요 | [engine] |
| the same with "printable height", + "Open wiki for more information." 자세한 내용은 위키를 참조하세요. | … 인쇄 가능 높이를 초과합니다. | two nozzles | error | [engine] |
| Filaments %s cannot be printed directly on the surface of this plate. | 필라멘트 %s은(는) 이 플레이트 표면에 직접 인쇄할 수 없습니다. | filament does not suit the plate type | error | [engine] |

For the two nozzle errors the shells of the objects concerned are highlighted. Plater warnings, plate and object info, by-object info and validation warnings are **hidden** while Preview is open; slicing progress and slicing warnings stay (NotificationManager.cpp:3183-3204).

## 11. Bottom left: navigator, canvas menu (CNV:6000-6090, 8707-8970)

As in Prepare. In Preview the menu items **Overhangs, Outline, Labels are disabled**; 3D Navigator, Zoom button, Perspective, Axes, Gridlines work. Chat and voice buttons are there too.

## 12. Keyboard and mouse in Preview (CNV:3850-3925, 3277-3590, PRE:518-541) [web]

⌘ on macOS = Ctrl elsewhere.

| Key | Effect |
|---|---|
| ↑ / ↓ | active layer thumb ±1; moving the upper one puts the moves slider at its end |
| ← / → | moves slider ∓1; at its start ← goes to the last move of the layer below, at its end → to the first move of the layer above |
| Shift or ⌘/Ctrl + arrow | steps of 5 |
| Home / End | moves slider to start / end |
| L | one-layer mode (no modifier) |
| C | G-code window |
| Shift+G | Jump to Layer |
| ⌘/Ctrl+G | also opens Jump to Layer, but at the same time exports the sliced file if there is one |
| ⌘/Ctrl+R, ⌘/Ctrl+Shift+G | slice the plate, print it (as everywhere) |
| Tab / Shift+Tab | Prepare / collapse or expand the sidebar |
| I / O | zoom in / out |
| ⌘/Ctrl+0…6 | view: plate (and zoom to bed), top, bottom, front, rear, left, right |
| ⌘/Ctrl+7 | select plate |
| ? | shortcut list |
| wheel | zoom; over a slider: moves it |
| left / right or middle drag | rotate / pan (as in Prepare, with the same preferences) |

`+` and `−` send an event nobody handles; A, Q, V, Delete, ⌘Z do nothing here. In one-layer mode both ends move together.

Shortcut dialog, page **"Preview"** 미리 보기 (KBShortcutsDialog.cpp:293-308), in order: Arrow Up "Vertical slider - Move active thumb Up"; Arrow Down "… Down"; Arrow Left "Horizontal slider - Move active thumb Left"; Arrow Right "… Right"; L "On/Off one layer mode of the vertical slider"; C "On/Off G-code window"; Tab "Switch between Prepare/Preview"; ⇧+Any arrow, ⇧+Mouse wheel, ⌘+Any arrow, ⌘+Mouse wheel "Move slider 5x faster"; Home "Horizontal slider - Move to start position"; End "Horizontal slider - Move to last position". Korean, same order: 수직 슬라이더 - 활성 레이어 위로 이동 / 아래로 이동; 수평 슬라이더 - 활성 라인 왼쪽으로 이동 / 오른쪽으로 이동; 수직 슬라이더의 한 레이어 모드 켜기/끄기; Gcode 창 켜기/끄기; 준비 하기/미리 보기 전환; 슬라이더를 5배 빠르게 이동 (4×); 수평 슬라이더 - 시작 위치로 이동; 수평 슬라이더 - 마지막 위치로 이동. The dialog does not list Shift+G. "⌘+Mouse wheel" on macOS is really the Control key.

Browser note: Tab, Ctrl+R, Ctrl+0…7 and Ctrl+G belong to the browser; the page can take most of them only while the canvas has focus, and some browsers keep Ctrl+1…7 for their tabs.

## 13. Menus that act on Preview

- View: Show G-code Window (C), Show 3D Navigator, Show Gridlines, Use Perspective View / Use Orthogonal View, Auto Perspective. [web]
- File > Export: "Export toolpaths as OBJ…" 툴 경로를 OBJ로 내보내기, enabled only in Preview with visible extrusions; writes the **shown** range as `.obj` + `.mtl` (MainFrame.cpp:1693, 2893; GCV:1804-2116). [web], as a download of two files.

## 14. New engine work for this tab

1. `toolpaths()` (ENG:207-240): send `feedrate` and `actual_feedrate` **separately** (now `feed` = actual speed, `flow` = actual flow), plus `acceleration`, `jerk`, `pressure_advance`, `cp_color_id`, `time[1]`. All are already in `MoveVertex`.
2. `get_plate_gcode` / `set_plate_gcode` for `{print_z, type, extruder, color, extra}` and `mode`. `PlateOwn::gcode` is already read from 3MF, given to `Print` and saved (ENG:788, 1356, 1500), so only the commands, undo and "result is stale" are missing.
3. `slice_summary()` (ENG:1437-1470): per filament the `model`, `support`, `flush_per_filament` and `wipe_tower` volumes; `total_extruder_changes`; the stealth mode's time and prepare time; `total_used_filament` and `total_cost` from `PrintStatistics`.
4. Keep the result (moves, G-code, summary, warnings) of **every** plate, with a valid/stale flag. Needed for the plate list, Slice all and Statistics of All Plates. Mind the memory of large results.
5. Warnings as data: conflict height, object names and ids; `gcode_check_result` lists; `filament_printable_reuslt.conflict_filament`; which limit was broken (height or plate).
6. Filament grouping for two nozzles: filament map, `statistics_by_extruder`, setting the map and its mode.
7. Reading a bare `.gcode` file into the viewer (Settings block, layer menu off).
8. Page data: hotend STL and the icons named above.

**Impossible in a browser [no]: nothing in this tab itself.** Only its neighbours are: 3Dconnexion settings and direct printing over the LAN.

## 15. Web page today: what must go

Own legend panel with a gradient and a native select, other role colours, a single 1..N layer range with no lower thumb and no one-layer mode, a moves slider in ‰ instead of steps, one line of G-code instead of a window, travel as thin lines, no seams/wipes/retractions, no marker or position window, plate list hidden in Preview (`web/src/view.js:153-177, 342`, `web/src/toolpaths.js`, `web/src/app.js:580-660`), 10-layer Shift steps (desktop: 5), keys 1/2 for the tabs.
