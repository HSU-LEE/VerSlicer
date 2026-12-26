# 03 Settings pages

Source: `src/slic3r/GUI` of this repository, the code that runs in the VerSlicer macOS build. SLA code is dead here (`MainFrame.cpp:1596`, tabs commented out) and is left out.

Files next to this one, all generated from the C++ source:

| File | Content |
|---|---|
| `03-settings.json` | Page, group, line and option order of 7 tabs: `print`, `plate`, `object`, `part`, `layer`, `filament`, `printer`. Array order = order on screen. Extra line fields: `path` (help link), `tooltip`, `widget` (button instead of a field), `override` (check box before the label), `full_width`, `is_code`, `height` (in em, 1 em = 10 px), `index` (the option is a list; edit the entry of this `extruder`, of the chosen filament `variant`, or entry 0), `separator`; extra group field: `label_width` (em). |
| `03-options.json` | One entry per option: control, mode, label, tooltip and unit in English and Korean, default, min, max, `ratio_over`, choices with icons, `show_when`, `enabled_when`, source line. **Tooltips are only there**, not in the tables below. |
| `03-placeholders.json` | Names, types and descriptions for the Edit G-code dialog (section 11.1). |

Key check: every key exists in `src/libslic3r/PrintConfig.cpp` except `extruders_count`, which `Tab.cpp:4919` makes up for the interface (it is the length of `nozzle_diameter`).

Marks: [web] possible with today's engine, [engine] needs a new or larger engine command, [no] not possible in a browser. Everything in this document is [web] unless marked. Nothing in this area is entirely [no]; section 15 lists the parts that are.

Sizes: `em` = 10 px at 100 % (`GUI_Utils.hpp:113`), `FromDIP(n)` = n px. Font sizes are pt = px on macOS and ×0.8 elsewhere (`Widgets/Label.cpp:13`). Fonts: Body_14 regular 14, Head_14 bold 14, Body_12 regular 12. Face "HarmonyOS Sans SC", on a Korean system "NanumGothic".

---

## 1. Where the settings are shown

| Place | Content | Source |
|---|---|---|
| Left sidebar of Prepare, below the filament list | Process title bar, then the process preset bar, page tabs and scrolling page | `Plater.cpp:2303, 2378`, `ParamsPanel.cpp:259-480` |
| Window **Material settings** | Filament tab | `ParamsDialog.cpp`, `ParamsPanel.cpp:628` |
| Window **Printer settings** | Printer tab | same window object, only the content and title change |

**The window** [web]: 750 × 600 px (`75em × 60em`), centred, resizable, close box only, no OK or Cancel button. Every change is live. While it is open all other windows are blocked (`wxWindowDisabler`). Closing it runs the temperature check of section 10 for filament, then hides it. It opens from the pencil next to a printer or filament combo in the sidebar. When it opens from the filament quick edit (`just_edit`) the preset combo and delete button are disabled (`Tab.cpp:7266`).

**Process title bar** [web] (`ParamsPanel.cpp:259-311, 415-433`): 30 px high, gradient `#F8F8F8` → `#F1F1F1` (dark `#36363C` → `#36363B`), 1 px line `#A6A9AA` above and `#CECECE` below. From left:

1. 8 px, icon `process` (16), 5 px, text **Process** (Body_14).
2. 18 px, switch **Global | Objects**, at most 120 px wide, pill shape. Track `#D9D9D9` (dark `#2D2D32`), thumb `#FF8F4A` (dark `#E67A2E`), text on the thumb `#FFFFFE`, other text `#6B6B6B`, Body_12. **Objects** is drawn in `#F1754E` when any object or part has its own settings (`ParamsPanel.cpp:705-737`).
3. Icon `tips_arrow` (24), hidden. It blinks 11 times, 300 ms each, when the program itself switches to Objects.
4. Flexible space.
5. Icon `advanced`: click goes Simple → Advanced → Expert → Simple. 5 px. Mode switch (section 4). 18 px.
6. Icon `table`: opens the object table. 18 px.
7. Icon `compare`: opens Compare presets with printer, filament and process together. 8 px.

Global shows the Process tab. Objects shows the object list and the tab for the current selection, in this order of choice: part, layer range, object, plate. With nothing suitable selected the whole panel is hidden (`ParamsPanel.cpp:577-603`).

| Where | English | Korean |
|---|---|---|
| Process title bar | Process | 프로세스 |
| switch, left | Global | 전역 |
| switch, right | Objects | 객체 |
| mode icon tooltip | Cycle settings visibility | 설정 표시 범위 순환 |
| mode switch tooltip 1 | Simple settings | 간단 설정 |
| mode switch tooltip 2 | Advanced settings | 고급 설정 |
| mode switch tooltip 3 | Expert settings | 전문가 설정 |
| table icon tooltip | View all object's settings | 모든 객체 설정 보기 |
| compare icon tooltip | Compare presets | 사전 설정 비교 |
| filament window title | Material settings | 재료 설정 |
| printer window title | Printer settings | 프린터 설정 |
| undo icon tooltip | Click to reset all settings to the last saved preset. | 모든 설정을 마지막으로 저장한 사전 설정으로 되돌립니다. |
| save tooltip, %s = Process / Filament / Machine | Save current %s | 현재 %s 저장 |
| %s | Filament | 필라멘트 |
| %s | Machine | 장치 |
| delete tooltip | Delete this preset | 이 사전 설정 삭제 |
| search tooltip, and hint with "…" | Search in preset | 사전 설정에서 찾기 |
| field reset tooltip | Click to drop current modify and reset to saved value. | 현재 수정 내용을 삭제하고 저장된 값으로 재설정하려면 클릭하세요. |
| field reset tooltip on object pages | Click to reset current value and attach to the global value. | 현재 값을 재설정하고 전역 값에 연결하려면 클릭합니다. |
| pencil tooltip | Edit Custom G-code | 사용자 정의 Gcode 편집 |
| context menu | Explain with AI | AI로 설명 보기 |
| tooltip | parameter name | 매개변수 이름 |
| tooltip | Default | 기본값 |
| tooltip | Range | 범위 |
| tooltip | Empty string | 빈 문자열 |
| empty override | N/A | N/A |
| widget button, with " …" | Set | 설정 |
| widget check box | All | 모두 |
| combo separator | Project-inside presets | 프로젝트 내부 사전 설정 |
| combo separator | User presets | 사용자 사전 설정 |
| combo separator | Bundle presets | 번들 프리셋 |
| combo separator | System presets | 시스템 사전 설정 |
| extruder tab, 2-nozzle Bambu printer | Left Extruder | 왼쪽 압출기 |
| extruder tab, 2-nozzle Bambu printer | Right Extruder | 오른쪽 압출기 |

## 2. Preset bar

`Tab.cpp:194-420`. Height at least 30 px, 9 px margin above and below. Not present on object, part, layer and plate tabs.

| Order | Control | Icon | Shown | Action |
|---|---|---|---|---|
| 1 | 12 px, reset button | `undo`; `dot` (an empty picture) when nothing changed | always | puts **every** setting of this preset back to the saved preset, no question |
| 2 | 5 px, preset combo, fills the width, 30 px high | none for process and printer; 16×16 square of `default_filament_colour` for filament | always | choose a preset (section 11.3 when there are changes) |
| 3 | 10 px, save | `save` | always, also without changes | section 11.2 |
| 4 | 10 px, delete | `cross` | only for presets the user may overwrite | section 11.5 |
| 5 | 18 px, search | `search` | always | section 12 |
| 6 | 18 px, mode icon `advanced`, 5 px, mode switch, 12 px | | Filament and Printer only; for Process they are in the title bar | section 4 |

**Preset combo list** (`PresetComboBoxes.cpp:1656-1860`): groups in this order, each with a separator line: Project-inside presets, User presets, Bundle presets (sub-menu per bundle), System presets. Only presets compatible with the printer, plus the current one. Sorted by name. For filament on a Bambu printer the AMS filaments come first [no: read from the printer]. A changed preset is shown as `* name` (`GUI_App.cpp:7545`). Tooltip of a system preset is its description.

Quirk: leaving the search box shows the delete button again even on a system preset (`Tab.cpp:289`).

## 3. Page tabs

`Widgets/TabCtrl.cpp`. Text only, the icons of the pages are **not** drawn there (`Tab.cpp:600`, "icon only visible on placeholders"); they appear in the Edit G-code tree and in Compare presets.

- One row, 10 px left margin, buttons padded 2 px, 4 px left and right of each, the rest of the width shared between them. Body_14, the selected one Head_14 (bold).
- 1 px line `#CECECE` (dark `#54545B`) under the row; the selected tab has a 3 px underline `#FF8F4A`, same colour in dark mode.
- Text: not selected `#6B6B6C` (dark `#B3B3B5`); selected `#363636` (dark `#B2B3B5`); **`#F1754E` when a setting on that page was changed**, selected or not.
- If the row is too wide, tabs at the left disappear until the selected tab and the next one fit. No scroll arrows.
- A page whose groups have no visible option is left out. The last open page is remembered per tab while the program runs.

## 4. Modes

| Mode | Stored as | Options | Shows |
|---|---|---|---|
| Simple | `user_mode=simple` | 111 | simple |
| Advanced (**default for a new installation**, `GUI_App.cpp:7599`) | `advanced` | 426 | simple, advanced |
| Expert | `expert` | 14 | simple, advanced, expert |
| Developer | `developer_mode=true` in Preferences | 10 | everything; mode switch and icon are disabled |

A line follows the mode of its **first** option. A group without a visible line disappears with its title, a page without a visible group disappears from the tabs. One mode for all tabs.

Expert options: `scarf_joint_flow_ratio`, `elefant_foot_layers_density`, `zaa_enabled`, `zaa_minimize_perimeter_height`, `zaa_min_z`, `zaa_dont_alternate_fill_direction`, `wall_maximum_resolution`, `wall_maximum_deviation`, `input_shaping_emit`, `input_shaping_type`, `input_shaping_freq_x`, `input_shaping_freq_y`, `input_shaping_damp_x`, `input_shaping_damp_y`.

Developer options: `preheat_steps`, `gcode_add_line_number`, `required_nozzle_HRC`, `filament_adhesiveness_category`, `filament_adaptive_volumetric_speed`, `printer_structure`, `nozzle_hrc`, `support_air_filtration`, `long_retractions_when_cut`, `retraction_distances_when_cut`.

[engine] `definitions` returns `expert` for developer options (`web/engine/src/engine.cpp`, `definitions()`). Use `mode` in `03-options.json` until it is changed, or these ten options show up for everyone in Expert.

**Mode switch** (`Widgets/SwitchButton.cpp:225-390`): 48 × 20 px pill, three stops, click in the left, middle or right third. White round thumb (`#FFFFFF`, border `#DDDFE3`); part up to the thumb filled `#FF8F4A`; rest `#666970`, border `#75787F` (hover `#7A7D84`, focus `#FF8F4A`); a dot at the two other stops, `#B7EBE3` before the thumb and `#B5B7BD` after it. The colours are the same in light and dark mode. While pressed the orange part turns blue (`#286ED9`), because the source writes the colour in the wrong byte order.

## 5. Page layout

Source: `OG_CustomCtrl.cpp`, `OptionsGroup.cpp:481-546`, `Widgets/StaticLine.cpp`, `Tab.cpp:7534-7577`.

**Page**: vertical scrolling only, white (dark `#2D2D31`). 5 px margin around each group.

**Group title**: icon 18 px, 5 px, title Head_14 `#363636` (dark `#B2B3B5`), 5 px, then a 1 px line `#EEEEEE` (dark `#4C4C55`) at half height to the right edge. 8 px below it the lines start. A group with an empty title has no title row.

**Line**:

| | Process, plate, object, part, layer | Filament, Printer |
|---|---|---|
| Label | x = 24, 200 px wide (Speed page 150), Body_14, wraps | x = 24, 200 px wide, wraps |
| Reset icon | 16 px, **between label and field** | 16 px, **after the field** |
| Field | x = 240 (Speed page 190), 120 px wide | x = 222, 120 px wide |
| Line with several options | one below the other, each with its own reset icon; sub-label to the **right** of the field in `#6B6B6B` (dark `#818183`) | next to each other: sub-label 90 px wide, field, reset icon, 6 px, next one |
| Row height | text height + 12 px, at least the field height | same |

- `full_width` options with a normal label stretch the field to the right edge minus 30 px (`bed_exclude_area`, `thumbnails`, `extruder_printable_area`, compatibility conditions).
- Multi-line text without a label column (`label_width: 0`): the box takes the full width under the group title, height = `height` × 10 px. Above it a 28 px row with the reset icon at x = 24 and, for G-code, the icon `edit` right of it.
- Filament overrides: a check box in front of the label, label and field move right by its width + 2 px.
- Order of lines never changes; hidden lines close up.

## 6. Changed values: colours and reset arrows

Two comparisons per option (`Tab.cpp:778-888, 920-972`): current value against the **saved preset**, and current value against the **parent preset** (the system preset it comes from). `state().dirty` in the web engine returns both: `changed` and `differs`.

| State | Label colour | Reset icon | Tooltip | Click |
|---|---|---|---|---|
| equals saved, equals parent | `#363636` (dark `#B2B3B5`) | none (`dot`, empty) | none | nothing |
| equals saved, differs from parent | `#363636` (dark `#FAFAFA`) | none | none | nothing |
| differs from saved | **`#F1754E`**, light and dark | `undo` (orange `#FF6F00` arrow) | Click to drop current modify and reset to saved value. | back to the saved value |

- There is no "back to system value" arrow: it is switched off by `DISABLE_UNDO_SYS` (`Tab.cpp:85`, `OG_CustomCtrl.cpp:24`).
- The two colours can be changed in the config file (`label_clr_sys`, `label_clr_modified`), not in the interface.
- Undo, the `* ` in front of the preset name, the tab colour and the reset-all arrow all update at once.
- Reset-all also works on settings that no page shows.

**Object, part, layer and plate tabs** (`Tab.cpp:2966-3248`): values that are not set there show the value of the level above (part → object → process). Setting a value adds it to the object, even if it equals the global value.

| State | Label | Icon | Click |
|---|---|---|---|
| not set here | normal | none | |
| set here, equal to the level above | normal | `lock_normal` (arrow with a cube) | removes it here |
| set here, different | `#F1754E` | `lock_normal` | removes it here |
| several objects selected with different values | `#F1754E` | `lock_normal` | field empty, check box half checked (`check_half`); typing sets it for all |

Each change is one undo step: "Change Option <key>".

## 7. Controls

| Control | Options of type | Look and behaviour | Source |
|---|---|---|---|
| Text box | float, percent, float or percent, string, `one_string` | 120 px, text height + 8, square corners, border 1 px `#DBDBDB` (dark `#4A4A51`), hover `#FF8F4A`, text Body_14 `#262E30`. **Unit inside the box at the right**, Body_12 `#6B6B6B`. Disabled: background `#F0F0F1` (dark `#333337`), text `#6B6B6B`. Commits on Enter or when it loses focus. Empty = old value returns. Up to 4 decimals, no trailing zeros, comma accepted as decimal point. | `Widgets/TextInput.cpp`, `Field.cpp:757-960` |
| Spin box | int | as above; two buttons above each other at the **left** (`spin_inc`, `spin_dec`), a dividing line between them; click ±1, held: repeats every 100 ms after about 0.4 s; arrow keys ±1; no mouse wheel; digits only | `Widgets/SpinInput.cpp` |
| Check box | bool | 18 px pictures `check_on`, `check_off`, `check_half`, with `_disabled` and `_focused` (hover, focus) | `Widgets/CheckBox.cpp` |
| Combo | enum | text box look, arrow `drop_down` (16) or the icon of the choice at the **left**, text after it; focus background `#FFF0E5` (dark `#3A3028`). Mouse wheel scrolls the page, not the value. Arrow keys change the value, Enter or Space opens the list | `Widgets/ComboBox.cpp` |
| Editable combo | `i_enum_open`, `f_enum_open` | like a combo, but a value can be typed | `Field.cpp:1365` |
| Filament list | filament numbers | colour square and filament type for each filament; `support_filament`, `support_interface_filament`, `wipe_tower_filament` start with **Default** (0) | `Plater.cpp:897-1003` |
| Colour | `default_filament_colour` | system colour button 120 px; right click clears it; empty is a diagonal line `#F1754E`, on Windows the text "Pick …" | `Field.cpp:1870-2093` |
| X, Y | point, points | two boxes of 120 px next to each other with icons `inputbox_x`, `inputbox_y` | `Field.cpp:2115-2290` |
| Multi-line | `multiline` | plain text box; the wheel scrolls the page unless it has focus | `Field.cpp:855` |
| Button | `widget` | 120 × 26, corner 4, background `#DFDFDF` (dark `#3E3E45`), hover `#D4D4D4` (dark `#4D4D54`), Body_14 | `Widgets/Button.cpp:200` |

**Combo list**: rows of text height + 10 px (icon choices: 24 px + 10), at least as wide as the box, at most 15 rows then it scrolls, `checked` icon (16) at the left of the current row, hover frame `#FF8F4A`, border `#DBDBDB`, separators in `#ACACAC` with a line `#A6A9AA`. The current row is filled `#3A3F43` in **both** modes with text `#363636` (`DropDown.cpp:51-54`): in light mode this is dark on dark and hard to read, a defect of this fork. Upstream uses `#FFE0CC` (dark `#3D2A1F`), which is still in the colour table.

[engine] `definitions` does not return `gui_type`, `full_width`, `height`. They are in the JSON files here.

## 8. Tooltip, help link, right click

- **Tooltip** of a label and of its field (`Field.cpp:103-180`): option tooltip, blank line, `parameter name: key` (index as `key[0]`), and for process options blank line, `Default: value unit` and `Range: [min unit, max unit]` when both limits exist. The default is the value of the **parent preset**, not the one in the code; booleans as `true` / `false`; empty text as "Empty string". If the line has a help link, the address and a blank line come first. For a line with several options the label shows the tooltip of the line.
- **Help link**: hovering a label with a `path` underlines it and colours it `#FF8F4A` (dark `#E67A2E`), bold too except on macOS. Click opens `https://www.orcaslicer.com/wiki/<path>` (`OptionsGroup.cpp:1304`).
- **Right click on a label**: menu with one entry **Explain with AI** (VerSlicer only, `Assistant/AssistantSettingExplain.cpp`). It sends: `Explain the setting "<label>" (<key>) in plain words: what it does, what happens if I raise or lower it, and whether my current value suits the model on the plate.` [web, needs an AI connection on the page]

## 9. Pages

How to read the tables: "Shown when" and "Enabled when" use option keys; `P.` = printer preset. Named conditions:

| Name | Meaning |
|---|---|
| `bbl` | printer preset of the vendor BBL |
| `flavor` | `P.gcode_flavor`: `marlin` (old), `marlin2`, `klipper`, `reprapfirmware`, `repetier` |
| `semm` | `P.single_extruder_multi_material` |
| `type2` | not `bbl` and `P.wipe_tower_type` = `type2` |
| `jd` | `flavor` = `marlin2` and first `P.machine_max_junction_deviation` > 0 |
| `wrappingDetection` | `support_wrapping_detection` in `resources/printers/<model>.json`: H2D, H2D Pro, P2S |
| `walls` | `wall_loops` > 0 |
| `infill` | `sparse_infill_density` > 0 |
| `topShell` | `top_shell_layers` > 0, or `spiral_mode` with `bottom_shell_layers` > 1 |
| `bottomShell`, `solid` | `bottom_shell_layers` > 0; `solid` = `topShell` or `bottomShell` |
| `adaptivePattern` | `sparse_infill_pattern` = `adaptivecubic` or `supportcubic` |
| `multilinePattern` | `sparse_infill_pattern` one of gyroid, grid, rectilinear, tpmsd, tpmsfk, crosshatch, honeycomb, lateral-lattice, lateral-honeycomb, concentric, cubic, tri-hexagon, alignedrectilinear, lightning, 3dhoneycomb, adaptivecubic, supportcubic, triangles, quartercubic, archimedeanchords, hilbertcurve, octagramspiral (all except zigzag, crosszag, lockedzag, line) |
| `skirt`, `brim`, `raft` | `skirt_loops` > 0; `brim_type` ≠ `no_brim`; `raft_layers` > 0 |
| `support` | `enable_support` or `raft` |
| `autoSupport` | `support_type` = `normal(auto)` or `tree(auto)` |
| `tree` | `enable_support` and `support_type` = `tree(auto)` or `tree(manual)` |
| `organic`, `normalTree` | `tree` with `support_style` `default` or `organic`; `tree` with another style |
| `supportInterface` | `support_interface_top_layers` > 0 or `support_interface_bottom_layers` > 0 |
| `supportIroning` | `support_ironing` on, and `raft` or (`support` and `support_interface_top_layers` > 0) |
| `ironing` | `ironing_type` ≠ `no ironing` |
| `tower` | `enable_prime_tower` |
| `arachne` | `wall_generator` = `arachne` |
| `scarf` | not `spiral_mode` and `seam_slope_type` ≠ `none` |
| `fuzzy` | `fuzzy_skin` ≠ `disabled_fuzzy` |
| `retraction` | `P.retraction_length` > 0 or `P.use_firmware_retraction` |

The rules are the final result of `ConfigManipulation.cpp:570-976` (process), `Tab.cpp:4237-4342` (filament) and `Tab.cpp:5389-5595` (printer), where a later call replaces an earlier one. "Shown" hides the whole line; "Enabled" greys the field. Both are on top of the mode.

Automatic changes without a question while a page is refreshed: `enable_arc_fitting` = off when `max_volumetric_extrusion_rate_slope` > 0; `max_volumetric_extrusion_rate_slope_segment_length` = 1 when below 0.5; `fill_multiline` = 1 when the pattern does not support it; `overhang_reverse_threshold` = 0 % when `overhang_reverse_internal_only`; `support_style` = Default when it does not fit `support_type`, and in Simple mode at every change of `support_type`; `wipe_tower_wall_type` = Rectangle when it is Cone on `bbl`; `detect_overhang_wall` = on when support is switched on; `support_filament` / `support_interface_filament` reset when higher than the number of filaments; `enable_wrapping_detection` = off without `wrappingDetection`; `P.manual_filament_change` and `P.purge_in_prime_tower` = off without `semm`; `P.input_shaping_type` = first allowed type when the flavor does not know it; `filament_diameter` ↔ `pellet_flow_coefficient` follow each other; `thumbnails_format` follows the first format in `thumbnails`.

### 9.1 Process (Global)

Pages: Quality, Strength, Speed, Support, Multimaterial, Others. A Dependencies page is commented out (`Tab.cpp:2762`).

`support_style` offers Default, Grid, Snug for normal support and Default, Tree Slim, Tree Strong, Tree Hybrid, Organic for tree support (`Tab.cpp:2813-2832`). `wipe_tower_wall_type` offers Rectangle and Rib on `bbl`, and Cone too elsewhere.

`print_flow_ratio` is hidden on Global: `ParamsPanel.cpp:630-638` hides the line whenever a tab becomes active. It is visible on object, part and layer pages.

#### P.1 Quality (품질) · icon `custom-gcode_quality` · Tab.cpp:2303


**Layer height** (레이어 높이) · icon `param_layer_height`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Layer height | 레이어 높이 | `layer_height` | text | mm | 0.2 | 0 … ∞ | simple |  |  |
| First layer height | 초기 레이어 높이 | `initial_layer_print_height` | text | mm | 0.2 | 0 … ∞ | simple |  |  |

**Line width** (선 너비) · icon `param_line_width`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Default | 기본값 | `line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  |  |
| First layer | 초기 레이어 | `initial_layer_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  |  |
| Outer wall | 외벽 | `outer_wall_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  | walls |
| Inner wall | 내벽 | `inner_wall_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  | walls \|\| skirt \|\| brim |
| Top surface | 상단 표면 | `top_surface_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  | topShell |
| Sparse infill | 드문 채우기 | `sparse_infill_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  | infill \|\| solid |
| Internal solid infill | 꽉찬 내부 채우기 | `internal_solid_infill_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  |  |
| Support | 서포트 | `support_line_width` | text | mm or % | 0 | 0 … 1000 | advanced |  |  |

**Seam** (재봉선) · icon `param_seam`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Seam position | 재봉선 위치 | `seam_position` | combo |  | Aligned |  | simple |  | walls |
| Staggered inner seams | 엇갈린 내부 재봉선 | `staggered_inner_seams` | check box |  | off |  | advanced |  | walls |
| Seam gap | 재봉선 간격 | `seam_gap` | text | mm or % | 10% | 0 … ∞ | advanced |  |  |
| Scarf joint seam (beta) | 스카프 조인트 재봉선(베타) | `seam_slope_type` | combo |  | None |  | advanced |  | !spiral_mode |
| Conditional scarf joint | 조건부 스카프 조인트 | `seam_slope_conditional` | check box |  | off |  | advanced | scarf |  |
| Conditional angle threshold | 조건부 각도 임계값 | `scarf_angle_threshold` | spin | ° | 155 | 0 … 180 | advanced | scarf && seam_slope_conditional |  |
| Conditional overhang threshold | 조건부 오버행 임계값 | `scarf_overhang_threshold` | text | % | 40% | 0 … ∞ | advanced | scarf && seam_slope_conditional |  |
| Scarf joint speed | 스카프 조인트 속도 | `scarf_joint_speed` | text | mm/s or % | 100% | 1 … ∞ | advanced | scarf |  |
| Scarf start height | 스카프 시작 높이 | `seam_slope_start_height` | text | mm or % | 0 | 0 … ∞ | advanced | scarf |  |
| Scarf around entire wall | 전체 벽 주위에 스카프 | `seam_slope_entire_loop` | check box |  | off |  | advanced | scarf |  |
| Scarf length | 스카프 길이 | `seam_slope_min_length` | text | mm | 20 | 0 … ∞ | advanced | scarf | !seam_slope_entire_loop |
| Scarf steps | 스카프 단계 | `seam_slope_steps` | spin |  | 10 | 1 … ∞ | advanced | scarf |  |
| Scarf joint flow ratio | 스카프 조인트 압출량 비율 | `scarf_joint_flow_ratio` | text |  | 1 | 0 … 2 | expert | scarf |  |
| Scarf joint for inner walls | 내벽용 스카프 조인트 | `seam_slope_inner_walls` | check box |  | off |  | advanced | scarf |  |
| Role base wipe speed | 역할 기반 노즐 청소 속도 | `role_based_wipe_speed` | check box |  | on |  | advanced |  |  |
| Wipe speed | 노즐 청소 속도 | `wipe_speed` | text | mm/s or % | 80% | 0 … ∞ | advanced |  | !role_based_wipe_speed |
| Wipe on loops | 루프에서 노즐 청소 | `wipe_on_loops` | check box |  | off |  | advanced |  |  |
| Wipe before external loop | 외부 루프 전 닦아내기 | `wipe_before_external_loop` | check box |  | off |  | advanced |  |  |

**Precision** (정밀도) · icon `param_precision`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Slice gap closing radius | 슬라이스 간격 폐쇄 반경 | `slice_closing_radius` | text | mm | 0.049 | 0 … ∞ | advanced |  |  |
| Resolution | 해상도 | `resolution` | text | mm | 0.01 | 0 … ∞ | advanced |  |  |
| Arc fitting | 원호 맞춤 | `enable_arc_fitting` | check box |  | off |  | advanced |  | max_volumetric_extrusion_rate_slope == 0 (forced off when > 0) |
| X-Y hole compensation | X-Y 구멍 보정 | `xy_hole_compensation` | text | mm | 0 |  | advanced |  |  |
| X-Y contour compensation | X-Y 윤곽 보상 | `xy_contour_compensation` | text | mm | 0 |  | advanced |  |  |
| Elephant foot compensation | 코끼리 발 보정 | `elefant_foot_compensation` | text | mm | 0 | 0 … ∞ | advanced |  |  |
| Elephant foot layers density | 엘리펀트 풋 층 밀도 | `elefant_foot_layers_density` | text | % | 100% | 50 … 100 | expert |  |  |
| Elephant foot compensation layers | 코끼리 발 보정 레이어 | `elefant_foot_compensation_layers` | spin | layers | 1 | 1 … ∞ | advanced | elefant_foot_compensation > 0 \|\| elefant_foot_layers_density < 100% |  |
| Precise wall | 정밀한 벽 | `precise_outer_wall` | check box |  | on |  | simple |  |  |
| Precise Z height | 정확한 Z 높이 | `precise_z_height` | check box |  | off |  | advanced |  |  |
| Convert holes to polyholes | 구멍을 폴리홀로 변환 | `hole_to_polyhole` | check box |  | off |  | advanced |  |  |
| Polyhole detection margin | 폴리홀 감지 마진 | `hole_to_polyhole_threshold` | text | mm or % | 0.01 |  | advanced | hole_to_polyhole |  |
| Polyhole twist | 폴리홀 회전 | `hole_to_polyhole_twisted` | check box |  | on |  | advanced | hole_to_polyhole |  |

**Ironing** (다림질) · icon `param_ironing`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Ironing Type | 다림질 유형 | `ironing_type` | combo |  | No ironing |  | advanced |  |  |
| Ironing Pattern | 다림질 패턴 | `ironing_pattern` | combo |  | Rectilinear |  | advanced | ironing |  |
| Ironing flow | 다림질 압출량 | `ironing_flow` | text | % | 10% | 0 … 100 | advanced | ironing |  |
| Ironing line spacing | 다림질 선 간격 | `ironing_spacing` | text | mm | 0.1 | 0 … 1 | advanced | ironing |  |
| Ironing inset | 다림질 삽입 | `ironing_inset` | text | mm | 0 | 0 … 100 | advanced | ironing |  |
| Ironing angle offset | 다림질 각도 오프셋 | `ironing_angle` | text | ° | 0 | 0 … 359 | advanced | ironing | ironing && ironing_pattern == rectilinear |
| Fixed ironing angle | 다림질 각도 고정 | `ironing_angle_fixed` | check box |  | off |  | advanced | ironing | ironing && ironing_pattern == rectilinear |

**Z Contouring** · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Z contouring enabled | Z 윤곽 사용 | `zaa_enabled` | check box |  | off |  | expert |  |  |
| Minimize wall height angle | 벽 높이 최소화 각도 | `zaa_minimize_perimeter_height` | text | ° | 0 | 0 … 90 | expert | zaa_enabled |  |
| Minimum z height | 최소 Z 높이 | `zaa_min_z` | text | mm | 0.05 | 0 … 100 | expert | zaa_enabled |  |
| Don't alternate fill direction | 채우기 방향 번갈아 바꾸지 않기 | `zaa_dont_alternate_fill_direction` | check box |  | off |  | expert | zaa_enabled |  |

**Wall generator** (벽 생성기) · icon `param_wall_generator`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Wall generator | 벽 생성기 | `wall_generator` | combo |  | Arachne |  | advanced |  |  |
| Wall transitioning threshold angle | 벽 변환 임계값 | `wall_transition_angle` | text | ° | 10 | 1 … 59 | advanced | arachne |  |
| Wall transitioning filter margin | 벽 변환 필터 마진 | `wall_transition_filter_deviation` | text | % | 25% | 0 … ∞ | advanced | arachne |  |
| Wall transition length | 벽 변환 길이 | `wall_transition_length` | text | % | 100% | 0 … ∞ | advanced | arachne |  |
| Wall distribution count | 벽 분포 수 | `wall_distribution_count` | spin |  | 1 | 1 … ∞ | advanced | arachne |  |
| First layer minimum wall width | 첫 레이어 최소 벽 너비 | `initial_layer_min_bead_width` | text | % | 85% | 0 … ∞ | advanced | arachne |  |
| Minimum wall width | 최소 벽 너비 | `min_bead_width` | text | % | 85% | 0 … ∞ | advanced | arachne |  |
| Minimum feature size | 최소 형상 크기 | `min_feature_size` | text | % | 25% | 0 … ∞ | advanced | arachne |  |
| Minimum wall length | 최소 벽 길이 | `min_length_factor` | text | mm | 0.5 | 0 … 25 | advanced | arachne |  |
| Maximum wall resolution | 최대 벽 해상도 | `wall_maximum_resolution` | text | mm | 0.5 | 0.005 … 0.5 | expert | arachne |  |
| Maximum wall deviation | 최대 벽 편차 | `wall_maximum_deviation` | text | mm | 0.025 | 0.005 … 0.05 | expert | arachne |  |

**Walls and surfaces** (벽과 표면) · icon `param_wall_surface`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Walls printing order | 벽 출력 순서 | `wall_sequence` | combo |  | Inner/Outer |  | advanced |  | walls |
| Print infill first | 채우기 먼저 출력 | `is_infill_first` | check box |  | off |  | advanced |  |  |
| Wall loop direction | 벽 루프 방향 | `wall_direction` | combo |  | Counter clockwise |  | advanced |  |  |
| Flow ratio | 압출량 비율 | `print_flow_ratio` | text |  | 1 | 0.01 … 2 | advanced | object, part and layer pages only |  |
| Top surface flow ratio | 상단 표면 압출량 비율 | `top_solid_infill_flow_ratio` | text |  | 1 | 0 … 2 | advanced |  |  |
| Bottom surface flow ratio | 하단 표면 압출량 비율 | `bottom_solid_infill_flow_ratio` | text |  | 1 | 0 … 2 | advanced |  |  |
| Set other flow ratios | 다른 유량 비율 설정 | `set_other_flow_ratios` | check box |  | off |  | advanced |  |  |
| First layer flow ratio | 첫 층 유량 비율 | `first_layer_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Outer wall flow ratio | 외벽 유량 비율 | `outer_wall_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Inner wall flow ratio | 내벽 유량 비율 | `inner_wall_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Overhang flow ratio | 오버행 유량 비율 | `overhang_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Sparse infill flow ratio | 드문 채우기 유량 비율 | `sparse_infill_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Internal solid infill flow ratio | 내부 솔리드 채우기 유량 비율 | `internal_solid_infill_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Gap fill flow ratio | 틈 채우기 유량 비율 | `gap_fill_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Support flow ratio | 서포트 유량 비율 | `support_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Support interface flow ratio | 서포트 접촉면 유량 비율 | `support_interface_flow_ratio` | text |  | 1 | 0 … 2 | advanced | set_other_flow_ratios |  |
| Only one wall on first layer | 하단 표면에 단일 벽 생성 | `only_one_wall_first_layer` | check box |  | off |  | simple |  |  |
| Only one wall on top surfaces | 상단 표면에 단일 벽 생성 | `only_one_wall_top` | check box |  | off |  | simple |  |  |
| One wall threshold | 단일 벽 임계값 | `min_width_top_surface` | text | mm or % | 300% | 0 … ∞ | advanced | only_one_wall_top \|\| (arachne && min_length_factor > 0.5) |  |
| Avoid crossing walls | 벽 가로지름 방지 | `reduce_crossing_wall` | check box |  | off |  | advanced |  |  |
| Avoid crossing walls - Max detour length | 벽 가로지름 방지 - 최대 우회 길이 | `max_travel_detour_distance` | text | mm or % | 0 | 0 … ∞ | advanced | reduce_crossing_wall |  |
| Small area flow compensation (beta) | 작은 영역 압출량 보상 (베타) | `small_area_infill_flow_compensation` | check box |  | off |  | advanced |  |  |
| Flow Compensation Model | 압출량 보상 모델 | `small_area_infill_flow_compensation_model` | multi-line text (code), 150px high |  | 0,0 /  0.2,0.4444 /  0.4,… |  | advanced | small_area_infill_flow_compensation |  |

**Bridging** (브릿지) · icon `param_bridge`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Bridge flow ratio | 브릿지 압출량 비율 | `bridge_flow` | text |  | 1 | 0 … 2 | advanced |  |  |
| Internal bridge flow ratio | 내부 브릿지 압출량 비율 | `internal_bridge_flow` | text |  | 1 | 0 … 2 | advanced |  |  |
| External bridge density | 외부 브릿지 밀도 | `bridge_density` | text | % | 100% | 10 … 120 | advanced |  |  |
| Internal bridge density | 내부 브릿지 밀도 | `internal_bridge_density` | text | % | 100% | 10 … 100 | advanced |  |  |
| Thick external bridges | 두꺼운 외부 브릿지 | `thick_bridges` | check box |  | off |  | advanced |  |  |
| Thick internal bridges | 두꺼운 내부 브릿지 | `thick_internal_bridges` | check box |  | on |  | advanced |  |  |
| Extra bridge layers (beta) | 추가 브릿지 레이어(베타) | `enable_extra_bridge_layer` | combo |  | Disabled |  | advanced |  |  |
| Filter out small internal bridges | 작은 내부 브릿지 필터링 | `dont_filter_internal_bridges` | combo |  | Filter |  | advanced |  |  |
| Bridge counterbore holes | 브릿지 카운터보어 구멍 | `counterbore_hole_bridging` | combo |  | None |  | advanced |  |  |

**Overhangs** (오버행) · icon `param_overhang`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Detect overhang walls |  | `detect_overhang_wall` | check box |  | on |  | advanced |  | walls |
| Make overhangs printable | 오버행 형상 변경 | `make_overhang_printable` | check box |  | off |  | advanced |  |  |
| Make overhangs printable - Maximum angle | 오버행 형상 변경 최대 각도 | `make_overhang_printable_angle` | text | ° | 55 | 0 … 90 | advanced | make_overhang_printable |  |
| Make overhangs printable - Hole area | 오버행 형상 변경 구멍 영역 | `make_overhang_printable_hole_size` | text | mm² | 0 | 0 … ∞ | advanced | make_overhang_printable |  |
| Extra perimeters on overhangs | 오버행 추가 둘레 | `extra_perimeters_on_overhangs` | check box |  | off |  | advanced |  | walls |
| Reverse on even | 짝수에 반전 | `overhang_reverse` | check box |  | off |  | advanced | !spiral_mode |  |
| Reverse only internal perimeters | 내부 둘레만 반전 | `overhang_reverse_internal_only` | check box |  | off |  | advanced | !spiral_mode && overhang_reverse |  |
| Reverse threshold | 반전 임계값 | `overhang_reverse_threshold` | text | mm or % | 50% | 0 … ∞ | advanced | detect_overhang_wall && !spiral_mode && overhang_reverse && !overhang_reverse_internal_only |  |

#### P.2 Strength (강도) · icon `custom-gcode_strength` · Tab.cpp:2435


**Walls** (벽) · icon `param_wall`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Wall loops | 벽 루프 | `wall_loops` | spin |  | 2 | 0 … 1000 | simple |  |  |
| Alternate extra wall | 대체 추가 벽 | `alternate_extra_wall` | check box |  | off |  | advanced |  |  |
| Detect thin walls |  | `detect_thin_wall` | check box |  | off |  | advanced |  | !arachne |

**Top/bottom shells** (상단/하단 쉘) · icon `param_shell`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Top shell layers | 상단 쉘 레이어 | `top_shell_layers` | spin | layers | 4 | 0 … ∞ | simple |  |  |
| Top shell thickness | 상단 쉘 두께 | `top_shell_thickness` | text | mm | 0.6 | 0 … ∞ | simple |  | !spiral_mode && topShell |
| Top surface density | 상단 표면 밀도 | `top_surface_density` | text | % | 100% | 0 … 100 | simple |  | topShell |
| Top surface pattern | 상단 표면 패턴 | `top_surface_pattern` | combo |  | Monotonic line |  | simple |  | topShell |
| Bottom shell layers | 하단 쉘 레이어 | `bottom_shell_layers` | spin | layers | 3 | 0 … ∞ | simple |  |  |
| Bottom shell thickness | 하단 쉘 두께 | `bottom_shell_thickness` | text | mm | 0 | 0 … ∞ | simple |  | !spiral_mode && bottomShell |
| Bottom surface density | 하단 표면 밀도 | `bottom_surface_density` | text | % | 100% | 10 … 100 | simple |  | bottomShell |
| Bottom surface pattern | 하단 표면 패턴 | `bottom_surface_pattern` | combo |  | Monotonic |  | simple |  | bottomShell |
| Top/Bottom solid infill/wall overlap | 상하단 솔리드 채우기/벽 겹침 | `top_bottom_infill_wall_overlap` | text | % | 25% |  | advanced |  |  |

**Infill** (채우기) · icon `param_infill`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Sparse infill density | 드문 채우기 밀도 | `sparse_infill_density` | text | % | 20% | 0 … 100 | simple |  |  |
| Fill Multiline | 여러 줄 채우기 | `fill_multiline` | spin |  | 1 | 1 … 10 | simple | infill | multilinePattern (else forced to 1) |
| Sparse infill pattern | 드문 채우기 패턴 | `sparse_infill_pattern` | combo |  | Cross Hatch |  | simple | infill |  |
| Sparse infill direction | 드문 채우기 방향 | `infill_direction` | text | ° | 45 | 0 … 360 | advanced | infill | sparse_infill_rotate_template == '' && !adaptivePattern |
| Sparse infill rotation template | 드문 채우기 회전 템플릿 | `sparse_infill_rotate_template` | text | ° |  |  | advanced | infill | !adaptivePattern |
| Skin infill density | 스킨 채우기 밀도 | `skin_infill_density` | text | % | 25% | 0 … 100 | advanced | sparse_infill_pattern == lockedzag |  |
| Skeleton infill density | 골격 채우기 밀도 | `skeleton_infill_density` | text | % | 25% | 0 … 100 | advanced | sparse_infill_pattern == lockedzag |  |
| Infill lock depth | 채우기 잠금 깊이 | `infill_lock_depth` | text | mm | 1 | 0 … 100 | advanced | sparse_infill_pattern == lockedzag |  |
| Skin infill depth | 스킨 채우기 깊이 | `skin_infill_depth` | text | mm | 2 | 0 … 100 | advanced | sparse_infill_pattern == lockedzag |  |
| Skin line width | 스킨 선 너비 | `skin_infill_line_width` | text | mm | 100% | 0 … ∞ | advanced | sparse_infill_pattern == lockedzag |  |
| Skeleton line width | 골격 선 너비 | `skeleton_infill_line_width` | text | mm | 100% | 0 … ∞ | advanced | sparse_infill_pattern == lockedzag |  |
| Symmetric infill Y axis | Y축 대칭 채우기 | `symmetric_infill_y_axis` | check box |  | off |  | advanced | sparse_infill_pattern in (zigzag, crosszag, lockedzag) |  |
| Infill shift step | 채우기 이동 간격 | `infill_shift_step` | text | mm | 0.4 | 0 … 10 | advanced | sparse_infill_pattern in (crosszag, lockedzag) |  |
| Lateral lattice angle 1 | 격자 각도 1 | `lateral_lattice_angle_1` | text | ° | -45 | -75 … 75 | advanced | sparse_infill_pattern == lateral-lattice |  |
| Lateral lattice angle 2 | 격자 각도 2 | `lateral_lattice_angle_2` | text | ° | 45 | -75 … 75 | advanced | sparse_infill_pattern == lateral-lattice |  |
| Infill overhang angle | 채우기 오버행 각도 | `infill_overhang_angle` | text | ° | 60 | 15 … 75 | advanced | sparse_infill_pattern == lateral-honeycomb |  |
| Maximum length of the infill anchor | 채우기 고정점 최대 길이 | `infill_anchor_max` | editable combo | mm or % | 20 |  | advanced | infill | sparse_infill_pattern != line |
| Sparse infill anchor length | 드문 채우기 고정점 길이 | `infill_anchor` | editable combo | mm or % | 400% |  | advanced | infill | sparse_infill_pattern != line && infill_anchor_max > 0 |
| Internal solid infill pattern | 꽉찬 내부 채우기 패턴 | `internal_solid_infill_pattern` | combo |  | Monotonic |  | simple |  | infill \|\| solid |
| Solid infill direction | 꽉찬 채우기 방향 | `solid_infill_direction` | text | ° | 45 | 0 … 360 | advanced |  | solid_infill_rotate_template == '' |
| Solid infill rotation template | 솔리드 채우기 회전 템플릿 | `solid_infill_rotate_template` | text | ° |  |  | advanced |  | infill \|\| solid |
| Apply gap fill | 간격 채우기 적용 | `gap_fill_target` | combo |  | Nowhere |  | advanced |  | infill \|\| solid |
| Filter out tiny gaps | 작은 간격 필터링 | `filter_out_gap_fill` | text | mm | 0 |  | advanced |  | infill \|\| solid |
| Infill/Wall overlap | 채우기/벽 겹치기 | `infill_wall_overlap` | text | % | 15% |  | advanced |  | infill \|\| solid |

**Advanced** (고급) · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Align infill direction to model | 채우기 방향을 모델에 맞추기 | `align_infill_direction_to_model` | check box |  | off |  | advanced |  |  |
| Insert solid layers | 솔리드 층 넣기 | `extra_solid_infills` | text |  |  |  | advanced |  |  |
| External bridge infill direction | 외부 브릿지 채우기 방향 | `bridge_angle` | text | ° | 0 | 0 … ∞ | advanced |  | infill \|\| solid |
| Internal bridge infill direction | 내부 브릿지 채우기 방향 | `internal_bridge_angle` | text | ° | 0 | 0 … ∞ | advanced |  | infill \|\| solid |
| Minimum sparse infill threshold | 최소 드문 채우기 임계값 | `minimum_sparse_infill_area` | text | mm² | 15 | 0 … ∞ | advanced | infill |  |
| Infill combination | 채우기 결합 | `infill_combination` | check box |  | off |  | advanced | infill |  |
| Infill combination - Max layer height | 채우기 조합 - 최대 레이어 높이 | `infill_combination_max_layer_height` | text | mm or % | 100% | 0 … ∞ | advanced | infill_combination && infill |  |
| Detect narrow internal solid infills |  | `detect_narrow_internal_solid_infill` | check box |  | on |  | advanced |  |  |
| Ensure vertical shell thickness | 수직 쉘 두께 확보 | `ensure_vertical_shell_thickness` | combo |  | All |  | advanced |  | walls |

#### P.3 Speed (속도) · icon `custom-gcode_speed` · Tab.cpp:2490


**First layer speed** (초기 레이어 속도) · icon `param_speed_first`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| First layer | 초기 레이어 | `initial_layer_speed` | text | mm/s | 30 | 1 … ∞ | advanced |  |  |
| First layer infill | 초기 레이어 채우기 | `initial_layer_infill_speed` | text | mm/s | 60 | 1 … ∞ | advanced |  |  |
| First layer travel speed | 초기 레이어 이동 속도 | `initial_layer_travel_speed` | text | mm/s or % | 100% | 1 … ∞ | advanced |  |  |
| Number of slow layers | 저속 레이어 수 | `slow_down_layers` | spin | layers | 0 | 0 … ∞ | advanced |  |  |

**Other layers speed** (다른 레이어 속도) · icon `param_speed`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Outer wall | 외벽 | `outer_wall_speed` | text | mm/s | 60 | 1 … ∞ | advanced |  | walls |
| Inner wall | 내벽 | `inner_wall_speed` | text | mm/s | 60 | 1 … ∞ | advanced |  | walls |
| Small perimeters | 작은 둘레 | `small_perimeter_speed` | text | mm/s or % | 50% | 1 … ∞ | advanced |  | walls |
| Small perimeters threshold | 작은 둘레 임계값 | `small_perimeter_threshold` | text | mm | 0 | 0 … ∞ | advanced |  | walls |
| Sparse infill | 드문 채우기 | `sparse_infill_speed` | text | mm/s | 100 | 1 … ∞ | advanced |  | infill \|\| solid |
| Internal solid infill | 꽉찬 내부 채우기 | `internal_solid_infill_speed` | text | mm/s | 100 | 1 … ∞ | advanced |  |  |
| Top surface | 상단 표면 | `top_surface_speed` | text | mm/s | 100 | 1 … ∞ | advanced |  | topShell |
| Gap infill | 간격 채우기 | `gap_infill_speed` | text | mm/s | 30 | 1 … ∞ | advanced |  | walls |
| Ironing speed | 다림질 속도 | `ironing_speed` | text | mm/s | 20 | 1 … ∞ | advanced | ironing \|\| supportIroning |  |
| Support | 서포트 | `support_speed` | text | mm/s | 80 | 1 … ∞ | advanced |  |  |
| Support interface | 서포트 접점 | `support_interface_speed` | text | mm/s | 80 | 1 … ∞ | advanced |  |  |

**Overhang speed** (오버행 속도) · icon `param_overhang_speed`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Slow down for overhang | 오버행에서 감속 | `enable_overhang_speed` | check box |  | on |  | advanced |  |  |
| Slow down for curled perimeters | 구부러진 둘레에서 감속 | `slowdown_for_curled_perimeters` | check box |  | on |  | advanced | enable_overhang_speed |  |
| **Overhang speed** | 오버행 속도 | (one line, 4 fields) | | | | | | | |
| ↳ 10% |  | `overhang_1_4_speed` | text | mm/s or % | 0 | 0 … ∞ | advanced | enable_overhang_speed |  |
| ↳ 25% |  | `overhang_2_4_speed` | text | mm/s or % | 0 | 0 … ∞ | advanced | enable_overhang_speed |  |
| ↳ 50% |  | `overhang_3_4_speed` | text | mm/s or % | 0 | 0 … ∞ | advanced | enable_overhang_speed |  |
| ↳ 75% |  | `overhang_4_4_speed` | text | mm/s or % | 0 | 0 … ∞ | advanced | enable_overhang_speed |  |
| **Bridge** | 브릿지 | (one line, 2 fields) | | | | | | | |
| ↳ External | 외부 | `bridge_speed` | text | mm/s | 25 | 1 … ∞ | advanced |  | infill \|\| solid |
| ↳ Internal | 내부 | `internal_bridge_speed` | text | mm/s or % | 150% | 1 … ∞ | advanced |  | infill \|\| solid |

**Travel speed** (이동 속도) · icon `param_travel_speed`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Travel | 이동 | `travel_speed` | text | mm/s | 120 | 1 … ∞ | advanced |  |  |

**Acceleration** (가속도) · icon `param_acceleration`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Normal printing | 일반 출력 | `default_acceleration` | text | mm/s² | 500 | 0 … ∞ | advanced |  |  |
| Outer wall | 외벽 | `outer_wall_acceleration` | text | mm/s² | 500 | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Inner wall | 내벽 | `inner_wall_acceleration` | text | mm/s² | 10000 | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Bridge | 브릿지 | `bridge_acceleration` | text | mm/s² or % | 50% | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Sparse infill | 드문 채우기 | `sparse_infill_acceleration` | text | mm/s² or % | 100% | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Internal solid infill | 꽉찬 내부 채우기 | `internal_solid_infill_acceleration` | text | mm/s² or % | 100% | 0 … ∞ | advanced |  | default_acceleration > 0 |
| First layer | 초기 레이어 | `initial_layer_acceleration` | text | mm/s² | 300 | 0 … ∞ | advanced |  | default_acceleration > 0 |
| First layer travel | 첫 층 이동 | `initial_layer_travel_acceleration` | text | mm/s² or % | 100% | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Top surface | 상단 표면 | `top_surface_acceleration` | text | mm/s² | 500 | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Travel | 이동 | `travel_acceleration` | text | mm/s² | 10000 | 0 … ∞ | advanced |  | default_acceleration > 0 |
| Enable accel_to_decel | 가속/감속 활성화 | `accel_to_decel_enable` | check box |  | on |  | advanced | flavor == klipper |  |
| accel_to_decel | 가속/감속 | `accel_to_decel_factor` | text | % | 50% | 1 … 100 | advanced | flavor == klipper | accel_to_decel_enable |

**Jerk(XY)** (저크(XY)) · icon `param_jerk`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Junction Deviation | Junction Deviation | `default_junction_deviation` | text | mm | 0 | 0 … 0.3 | advanced | flavor == marlin2 | jd |
| Default | 기본값 | `default_jerk` | text | mm/s | 0 | 0 … ∞ | advanced |  | !jd |
| Outer wall | 외벽 | `outer_wall_jerk` | text | mm/s | 9 | 0 … ∞ | advanced | !jd | default_jerk > 0 |
| Inner wall | 내벽 | `inner_wall_jerk` | text | mm/s | 9 | 0 … ∞ | advanced | !jd | default_jerk > 0 |
| Infill | 채우기 | `infill_jerk` | text | mm/s | 9 | 0 … ∞ | advanced | !jd | default_jerk > 0 |
| Top surface | 상단 표면 | `top_surface_jerk` | text | mm/s | 9 | 0 … ∞ | advanced | !jd | default_jerk > 0 |
| First layer | 초기 레이어 | `initial_layer_jerk` | text | mm/s | 9 | 0 … ∞ | advanced | !jd | default_jerk > 0 |
| First layer travel | 첫 층 이동 | `initial_layer_travel_jerk` | text | mm/s or % | 100% | 0 … ∞ | advanced | !jd | default_jerk > 0 |
| Travel | 이동 | `travel_jerk` | text | mm/s | 12 | 0 … ∞ | advanced | !jd | default_jerk > 0 |

**Advanced** (고급) · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Extrusion rate smoothing | 유연한 압출량 | `max_volumetric_extrusion_rate_slope` | text | mm³/s² | 0 | 0 … ∞ | advanced |  |  |
| Smoothing segment length | 유연 분할 길이 | `max_volumetric_extrusion_rate_slope_segment_length` | text | mm | 3 | 0.5 … 5 | advanced | max_volumetric_extrusion_rate_slope > 0 |  |
| Apply only on external features | 외부 기능에만 적용 | `extrusion_rate_smoothing_external_perimeter_only` | check box |  | off |  | advanced | max_volumetric_extrusion_rate_slope > 0 |  |

#### P.4 Support (서포트) · icon `custom-gcode_support` · Tab.cpp:2558


**Support** (서포트) · icon `param_support`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Enable support | 서포트 사용 | `enable_support` | check box |  | off |  | simple |  |  |
| Type | 유형 | `support_type` | combo |  | Normal (auto) |  | simple |  | support |
| Style | 모양 | `support_style` | combo |  | Default (Grid/Organic) |  | advanced |  | support |
| Threshold angle | 임계값 각도 | `support_threshold_angle` | spin | ° | 30 | 0 … 90 | simple |  | support && autoSupport |
| Threshold overlap | 임계값 중복 | `support_threshold_overlap` | text | mm or % | 50% | 0 … 100 | simple | !tree | support && autoSupport && support_threshold_angle == 0 |
| First layer density | 초기 레이어 밀도 | `raft_first_layer_density` | text | % | 90% | 10 … 100 | advanced |  | support |
| First layer expansion | 초기 레이어 확장 | `raft_first_layer_expansion` | text | mm | 2 | 0 … ∞ | advanced |  | support && (!normalTree \|\| support_style == tree_hybrid \|\| raft) |
| On build plate only | 빌드 플레이트에만 생성 | `support_on_build_plate_only` | check box |  | off |  | simple |  | support |
| Support critical regions only | 위험한 지역에만 생성 | `support_critical_regions_only` | check box |  | off |  | advanced | tree && autoSupport | support |
| Ignore small overhangs | 작은 오버행 무시 | `support_remove_small_overhang` | check box |  | on |  | advanced |  |  |

**Raft** (라프트) · icon `param_raft`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Raft layers | 라프트 레이어 | `raft_layers` | spin | layers | 0 | 0 … 100 | advanced |  |  |
| Raft contact Z distance | 라프트 접점 Z 거리 | `raft_contact_distance` | text | mm | 0.1 | 0 … ∞ | advanced | raft && !(support && support_top_z_distance == 0) |  |

**Support filament** (서포트 필라멘트) · icon `param_support_filament`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Support/raft base | 서포트/라프트 기본 | `support_filament` | filament list (Default, then each filament) |  | 0 | 0 … ∞ | simple |  | support \|\| skirt |
| Support/raft interface | 서포트/라프트 접점 | `support_interface_filament` | filament list (Default, then each filament) |  | 0 | 0 … ∞ | simple |  | support && supportInterface |
| Avoid interface filament for base | 베이스용 인터페이스 필라멘트 줄이기 | `support_interface_not_for_body` | check box |  | on |  | simple | support_interface_filament != 0 && support_filament == 0 | support |

**Support ironing** · icon `param_ironing`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Ironing Support Interface | 서포트 접촉면 다림질 | `support_ironing` | check box |  | off |  | advanced |  | raft \|\| (support && support_interface_top_layers > 0) |
| Support Ironing Pattern | 서포트 다림질 패턴 | `support_ironing_pattern` | combo |  | Rectilinear |  | advanced | supportIroning |  |
| Support Ironing flow | 서포트 다림질 유량 | `support_ironing_flow` | text | % | 10% | 0 … 100 | advanced | supportIroning |  |
| Support Ironing line spacing | 서포트 다림질 선 간격 | `support_ironing_spacing` | text | mm | 0.1 | 0 … 1 | advanced | supportIroning |  |

**Advanced** (고급) · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Top Z distance | 상단 Z 거리 | `support_top_z_distance` | text | mm | 0.2 | 0 … ∞ | advanced |  | support |
| Bottom Z distance | 하단 Z 거리 | `support_bottom_z_distance` | text | mm | 0.2 | 0 … ∞ | advanced |  | support |
| Support wall loops | 서포트 벽 루프 | `tree_support_wall_count` | spin |  | 0 | 0 … 2 | advanced |  |  |
| Base pattern | 기본 패턴 | `support_base_pattern` | combo |  | Default |  | advanced |  | support |
| Base pattern spacing | 기본 패턴 간격 | `support_base_pattern_spacing` | text | mm | 2.5 | 0 … ∞ | advanced |  | support |
| Pattern angle | 패턴 각도 | `support_angle` | text | ° | 0 | 0 … 359 | advanced |  | support |
| Top interface layers | 상단 접점 레이어 | `support_interface_top_layers` | editable combo | layers | 3 | 0 … ∞ | advanced |  | support |
| Bottom interface layers | 하단 접점 레이어 | `support_interface_bottom_layers` | editable combo | layers | 0 | -1 … ∞ | advanced |  | support |
| Interface pattern | 접점 패턴 | `support_interface_pattern` | combo |  | Default |  | advanced |  | support |
| Top interface spacing | 상단 접점 선 간격 | `support_interface_spacing` | text | mm | 0.5 | 0 … ∞ | advanced |  | support && supportInterface && !supportIroning |
| Bottom interface spacing | 하단 접점 선 간격 | `support_bottom_interface_spacing` | text | mm | 0.5 | 0 … ∞ | advanced |  | support && supportInterface |
| Normal Support expansion | 일반 서포트 확장 | `support_expansion` | text | mm | 0 |  | advanced |  | support |
| Support/object XY distance | 서포트/객체 XY 거리 | `support_object_xy_distance` | text | mm | 0.35 | 0 … 10 | advanced |  | support |
| Support/object first layer gap | 서포트/객체 첫 번째 레이어 간격 | `support_object_first_layer_gap` | text | mm | 0.2 | 0 … 10 | advanced |  | support |
| Don't support bridges | 브릿지에서 서포트 사용안함 | `bridge_no_support` | check box |  | off |  | advanced | !tree | support |
| Max bridge length | 최대 브릿지 길이 | `max_bridge_length` | text | mm | 10 | 0 … ∞ | advanced | tree | support |
| Independent support layer height | 독립적 서포트 레이어 높이 | `independent_support_layer_height` | check box |  | on |  | advanced | support && !organic | support |

**Tree supports** (트리 서포트) · icon `param_support_tree`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Tip Diameter | 노즐 직경 | `tree_support_tip_diameter` | text | mm | 0.8 | 0.1 … 100 | advanced | organic |  |
| Tree support branch distance | 트리 서포트 가지 거리 | `tree_support_branch_distance` | text | mm | 5 | 1 … 10 | advanced | normalTree |  |
| Tree support branch distance | 트리 서포트 가지 거리 | `tree_support_branch_distance_organic` | text | mm | 1 | 1 … 10 | advanced | organic |  |
| Branch Density | 가지 밀도 | `tree_support_top_rate` | text | % | 30% | 5 … ∞ | advanced | organic |  |
| Tree support branch diameter | 트리 서포트 가지 직경 | `tree_support_branch_diameter` | text | mm | 5 | 1 … 10 | advanced | normalTree |  |
| Tree support branch diameter | 트리 서포트 가지 직경 | `tree_support_branch_diameter_organic` | text | mm | 2 | 1 … 10 | advanced | organic |  |
| Branch Diameter Angle | 가지 직경 각도 | `tree_support_branch_diameter_angle` | text | ° | 5 | 0 … 15 | advanced | organic |  |
| Tree support branch angle | 트리 서포트 가지 각도 | `tree_support_branch_angle` | text | ° | 40 | 0 … 60 | advanced | normalTree |  |
| Tree support branch angle | 트리 서포트 가지 각도 | `tree_support_branch_angle_organic` | text | ° | 40 | 0 … 60 | advanced | organic |  |
| Preferred Branch Angle | 선호하는 가지 각도 | `tree_support_angle_slow` | text | ° | 25 | 10 … 85 | advanced | organic |  |
| Auto brim width | 트리 서포트 자동 브림 너비 | `tree_support_auto_brim` | check box |  | on |  | simple | normalTree |  |
| Tree support brim width | 트리 서포트 브림 너비 | `tree_support_brim_width` | text |  | 3 | 0 … ∞ | simple | normalTree | tree && !tree_support_auto_brim |

#### P.5 Multimaterial (다중 재료) · icon `custom-gcode_multi_material` · Tab.cpp:2625


**Prime tower** (프라임 타워) · icon `param_tower`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Enable | 활성화 | `enable_prime_tower` | check box |  | off |  | simple |  |  |
| Skip points | 시작점 건너뛰기 | `prime_tower_skip_points` | check box |  | on |  | advanced | tower |  |
| Enable tower interface features | 타워 접촉면 기능 사용 | `enable_tower_interface_features` | check box |  | off |  | advanced | tower |  |
| Cool down from interface boost during prime tower | 프라임 타워에서 접촉면 온도 올림 식히기 | `enable_tower_interface_cooldown_during_tower` | check box |  | off |  | advanced | tower && enable_tower_interface_features |  |
| Internal ribs | 내부 리브 | `prime_tower_enable_framework` | check box |  | off |  | advanced | tower |  |
| Width | 너비 | `prime_tower_width` | text | mm | 60 | 2 … ∞ | simple | tower | tower && (type2 \|\| wipe_tower_wall_type == rib) |
| Prime volume | 프라임양 | `prime_volume` | text | mm³ | 45 | 1 … ∞ | simple | tower && (!P.purge_in_prime_tower \|\| !semm) |  |
| Brim width | 브림 너비 | `prime_tower_brim_width` | editable combo | mm | 3 | -1 … ∞ | advanced | tower |  |
| Infill gap | 채우기 간격 | `prime_tower_infill_gap` | text | % | 150% | 100 … ∞ | advanced | tower |  |
| Wipe tower rotation angle | 프라임 타워 회전 각도 | `wipe_tower_rotation_angle` | text | ° | 0 |  | advanced | tower && type2 |  |
| Maximal bridging distance | 최대 브릿지 거리 | `wipe_tower_bridging` | text | mm | 10 |  | advanced | tower && type2 |  |
| Wipe tower purge lines spacing | 프라임 타워 청소 선 간격 | `wipe_tower_extra_spacing` | text | % | 100% | 100 … 300 | advanced | tower && type2 |  |
| Extra flow for purging | 퍼지를 위한 추가 흐름 | `wipe_tower_extra_flow` | text | % | 100% | 100 … 300 | advanced | tower && type2 |  |
| Maximum wipe tower print speed | 프라임 타워 최대 속도 | `wipe_tower_max_purge_speed` | text | mm/s | 90 | 10 … ∞ | advanced | tower && type2 |  |
| Wall type | 벽 종류 | `wipe_tower_wall_type` | combo |  | Rectangle |  | advanced | tower |  |
| Stabilization cone apex angle | 안정화 원뿔 정점 각도 | `wipe_tower_cone_angle` | text | ° | 30 | 0 … 90 | advanced | tower && type2 && wipe_tower_wall_type == cone |  |
| Extra rib length | 추가 리브 길이 | `wipe_tower_extra_rib_length` | text | mm | 0 | -∞ … 300 | advanced | tower && wipe_tower_wall_type == rib |  |
| Rib width | 리브 너비 | `wipe_tower_rib_width` | text | mm | 8 | 0 … 300 | advanced | tower && wipe_tower_wall_type == rib |  |
| Fillet wall | 필렛 벽 | `wipe_tower_fillet_wall` | check box |  | on |  | advanced | tower && wipe_tower_wall_type == rib |  |
| No sparse layers (beta) | 희소 레이어 없음(베타) | `wipe_tower_no_sparse_layers` | check box |  | off |  | advanced | tower && type2 |  |
| Prime all printing extruders | 모든 활성화된 압출기 프라이밍 | `single_extruder_multi_material_priming` | check box |  | off |  | advanced | !semm && tower && type2 |  |

**Filament for Features** (기능용 필라멘트) · icon `param_filament_for_features`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Walls | 벽 | `wall_filament` | filament list (each filament) |  | 1 | 1 … ∞ | advanced | !semm | walls \|\| brim |
| Infill | 채우기 | `sparse_infill_filament` | filament list (each filament) |  | 1 | 1 … ∞ | advanced | !semm |  |
| Solid infill | 솔리드 채우기 | `solid_infill_filament` | filament list (each filament) |  | 1 | 1 … ∞ | advanced | !semm | infill \|\| solid |
| Wipe tower | 프라임 타워 | `wipe_tower_filament` | filament list (Default, then each filament) |  | 0 | 0 … ∞ | advanced | !semm |  |

**Ooze prevention** (흘러내림 방지) · icon `param_ooze_prevention`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Enable | 활성화 | `ooze_prevention` | check box |  | off |  | advanced |  | !semm |
| Temperature variation | 온도 가변 | `standby_temperature_delta` | spin | ∆℃ | -5 | -1500 … 1500 | advanced | ooze_prevention |  |
| Preheat time | 예열시간 | `preheat_time` | text | s | 30 | 0 … 120 | advanced | ooze_prevention |  |
| Preheat steps | 예열 단계 | `preheat_steps` | spin |  | 1 | 1 … 10 | develop | ooze_prevention && preheat_steps > 0 |  |

**Flush options** (버리기 옵션) · icon `param_flush`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Flush into objects' infill | 객체의 채우기에서 버리기 | `flush_into_infill` | check box |  | off |  | simple |  | tower |
| Flush into this object | 객체에서 버리기 | `flush_into_objects` | check box |  | off |  | simple | object, part and layer pages only | tower |
| Flush into objects' support | 객체의 서포트에서 버리기 | `flush_into_support` | check box |  | on |  | simple |  | tower |

**Advanced** (고급) · icon `advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Use beam interlocking | 인터로킹 빔 사용 | `interlocking_beam` | check box |  | off |  | advanced |  |  |
| Interface shells | 접점 쉘 | `interface_shells` | check box |  | off |  | advanced |  |  |
| Maximum width of a segmented region | 분할된 영역의 최대 너비 | `mmu_segmented_region_max_width` | text | mm | 0 | 0 … ∞ | advanced |  |  |
| Interlocking depth of a segmented region | 분할된 영역의 연동 깊이 | `mmu_segmented_region_interlocking_depth` | text | mm | 0 | 0 … ∞ | advanced | !interlocking_beam |  |
| Interlocking beam width | 인터로킹 빔 너비 | `interlocking_beam_width` | text | mm | 0.8 | 0.01 … ∞ | advanced | interlocking_beam |  |
| Interlocking direction | 맞물림 방향 | `interlocking_orientation` | text | ° | 22.5 | 0 … 360 | advanced | interlocking_beam |  |
| Interlocking beam layers | 인터로킹 빔 레이어 수 | `interlocking_beam_layer_count` | spin |  | 2 | 1 … ∞ | advanced | interlocking_beam |  |
| Interlocking depth | 맞물림 깊이 | `interlocking_depth` | spin |  | 2 | 1 … ∞ | advanced | interlocking_beam |  |
| Interlocking boundary avoidance | 맞물림 방지 거리 | `interlocking_boundary_avoidance` | spin |  | 2 | 0 … ∞ | advanced | interlocking_beam |  |

#### P.6 Others (기타) · icon `custom-gcode_other` · Tab.cpp:2676


**Skirt** (스커트) · icon `param_skirt`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Skirt loops | 스커트 루프 | `skirt_loops` | spin |  | 1 | 0 … 10 | simple |  |  |
| Skirt type | 스커트 유형 | `skirt_type` | combo |  | Combined |  | advanced |  | skirt |
| Skirt minimum extrusion length | 스커트 최소 돌출 길이 | `min_skirt_length` | text | mm | 0 | 0 … ∞ | advanced |  | skirt |
| Skirt distance | 스커트 거리 | `skirt_distance` | text | mm | 2 | 0 … 60 | advanced |  | skirt |
| Skirt start point | 스커트 시작점 | `skirt_start_angle` | text | ° | -135 | -180 … 180 | advanced |  | skirt |
| Skirt speed | 스커트 속도 | `skirt_speed` | text | mm/s | 50 | 0 … ∞ | advanced |  | skirt |
| Skirt height | 스커트 높이 | `skirt_height` | spin | layers | 1 | -∞ … 10000 | simple |  | skirt && draft_shield != enabled |
| Draft shield | 드래프트 실드 | `draft_shield` | combo |  | Disabled |  | advanced |  | skirt |
| Single loop after first layer | 첫 층 이후 한 바퀴만 | `single_loop_draft_shield` | check box |  | off |  | advanced | skirt |  |

**Brim** (브림) · icon `param_adhension`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Brim type | 브림 유형 | `brim_type` | combo |  | Auto |  | simple |  |  |
| Brim width | 브림 너비 | `brim_width` | text | mm | 0 | 0 … 100 | simple |  | brim_type not in (no_brim, auto_brim, painted) |
| Brim-object gap | 브림-객체 간격 | `brim_object_gap` | text | mm | 0 | 0 … 2 | advanced |  | brim |
| Brim flow ratio | 브림 유량 비율 | `brim_flow_ratio` | text |  | 1 | 0 … 2 | advanced |  | brim |
| Brim follows compensated outline | 브림는 보상된 아웃라인을 따릅니다. | `brim_use_efc_outline` | check box |  | off |  | advanced |  | brim |
| Combine brims | 브림 합치기 | `combine_brims` | check box |  | off |  | advanced |  | brim |
| Brim ear max angle | 브림 귀 최대 각도 | `brim_ears_max_angle` | text | ° | 125 | 0 … 180 | advanced | brim_type == brim_ears | brim_width > 0 |
| Brim ear detection radius | 브림 귀 감지 반경 | `brim_ears_detection_length` | text | mm | 1 | 0 … ∞ | advanced | brim_type == brim_ears | brim_width > 0 |

**Special mode** (특수 모드) · icon `param_special`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Slicing Mode | 슬라이싱 모드 | `slicing_mode` | combo |  | Regular |  | advanced |  |  |
| Print sequence | 출력 순서 | `print_sequence` | combo |  | By layer |  | simple |  |  |
| Intra-layer order | 레이어 내 순서 | `print_order` | combo |  | Default |  | advanced |  | print_sequence != by object |
| Spiral vase | 나선형 꽃병 모드 | `spiral_mode` | check box |  | off |  | simple |  |  |
| Smooth Spiral | 부드러운 나선형 | `spiral_mode_smooth` | check box |  | off |  | simple | spiral_mode |  |
| Max XY Smoothing | 최대 XY 스무딩 | `spiral_mode_max_xy_smoothing` | text | mm or % | 200% | 0 … 1000 | advanced | spiral_mode && spiral_mode_smooth |  |
| Spiral starting flow ratio | 나선형 시작 유량비 | `spiral_starting_flow_ratio` | text |  | 0 | 0 … 1 | advanced | spiral_mode |  |
| Spiral finishing flow ratio | 나선형 종료 유량비 | `spiral_finishing_flow_ratio` | text |  | 0 | 0 … 1 | advanced | spiral_mode |  |
| Timelapse | 타임랩스 | `timelapse_type` | combo |  | Traditional |  | simple | bbl |  |
| Enable clumping detection | 뭉침 감지 사용 | `enable_wrapping_detection` | check box |  | off |  | advanced | wrappingDetection |  |

**Fuzzy Skin** (퍼지 스킨) · icon `fuzzy_skin`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Fuzzy Skin | 퍼지 스킨 | `fuzzy_skin` | combo |  | Disabled |  | simple |  |  |
| Fuzzy skin generator mode | 퍼지 스킨 생성 방식 | `fuzzy_skin_mode` | combo |  | Displacement |  | simple | fuzzy |  |
| Fuzzy skin noise type | 퍼지 스킨 노이즈 유형 | `fuzzy_skin_noise_type` | combo |  | Classic |  | simple | fuzzy |  |
| Fuzzy skin point distance | 퍼지 스킨 지점 거리 | `fuzzy_skin_point_distance` | text | mm | 0.3 | 0.01 … 5 | simple | fuzzy |  |
| Fuzzy skin thickness | 퍼지 스킨 두께 | `fuzzy_skin_thickness` | text | mm | 0.2 | 0 … 2 | simple | fuzzy |  |
| Fuzzy skin feature size | 퍼지 스킨 피처 크기 | `fuzzy_skin_scale` | text | mm | 1 | 0.1 … 500 | advanced | fuzzy && fuzzy_skin_noise_type not in (classic, ripple) |  |
| Fuzzy Skin Noise Octaves | 퍼지 스킨 노이즈 옥타브 | `fuzzy_skin_octaves` | spin |  | 4 | 1 … 10 | advanced | fuzzy && fuzzy_skin_noise_type not in (classic, voronoi, ripple) |  |
| Fuzzy skin noise persistence | 퍼지 스킨 노이즈 지속성 | `fuzzy_skin_persistence` | text |  | 0.5 | 0.01 … 1 | advanced | fuzzy && fuzzy_skin_noise_type in (perlin, billow) |  |
| Number of ripples per layer | 층당 물결 수 | `fuzzy_skin_ripples_per_layer` | spin |  | 15 | 1 … ∞ | advanced | fuzzy && fuzzy_skin_noise_type == ripple |  |
| Ripple offset | 물결 위상 이동 | `fuzzy_skin_ripple_offset` | text | % | 50% | 0 … 100 | advanced | fuzzy && fuzzy_skin_noise_type == ripple |  |
| Layers between ripple offset | 물결 위상 이동 간격 층 수 | `fuzzy_skin_layers_between_ripple_offset` | spin |  | 1 | 1 … ∞ | advanced | fuzzy && fuzzy_skin_noise_type == ripple |  |
| Apply fuzzy skin to first layer | 첫 번째 레이어에 퍼지 스킨 적용 | `fuzzy_skin_first_layer` | check box |  | off |  | simple | fuzzy |  |

**G-code output** (Gcode 출력) · icon `param_gcode`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Reduce infill retraction | 채우기 후퇴 감소 | `reduce_infill_retraction` | check box |  | off |  | advanced |  |  |
| Add line number | 라인 번호 추가 | `gcode_add_line_number` | check box |  | off |  | develop |  |  |
| Verbose G-code | 상세한 Gcode | `gcode_comments` | check box |  | off |  | advanced |  |  |
| Label objects | 객체 이름표 | `gcode_label_objects` | check box |  | on |  | advanced |  |  |
| Exclude objects | 객체 제외 | `exclude_object` | check box |  | off |  | advanced |  |  |
| Filename format | 파일 이름 형식 | `filename_format` | text |  | {input_filename_base}_{fi… |  | advanced |  |  |

**Change extrusion role G-code** (압출 역할 Gcode 변경) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Change extrusion role G-code (process) | 압출 역할 변경 G-code (프로세스) | `process_change_extrusion_role_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Post-processing Scripts** (후처리 스크립트) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Post-processing Scripts | 후처리 스크립트 | `post_process` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Notes** (메모) · icon `note` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Configuration notes | 구성 메모 | `notes` | multi-line text, 250px high |  |  |  | advanced |  |  |

### 9.2 Plate (Objects, plate selected)

`Tab.cpp:3259-3288`. Only shown when a plate is selected in the object list. No preset bar.

#### L.1 Plate Settings (플레이트 설정) · icon `empty` · Tab.cpp:3275


**(no title)** · icon none

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Bed type | 베드 유형 | `curr_bed_type` | combo |  | Smooth Cool Plate |  | simple |  |  |
| Skirt start point | 스커트 시작점 | `skirt_start_angle` | text | ° | -135 | -180 … 180 | advanced |  | skirt |
| Print sequence | 출력 순서 | `print_sequence` | combo |  | By layer |  | simple |  |  |
| Spiral vase | 나선형 꽃병 모드 | `spiral_mode` | check box |  | off |  | simple |  |  |
| First layer filament sequence | 첫 번째 레이어 필라멘트 순서 | `first_layer_sequence_choice` | combo |  | Auto |  | simple |  |  |
| Other layers filament sequence | 다른 층 필라멘트 순서 | `other_layers_sequence_choice` | combo |  | Auto |  | simple |  |  |

- `curr_bed_type` starts from the global bed type, `print_sequence`, `spiral_mode` and `skirt_start_angle` from the process preset.
- Choosing **Customize** for a filament sequence starts with 1, 2, 3 … (other layers: from layer 2 to the end) and opens the plate settings dialog with only the two sequences visible.

**Plate settings dialog** (`PlateSettingsDialog.cpp:366-500`): 650 px wide, 30 px margins, labels Body_14 at the left, fields 240 px at the right, OK and Cancel. Bed type is disabled for printers that are not `bbl`. Customize shows a row of coloured numbered filaments to drag; "Other layer filament sequence" can hold several layer ranges with buttons to add and remove one. The web engine can name a plate (`rename_plate`); [engine] it keeps other plate settings of a loaded project but has no command to change them.

| Where | English | Korean |
|---|---|---|
| title / field | Plate name | 플레이트 이름 |
| field | Bed type | 베드 유형 |
| first choice | Same as Global Plate Type | 글로벌 플레이트 타입과 동일 |
| field | Print sequence | 출력 순서 |
| first choice | Same as Global Print Sequence | 전역 출력 순서와 동일 |
| field | Spiral vase | 나선형 꽃병 모드 |
| choices | Same as Global | 글로벌과 동일 |
|  | Enable | 활성화 |
|  | Disable | 비활성 |
| field | First layer filament sequence | 첫 번째 레이어 필라멘트 순서 |
| field | Other layer filament sequence | 다른 층 필라멘트 순서 |
| choices | Auto | 자동 |
|  | Customize | 사용자 정의 |

### 9.3 Object (Objects, object selected)

`Tab.cpp:2937-2964`: the Process pages, filtered to the options an object can have (`PrintObjectConfig` + `PrintRegionConfig`), empty groups and pages removed, plus a first page **Frequent** without group title. Labels, controls, modes and rules as in 9.1. `flush_into_objects` and `print_flow_ratio` show up here and not in 9.1.

- **Frequent**: (no title) → `layer_height`, `sparse_infill_density`, `wall_loops`, `enable_support`
- **Quality**: Layer height → `layer_height`; Line width → `line_width`, `outer_wall_line_width`, `inner_wall_line_width`, `top_surface_line_width`, `sparse_infill_line_width`, `internal_solid_infill_line_width`, `support_line_width`; Seam → `seam_position`, `staggered_inner_seams`, `seam_gap`, `seam_slope_type`, `seam_slope_conditional`, `scarf_angle_threshold`, `scarf_overhang_threshold`, `scarf_joint_speed`, `seam_slope_start_height`, `seam_slope_entire_loop`, `seam_slope_min_length`, `seam_slope_steps`, `scarf_joint_flow_ratio`, `seam_slope_inner_walls`, `role_based_wipe_speed`, `wipe_speed`, `wipe_on_loops`, `wipe_before_external_loop`; Precision → `slice_closing_radius`, `xy_hole_compensation`, `xy_contour_compensation`, `elefant_foot_compensation`, `elefant_foot_layers_density`, `elefant_foot_compensation_layers`, `precise_outer_wall`, `precise_z_height`, `hole_to_polyhole`, `hole_to_polyhole_threshold`, `hole_to_polyhole_twisted`; Ironing → `ironing_type`, `ironing_pattern`, `ironing_flow`, `ironing_spacing`, `ironing_inset`, `ironing_angle`, `ironing_angle_fixed`; Z Contouring → `zaa_enabled`, `zaa_minimize_perimeter_height`, `zaa_min_z`, `zaa_dont_alternate_fill_direction`; Wall generator → `wall_generator`, `wall_transition_angle`, `wall_transition_filter_deviation`, `wall_transition_length`, `wall_distribution_count`, `initial_layer_min_bead_width`, `min_bead_width`, `min_feature_size`, `min_length_factor`, `wall_maximum_resolution`, `wall_maximum_deviation`; Walls and surfaces → `wall_sequence`, `is_infill_first`, `wall_direction`, `print_flow_ratio`, `top_solid_infill_flow_ratio`, `bottom_solid_infill_flow_ratio`, `set_other_flow_ratios`, `first_layer_flow_ratio`, `outer_wall_flow_ratio`, `inner_wall_flow_ratio`, `overhang_flow_ratio`, `sparse_infill_flow_ratio`, `internal_solid_infill_flow_ratio`, `gap_fill_flow_ratio`, `support_flow_ratio`, `support_interface_flow_ratio`, `only_one_wall_first_layer`, `only_one_wall_top`, `min_width_top_surface`, `small_area_infill_flow_compensation`; Bridging → `bridge_flow`, `internal_bridge_flow`, `bridge_density`, `internal_bridge_density`, `thick_bridges`, `thick_internal_bridges`, `enable_extra_bridge_layer`, `dont_filter_internal_bridges`, `counterbore_hole_bridging`; Overhangs → `detect_overhang_wall`, `make_overhang_printable`, `make_overhang_printable_angle`, `make_overhang_printable_hole_size`, `extra_perimeters_on_overhangs`, `overhang_reverse`, `overhang_reverse_internal_only`, `overhang_reverse_threshold`
- **Strength**: Walls → `wall_loops`, `alternate_extra_wall`, `detect_thin_wall`; Top/bottom shells → `top_shell_layers`, `top_shell_thickness`, `top_surface_density`, `top_surface_pattern`, `bottom_shell_layers`, `bottom_shell_thickness`, `bottom_surface_density`, `bottom_surface_pattern`, `top_bottom_infill_wall_overlap`; Infill → `sparse_infill_density`, `fill_multiline`, `sparse_infill_pattern`, `infill_direction`, `sparse_infill_rotate_template`, `skin_infill_density`, `skeleton_infill_density`, `infill_lock_depth`, `skin_infill_depth`, `skin_infill_line_width`, `skeleton_infill_line_width`, `symmetric_infill_y_axis`, `infill_shift_step`, `lateral_lattice_angle_1`, `lateral_lattice_angle_2`, `infill_overhang_angle`, `infill_anchor_max`, `infill_anchor`, `internal_solid_infill_pattern`, `solid_infill_direction`, `solid_infill_rotate_template`, `gap_fill_target`, `filter_out_gap_fill`, `infill_wall_overlap`; Advanced → `align_infill_direction_to_model`, `extra_solid_infills`, `bridge_angle`, `internal_bridge_angle`, `minimum_sparse_infill_area`, `infill_combination`, `infill_combination_max_layer_height`, `detect_narrow_internal_solid_infill`, `ensure_vertical_shell_thickness`
- **Speed**: Other layers speed → `outer_wall_speed`, `inner_wall_speed`, `small_perimeter_speed`, `small_perimeter_threshold`, `sparse_infill_speed`, `internal_solid_infill_speed`, `top_surface_speed`, `gap_infill_speed`, `ironing_speed`, `support_speed`, `support_interface_speed`; Overhang speed → `enable_overhang_speed`, `slowdown_for_curled_perimeters`, `overhang_1_4_speed`, `overhang_2_4_speed`, `overhang_3_4_speed`, `overhang_4_4_speed`, `bridge_speed`, `internal_bridge_speed`; Acceleration → `default_acceleration`, `outer_wall_acceleration`, `inner_wall_acceleration`, `bridge_acceleration`, `sparse_infill_acceleration`, `internal_solid_infill_acceleration`, `initial_layer_acceleration`, `top_surface_acceleration`, `travel_acceleration`; Jerk(XY) → `default_junction_deviation`, `default_jerk`, `outer_wall_jerk`, `inner_wall_jerk`, `infill_jerk`, `top_surface_jerk`, `initial_layer_jerk`, `travel_jerk`
- **Support**: Support → `enable_support`, `support_type`, `support_style`, `support_threshold_angle`, `support_threshold_overlap`, `raft_first_layer_density`, `raft_first_layer_expansion`, `support_on_build_plate_only`, `support_critical_regions_only`, `support_remove_small_overhang`; Raft → `raft_layers`, `raft_contact_distance`; Support filament → `support_filament`, `support_interface_filament`, `support_interface_not_for_body`; Support ironing → `support_ironing`, `support_ironing_pattern`, `support_ironing_flow`, `support_ironing_spacing`; Advanced → `support_top_z_distance`, `support_bottom_z_distance`, `tree_support_wall_count`, `support_base_pattern`, `support_base_pattern_spacing`, `support_angle`, `support_interface_top_layers`, `support_interface_bottom_layers`, `support_interface_pattern`, `support_interface_spacing`, `support_bottom_interface_spacing`, `support_expansion`, `support_object_xy_distance`, `support_object_first_layer_gap`, `bridge_no_support`, `max_bridge_length`; Tree supports → `tree_support_tip_diameter`, `tree_support_branch_distance`, `tree_support_branch_distance_organic`, `tree_support_top_rate`, `tree_support_branch_diameter`, `tree_support_branch_diameter_organic`, `tree_support_branch_diameter_angle`, `tree_support_branch_angle`, `tree_support_branch_angle_organic`, `tree_support_angle_slow`, `tree_support_auto_brim`, `tree_support_brim_width`
- **Multimaterial**: Filament for Features → `wall_filament`, `sparse_infill_filament`, `solid_infill_filament`; Flush options → `flush_into_infill`, `flush_into_objects`, `flush_into_support`; Advanced → `interlocking_beam`, `interface_shells`, `mmu_segmented_region_max_width`, `mmu_segmented_region_interlocking_depth`, `interlocking_beam_width`, `interlocking_orientation`, `interlocking_beam_layer_count`, `interlocking_depth`, `interlocking_boundary_avoidance`
- **Others**: Skirt → `skirt_start_angle`; Brim → `brim_type`, `brim_width`, `brim_object_gap`, `brim_flow_ratio`, `brim_use_efc_outline`, `brim_ears_max_angle`, `brim_ears_detection_length`; Special mode → `slicing_mode`; Fuzzy Skin → `fuzzy_skin`, `fuzzy_skin_mode`, `fuzzy_skin_noise_type`, `fuzzy_skin_point_distance`, `fuzzy_skin_thickness`, `fuzzy_skin_scale`, `fuzzy_skin_octaves`, `fuzzy_skin_persistence`, `fuzzy_skin_ripples_per_layer`, `fuzzy_skin_ripple_offset`, `fuzzy_skin_layers_between_ripple_offset`, `fuzzy_skin_first_layer`

### 9.4 Part or modifier

Options of `PrintRegionConfig`:

- **Frequent**: (no title) → `sparse_infill_density`, `wall_loops`
- **Quality**: Line width → `outer_wall_line_width`, `inner_wall_line_width`, `top_surface_line_width`, `sparse_infill_line_width`, `internal_solid_infill_line_width`; Seam → `seam_gap`, `seam_slope_type`, `seam_slope_conditional`, `scarf_angle_threshold`, `scarf_overhang_threshold`, `scarf_joint_speed`, `seam_slope_start_height`, `seam_slope_entire_loop`, `seam_slope_min_length`, `seam_slope_steps`, `scarf_joint_flow_ratio`, `seam_slope_inner_walls`, `role_based_wipe_speed`, `wipe_speed`, `wipe_on_loops`, `wipe_before_external_loop`; Precision → `precise_outer_wall`, `hole_to_polyhole`, `hole_to_polyhole_threshold`, `hole_to_polyhole_twisted`; Ironing → `ironing_type`, `ironing_pattern`, `ironing_flow`, `ironing_spacing`, `ironing_inset`, `ironing_angle`, `ironing_angle_fixed`; Z Contouring → `zaa_enabled`, `zaa_minimize_perimeter_height`, `zaa_min_z`, `zaa_dont_alternate_fill_direction`; Walls and surfaces → `wall_sequence`, `is_infill_first`, `wall_direction`, `print_flow_ratio`, `top_solid_infill_flow_ratio`, `bottom_solid_infill_flow_ratio`, `first_layer_flow_ratio`, `outer_wall_flow_ratio`, `inner_wall_flow_ratio`, `overhang_flow_ratio`, `sparse_infill_flow_ratio`, `internal_solid_infill_flow_ratio`, `gap_fill_flow_ratio`, `only_one_wall_first_layer`, `only_one_wall_top`, `min_width_top_surface`, `small_area_infill_flow_compensation`; Bridging → `bridge_flow`, `internal_bridge_flow`, `bridge_density`, `counterbore_hole_bridging`; Overhangs → `detect_overhang_wall`, `make_overhang_printable`, `extra_perimeters_on_overhangs`, `overhang_reverse`, `overhang_reverse_internal_only`, `overhang_reverse_threshold`
- **Strength**: Walls → `wall_loops`, `alternate_extra_wall`, `detect_thin_wall`; Top/bottom shells → `top_shell_layers`, `top_shell_thickness`, `top_surface_density`, `top_surface_pattern`, `bottom_shell_layers`, `bottom_shell_thickness`, `bottom_surface_density`, `bottom_surface_pattern`, `top_bottom_infill_wall_overlap`; Infill → `sparse_infill_density`, `fill_multiline`, `sparse_infill_pattern`, `infill_direction`, `sparse_infill_rotate_template`, `skin_infill_density`, `skeleton_infill_density`, `infill_lock_depth`, `skin_infill_depth`, `skin_infill_line_width`, `skeleton_infill_line_width`, `symmetric_infill_y_axis`, `infill_shift_step`, `lateral_lattice_angle_1`, `lateral_lattice_angle_2`, `infill_overhang_angle`, `infill_anchor_max`, `infill_anchor`, `internal_solid_infill_pattern`, `solid_infill_direction`, `solid_infill_rotate_template`, `filter_out_gap_fill`, `infill_wall_overlap`; Advanced → `align_infill_direction_to_model`, `extra_solid_infills`, `bridge_angle`, `internal_bridge_angle`, `minimum_sparse_infill_area`, `infill_combination`, `infill_combination_max_layer_height`, `ensure_vertical_shell_thickness`
- **Speed**: Other layers speed → `outer_wall_speed`, `inner_wall_speed`, `small_perimeter_speed`, `small_perimeter_threshold`, `sparse_infill_speed`, `internal_solid_infill_speed`, `top_surface_speed`, `gap_infill_speed`, `ironing_speed`; Overhang speed → `enable_overhang_speed`, `slowdown_for_curled_perimeters`, `overhang_1_4_speed`, `overhang_2_4_speed`, `overhang_3_4_speed`, `overhang_4_4_speed`, `bridge_speed`, `internal_bridge_speed`
- **Multimaterial**: Filament for Features → `wall_filament`, `sparse_infill_filament`, `solid_infill_filament`
- **Others**: Fuzzy Skin → `fuzzy_skin`, `fuzzy_skin_mode`, `fuzzy_skin_noise_type`, `fuzzy_skin_point_distance`, `fuzzy_skin_thickness`, `fuzzy_skin_scale`, `fuzzy_skin_octaves`, `fuzzy_skin_persistence`, `fuzzy_skin_ripples_per_layer`, `fuzzy_skin_ripple_offset`, `fuzzy_skin_layers_between_ripple_offset`, `fuzzy_skin_first_layer`

### 9.5 Layer range

The part list plus `layer_height` (Frequent and Quality → Layer height). `layer_height` is always set for a range; it starts with the value of the object (`Tab.cpp:3487-3524`). [engine] the web engine keeps layer ranges of a loaded project but has no command to read or change them.

### 9.6 Filament (window Material settings)

`Tab.cpp:3867-4199`. Above the page, when the preset has values for more than one extruder variant, a segmented switch chooses the variant, for example `Direct Drive: Standard` | `Direct Drive: High Flow` (`Tab.cpp:7285-7365`, `Widgets/SwitchButton.cpp:392-430`): at least 20 px high, selected `#FF8F4A` with `#FFFFFE`, others `#E8E8E8` with `#6B6B6B`. It is hidden on pages without variant options. Options with a variant are written at the index of the chosen variant.

**Setting Overrides**: check box off = the value of the printer (Retraction) or of the process (Ironing) is shown greyed and `nil` is saved. Check box on: Retraction brings back the last value typed; Ironing copies the current process value. The check box of `filament_retraction_length` can always be clicked; the others are greyed when that length is set to 0. The Default column of the Retraction group repeats the default of the printer option; many presets in `resources/profiles` hold `nil` there, others a value of their own.

#### F.1 Filament (필라멘트) · icon `custom-gcode_filament` · Tab.cpp:3872


**Basic information** (기본 정보) · icon `param_information`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Type | 유형 | `filament_type` | editable combo |  | PLA |  | simple |  |  |
| Vendor | 제조사 | `filament_vendor` | text |  | (Undefined) |  | advanced |  |  |
| Soluble material | 가용성 재료 | `filament_soluble` | check box |  | off |  | advanced |  |  |
| Support material | 서포트 재료 | `filament_is_support` | check box |  | off |  | advanced |  |  |
| Filament ramming length | 필라멘트 래밍 길이 | `filament_change_length` | text | mm | 10 | 0 … ∞ | advanced |  |  |
| Required nozzle HRC | 필수 노즐 HRC | `required_nozzle_HRC` | spin |  | 0 | 0 … 500 | develop |  |  |
| Default color | 기본 색상 | `default_filament_colour` | colour picker |  |  |  | advanced |  |  |
| Diameter | 직경 | `filament_diameter` | text | mm | 1.75 | 0 … ∞ | simple | !P.pellet_modded_printer |  |
| Adhesiveness Category | 접착성 분류 | `filament_adhesiveness_category` | spin |  | 0 | 0 … ∞ | develop |  |  |
| Density | 밀도 | `filament_density` | text | g/cm³ | 0 | 0 … ∞ | advanced |  |  |
| Shrinkage (XY) | 수축(XY) | `filament_shrink` | text | % | 100% | 50 … 150 | advanced |  |  |
| Shrinkage (Z) | 수축(Z) | `filament_shrinkage_compensation_z` | text | % | 100% | 50 … 150 | advanced |  |  |
| Price | 가격 | `filament_cost` | text | money/kg | 0 | 0 … ∞ | advanced |  |  |
| Softening temperature | 연화 온도 | `temperature_vitrification` | spin | ℃ | 100 |  | simple |  |  |
| Idle temperature | 공회전 온도 | `idle_temperature` | spin | ℃ | 0 | 0 … 1500 | simple |  |  |
| **Recommended nozzle temperature** | 권장 노즐 온도 | (one line, 2 fields) | | | | | | | |
| ↳ Min | 최소 | `nozzle_temperature_range_low` | spin | ℃ | 190 | 0 … 1500 | simple |  |  |
| ↳ Max | 최대 | `nozzle_temperature_range_high` | spin | ℃ | 240 | 0 … 1500 | simple |  |  |

**Flow ratio and Pressure Advance** (압출량 비율 및 PA) · icon `param_flow_ratio_and_pressure_advance`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Pellet flow coefficient | 펠릿 압출량 계수 | `pellet_flow_coefficient` | text |  | 0.4157 | 0 … ∞ | simple | P.pellet_modded_printer |  |
| Flow ratio | 압출량 비율 | `filament_flow_ratio` | text |  | 1 | 0 … 2 | advanced |  |  |
| Enable pressure advance | PA 활성화 | `enable_pressure_advance` | check box |  | off |  | simple |  |  |
| Pressure advance | 프레셔 어드밴스 | `pressure_advance` | text |  | 0.02 | -∞ … 2 | advanced |  | enable_pressure_advance |
| Enable adaptive pressure advance (beta) | 적응형 PA 활성화(베타) | `adaptive_pressure_advance` | check box |  | off |  | advanced |  | enable_pressure_advance |
| Enable adaptive pressure advance for overhangs (beta) | 오버행에 대한 적응형 PA 활성화(베타) | `adaptive_pressure_advance_overhangs` | check box |  | off |  | advanced | enable_pressure_advance && adaptive_pressure_advance | enable_pressure_advance |
| Pressure advance for bridges | 브릿지를 위한 PA | `adaptive_pressure_advance_bridges` | text |  | 0 | -∞ … 2 | advanced | enable_pressure_advance && adaptive_pressure_advance |  |
| Adaptive pressure advance measurements (beta) | 적응형 PA 측정(베타) | `adaptive_pressure_advance_model` | multi-line text (code), 150px high |  | 0,0,0 0,0,0 |  | advanced | enable_pressure_advance && adaptive_pressure_advance |  |

**Print chamber temperature** (출력 챔버 온도) · icon `param_chamber_temp`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Activate temperature control | 온도 제어 활성화 | `activate_chamber_temp_control` | check box |  | off |  | simple | P.support_chamber_temp_control |  |
| Chamber temperature | 챔버 온도 | `chamber_temperature` | spin | ℃ | 0 | 0 … 1500 | simple |  |  |

**Print temperature** (출력 온도) · icon `param_extruder_temp`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| **Nozzle** | 노즐 | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `nozzle_temperature_initial_layer` | spin | ℃ | 200 | 0 … 1500 | simple |  |  |
| ↳ Other layers | 다른 레이어 | `nozzle_temperature` | spin | ℃ | 200 | 0 … 1500 | simple |  |  |

**Bed temperature** (베드 온도) · icon `param_bed_temp`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| **Cool Plate (SuperTack)** | 쿨 플레이트(슈퍼택) | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `supertack_plate_temp_initial_layer` | spin | ℃ | 35 | 0 … 120 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| ↳ Other layers | 다른 레이어 | `supertack_plate_temp` | spin | ℃ | 35 | 0 … 120 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| **Cool Plate** | 쿨 플레이트 | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `cool_plate_temp_initial_layer` | spin | ℃ | 35 | 0 … 120 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| ↳ Other layers | 다른 레이어 | `cool_plate_temp` | spin | ℃ | 35 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| **Textured Cool Plate** | 텍스처 쿨 플레이트 | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `textured_cool_plate_temp_initial_layer` | spin | ℃ | 40 | 0 … 120 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| ↳ Other layers | 다른 레이어 | `textured_cool_plate_temp` | spin | ℃ | 40 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| **Engineering Plate** | 엔지니어링 플레이트 | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `eng_plate_temp_initial_layer` | spin | ℃ | 45 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| ↳ Other layers | 다른 레이어 | `eng_plate_temp` | spin | ℃ | 45 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| **Smooth PEI Plate / High Temp Plate** | 부드러운 PEI 플레이트 / 고온 플레이트 | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `hot_plate_temp_initial_layer` | spin | ℃ | 45 | -∞ … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| ↳ Other layers | 다른 레이어 | `hot_plate_temp` | spin | ℃ | 45 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| **Textured PEI Plate** | 텍스처 PEI 플레이트 | (one line, 2 fields) | | | | | | | |
| ↳ First layer | 초기 레이어 | `textured_plate_temp_initial_layer` | spin | ℃ | 45 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |
| ↳ Other layers | 다른 레이어 | `textured_plate_temp` | spin | ℃ | 45 | 0 … 300 | simple | bbl \|\| P.support_multi_bed_types \|\| this is the current bed type |  |

**Volumetric speed limitation** (압출 속도 제한) · icon `param_volumetric_speed`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Adaptive volumetric speed | 적응형 체적 속도 | `filament_adaptive_volumetric_speed` | check box |  | off |  | develop |  | volumetric_speed_coefficients != '0 0 0 0 0 0' |
| Max volumetric speed | 최대 압출 속도 | `filament_max_volumetric_speed` | text | mm³/s | 2 | 0 … ∞ | advanced |  |  |

#### F.2 Cooling (냉각) · icon `custom-gcode_cooling_fan` · Tab.cpp:4026


**Cooling for specific layer** (특정 레이어 냉각) · icon `param_cooling_specific_layer`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| No cooling for the first | 처음에는 냉각이 적용되지 않습니다 | `close_fan_the_first_x_layers` | spin | layers | 1 | 0 … 1000 | simple |  |  |
| Full fan speed at layer | 팬 최대 속도 레이어 | `full_fan_speed_layer` | spin | layer | 0 | 0 … 1000 | advanced |  |  |

**Part cooling fan** (출력물 냉각 팬) · icon `param_cooling_part_fan`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| **Min fan speed threshold** | 팬 최소 속도 임계값 | (one line, 2 fields) | | | | | | | |
| ↳ Fan speed | 팬 속도 | `fan_min_speed` | text | % | 20 | 0 … 100 | simple |  |  |
| ↳ Layer time | 레이어 시간 | `fan_cooling_layer_time` | text | s | 60 | 0 … 1000 | simple |  |  |
| **Max fan speed threshold** | 팬 최대 속도 임계값 | (one line, 2 fields) | | | | | | | |
| ↳ Fan speed | 팬 속도 | `fan_max_speed` | text | % | 100 | 0 … 100 | simple |  |  |
| ↳ Layer time | 레이어 시간 | `slow_down_layer_time` | text | s | 5 | 0 … 1000 | simple |  |  |
| Keep fan always on | 팬 상시 가동 | `reduce_fan_stop_start_freq` | check box |  | off |  | simple |  |  |
| Slow printing down for better layer cooling | 레이어 냉각 향상을 위한 감속 | `slow_down_for_layer_cooling` | check box |  | on |  | simple |  |  |
| Don't slow down outer walls | 외벽에서 감속하지 않기 | `dont_slow_down_outer_wall` | check box |  | off |  | simple |  | slow_down_for_layer_cooling |
| Min print speed | 최소 출력 속도 | `slow_down_min_speed` | text | mm/s | 10 | 0 … ∞ | advanced |  |  |
| Force cooling for overhangs and bridges | 오버행 및 브릿지에 대한 강제 냉각 | `enable_overhang_bridge_fan` | check box |  | on |  | simple |  |  |
| Overhang cooling activation threshold | 오버행 냉각 활성화 임계값 | `overhang_fan_threshold` | combo |  | 95% |  | advanced |  | enable_overhang_bridge_fan |
| Overhangs and external bridges fan speed | 오버행 및 외부 브릿지 팬 속도 | `overhang_fan_speed` | spin | % | 100 | 0 … 100 | advanced |  | enable_overhang_bridge_fan |
| Internal bridges fan speed | 내부 브릿지 팬 속도 | `internal_bridge_fan_speed` | spin | % | -1 | -1 … 100 | advanced |  | enable_overhang_bridge_fan |
| Support interface fan speed | 서포트 접점 팬 속도 | `support_material_interface_fan_speed` | spin | % | -1 | -1 … 100 | advanced |  |  |
| Ironing fan speed | 다림질 팬 속도 | `ironing_fan_speed` | spin | % | -1 | -1 … 100 | advanced |  |  |

**Auxiliary part cooling fan** (보조 출력물 냉각 팬) · icon `param_cooling_aux_fan`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Fan speed | 팬 속도 | `additional_cooling_fan_speed` | spin | % | 0 | 0 … 100 | simple | P.auxiliary_fan |  |

**Exhaust fan** (공기 여과 팬) · icon `param_cooling_exhaust`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Activate air filtration | 공기 여과 활성화 | `activate_air_filtration` | check box |  | off |  | simple | P.support_air_filtration |  |
| **During print** | 출력 중 | (one line, 2 fields) | | | | | | | |
| ↳  |  | `activate_air_filtration_during_print` | check box |  | on |  | simple | P.support_air_filtration | activate_air_filtration |
| ↳ Fan speed | 팬 속도 | `during_print_exhaust_fan_speed` | spin | % | 60 | 0 … 100 | simple | P.support_air_filtration | activate_air_filtration && activate_air_filtration_during_print |
| **Complete print** | 출력 완료 | (one line, 2 fields) | | | | | | | |
| ↳  |  | `activate_air_filtration_on_completion` | check box |  | on |  | simple | P.support_air_filtration | activate_air_filtration |
| ↳ Fan speed | 팬 속도 | `complete_print_exhaust_fan_speed` | spin | % | 80 | 0 … 100 | simple | P.support_air_filtration | activate_air_filtration && activate_air_filtration_on_completion |

#### F.3 Setting Overrides (설정 덮어쓰기) · icon `custom-gcode_setting_override` · Tab.cpp:3598


**Retraction** (후퇴) · icon `param_retraction`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Length | 길이 | `filament_retraction_length` | text | mm | 0.8 |  | simple |  | its check box is on |
| Z-hop height | Z올리기 높이 | `filament_z_hop` | text | mm | 0.4 | 0 … 5 | simple |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Z-hop type | Z올리기 유형 | `filament_z_hop_types` | combo |  | Slope |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Only lift Z above | Z값 위에서만 올리기 | `filament_retract_lift_above` | text | mm | 0 | 0 … ∞ | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Only lift Z below | Z값 아래에서만 올리기 | `filament_retract_lift_below` | text | mm | 0 | 0 … ∞ | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| On surfaces | 표면에서 | `filament_retract_lift_enforce` | combo |  | All Surfaces |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Retraction Speed | 후퇴 속도 | `filament_retraction_speed` | text | mm/s | 30 |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| De-retraction Speed | 후퇴 복귀 속도 | `filament_deretraction_speed` | text | mm/s | 0 |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Extra length on restart | 재 시작 시 추가 길이 | `filament_retract_restart_extra` | text | mm | 0 |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Travel distance threshold | 이동 거리 임계값 | `filament_retraction_minimum_travel` | text | mm | 2 |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Retract when change layer | 레이어 변경 시 후퇴 | `filament_retract_when_changing_layer` | check box |  | off |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Wipe while retracting | 후퇴 시 노즐 청소 | `filament_wipe` | check box |  | off |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Wipe Distance | 노즐 청소 거리 | `filament_wipe_distance` | text | mm | 1 | 0 … ∞ | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Retract amount before wipe | 노즐 청소 전 후퇴량 | `filament_retract_before_wipe` | text | % | 100% |  | advanced |  | its check box is on, and filament_retraction_length is unset or > 0 |
| Long retraction when cut (beta) | 절단 시 긴 후퇴(실험적) | `filament_long_retractions_when_cut` | check box |  | off |  | simple | P.enable_long_retraction_when_cut == 2 | its check box is on, and filament_retraction_length is unset or > 0 |
| Retraction distance when cut | 절단 시 후퇴 거리 | `filament_retraction_distances_when_cut` | text |  | 18 | 10 … 18 | simple | P.enable_long_retraction_when_cut == 2 && filament_long_retractions_when_cut | its check box is on, and filament_retraction_length is unset or > 0 |

**Ironing** (다림질) · icon `param_ironing`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Ironing flow | 다림질 압출량 | `filament_ironing_flow` | text | % | nil | 0 … 100 | advanced |  | its check box is on |
| Ironing line spacing | 다림질 선 간격 | `filament_ironing_spacing` | text | mm | nil | 0 … 1 | advanced |  | its check box is on |
| Ironing inset | 다림질 삽입 | `filament_ironing_inset` | text | mm | nil | 0 … 100 | advanced |  | its check box is on |
| Ironing speed | 다림질 속도 | `filament_ironing_speed` | text | mm/s | nil | 1 … ∞ | advanced |  | its check box is on |

#### F.4 Advanced (고급) · icon `custom-gcode_advanced` · Tab.cpp:4087


**Filament start G-code** (필라멘트 시작 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Start G-code | 시작 Gcode | `filament_start_gcode` | multi-line text (code), 150px high |  |   |  | advanced |  |  |

**Change extrusion role G-code** (압출 역할 Gcode 변경) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Change extrusion role G-code (filament) | 압출 역할 변경 G-code (필라멘트) | `filament_change_extrusion_role_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Filament end G-code** (필라멘트 종료 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| End G-code | 종료 Gcode | `filament_end_gcode` | multi-line text (code), 150px high |  |   |  | advanced |  |  |

#### F.5 Multimaterial (다중 재료) · icon `custom-gcode_multi_material` · Tab.cpp:4121


**Wipe tower parameters** (프라임 타워 매개변수) · icon `param_tower`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Minimal purge on wipe tower | 프라임 타워의 최소 청소 | `filament_minimal_purge_on_wipe_tower` | text | mm³ | 15 | 0 … ∞ | advanced |  | !bbl |
| Interface layer pre-extrusion distance | 접촉 층 사전 압출 거리 | `filament_tower_interface_pre_extrusion_dist` | text | mm | 10 | 0 … ∞ | advanced |  |  |
| Interface layer pre-extrusion length | 접촉 층 사전 압출 길이 | `filament_tower_interface_pre_extrusion_length` | text | mm | 0 | 0 … ∞ | advanced |  |  |
| Tower ironing area | 타워 다림질 영역 | `filament_tower_ironing_area` | text | mm² | 4 | 0 … ∞ | advanced |  |  |
| Interface layer purge length | 접촉 층 퍼지 길이 | `filament_tower_interface_purge_volume` | text | mm | 20 | 0 … ∞ | advanced |  |  |
| Interface layer print temperature | 접촉 층 출력 온도 | `filament_tower_interface_print_temp` | spin | ℃ | -1 | -1 … ∞ | advanced |  |  |

**Multi Filament** · icon none

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Long retraction when extruder change | 압출기 교체 시 긴 리트랙션 | `long_retractions_when_ec` | check box |  | off |  | advanced | bbl && P.nozzle_diameter count > 1 |  |
| Retraction distance when extruder change | 압출기 교체 시 리트랙션 거리 | `retraction_distances_when_ec` | text | mm | 10 | 0 … 10 | advanced | bbl && P.nozzle_diameter count > 1 && long_retractions_when_ec |  |

**Tool change parameters with single extruder MM printers** (다중 재료 프린터의 단일 압출기 툴 체인지 매개변수) · icon `param_toolchange`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Loading speed at the start | 시작 시 압출 속도 | `filament_loading_speed_start` | text | mm/s | 3 | 0 … ∞ | advanced |  | !bbl |
| Loading speed | 압출 속도 | `filament_loading_speed` | text | mm/s | 28 | 0 … ∞ | advanced |  | !bbl |
| Unloading speed at the start | 시작시 언로드 속도 | `filament_unloading_speed_start` | text | mm/s | 100 | 0 … ∞ | advanced |  | !bbl |
| Unloading speed | 언로드 속도 | `filament_unloading_speed` | text | mm/s | 90 | 0 … ∞ | advanced |  | !bbl |
| Delay after unloading | 언로드 후 지연 | `filament_toolchange_delay` | text | s | 0 | 0 … ∞ | advanced |  | !bbl |
| Number of cooling moves | 냉각 이동 횟수 | `filament_cooling_moves` | spin |  | 4 | 0 … 20 | advanced |  | !bbl |
| Speed of the first cooling move | 첫 번째 냉각 이동 속도 | `filament_cooling_initial_speed` | text | mm/s | 2.2 | 0 … ∞ | advanced |  | !bbl |
| Speed of the last cooling move | 마지막 냉각 이동 속도 | `filament_cooling_final_speed` | text | mm/s | 3.4 | 0 … ∞ | advanced |  | !bbl |
| Stamping loading speed | 스탬핑 로딩 속도 | `filament_stamping_loading_speed` | text |  | 0 | 0 … ∞ | advanced |  |  |
| Stamping distance measured from the center of the cooling tube | 냉각 튜브 중심에서 측정한 스탬핑 거리 | `filament_stamping_distance` | text |  | 0 | 0 … ∞ | advanced |  |  |
| Ramming parameters | 채워넣기 매개변수 | `filament_ramming_parameters` | button "Set…" |  | 120 100 6.6 6.8 7.2 7.6 7… |  | advanced |  |  |

**Tool change parameters with multi extruder MM printers** (다중 재료 프린터의 다중 압출기 툴 체인지 매개변수) · icon `param_toolchange_multi_extruder`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Enable ramming for multi-tool setups | 다중 압출기 설정을 위한 채워넣기 활성화 | `filament_multitool_ramming` | check box |  | off |  | advanced |  |  |
| Multi-tool ramming volume | 다중 압출기 채워넣기 부피 | `filament_multitool_ramming_volume` | text | mm³ | 10 | 0 … ∞ | advanced |  | filament_multitool_ramming |
| Multi-tool ramming flow | 다중 압출기 채워넣기 압출량 | `filament_multitool_ramming_flow` | text | mm³/s | 10 | 0 … ∞ | advanced |  | filament_multitool_ramming |

#### F.6 Dependencies (종속성) · icon `advanced` · Tab.cpp:4171


**Compatible printers** (호환 프린터) · icon `param_dependencies_printers`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Select printers | 프린터 선택 | `compatible_printers` | check box "All" + button "Set…" |  |  |  | advanced |  |  |
| Condition | 조건 | `compatible_printers_condition` | text |  |  |  | advanced |  | "All" is checked in the line above |

**Compatible process profiles** (호환 프로세스 사전설정) · icon `param_dependencies_presets`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Select profiles | 프로필 선택 | `compatible_prints` | check box "All" + button "Set…" |  |  |  | advanced |  |  |
| Condition | 조건 | `compatible_prints_condition` | text |  |  |  | advanced |  | "All" is checked in the line above |

#### F.7 Notes (메모) · icon `custom-gcode_note` · Tab.cpp:4190


**Notes** (메모) · icon `note` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Filament notes | 필라멘트 메모 | `filament_notes` | multi-line text, 250px high |  |  |  | advanced |  |  |

Known types in `filament_type` (any text may be typed): ABS, ABS-CF, ABS-GF, ASA, ASA-CF, ASA-GF, ASA-AERO, BVOH, CoPE, EVA, FLEX, HIPS, PA, PA-CF, PA-GF, PA6, PA6-CF, PA6-GF, PA11, PA11-CF, PA11-GF, PA12, PA12-CF, PA12-GF, PAHT, PAHT-CF, PAHT-GF, PC, PC-ABS, PC-CF, PC-PBT, PCL, PCTG, PE, PE-CF, PE-GF, PEI-1010, PEI-1010-CF, PEI-1010-GF, PEI-9085, PEI-9085-CF, PEI-9085-GF, PEEK, PEEK-CF, PEEK-GF, PEKK, PEKK-CF, PES, PET, PET-CF, PET-GF, PETG, PETG-CF, PETG-GF, PHA, PI, PLA, PLA-AERO, PLA-CF, POM, PP, PP-CF, PP-GF, PPA-CF, PPA-GF, PPS, PPS-CF, PPSU, PSU, PVA, PVB, PVDF, SBS, TPI, TPU.

### 9.7 Printer (window Printer settings)

`Tab.cpp:4413-5179`. Page order for a new session with Marlin, Klipper, RepRapFirmware or Repetier: **Basic information, Machine G-code, Multimaterial, Extruder, Motion ability, Notes**. With several extruders there is one page per extruder, **Extruder 1**, **Extruder 2** …; on 2-nozzle Bambu printers they are called Left Extruder and Right Extruder. Changing `extruders_count` rebuilds the pages at once, sets the number of filaments and starts new filaments in the next free colour. Switching `single_extruder_multi_material` on sets the count to 1. The code would leave Motion ability out for other flavors, but these five are the only ones offered.

Choices of `input_shaping_type` depend on the flavor (`Tab.cpp:5280`): Klipper Default, ZV, MZV, ZVD, EI, 2HUMP_EI, 3HUMP_EI, Disable; RepRapFirmware Default, MZV, ZVD, ZVDD, ZVDDD, EI2, EI3, DAA, Disable; Marlin 2 ZV, Disable; others Default, Disable.

A second column for silent mode exists in the code (`Tab.cpp:4774, 4785`) but never appears, because `silent_mode` is dropped when a preset is read (`PrintConfig.cpp:8039`).

`retraction_length` stays enabled with firmware retraction: the code disables a key that does not exist (`retract_length`, `Tab.cpp:5475`).

#### M.1 Basic information (기본 정보) · icon `custom-gcode_object-info` · Tab.cpp:4431


**Printable space** (출력 가능 공간) · icon `param_printable_space`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Printable area | 출력 가능 영역 | `printable_area` | button "Set…" |  | 0x0 / 200x0 / 200x200 / 0… |  | advanced |  |  |
| Bed exclude area | 베드 제외 구역 | `bed_exclude_area` | text |  | 0x0 |  | advanced |  |  |
| Printable height | 출력 가능 높이 | `printable_height` | text | mm | 100 | 0 … 214700 | simple |  |  |
| Support multi bed types | 멀티 베드 유형 지원 | `support_multi_bed_types` | check box |  | off |  | simple | !bbl |  |
| Best object position | 가장 좋은 객체 위치 | `best_object_pos` | two text boxes X, Y |  | 0.5,0.5 |  | advanced |  |  |
| Z offset | Z 옵셋 | `z_offset` | text | mm | 0 |  | advanced |  |  |
| Preferred orientation | 선호하는 방향 | `preferred_orientation` | text | ° | 0 | -360 … 360 | advanced |  |  |

**Advanced** (고급) · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Printer structure | 프린터 구조 | `printer_structure` | combo |  | Undefine |  | develop |  |  |
| G-code flavor | Gcode 유형 | `gcode_flavor` | combo |  | Marlin(legacy) |  | advanced |  |  |
| Pellet Modded Printer | 펠릿 프린터 | `pellet_modded_printer` | check box |  | off |  | simple | !bbl |  |
| Use 3rd-party print host | 타사 출력 호스트 사용 | `bbl_use_printhost` | check box |  | off |  | advanced | bbl |  |
| Scan first layer | 첫 레이어 스캔 | `scan_first_layer` | check box |  | off |  | advanced | bbl |  |
| Power Loss Recovery | 정전 복구 | `enable_power_loss_recovery` | combo |  | Printer configuration |  | advanced | bbl \|\| flavor == marlin2 |  |
| Disable set remaining print time | 설정된 남은 출력 시간 비활성화 | `disable_m73` | check box |  | off |  | advanced |  |  |
| G-code thumbnails | Gcode 미리보기 | `thumbnails` | text |  | 48x48/PNG,300x300/PNG |  | advanced | !bbl |  |
| Use relative E distances | 상대적 E 거리 사용 | `use_relative_e_distances` | check box |  | on |  | advanced | !bbl |  |
| Use firmware retraction | 펌웨어 리트렉션 사용 | `use_firmware_retraction` | check box |  | off |  | advanced | !bbl |  |
| Time cost | 시간비용 | `time_cost` | text | money/h | 0 | 0 … ∞ | advanced |  |  |

**Cooling Fan** (냉각 팬) · icon `param_cooling_fan`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| **Fan speed-up time** | 팬 가속 시간 | (one line, 2 fields) | | | | | | | |
| ↳  |  | `fan_speedup_time` | text | s | 0 |  | advanced |  |  |
| ↳ Only overhangs | 오버행 만 | `fan_speedup_overhangs` | check box |  | on |  | advanced |  |  |
| Fan kick-start time | 팬 시동 시간 | `fan_kickstart` | text | s | 0 | 0 … ∞ | advanced |  |  |

**Extruder Clearance** (압출기 회피) · icon `param_extruder_clearance`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Radius | 반경 | `extruder_clearance_radius` | text | mm | 40 | 0 … ∞ | advanced |  |  |
| Height to rod | 레일까지의 높이 | `extruder_clearance_height_to_rod` | text | mm | 40 | 0 … ∞ | advanced |  |  |
| Height to lid | 덮개까지의 높이 | `extruder_clearance_height_to_lid` | text | mm | 120 | 0 … ∞ | advanced |  |  |

**Adaptive bed mesh** (적응형 베드 메시) · icon `param_adaptive_mesh`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Bed mesh min | 베드 메시 최소 | `bed_mesh_min` | two text boxes X, Y | mm | -99999,-99999 |  | advanced | !bbl |  |
| Bed mesh max | 베드 메시 최대 | `bed_mesh_max` | two text boxes X, Y | mm | 99999,99999 |  | advanced | !bbl |  |
| Probe point distance | 프로브 포인트 거리 | `bed_mesh_probe_distance` | two text boxes X, Y | mm | 50,50 | 0 … ∞ | advanced | !bbl |  |
| Mesh margin | 메시 공간 | `adaptive_bed_mesh_margin` | text | mm | 0 |  | advanced | !bbl |  |

**Accessory** (악세서리) · icon `param_accessory`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Nozzle type | 노즐 유형 | `nozzle_type` | combo |  | Undefine |  | advanced |  |  |
| Nozzle HRC | 노즐 HRC | `nozzle_hrc` | spin | HRC | 0 | 0 … 500 | develop |  |  |
| Auxiliary part cooling fan | 보조 출력물 냉각 팬 | `auxiliary_fan` | check box |  | off |  | advanced |  |  |
| Support control chamber temperature | 챔버 온도 제어 지원 | `support_chamber_temp_control` | check box |  | on |  | advanced |  |  |
| Support air filtration | 공기 여과 지원 | `support_air_filtration` | check box |  | on |  | develop |  |  |

#### M.2 Machine G-code (장치 Gcode) · icon `custom-gcode_gcode` · Tab.cpp:4535


**File header G-code** (파일 헤더 G-code) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| File header G-code | 파일 헤더 G-code | `file_start_gcode` | multi-line text (code), 80px high |  |  |  | advanced |  |  |

**Machine start G-code** (장치 시작 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Start G-code | 시작 Gcode | `machine_start_gcode` | multi-line text (code), 150px high |  | G28 ; home all axes G1 Z5… |  | advanced |  |  |

**Machine end G-code** (장치 종료 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| End G-code | 종료 Gcode | `machine_end_gcode` | multi-line text (code), 150px high |  | M104 S0 ; turn off temper… |  | advanced |  |  |

**Printing by object G-code** (객체 Gcode로 출력) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Between Object G-code | 객체 사이의 Gcode | `printing_by_object_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Before layer change G-code** (레이어 변경 전 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Before layer change G-code | 레이어 변경 전 Gcode | `before_layer_change_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Layer change G-code** (레이어 변경 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Layer change G-code | 레이어 변경 Gcode | `layer_change_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Timelapse G-code** (타임랩스 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Timelapse G-code | 타임랩스 Gcode | `time_lapse_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Clumping Detection G-code** · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Clumping detection G-code | 뭉침 감지 G-code | `wrapping_detection_gcode` | multi-line text (code), 150px high |  |  |  | advanced | wrappingDetection |  |

**Change filament G-code** (필라멘트 교체 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Change filament G-code | 필라멘트 교체 Gcode | `change_filament_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Change extrusion role G-code** (압출 역할 Gcode 변경) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Change extrusion role G-code | 압출 역할 Gcode 변경 | `change_extrusion_role_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Pause G-code** (일시 정지 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Pause G-code | 일시 정지 Gcode | `machine_pause_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

**Template Custom G-code** (템플릿 사용자 정의 Gcode) · icon `param_gcode` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Custom G-code | 사용자 정의 Gcode | `template_custom_gcode` | multi-line text (code), 150px high |  |  |  | advanced |  |  |

#### M.3 Multimaterial (다중 재료) · icon `custom-gcode_multi_material` · Tab.cpp:4916


**Single extruder multi-material setup** (단일 압출기 다중 재료 설정) · icon `param_multi_material`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Single Extruder Multi Material | 단일 압출기 다중 재료 | `single_extruder_multi_material` | check box |  | on |  | advanced |  |  |
| Extruders | 압출기 | `extruders_count` | spin |  | 1 | 1 … 64 | advanced |  | !single_extruder_multi_material |
| Manual Filament Change | 수동 필라멘트 교체 | `manual_filament_change` | check box |  | off |  | advanced |  | single_extruder_multi_material |
| Bed temperature type | 베드 온도 기준 | `bed_temperature_formula` | combo |  | By Highest Temp |  | advanced |  |  |

**Wipe tower** (프라임 타워) · icon `param_tower`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Wipe tower type | 와이프 타워 유형 | `wipe_tower_type` | combo |  | Type 2 |  | advanced | !bbl |  |
| Purge in prime tower | 프라임 타워에서 청소 | `purge_in_prime_tower` | check box |  | on |  | advanced |  | single_extruder_multi_material && type2 |
| Enable filament ramming | 필라멘트 래밍 사용 | `enable_filament_ramming` | check box |  | on |  | advanced |  | type2 |

**Single extruder multi-material parameters** (단일 압출기 다중 재료 매개변수) · icon `param_settings`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Cooling tube position | 냉각 튜브 위치 | `cooling_tube_retraction` | text | mm | 91.5 | 0 … ∞ | advanced |  | type2 |
| Cooling tube length | 냉각 튜브 길이 | `cooling_tube_length` | text | mm | 5 | 0 … ∞ | advanced |  | type2 |
| Filament parking position | 필라멘트 주차 위치 | `parking_pos_retraction` | text | mm | 92 | 0 … ∞ | advanced |  | type2 |
| Extra loading distance | 추가 압출 거리 | `extra_loading_move` | text | mm | -2 |  | advanced |  | type2 |
| High extruder current on filament swap | 필라멘트 교체 시 높은 압출기 전류 | `high_current_on_filament_swap` | check box |  | off |  | advanced |  | type2 |

**Advanced** (고급) · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Filament load time | 필라멘트 넣기 시간 | `machine_load_filament_time` | text | s | 0 | 0 … ∞ | advanced |  |  |
| Filament unload time | 필라멘트 빼기 시간 | `machine_unload_filament_time` | text | s | 0 | 0 … ∞ | advanced |  |  |
| Tool change time | 툴 체인지 시간 | `machine_tool_change_time` | text | s | 0 | 0 … ∞ | advanced |  |  |

#### M.4 Extruder (압출기) · icon `custom-gcode_extruder` · Tab.cpp:5030


**Basic information** (기본 정보) · icon `param_information`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Nozzle diameter | 노즐 직경 | `nozzle_diameter` | text | mm | 0.4 | -∞ … 100 | advanced |  |  |
| Nozzle volume | 노즐 부피 | `nozzle_volume` | text | mm³ | 0 |  | advanced |  |  |
| Extruder printable height | 압출기 출력 가능 높이 | `extruder_printable_height` | text | mm | 0 | 0 … 1000 | advanced | exactly 2 extruders | never (read only) |
| Extruder printable area | 압출기 출력 가능 영역 | `extruder_printable_area` | text |  |  |  | advanced | exactly 2 extruders | never (read only) |

**Layer height limits** (레이어 높이 한도) · icon `param_layer_height`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Min | 최소 | `min_layer_height` | text | mm | 0.07 | 0 … ∞ | advanced |  |  |
| Max | 최대 | `max_layer_height` | text | mm | 0 | 0 … ∞ | advanced |  |  |

**Position** (위치) · icon `param_position`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Extruder offset | 압출기 옵셋 | `extruder_offset` | two text boxes X, Y | mm | 0x0 |  | advanced |  |  |

**Retraction** (후퇴) · icon `param_retraction`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Length | 길이 | `retraction_length` | text | mm | 0.8 |  | simple |  |  |
| Extra length on restart | 재 시작 시 추가 길이 | `retract_restart_extra` | text | mm | 0 |  | advanced |  | retraction && !use_firmware_retraction |
| Retraction Speed | 후퇴 속도 | `retraction_speed` | text | mm/s | 30 |  | advanced |  | retraction && !use_firmware_retraction |
| De-retraction Speed | 후퇴 복귀 속도 | `deretraction_speed` | text | mm/s | 0 |  | advanced |  | retraction && !use_firmware_retraction |
| Travel distance threshold | 이동 거리 임계값 | `retraction_minimum_travel` | text | mm | 2 |  | advanced |  | retraction |
| Retract when change layer | 레이어 변경 시 후퇴 | `retract_when_changing_layer` | check box |  | off |  | advanced |  | retraction |
| Wipe while retracting | 후퇴 시 노즐 청소 | `wipe` | check box |  | off |  | advanced |  | retraction && !use_firmware_retraction |
| Wipe Distance | 노즐 청소 거리 | `wipe_distance` | text | mm | 1 | 0 … ∞ | advanced |  | retraction && wipe |
| Retract amount before wipe | 노즐 청소 전 후퇴량 | `retract_before_wipe` | text | % | 100% |  | advanced |  | retraction && wipe |

**Z-Hop** (Z올리기) · icon `param_extruder_lift_enforcement`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| On surfaces | 표면에서 | `retract_lift_enforce` | combo |  | All Surfaces |  | advanced |  | retraction && z_hop > 0 |
| Z-hop type | Z올리기 유형 | `z_hop_types` | combo |  | Slope |  | advanced |  |  |
| Z-hop height | Z올리기 높이 | `z_hop` | text | mm | 0.4 | 0 … 5 | simple |  | retraction |
| Traveling angle | 이동 각도 | `travel_slope` | text | ° | 3 | 1 … 90 | advanced |  | z_hop_types != Normal Lift |
| Only lift Z above | Z값 위에서만 올리기 | `retract_lift_above` | text | mm | 0 | 0 … ∞ | advanced |  | retraction && z_hop > 0 |
| Only lift Z below | Z값 아래에서만 올리기 | `retract_lift_below` | text | mm | 0 | 0 … ∞ | advanced |  | retraction && z_hop > 0 |

**Retraction when switching material** (재료 전환 시 후퇴) · icon `param_retraction_material_change`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Length | 길이 | `retract_length_toolchange` | text | mm | 10 |  | advanced |  |  |
| Extra length on restart | 재 시작 시 추가 길이 | `retract_restart_extra_toolchange` | text | mm | 0 |  | advanced |  | retract_length_toolchange > 0 |
| Long retraction when cut (beta) | 절단 시 긴 후퇴(실험적) | `long_retractions_when_cut` | check box |  | off |  | develop |  | !use_firmware_retraction && enable_long_retraction_when_cut > 0 |
| Retraction distance when cut | 절단 시 후퇴 거리 | `retraction_distances_when_cut` | text |  | 18 | 10 … 18 | develop | long_retractions_when_cut |  |

#### M.5 Motion ability (동작 능력) · icon `custom-gcode_motion` · Tab.cpp:4783


**Advanced** (고급) · icon `param_advanced`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Emit limits to G-code | Gcode에 대한 방출 제한 | `emit_machine_limits_to_gcode` | check box |  | on |  | advanced |  | flavor in (marlin, marlin2, reprapfirmware) |

**Resonance Compensation** · icon `param_resonance_avoidance`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Resonance avoidance | 공진 회피 | `resonance_avoidance` | check box |  | off |  | advanced |  |  |
| **Resonance Avoidance Speed** |  | (one line, 2 fields) | | | | | | | |
| ↳ Min | 최소 | `min_resonance_avoidance_speed` | text | mm/s | 70 | 0 … ∞ | advanced |  | resonance_avoidance |
| ↳ Max | 최대 | `max_resonance_avoidance_speed` | text | mm/s | 120 | 0 … ∞ | advanced |  | resonance_avoidance |
| Emit input shaping | 입력 셰이핑 넣기 | `input_shaping_emit` | check box |  | off |  | expert | flavor in (marlin2, reprapfirmware) | emit_machine_limits_to_gcode |
| Input shaper type | 입력 셰이퍼 종류 | `input_shaping_type` | combo |  | Default |  | expert | flavor in (marlin2, reprapfirmware) | emit_machine_limits_to_gcode && input_shaping_emit |
| **Frequency** | 주파수 | (one line, 2 fields) | | | | | | | |
| ↳ X | X | `input_shaping_freq_x` | text | Hz | 0 | 0 … 1000 | expert | flavor in (marlin2, reprapfirmware) | emit_machine_limits_to_gcode && input_shaping_emit |
| ↳ Y | Y | `input_shaping_freq_y` | text | Hz | 0 | 0 … 1000 | expert | flavor in (marlin2, reprapfirmware) | emit_machine_limits_to_gcode && input_shaping_emit && flavor != reprapfirmware |
| **Damping** |  | (one line, 2 fields) | | | | | | | |
| ↳ X | X | `input_shaping_damp_x` | text |  | 0.1 | 0 … 1 | expert | flavor in (marlin2, reprapfirmware) | emit_machine_limits_to_gcode && input_shaping_emit |
| ↳ Y | Y | `input_shaping_damp_y` | text |  | 0.1 | 0 … 1 | expert | flavor in (marlin2, reprapfirmware) | emit_machine_limits_to_gcode && input_shaping_emit && flavor != reprapfirmware |

**Speed limitation** (속도 제한) · icon `param_speed`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Maximum speed X | X축 최대 속도 | `machine_max_speed_x` | text | mm/s | 500 / 200 | 0 … ∞ | simple |  |  |
| Maximum speed Y | Y축 최대 속도 | `machine_max_speed_y` | text | mm/s | 500 / 200 | 0 … ∞ | simple |  |  |
| Maximum speed Z | Z축 최대 속도 | `machine_max_speed_z` | text | mm/s | 12 / 12 | 0 … ∞ | simple |  |  |
| Maximum speed E | E축 최대 속도 | `machine_max_speed_e` | text | mm/s | 120 / 120 | 0 … ∞ | simple |  |  |

**Acceleration limitation** (가속도 제한) · icon `param_acceleration`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Maximum acceleration X | X축 최대 가속도 | `machine_max_acceleration_x` | text | mm/s² | 1000 / 1000 | 0 … ∞ | simple |  |  |
| Maximum acceleration Y | Y축 최대 가속도 | `machine_max_acceleration_y` | text | mm/s² | 1000 / 1000 | 0 … ∞ | simple |  |  |
| Maximum acceleration Z | Z축 최대 가속도 | `machine_max_acceleration_z` | text | mm/s² | 500 / 200 | 0 … ∞ | simple |  |  |
| Maximum acceleration E | E축 최대 가속도 | `machine_max_acceleration_e` | text | mm/s² | 5000 / 5000 | 0 … ∞ | simple |  |  |
| Maximum acceleration for extruding | 압출 중 최대 가속도 | `machine_max_acceleration_extruding` | text | mm/s² | 1500 / 1250 | 0 … ∞ | simple |  |  |
| Maximum acceleration for retracting | 후퇴 중 최대 가속도 | `machine_max_acceleration_retracting` | text | mm/s² | 1500 / 1250 | 0 … ∞ | simple |  |  |
| Maximum acceleration for travel | 이동 최대 가속도 | `machine_max_acceleration_travel` | text | mm/s² | 0 / 0 | 0 … ∞ | advanced | flavor not in (marlin, klipper) |  |

**Jerk limitation** (저크 제한) · icon `param_jerk`

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Maximum Junction Deviation | 최대 Junction Deviation | `machine_max_junction_deviation` | text | mm | 0.01 | 0 … 0.3 | advanced | flavor == marlin2 |  |
| Maximum jerk X | X축 최대 저크 | `machine_max_jerk_x` | text | mm/s | 10 / 10 | 0 … ∞ | simple |  | flavor != marlin2 \|\| all machine_max_junction_deviation == 0 |
| Maximum jerk Y | Y축 최대 저크 | `machine_max_jerk_y` | text | mm/s | 10 / 10 | 0 … ∞ | simple |  | flavor != marlin2 \|\| all machine_max_junction_deviation == 0 |
| Maximum jerk Z | Z축 최대 저크 | `machine_max_jerk_z` | text | mm/s | 0.2 / 0.4 | 0 … ∞ | simple |  | flavor != marlin2 \|\| all machine_max_junction_deviation == 0 |
| Maximum jerk E | E축 최대 저크 | `machine_max_jerk_e` | text | mm/s | 2.5 / 2.5 | 0 … ∞ | simple |  | flavor != marlin2 \|\| all machine_max_junction_deviation == 0 |

#### M.6 Notes (메모) · icon `custom-gcode_note` · Tab.cpp:4667


**Notes** (메모) · icon `note` · no label column

| Label | Korean | Key | Control | Unit | Default | Range | Mode | Shown when | Enabled when |
|---|---|---|---|---|---|---|---|---|---|
| Printer notes | 프린터 메모 | `printer_notes` | multi-line text, 250px high |  |  |  | advanced |  |  |

### 9.8 Choices

`value` label (Korean). "icons" are the files `param_<value>.svg`, 24 px, drawn in the list and in the closed combo.

- `seam_position`: `nearest` Nearest (근접), `aligned` Aligned (정렬), `aligned_back` Aligned back (뒤쪽 정렬), `back` Back (뒷면), `random` Random (무작위)
- `seam_slope_type`: `none` None (없음), `external` Contour (윤곽), `all` Contour and hole (윤곽 및 구멍)
- `ironing_type`: `no ironing` No ironing (사용안함), `top` Top surfaces (상단 표면), `topmost` Topmost surface (최상단 표면), `solid` All solid layers
- `ironing_pattern`: `rectilinear` Rectilinear (직선), `concentric` Concentric (동심) · icons: all
- `wall_generator`: `classic` Classic (클래식), `arachne` Arachne (아라크네)
- `wall_sequence`: `inner wall/outer wall` Inner/Outer (내벽/외벽), `outer wall/inner wall` Outer/Inner (외벽/내벽), `inner-outer-inner wall` Inner/Outer/Inner (내벽/외벽/내벽)
- `wall_direction`: `ccw` Counter clockwise (시계 반대 방향), `cw` Clockwise (시계방향)
- `enable_extra_bridge_layer`: `disabled` Disabled (비활성), `external_bridge_only` External bridge only (외부 브릿지 전용), `internal_bridge_only` Internal bridge only (내부 브릿지 전용), `apply_to_all` Apply to all (모두 적용)
- `dont_filter_internal_bridges`: `disabled` Filter (필터), `limited` Limited filtering (제한된 필터링), `nofilter` No filtering (필터링 없음)
- `counterbore_hole_bridging`: `none` None (없음), `partiallybridge` Partially bridged (부분적 브릿지), `sacrificiallayer` Sacrificial layer (희생층)
- `top_surface_pattern`: `monotonic` Monotonic (단조), `monotonicline` Monotonic line (단조선), `rectilinear` Rectilinear (직선), `alignedrectilinear` Aligned Rectilinear (정렬된 직선), `concentric` Concentric (동심), `hilbertcurve` Hilbert Curve (힐베르트 곡선), `archimedeanchords` Archimedean Chords (아르키메데스 코드), `octagramspiral` Octagram Spiral (팔각 나선형) · icons: all
- `bottom_surface_pattern`: `monotonic` Monotonic (단조), `monotonicline` Monotonic line (단조선), `rectilinear` Rectilinear (직선), `alignedrectilinear` Aligned Rectilinear (정렬된 직선), `concentric` Concentric (동심), `hilbertcurve` Hilbert Curve (힐베르트 곡선), `archimedeanchords` Archimedean Chords (아르키메데스 코드), `octagramspiral` Octagram Spiral (팔각 나선형) · icons: all
- `sparse_infill_pattern`: `rectilinear` Rectilinear (직선), `alignedrectilinear` Aligned Rectilinear (정렬된 직선), `zigzag` Zig Zag (지그재그), `crosszag` Cross Zag (크로스 지그), `lockedzag` Locked Zag (잠금 지그), `line` Line (선), `grid` Grid (격자), `triangles` Triangles (삼각형), `tri-hexagon` Tri-hexagon (삼각-육각형), `cubic` Cubic (정육면체), `adaptivecubic` Adaptive Cubic (적응형 정육면체), `quartercubic` Quarter Cubic (쿼터 큐빅), `supportcubic` Support Cubic (정육면체 서포트), `lightning` Lightning (번개), `honeycomb` Honeycomb (벌집), `3dhoneycomb` 3D Honeycomb (3D 벌집), `lateral-honeycomb` Lateral Honeycomb (측면 벌집), `lateral-lattice` Lateral Lattice (2D 격자), `crosshatch` Cross Hatch (크로스 해치), `tpmsd` TPMS-D, `tpmsfk` TPMS-FK, `gyroid` Gyroid (자이로이드), `concentric` Concentric (동심), `hilbertcurve` Hilbert Curve (힐베르트 곡선), `archimedeanchords` Archimedean Chords (아르키메데스 코드), `octagramspiral` Octagram Spiral (팔각 나선형) · icons: all
- `infill_anchor_max`: `0` 0 (Simple connect) (0 (단순 연결)), `1` 1 mm, `2` 2 mm, `5` 5 mm, `10` 10 mm, `1000` 1000 (unlimited) (1000 (무제한))
- `infill_anchor`: `0` 0 (no open anchors) (0 (개방형 고정점 없음)), `1` 1 mm, `2` 2 mm, `5` 5 mm, `10` 10 mm, `1000` 1000 (unlimited) (1000 (무제한))
- `internal_solid_infill_pattern`: `monotonic` Monotonic (단조), `monotonicline` Monotonic line (단조선), `rectilinear` Rectilinear (직선), `alignedrectilinear` Aligned Rectilinear (정렬된 직선), `concentric` Concentric (동심), `hilbertcurve` Hilbert Curve (힐베르트 곡선), `archimedeanchords` Archimedean Chords (아르키메데스 코드), `octagramspiral` Octagram Spiral (팔각 나선형) · icons: all
- `gap_fill_target`: `everywhere` Everywhere (모든곳), `topbottom` Top and bottom surfaces (상단 및 하단 표면), `nowhere` Nowhere (미사용)
- `ensure_vertical_shell_thickness`: `none` None (없음), `ensure_critical_only` Critical Only (중요한 것만), `ensure_moderate` Moderate (보통), `ensure_all` All (모두)
- `support_type`: `normal(auto)` Normal (auto) (일반(자동)), `tree(auto)` Tree (auto) (트리(자동)), `normal(manual)` Normal (manual) (일반(수동)), `tree(manual)` Tree (manual) (트리(수동))
- `support_style`: `default` Default (Grid/Organic) (기본값(그리드/오가닉)), `grid` Grid (격자), `snug` Snug (맞춤), `organic` Organic (유기체), `tree_slim` Tree Slim (얇은 트리), `tree_strong` Tree Strong (강한 트리), `tree_hybrid` Tree Hybrid (혼합 트리) · icons: param_grid
- `support_ironing_pattern`: `rectilinear` Rectilinear (직선), `concentric` Concentric (동심) · icons: all
- `support_base_pattern`: `default` Default (기본값), `rectilinear` Rectilinear (직선), `rectilinear-grid` Rectilinear grid (직선 격자), `honeycomb` Honeycomb (벌집), `lightning` Lightning (번개), `hollow` Hollow (공동) · icons: param_rectilinear, param_rectilinear-grid, param_honeycomb, param_lightning, param_hollow
- `support_interface_top_layers`: `0` 0, `1` 1, `2` 2, `3` 3
- `support_interface_bottom_layers`: `-1` Same as top (위와 동일), `0` 0, `1` 1, `2` 2, `3` 3
- `support_interface_pattern`: `auto` Default (기본값), `rectilinear` Rectilinear (직선), `concentric` Concentric (동심), `rectilinear_interlaced` Rectilinear Interlaced (엇갈린 직선), `grid` Grid (격자) · icons: param_rectilinear, param_concentric, param_rectilinear_interlaced, param_grid
- `prime_tower_brim_width`: `-1` Auto (자동)
- `wipe_tower_wall_type`: `rectangle` Rectangle (직사각형), `cone` Cone (원뿔), `rib` Rib (리브)
- `skirt_type`: `combined` Combined (결합), `perobject` Per object (객체당)
- `draft_shield`: `disabled` Disabled (비활성), `enabled` Enabled (활성화)
- `brim_type`: `auto_brim` Auto (자동), `brim_ears` Mouse ear (생쥐 귀), `painted` Painted (칠해짐), `outer_only` Outer brim only (외부 브림만), `inner_only` Inner brim only (내부 브림만), `outer_and_inner` Outer and inner brim (내부와 외부 브림), `no_brim` No-brim (사용안함)
- `slicing_mode`: `regular` Regular (일반), `even_odd` Even-odd (짝수-홀수), `close_holes` Close holes (구멍 닫기)
- `print_sequence`: `by layer` By layer (레이어별), `by object` By object (객체별)
- `print_order`: `default` Default (기본값), `as_obj_list` As object list (객체 목록으로)
- `timelapse_type`: `0` Traditional (기존), `1` Smooth (유연)
- `fuzzy_skin`: `none` Painted only (도색만), `external` Contour (윤곽), `hole` Hole (구멍), `all` Contour and hole (윤곽 및 구멍), `allwalls` All walls (모든 벽), `disabled_fuzzy` Disabled (비활성)
- `fuzzy_skin_mode`: `displacement` Displacement (변위), `extrusion` Extrusion (압출), `combined` Combined (결합)
- `fuzzy_skin_noise_type`: `classic` Classic (클래식), `perlin` Perlin (펄린), `billow` Billow (빌로우), `ridgedmulti` Ridged Multifractal (리지드 멀티프랙탈), `voronoi` Voronoi (보로노이), `ripple` Ripple (물결)
- `curr_bed_type`: `Cool Plate` Smooth Cool Plate (부드러운 쿨 플레이트), `Engineering Plate` Engineering Plate (엔지니어링 플레이트), `High Temp Plate` Smooth High Temp Plate (부드러운 고온 플레이트), `Textured PEI Plate` Textured PEI Plate (텍스처 PEI 플레이트), `Textured Cool Plate` Textured Cool Plate (텍스처 쿨 플레이트), `Supertack Plate` Cool Plate (SuperTack) (쿨 플레이트(슈퍼택))
- `first_layer_sequence_choice`: `Auto` Auto (자동), `Customize` Customize (사용자 정의)
- `other_layers_sequence_choice`: `Auto` Auto (자동), `Customize` Customize (사용자 정의)
- `overhang_fan_threshold`: `0%` 0%, `10%` 10%, `25%` 25%, `50%` 50%, `75%` 75%, `95%` 95%
- `filament_z_hop_types`: `Auto Lift` Auto (자동), `Normal Lift` Normal (일반), `Slope Lift` Slope (경사), `Spiral Lift` Spiral (나선형)
- `filament_retract_lift_enforce`: `All Surfaces` All Surfaces (모든 표면), `Top Only` Top Only (상단 표면), `Bottom Only` Bottom Only (하단 표면만), `Top and Bottom` Top and Bottom (상단 및 하단 표면)
- `printer_structure`: `undefine` Undefine (알 수 없음), `corexy` CoreXY (코어XY), `i3` I3, `hbot` Hbot, `delta` Delta (델타)
- `gcode_flavor`: `marlin` Marlin(legacy), `klipper` Klipper, `reprapfirmware` RepRapFirmware, `repetier` Repetier, `marlin2` Marlin 2
- `enable_power_loss_recovery`: `printer_configuration` Printer configuration (프린터 설정), `enable` Enable (활성화), `disable` Disable (비활성)
- `nozzle_type`: `undefine` Undefine (알 수 없음), `hardened_steel` Hardened steel (경화강), `stainless_steel` Stainless steel (스테인레스 스틸), `tungsten_carbide` Tungsten carbide (텅스텐 카바이드), `brass` Brass (황동)
- `bed_temperature_formula`: `by_first_filament` By First filament (첫 번째 필라멘트 기준), `by_highest_temp` By Highest Temp (가장 높은 온도 기준)
- `wipe_tower_type`: `type1` Type 1 (유형 1), `type2` Type 2 (유형 2)
- `retract_lift_enforce`: `All Surfaces` All Surfaces (모든 표면), `Top Only` Top Only (상단 표면), `Bottom Only` Bottom Only (하단 표면만), `Top and Bottom` Top and Bottom (상단 및 하단 표면)
- `z_hop_types`: `Auto Lift` Auto (자동), `Normal Lift` Normal (일반), `Slope Lift` Slope (경사), `Spiral Lift` Spiral (나선형)
- `input_shaping_type`: `Default` Default (기본값), `MZV` MZV, `ZV` ZV, `ZVD` ZVD, `ZVDD` ZVDD, `ZVDDD` ZVDDD, `EI` EI, `EI2` EI2, `2HUMP_EI` 2HUMP_EI, `EI3` EI3, `3HUMP_EI` 3HUMP_EI, `DAA` DAA, `Disable` Disable (비활성)

## 10. Messages and forced values

Warning dialog: icon `exclamation` 64 px at the left (25 px from the edge, 20 px gap), text, buttons at the bottom right, title empty unless given. Yes/OK is the orange button and has the focus. Korean buttons: 예, 아니오, 확인, 취소. While one of the `ConfigManipulation.cpp` dialogs is open its other checks are skipped.

| When | Text (several texts are joined with a blank line) | Korean | Buttons | Effect | Source |
|---|---|---|---|---|---|
| `layer_height` < 0.0001 on commit | Too small layer height.⏎Reset to 0.2. | 레이어 높이가 너무 작습니다.⏎0.2로 재설정 | OK | `layer_height` = 0.2 | ConfigManipulation.cpp:201 |
| `layer_height` changed and = 0 | Layer height is too small.⏎It will set to min_layer_height | 레이어 높이가 너무 작습니다.⏎min_layer_height로 설정됩니다. | OK | `layer_height` = smallest `min_layer_height` | Tab.cpp:1817 |
| `layer_height` changed and outside [smallest `min_layer_height`, largest `max_layer_height`] | Layer height exceeds the limit in Printer Settings -> Extruder -> Layer height limits, this may cause printing quality issues.<br><br>Adjust to the set range automatically? | 레이어 높이가 프린터 설정 -> 압출기 -> 레이어의 제한을 초과합니다.높이 제한으로 인해 출력 품질 문제가 발생할 수 있습니다.<br><br>설정 범위에 자동으로 맞춰지나요? | Adjust / Ignore | Adjust: clamp to the limit | Tab.cpp:1807-1844 |
| `max_layer_height`[0] > 0.2 and `layer_height` above it | Too large layer height.⏎Reset to %0.3f. | (none) | OK | `layer_height` = that maximum (text is not translated) | ConfigManipulation.cpp:214 |
| `ironing_spacing` or `support_ironing_spacing` < 0.05 | Too small ironing spacing.⏎Reset to 0.1. | 다림질 간격이 너무 작습니다.⏎0.1로 재설정 | OK | that key = 0.1 | ConfigManipulation.cpp:228-249 |
| `initial_layer_print_height` = 0 | Zero initial layer height is invalid.⏎⏎The first layer height will be reset to 0.2. | 초기 레이어 높이가 0은 유효하지 않습니다.⏎⏎첫 번째 레이어 높이가 0.2로 재설정됩니다. | OK | = 0.2 | ConfigManipulation.cpp:251 |
| abs(`xy_hole_compensation`) > 2, or abs(`xy_contour_compensation`) > 2 | This setting is only used for model size tunning with small value in some cases.⏎For example, when model size has small error and hard to be assembled.⏎For large size tuning, please use model scale function.⏎⏎The value will be reset to 0. | 이 설정은 몇몇 작은 값을 가진 모델 크기 조정에만 사용됩니다.⏎예를 들어, 모델 크기에 작은 오류가 있고 조립하기 어려운 경우입니다.⏎큰 사이즈의 튜닝은 모델 배율 기능을 사용해주세요.⏎⏎값이 0으로 재설정됩니다. | OK | = 0 | ConfigManipulation.cpp:263-291 |
| `elefant_foot_compensation` > 1 | Too large elephant foot compensation is unreasonable.⏎If really have serious elephant foot effect, please check other settings.⏎For example, whether bed temperature is too high.⏎⏎The value will be reset to 0. | 너무 큰 코끼리 발 보정은 부적절합니다.⏎코끼리 발 효과가 정말 심각한 경우 다른 설정을 확인하세요.⏎예를 들어, 침대 온도가 너무 높은지 여부를 확인합니다.⏎⏎값이 0으로 재설정됩니다. | OK | = 0 | ConfigManipulation.cpp:293 |
| `spiral_mode` on (not on the plate page) and any of: `wall_loops`≠1, `top_shell_layers`≠0, `sparse_infill_density`≠0, `enable_support`, `enforce_support_layers`≠0, `detect_thin_wall`, `overhang_reverse`, `timelapse_type`≠Traditional, `enable_wrapping_detection` | Spiral mode only works when wall loops is 1, support is disabled, clumping detection by probing is disabled, top shell layers is 0, sparse infill density is 0 and timelapse type is traditional.<br><br> But machines with I3 structure will not generate timelapse videos.<br><br>Change these settings automatically?⏎Yes - Change these settings and enable spiral mode automatically⏎No  - Give up using spiral mode this time | 나선형 모드는 벽 루프가 1이고, 서포트가 비활성화되고, 프로빙에 의한 클럼핑 감지가 비활성화되고, 상단 셸 레이어가 0이고, 희소 인필 밀도가 0이고 타임랩스 유형이 전통적인 경우에만 작동합니다.<br><br> 그러나 I3 구조의 장치는 타임랩스 비디오를 생성하지 않습니다.<br><br>이 설정을 자동으로 변경하시겠습니까?⏎예 - 이 설정을 변경하고 나선 모드를 자동으로 활성화합니다⏎아니오 - 이번에는 나선 모드 사용을 포기합니다 | Yes / No (object pages: OK only, same as Yes, third text left out). Second text only when `printer_structure` = i3 | Yes: set all of these to the required values. No: `spiral_mode` = off | ConfigManipulation.cpp:321-355, 1054 |
| `alternate_extra_wall` on and `ensure_vertical_shell_thickness` = All | Alternate extra wall does't work well when ensure vertical shell thickness is set to All.<br><br>Change these settings automatically?⏎Yes - Change ensure vertical shell thickness to Moderate and enable alternate extra wall⏎No  - Don't use alternate extra wall | 세로 쉘 두께가 모두로 설정된 경우 대체 여분의 벽이 제대로 작동하지 않습니다.<br><br>이 설정을 자동으로 변경하시겠습니까?⏎예 - 수직 셸 두께 보장을 보통으로 변경하고 대체 추가 벽을 활성화합니다⏎아니요 - 대체 여분의 벽을 사용하지 않습니다 | Yes / No (object pages: OK only, same as Yes) | Yes: Moderate + on. No: All + off | ConfigManipulation.cpp:357 |
| `seam_slope_type` ≠ None and `seam_slope_start_height` ≥ `layer_height` | seam_slope_start_height need to be smaller than layer_height.⏎Reset to 0. | 심_경사_시작_높이는 레이어_높이보다 작아야 합니다.⏎0으로 재설정합니다. | OK | = 0 | ConfigManipulation.cpp:501 |
| `infill_lock_depth` > `skin_infill_depth` | Lock depth should smaller than skin depth.⏎Reset to 50% of skin depth. | (none) | OK | = half of `skin_infill_depth` | ConfigManipulation.cpp:513 |
| `fuzzy_skin_mode` ≠ Displacement and `wall_generator` ≠ Arachne | Both [Extrusion] and [Combined] modes of Fuzzy Skin require the Arachne Wall Generator to be enabled.<br><br>Change these settings automatically?⏎Yes - Enable Arachne Wall Generator⏎No  - Disable Arachne Wall Generator and set [Displacement] mode of the Fuzzy Skin | 퍼지 스킨의 [압출] 및 [결합] 모드에는 아라크네 벽 생성기가 활성화되어야 합니다.<br><br>이 설정을 자동으로 변경하시겠습니까?⏎예 - 아라크네 벽 생성기 활성화⏎아니오 - 아라크네 벽 생성기 비활성화 및 퍼지 스킨 [변위] 모드 설정 | Yes / No | Yes: `wall_generator` = Arachne. No: `fuzzy_skin_mode` = Displacement | ConfigManipulation.cpp:527 |
| `enable_prime_tower` turned off while `timelapse_type` = Smooth | A prime tower is required for smooth timelapse. There may be flaws on the model without prime tower. Are you sure you want to disable prime tower? | 유연모드 타임랩스를 위해서는 프라임 타워가 필요합니다. 프라임 타워가 없는 모델에는 결함이 있을 수 있습니다. 프라임 타워를 사용하지 않도록 설정하시겠습니까? | Yes / No (title Warning) | No: back on | Tab.cpp:1573 |
| same, answered Yes, and `enable_wrapping_detection` on | A prime tower is required for clumping detection. There may be flaws on the model without prime tower. Are you sure you want to disable prime tower? | 뭉침 감지에는 프라임 타워가 필요합니다. 프라임 타워가 없으면 모델에 결함이 생길 수 있습니다. 프라임 타워를 끌까요? | Yes / No (Warning) | No: back on | Tab.cpp:1586 |
| `enable_prime_tower` turned on while `precise_z_height` on | Enabling both precise Z height and the prime tower may cause slicing errors. Do you still want to enable? | 정밀 Z 높이와 프라임 타워를 동시에 활성화하면 슬라이싱 오류가 발생할 수 있습니다. 그래도 활성화하시겠습니까? | Yes / No (Warning) | No: `enable_prime_tower` = off | Tab.cpp:1600 |
| `precise_z_height` turned on while `enable_prime_tower` on | Enabling both precise Z height and the prime tower may cause slicing errors. Do you still want to enable precise Z height? | 정밀 Z 높이와 프라임 타워를 함께 켜면 슬라이스 오류가 생길 수 있습니다. 그래도 정밀 Z 높이를 켤까요? | Yes / No (Warning) | No: `precise_z_height` = off | Tab.cpp:1641 |
| `enable_wrapping_detection` turned on without prime tower | A prime tower is required for clumping detection. There may be flaws on the model without prime tower. Do you still want to enable clumping detection? | 뭉침 감지에는 프라임 타워가 필요합니다. 프라임 타워가 없으면 모델에 결함이 생길 수 있습니다. 그래도 뭉침 감지를 켤까요? | Yes / No (Warning) | No: off | Tab.cpp:1624 |
| `timelapse_type` set to Smooth without prime tower | A prime tower is required for smooth timelapse. There may be flaws on the model without prime tower. Do you want to enable prime tower? | 유연모드 타임랩스를 위해서는 프라임 타워가 필요합니다. 프라임 타워가 없는 모델에는 결함이 있을 수 있습니다. 프라임 타워를 사용하지 않도록 설정하시겠습니까? | Yes / No (Warning) | Yes: `enable_prime_tower` = on | Tab.cpp:1656 |
| `print_sequence` = By object and `printer_structure` = i3 | The current printer does not support timelapse in Traditional Mode when printing By-Object.<br><br>Still print by object? | 현재 프린터는 객체별 출력에서 기존 방식 타임랩스를 지원하지 않습니다.<br><br>아직도 객체별로 출력하시나요? | Yes / No | No: By layer | Tab.cpp:1672 |
| `support_filament` set to a support filament that is not soluble, and no TPU / TPU-AMS loaded | Non-soluble support materials are not recommended for support base.⏎Are you sure to use them for support base? | 서포트 바닥에는 용해되지 않는 서포트 재료를 권장하지 않습니다.⏎서포트 바닥에 쓸까요? | Yes / No | No: Default (0) | Tab.cpp:1697 |
| `support_interface_filament` set to a support filament while not (top Z distance 0, interface spacing 0, interlaced pattern) | When using support material for the support interface, we recommend the following settings:⏎0 top Z distance, 0 interface spacing, interlaced rectilinear pattern and disable independent support layer height.<br><br>Change these settings automatically?⏎Yes - Change these settings automatically⏎No  - Do not change these settings for me | (none)<br><br>이 설정을 자동으로 변경하시겠습니까?⏎예 - 이 설정을 자동으로 변경합니다⏎아니요 - 이 설정을 변경하지 않습니다 | Yes / No (title Suggestion) | Yes: `support_top_z_distance` 0, `support_interface_spacing` 0, `support_interface_pattern` rectilinear_interlaced, `independent_support_layer_height` off; also `support_filament` = the same filament when it is PLA with TPU loaded | Tab.cpp:1714-1755 |
| same, with a soluble interface filament and a base filament that is not soluble | When using soluble material for the support interface, we recommend the following settings:⏎0 top Z distance, 0 interface spacing, interlaced rectilinear pattern, disable independent support layer height⏎and use soluble materials for both support interface and support base. | 서포트 접촉면에 용해성 재료를 쓸 때는 다음 설정을 권장합니다:⏎상단 Z 거리 0, 접촉면 간격 0, 교차 직선 패턴, 독립 서포트 층 높이 끄기⏎그리고 서포트 접촉면과 바닥 모두 용해성 재료 사용. | Yes / No (Suggestion), followed by the same question | as above, and `support_filament` = the interface filament | Tab.cpp:1729 |
| `make_overhang_printable` turned on | Enabling this option will modify the model's shape. If your print requires precise dimensions or is part of an assembly, it's important to double-check whether this change in geometry impacts the functionality of your print.<br><br>Are you sure you want to enable this option? | 이 옵션을 활성화하면 모델의 모양이 수정됩니다. 출력물에 정확한 치수가 필요하거나 어셈블리의 일부인 경우 이러한 형상 변경이 출력물의 기능에 영향을 미치는지 다시 확인하는 것이 중요합니다.<br><br>이 옵션을 사용하시겠습니까? | Enable / Cancel | Cancel: off | Tab.cpp:1757 |
| `sparse_infill_rotate_template` goes from empty to a value and the pattern is not rectilinear, line, zigzag, crosszag or lockedzag | Infill patterns are typically designed to handle rotation automatically to ensure proper printing and achieve their intended effects (e.g., Gyroid, Cubic). Rotating the current sparse infill pattern may lead to insufficient support. Please proceed with caution and thoroughly check for any potential printing issues. Are you sure you want to enable this option?<br><br>Are you sure you want to enable this option? | (none)<br><br>이 옵션을 사용하시겠습니까? | Enable / Cancel | Cancel: empty | Tab.cpp:1775 |
| `nozzle_temperature_range_low` / `_high` changed; limits come from the filament type (fallback 190 to 300, type shown as Unknown) | A minimum temperature above %d℃ is recommended for %s.<br><br>A maximum temperature below %d℃ is recommended for %s.<br><br>The recommended minimum temperature cannot be higher than the recommended maximum temperature.<br><br>Please check. | %d℃ 이상의 최소 온도가 %s에 권장됩니다.<br><br>%d℃ 이하의 최대 온도가 %s에 권장됩니다.<br><br>권장 최저 온도는 권장 최고 온도보다 높을 수 없습니다.<br><br>확인해 보세요. | OK | none, only a warning; the texts that apply are joined | ConfigManipulation.cpp:57 |
| `nozzle_temperature` or `nozzle_temperature_initial_layer` outside the recommended range | Nozzle may be blocked when the temperature is out of recommended range.⏎Please make sure whether to use the temperature to print.<br><br>The recommended nozzle temperature for this filament type is [%d, %d] degrees Celsius. | 온도가 권장 범위를 벗어나면 노즐이 막힐 수 있습니다.⏎출력 시 어떤 온도를 사용할지 확인하세요.<br><br>이 필라멘트 유형의 권장 노즐 온도는 [%d, %d]°C입니다 | OK | none | ConfigManipulation.cpp:102-144 |
| `filament_max_volumetric_speed` < 0.5 | Too small max volumetric speed.⏎Reset to 0.5. | 최대 압출 속도가 너무 작습니다.⏎0.5로 재설정 | OK | = 0.5 | ConfigManipulation.cpp:147 |
| `chamber_temperature` above the material's safe maximum, only when `P.support_chamber_temp_control`. NOTE: the handler sits on the Bed temperature group while the option is in the Print chamber temperature group, so it does not run in practice | Current chamber temperature is higher than the material's safe temperature, this may result in material softening and clogging. The maximum safe temperature for the material is %d | 현재 챔버 온도가 재료의 안전 온도보다 높으므로 재료가 부드러워지고 막힐 수 있습니다. 재료의 최대 안전 온도는 %d입니다 | OK | none | Tab.cpp:4007, ConfigManipulation.cpp:167 |
| `filament_long_retractions_when_cut` turned on | Experimental feature: Retracting and cutting off the filament at a greater distance during filament changes to minimize flush. Although it can notably reduce flush, it may also elevate the risk of nozzle clogs or other printing complications. Please use with the latest printer firmware. | 실험적 기능: 플러시를 최소화하기 위해 필라멘트 교체 중에 더 먼 거리에서 필라멘트를 집어넣고 절단합니다. 플러시를 크게 줄일 수 있지만 노즐 막힘이나 기타 출력 문제의 위험을 높일 수도 있습니다. 최신 프린터 펌웨어와 함께 사용하십시오. | OK | none (recalculates flushing volumes when auto calculate is on) | Tab.cpp:1861 |
| `long_retractions_when_cut` turned on (printer) | Experimental feature: Retracting and cutting off the filament at a greater distance during filament changes to minimize flush. Although it can notably reduce flush, it may also elevate the risk of nozzle clogs or other printing complications. | 실험적 기능: 플러시를 최소화하기 위해 필라멘트 교체 중에 더 먼 거리에서 필라멘트를 집어넣고 절단합니다. 플러시를 눈에 띄게 줄일 수 있지만 노즐 막힘이나 기타 출력 문제의 위험이 높아질 수도 있습니다. | OK | as above | Tab.cpp:1848 |
| Extruder page open with `use_firmware_retraction` and `wipe` both on | The Wipe option is not available when using the Firmware Retraction mode.⏎⏎Shall I disable it in order to enable Firmware Retraction? | 노즐 청소 옵션은 펌웨어 후퇴 모드를 사용하는 경우에는 사용할 수 없습니다.⏎⏎펌웨어 후퇴를 활성화하기 위해 비활성화하겠습니까? | Yes / No (title Firmware Retraction) | Yes: `wipe` = off. No: `use_firmware_retraction` = off | Tab.cpp:5506 |
| `nozzle_diameter` changed with `single_extruder_multi_material` and more than one extruder | This is a single extruder multi-material printer, diameters of all extruders will be set to the new value. Do you want to proceed? | 이것은 단일 압출기 다중 재료 프린터이며 모든 압출기의 직경이 새 값으로 설정됩니다. 계속 진행하시겠습니까? | Yes / No (title Nozzle diameter) | Yes: all equal. No: back to the other extruder's value | Tab.cpp:5043 |
| any G-code box committed with reserved tags in it | Following line %s contains reserved keywords.⏎Please remove it, or will beat G-code visualization and printing time estimation. | 다음 줄 %s에는 예약어가 포함되어 있습니다.⏎제거해 주십시오. 그렇지 않으면 Gcode 시각화 및 출력 시간 추정치를 능가할 것입니다. | OK (title Reserved keywords found + group title) | none; the text is kept | Tab.cpp:3526 |
| saving or closing a changed filament preset with first layer / other layers temperatures too far apart: nozzle more than 30 °C, any plate more than 15 °C, pairs with a 0 are skipped | Some first-layer and other-layer temperature pairs exceed safety limits.<br><br>Invalid pairs:<br><br> - %s:⏎    %s first layer %d %s, other layers %d %s⏎    %s max delta %d %s, current delta %d %s<br><br>You can go back to edit values, or continue if this is intentional.<br><br>Continue anyway? | 일부 첫 층과 다른 층의 온도 쌍이 안전 한도를 넘습니다.<br><br>잘못된 쌍:<br><br> - %s:⏎    %s 첫 층 %d %s, 다른 층 %d %s⏎    %s 최대 차이 %d %s, 현재 차이 %d %s<br><br>돌아가서 값을 고치거나, 의도한 것이라면 계속하세요.<br><br>그래도 계속할까요? | Continue / Back, check box Don't warn again for this preset (this session only); title Temperature Safety Check | Back: the save or close is cancelled | Tab.cpp:7172 |
| not a number typed | Invalid numeric. | 잘못된 숫자입니다. | OK (error) | back to the last value | Field.cpp |
| number outside min…max | Value is out of range. | 값이 범위를 벗어났습니다. | OK (error) | clamped to the limit | Field.cpp |
| % typed in a plain number field | %s can't be a percentage | %s 는 백분율일 수 없습니다 | OK (error) | set to the minimum | Field.cpp |
| `filament_flow_ratio` out of range. NOTE: the code compares the full id, which is `filament_flow_ratio#0`, so the plain out-of-range error is what appears | Value %s is out of range, continue? | %s 값이 범위를 벗어났습니다. 계속하시겠습니까? | Yes / No (title Parameter validation: key) | No: old value | Field.cpp |
| mm-or-% field, no % typed, value > `max_literal` (mm) or > max (mm/s), and value > 100 | Is it %s%% or %s %s?⏎YES for %s%%, ⏎NO for %s %s. | %s%% 또는 %s %s입니까?⏎%s%%에 대해 예,⏎%s %s에 대해 아니요. | Yes / No (Parameter validation: key) | Yes: value becomes a percentage | Field.cpp |
| `thumbnails` malformed | Invalid input format. Expected vector of dimensions in the following format: "%1%"<br><br>Input value is out of range<br><br>Some extension in the input is invalid | 잘못된 입력 형식. 다음과 같은 벡터 형식의 치수를 입력하십시오: "%1%"<br><br>입력된 값이 범위를 벗어납니다<br><br>입력의 일부 확장자가 유효하지 않습니다 | OK (error) | normalised to `WxH/EXT, WxH/EXT`; %1% is `XxY/EXT, XxY/EXT, ...` | Field.cpp |
| `extra_solid_infills` malformed | Invalid pattern. Use N, N#K, or a comma-separated list with optional #K per entry. Examples: 5, 5#2, 1,7,9, 5,9#2,18. | 잘못된 패턴입니다. N, N#K 또는 항목당 선택적 #K가 있는 쉼표로 구분된 목록을 사용하세요. 예: 5, 5#2, 1,7,9, 5,9#2,18. | OK (error) | old value | Field.cpp |
| rotation template malformed | This parameter expects a valid template. | 이 매개변수에는 유효한 템플릿이 필요합니다. | OK (error) | old value | Field.cpp |

Two warnings that do **not** appear although the code has them: the nozzle temperature and chamber temperature checks. Their handler belongs to the group Bed temperature, but the options are in the groups Print temperature and Print chamber temperature (`Tab.cpp:3934-4012`). `filament_long_retractions_when_cut` has the same problem: it is compared without its index `#0` (`Tab.cpp:1861`). To be identical, leave them out; to do what was meant, show them. This needs a decision.

## 11. Dialogs

All use the standard button row: 10 px gaps, buttons at least 100 × 32, corner 4, main button `#FF8F4A` with text `#FEFEFE` (hover `#FFB07A`), others `#DFDFDF` with `#262E30` (`Widgets/DialogButtons.cpp`, `Button.cpp:194`). Escape or the close box = Cancel.

### 11.1 Edit Custom G-code

`EditGCodeDialog.cpp:35-420`. Opens from the pencil above every G-code box. Not `post_process` and not the notes. Up to 1000 × 700 px, resizable.

- Top line. Below, left (1 part of the width): search box, then a tree in code font. Middle: icon button `add_copies`. Right (2 parts): the G-code in code font, cursor at the end.
- Below: **bold** name of the selected placeholder as `label (type)` or `full label > label` and `(type)`; types `float`, `integer`, `string`, `percent`, `float or percent`, `point`, `bool`, `enum`, with `[]` for vectors. Under it the description, wrapped at 120 characters. OK, Cancel.
- Tree, in this order, groups and sub-groups bold, everything closed except "Specific for":
  1. **[Global] Slicing State** `custom-gcode_slicing-state_global`, with **Read Only** `lock_closed` and **Read Write** `lock_open`
  2. **Slicing State** `custom-gcode_slicing-state`
  3. **Print Statistics** `custom-gcode_stats`
  4. **Objects Info** `custom-gcode_object-info`
  5. **Dimensions** `custom-gcode_measure`
  6. **Temperatures** `custom-gcode_temperature`
  7. **Timestamps** `custom-gcode_time`
  8. **Specific for <key>** `custom-gcode_gcode`, only when that G-code has special placeholders; opened
  9. **Presets** `cog`: **Print settings** `process`, **Filament settings** `filament`, **Printer settings** `printer`, each with one sub-group per page (the page icon) and its keys sorted by name, then the keys that are on no page, then a few general ones
- Leaves: scalar `key` with icon `custom-gcode_single`, vector `key[]` with `custom-gcode_vector`.
- Search filters while typing on part of the key, opens everything, and restores the tree when emptied. The hit is highlighted `#FF8F4A` except on macOS.
- Double click or the middle button inserts the key at the cursor, on a new line if the cursor is at the end; after `key[]` the cursor goes between the brackets.
- OK writes the text into the option. The reserved word check runs for typing in the box on the page, not here.
- Lists: `03-placeholders.json` (`specific_by_gcode` gives the names for each key). `time_lapse_gcode` gets no "Specific" group: the list in the source has it under `timelapse_gcode` (`PrintConfig.cpp:11022`).

| Where | English | Korean |
|---|---|---|
| title | Edit Custom G-code (%1%) | 사용자 지정 Gcode 편집 (%1%) |
| top line, then ":" | Built-in placeholders (Double click item to add to G-code) | 기본 제공 플레이스홀더 (항목을 두 번 클릭하여 Gcode에 추가) |
| search hint | Search G-code placeholders | (no Korean, English shown) |
| add button tooltip | Add selected placeholder to G-code | 선택한 플레이스홀더를 Gcode에 추가 |
| bold line before a selection | Select placeholder | 자리 표시자 선택 |
| group | [Global] Slicing State | [글로벌] 슬라이싱 상태 |
| sub-group | Read Only | 읽기 전용 |
| sub-group | Read Write | 읽기 쓰기 |
| group | Slicing State | 슬라이싱 상태 |
| group | Print Statistics | 통계 출력 |
| group | Objects Info | 객체 정보 |
| group | Dimensions | 치수 |
| group | Temperatures | 온도 |
| group | Timestamps | 타임스탬프 |
| group | Specific for %1% | %1%에 해당함 |
| group | Presets | 사전 설정 |
| sub-group | Print settings | 프린터 설정 |
| sub-group | Filament settings | 필라멘트 설정 |
| sub-group | Printer settings | 프린터 설정 |

### 11.2 Save preset

`SavePresetDialog.cpp`. Label, text box 360 × 24, message line in `#FF6F00`, two radio buttons (icons `radio_on` / `radio_off`, 18 px), OK, Cancel.

- Suggested name: system preset `<name> - Copy` (Korean `<name> - 복사`), own preset its own name, default preset `Untitled`.
- Radio buttons: **User Preset** or **Preset Inside Project**. They are locked to the present place when the name exists. [engine] `save_preset` can only save user presets, and cannot detach.
- The name is checked while typing:

| Name | Text | Korean | Result |
|---|---|---|---|
| contains any of `<>[]:/\\|?*"` | Name is invalid; ⏎ illegal characters: | 이름이 잘못되었습니다; ⏎ 잘못된 문자: | blocks OK |
| contains the "* " modified mark | Name is invalid; ⏎ illegal suffix: | 이름이 잘못되었습니다; ⏎ 잘못된 접미사: | blocks OK |
| is Default Setting, Default Filament or Default Printer | Name is unavailable. | 이름을 사용할 수 없습니다. | blocks OK |
| existing preset that cannot be overwritten | Overwriting a system profile is not allowed. | 시스템 사전 설정은 덮어쓸 수 없습니다 | blocks OK |
| another existing preset | Preset "%1%" already exists. ⏎ Please note that saving will overwrite this preset. | %1% 사전 설정이 이미 있습니다. ⏎ (no Korean, English shown) | warning, OK stays on, the old preset is replaced |
| another existing, incompatible preset | Preset "%1%" already exists and is incompatible with the current printer. ⏎ Please note that saving will overwrite this preset. | %1% 사전 설정이 이미 있으며 현재 프린터와 호환되지 않습니다. ⏎ (no Korean, English shown) | warning |
| empty | The name is not allowed to be empty. | 이름은 비워 둘 수 없습니다. | blocks OK |
| starts with a space | The name is not allowed to start with space character. | 이름은 공백으로 시작할 수 없습니다. | blocks OK |
| ends with a space | The name is not allowed to end with space character. | 이름은 공백으로 끝날 수 없습니다. | blocks OK |
| equals the alias of a preset | The name cannot be the same as a preset alias name. | 이름은 사전 설정의 별칭 이름과 같을 수 없습니다. | blocks OK |

- After saving: the new preset is selected and clean, a filament preset made from a system preset is limited to the current printer if it had no list, dependent presets get a new compatibility check. Cloud synchronisation: [no] account.

| Where | English | Korean |
|---|---|---|
| title | Save preset | 사전 설정 저장 |
| label, %s = Process / Filament / Machine | Save %s as | %s을(를) 다음으로 저장 |
| radio 1 | User Preset | 사용자 사전 설정 |
| radio 2 | Preset Inside Project | 프로젝트 내부 사전 설정 |
| check box, developer mode only | Detach from parent | 부모에서 분리 |

### 11.3 Transfer or discard changes

`UnsavedChangesDialog.cpp`. Appears when another preset is chosen while the current one has changes, and when a new printer or process makes a changed filament or process preset unusable.

- Text (Body_13, 490 px wide), then a table 490 × 374: header `#EEEEEE` (dark `#4C4C55`) with **Settings** 190 px, **Old Value** 150, **New Value** 150; rows 24 px on `#F8F8F8` (dark `#36363C`): page name bold (23 px in, header colour), group name bold (37 px in), option (51 px in), old and new value centred, cut with "…". Pages and groups are sorted by name. Values as in the pages; booleans `true` / `false`; missing `N/A`.
- Bottom row: link **Help** (`https://www.orcaslicer.com/wiki/transfer_discard_changes`) at the left; **Transfer** (orange), **Discard**, **Save** at the right. No Cancel button: closing the window keeps the old preset.
- **Transfer** takes the changed values into the new preset, which is then changed. It is missing when: the printer preset is changed, or the new filament has another `filament_type`.
- **Discard** drops them. **Save** first saves (opens Save preset if the old one is a system preset), then switches.
- Switching the printer asks once per changed preset, filament and process, only if it is changed. With a different set of extruder variants an extra message says that extruder values are dropped (title Use Modified Value).
- The same dialog with other texts appears for a new project or when quitting; those belong to the menus document.
- The assistant never triggers it: its preset changes drop unsaved values silently (`Tab.cpp:6218`).

| Where | English | Korean |
|---|---|---|
| title | Transfer or discard changes | 변경 사항 폐기 또는 유지 |
| column 1 | Settings | 설정 |
| column 2 | Old Value | 이전 값 |
| column 3 | New Value | 새로운 값 |
| link | Help | 도움말 |
| button 1 | Transfer | 이전 |
| button 2 | Discard | 폐기 |
| button 3 | Save | 저장 |
| text, always first | You have changed some settings of preset "%1%". | 사전 설정 "%1%"의 일부 설정을 변경했습니다. |
| text, without Transfer | ⏎You can save or discard the preset values you have modified. |  ⏎ 수정한 사전 설정 값을 저장하거나 삭제할 수 있습니다. |
| text, with Transfer | ⏎You can save or discard the preset values you have modified, or choose to transfer the values you have modified to the new preset. |  ⏎ 수정한 사전 설정 값을 저장하거나 삭제하거나, 수정한 값을 새 사전 설정으로 전송하도록 선택할 수 있습니다. |
| Discard tooltip | Switch to⏎"%1%"⏎discarding any changes made in⏎"%2%". | "%2%"에서 바꾼 내용을 버리고 ⏎ "%1%"(으)로 ⏎ 바꿉니다. |
| Transfer tooltip | All "New Value" settings modified in⏎"%1%"⏎will be transferred to⏎"%2%". | "%1%"에서 수정한 "새 값" 설정을 모두 ⏎ "%2%"(으)로 ⏎ 옮깁니다. |
| Save tooltip | All "New Value" settings are saved in⏎"%1%"⏎and "%2%" will open without any changes. | "새 값" 설정을 모두 "%1%"에 저장하고 ⏎ "%2%"은(는) 변경 없이 엽니다. |
| extra row | Extruder count | 익스트루더 수 |
| project/quit variant, title suffix after ": " | Unsaved Changes | 저장되지 않은 변경 사항 |
| project/quit variant, text | You have previously modified your settings. | 이전에 설정을 수정했습니다. |
| project/quit variant, text with Transfer | ⏎You can discard the preset values you have modified, or choose to transfer the modified values to the new project |  ⏎ 수정한 사전 설정 값을 삭제하거나 수정된 ​​값을 새 프로젝트로 전송하도록 선택할 수 있습니다 |
| project/quit variant, button | Don't save | 저장하지 않음 |
| project/quit variant, check box | Remember my choice. | 선택 기억하기. |

### 11.4 Compare presets

`UnsavedChangesDialog.cpp` (`DiffPresetDialog`). Not modal, at least 800 × 300, resizable. Opened by the icon `compare`: printer, filament and process together. [engine] needs a command that returns the values of any preset by name; today only the selected preset and its parent can be read.

- Bold top line. Then one row per type, printer, filament, process: preset combo 350 px, icon button, preset combo 350 px. Icon `equal` or `not_equal`; `question` when a preset is missing. Clicking it puts the left preset on the right too.
- Changing a printer combo limits the filament and process combos of the same side to presets that fit, unless **Show all presets (including incompatible)** is on.
- Tree 650 × 400 with differences only, hidden when there are none: columns name 350, left value 150, right value 150. Levels: `"left" vs "right"`, page (with the page icon), group, option.
- **Transfer values from left to right** adds a check mark column and the buttons Transfer and Cancel. Transfer copies the marked values into the right preset, selects it and leaves it changed.

| Where | English | Korean |
|---|---|---|
| title | Compare presets | 사전 설정 비교 |
| top line, bold | Select presets to compare | 비교할 사전 설정 선택 |
| check box | Show all presets (including incompatible) | 모든 사전 설정 표시(호환되지 않는 설정 포함) |
| column | Left Preset Value | 왼쪽 프리셋 값 |
| column | Right Preset Value | 오른쪽 프리셋 값 |
| check box | Transfer values from left to right | 왼쪽에서 오른쪽으로 값 전송 |
| its tooltip | If enabled, this dialog can be used for transfer selected values from left to right preset. | 이 대화 상자를 활성화하면 선택한 값을 왼쪽에서 오른쪽으로 사전 설정으로 변환하는 데 사용할 수 있습니다. |
| button | Transfer | 이전 |
| bottom line while the button is disabled for this reason | You can only transfer to current active profile because it has been modified. | 현재 활성 프로필이 수정되었으므로 현재 활성 프로필로만 전송할 수 있습니다. |
| bottom line while hovering Transfer | Transfer the selected options from left preset to the right.⏎Note: New modified presets will be selected in settings tabs after close this dialog. | 선택한 옵션을 왼쪽 프리셋에서 오른쪽으로 옮깁니다. ⏎ 참고: 이 대화 상자를 닫은 후 설정 탭에서 새로 수정된 프리셋이 선택됩니다. |

### 11.5 Delete preset

`Tab.cpp:6746-6875`. Only own presets. Question with Yes and No, icon `question`; Yes is the orange button and has the focus (the code asks for No as default, but `MsgDialog` ignores that). A preset that others inherit from is refused with a list ` - name` per line and OK. Deleting a custom printer that has no parent also deletes its filament and process presets, after its own confirmation. After deleting, the parent preset is selected, otherwise the next visible one.

| Where | English | Korean |
|---|---|---|
| title, %1% = Delete | %1% Preset | 사전 설정 %1% |
| question, %1% = Delete | Are you sure to %1% the selected preset? | 선택한 사전 설정을 %1%로 설정하시겠습니까? |
| question for a root filament preset | Are you sure to delete the selected preset?⏎If the preset corresponds to a filament currently in use on your printer, please reset the filament information for that slot. | 선택한 사전 설정을 삭제하시겠습니까? ⏎ 프리셋이 현재 프린터에서 사용 중인 필라멘트와 일치하는 경우,해당 슬롯의 필라멘트 정보를 재설정해 주세요. |
| refusal, then the list of children | Presets inherited by other presets cannot be deleted! | 다른 프리셋에 상속된 프리셋은 삭제할 수 없습니다! |
| refusal, second line | The following presets inherit this preset. | 다음 사전 설정은 이 사전 설정을 상속합니다. |
| custom printer | %d Filament Preset and %d Process Preset is attached to this printer. Those presets would be deleted if the printer is deleted. | %d개의 필라멘트 사전 설정과 %d개의 프로세스 사전 설정이 이 프린터에 연결되어 있습니다.프린터를 삭제하면 사전 설정도 삭제됩니다. |

### 11.6 Bed shape (Printer → Printable area → Set…)

`BedShapeDialog.cpp`. Left column with three framed groups, right a drawing of the bed. At least 640 px wide. OK, Cancel.

- **Shape**: combo Rectangular, Circular, Custom. Rectangular: Size X, Y (mm, 0 to 214700, default 200) and Origin X, Y (mm, ±107350, default 0). Circular: Diameter (mm, default 200), saved as 72 points. Custom: button **Load shape from STL...** takes the outline of one body.
- **Texture**: file name or None (red `#E14747` if the file is gone), **Load...** (PNG, SVG), **Remove**.
- **Model**: the same for an STL. [engine] texture and model are file paths in the preset; in a browser the file itself has to be stored.

| Where | English | Korean |
|---|---|---|
| group | Shape | 형태 |
| combo | Rectangular | 직사각형 |
| combo | Circular | 원형 |
| combo | Custom | 사용자 정의 |
| group | Settings | 설정 |
| field | Size | 크기 |
| tooltip | Size in X and Y of the rectangular plate. | 직사각형 플레이트의 X 및 Y 크기. |
| field | Origin | 원점 |
| tooltip | Distance of the 0,0 G-code coordinate from the front left corner of the rectangle. | 직사각형의 전면 왼쪽 모서리에서 Gcode 좌표 0,0 까지의 거리입니다. |
| field | Diameter | 직경 |
| tooltip | Diameter of the print bed. It is assumed that origin (0,0) is located in the center. | 출력 베드의 직경입니다. 원점(0,0)이 중심에 있다고 가정합니다. |
| button | Load shape from STL... | STL에서 모양 불러오기... |
| group | Texture | 텍스처 |
| group | Model | 모델 |
| empty file name | None | 없음 |
| button | Load... | 불러오기... |
| button | Remove | 제거 |
| tooltip prefix | Not found: | 찾을 수 없음: |
| error | Invalid file format. | 잘못된 파일 형식입니다. |
| error | Error! Invalid model | 오류! 잘못된 모델입니다 |
| error | The selected file contains no geometry. | 선택한 파일에 형상이 없습니다. |
| error | The selected file contains several disjoint areas. This is not supported. | 선택한 파일에 여러 개의 분리된 영역이 있습니다. 지원되지 않습니다. |

### 11.7 Ramming (Filament → Multimaterial → Ramming parameters → Set…)

`WipeTowerDialog.cpp:28-205`, `RammingChart.cpp`. Fixed size. When it opens a warning is shown on top. Left: chart 480 × 360 on `#F1F1F1` with draggable round points `#FF8F4A`, axes time (s) and flow (mm³/s); points move up and down only, all together while Ctrl (macOS Cmd) is held; the curve is a cubic spline with slope 0 at both ends. Right: Time 0 to 5000 ms in steps of 250, Volume (calculated), Width 10 to 300 %, Spacing 10 to 300 %.

Saved text: `<width> <spacing> <speed every 0.25 s …>| <x> <y> <x> <y> …`.

| Where | English | Korean |
|---|---|---|
| title | Ramming customization | 채워넣기 사용자 정의 |
| hint below the chart | For constant flow rate, hold %1% while dragging. | 유량을 일정하게 하려면 %1%을(를) 누른 채 끄세요. |
| heading | Total ramming | 총 래밍 |
| field, ms | Time | 시간 |
| field, mm³, read only | Volume | 부피 |
| heading | Ramming line | 래밍 선 |
| field, % | Width | 너비 |
| field, % | Spacing | 간격 |
| message on opening | Ramming denotes the rapid extrusion just before a tool change in a single-extruder MM printer. Its purpose is to properly shape the end of the unloaded filament so it does not prevent insertion of the new filament and can itself be reinserted later. This phase is important and different materials can require different extrusion speeds to get the good shape. For this reason, the extrusion rates during ramming are adjustable.⏎⏎This is an expert-level setting, incorrect adjustment will likely lead to jams, extruder wheel grinding into filament etc. | 채워넣기는 단일 압출기 다중 재료 프린터에서 툴 체인지 직전의 급속 압출을 의미합니다. 필라멘트를 뺄때 끝 모양을 적절하게 형성하여 새 필라멘트의 삽입을 방해하지 않고 나중에 다시 삽입할 수 있도록 하는 것입니다. 이 단계는 중요하며, 좋은 모양을 얻으려면 재료마다 다른 압출 속도가 필요할 수 있습니다. 이러한 이유로 채우기 중 압출 속도는 조정 가능합니다. ⏎  ⏎ 이는 전문가 수준 설정이므로 잘못 조정하면 막힘, 필라멘트 갈림 등이 발생할 수 있습니다. |

### 11.8 Compatible printers and process profiles (Filament → Dependencies)

`Tab.cpp:6935-7053`. Check box **All** + button **Set …**. All on: the list is emptied, the button is disabled and the condition field below is enabled. All off: the button opens a system list with check marks of every printer (or process) preset except the default one, with OK and Cancel; its title and text are empty in this build. Choosing none switches All on again.

## 12. Search

`Search.cpp`, `Tab.cpp:240-335`.

- The search icon replaces the preset bar by a box (corner 5, border `#FF8F4A`, icon `search` 16, hint "Search in preset…") and opens a list under it: 380 × 400 px, white, entries 30 px high, text 20 px in, Body_14 `#323A3C` (dark `#E5E5E6`), hover `#FFE0CC` (dark `#3D2A1F`).
- Only options of this tab and of the current mode, also those that a rule hides at the moment; per-extruder options once per extruder.
- Not found, because their index is lost (`Search.cpp`, `append_options`): in Filament the 27 options with a variant index (flow ratio, both nozzle temperatures, both volumetric speed options, all of Setting Overrides, the two Multi Filament options); in Printer `bed_exclude_area`, `nozzle_type`, `extruder_printable_area`. A web version may find them; to be identical it would not.
- Entry text: `Group : Label` in the current language; with the page in front (`Page : Group : Label`) when the same group and label exist on two pages. The label is the full label if there is one.
- Empty box: everything, sorted by label. Typing: fuzzy match over the whole entry text, only good hits (score above 90), best first, matching letters bold. Keys and English names are not searched in a Korean interface.
- Click: closes the list, brings back the preset bar, opens the page, scrolls to the field and gives it focus, and the label blinks orange `#FF8F4A` 11 times, 300 ms each. In Process, an object page that has the option keeps being shown, otherwise it switches to Global.
- Click elsewhere closes it. There is no keyboard selection in the list.

[engine] `find_setting` uses another search (synonyms and symptoms, made for the assistant). For the same result do the match on the page with `03-options.json`.

## 13. Keyboard

| Key | Where | Action |
|---|---|---|
| ←, ↑ / →, ↓ | page tabs focused | previous / next page |
| Tab, Shift+Tab | everywhere | next / previous control; from the page tabs into the page |
| Enter | text box | commit |
| ↑ / ↓ | spin box | ±1 |
| Arrow keys, Enter, Space | combo | change value, open or close the list |
| Cmd+1 … 4 (others Ctrl+1 … 4) | a settings field focused | main tab 1 … 4 |
| Cmd+F (others Ctrl+F) | Prepare or Preview | object search in the sidebar. **Not** the settings search, whose shortcut is commented out (`Field.cpp:256`) |

In a browser Cmd/Ctrl+1 … 4 belongs to the browser's own tabs and cannot be taken over reliably: [no].

## 14. What a change does to the rest

- Every committed change is passed to the plater (`Plater::on_config_change`), which checks what has to be sliced again. It is not an undo step on Global, Filament and Printer; on object, part, layer and plate pages it is.
- `gcode_flavor` changes the Speed page of Process (accel_to_decel, junction deviation) and Motion ability.
- `single_extruder_multi_material`, `purge_in_prime_tower` and `extruders_count` refresh the Process tab.
- `enable_support`, `support_type`, `brim_*`, `print_sequence`, `enable_prime_tower` and `timelapse_type` redraw the scene.
- With "auto calculate flushing volumes" on, the long-retraction options recalculate them.

## 15. Gap to the web app of today

| Item | Mark | Needed |
|---|---|---|
| Page and group order | [web] | `web/public/data/layout.json` has the same options in the same groups (checked: 333 process, 115 filament, 112 of 113 printer), but puts Setting Overrides last, has the printer pages in another order, and lacks `extruders_count`, icons, help links, line tooltips and the plate and object tabs. Use `03-settings.json`. |
| Developer mode, control kind, text heights | [engine] | `definitions`: add `develop`, `gui_type`, `full_width`, `height`; or read them from `03-options.json` |
| `extruders_count` | [engine] | resize all per-extruder values (`Preset::set_num_extruders`) |
| Values per extruder or variant | [web] | `set_options` takes `index` |
| Reset one, reset all, changed state | [web] | `reset_options`, `state().dirty` |
| Object and part settings | [web] | `set_object_options`; a value of `null` removes it |
| Layer ranges; plate bed type, sequences, spiral mode, skirt start | [engine] | new commands |
| Transfer changed values | [web] | read the changed keys, select, `set_options` |
| Preset inside project, detach from parent | [engine] | `save_preset` options |
| Compare presets | [engine] | values of any preset by name |
| Compatible printers list | [web] | `presets` + `set_options` |
| Bed texture and model | [engine] | store the file with the preset |
| AMS filaments in the filament combo | [no] | come from the printer over the local network or cloud |
| Cloud preset synchronisation | [no] | needs the Bambu or Orca account login |
| `post_process` scripts | [no] | start programs on the computer; the field can be edited and saved |
| Cmd/Ctrl+1 … 4 | [no] | reserved by browsers |
