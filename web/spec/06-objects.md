# 06. Object list, parts, height ranges, import/export, text and SVG

What the desktop shows and does (VerSlicer build). Read from the code at commit `8b614735`.

## 0. How to read this

- Files: **OL** `src/slic3r/GUI/GUI_ObjectList.cpp`, **DM** `ObjectDataViewModel.cpp`, **ER** `ExtraRenderers.cpp`, **GF** `GUI_Factories.cpp`, **PL** `Plater.cpp`, **LY** `GUI_ObjectLayers.cpp`, **OS** `GUI_ObjectSettings.cpp`, **OT** `GUI_ObjectTable.cpp`, **OTS** `GUI_ObjectTableSettings.cpp`, **OC** `ObjColorDialog.cpp`, **SM** `StepMeshDialog.cpp`, **PP** `ParamsPanel.cpp`, **TAB** `Tab.cpp`, **MF** `MainFrame.cpp`, **APP** `GUI_App.cpp`, **EM** `Gizmos/GLGizmoEmboss.cpp`, **SVG** `Gizmos/GLGizmoSVG.cpp`, **EN** `web/engine/src/engine.cpp`. All desktop files are in `src/slic3r/GUI`.
- `"English" (KO: "…")` = msgid and its msgstr in `localization/i18n/ko/OrcaSlicer_ko.po`. "KO: same" = the translation is the same text. "KO: none" = no translation, the English is shown.
- Tags: **[web]** possible with the engine as it is. **[engine]** needs a new command in EN. **[no]** impossible in a browser.
- Sizes are px at 100 % scale (`FromDIP(n)` = n CSS px). `em` = 10 px.
- Colours: light value / dark value. The dark value is the pair in `Widgets/StateColor.cpp:8-56`.
- Icons: `resources/images/<name>.svg`, 16 px high unless said otherwise (`wxExtensions.hpp:60`). There are no separate dark files for the list icons: the SVG source is recoloured in dark mode (`BitmapCache.cpp:325-348`): `#262E30→#EFEFF0`, `#323A3D→#B3B3B5`, `#808080→#818183`, `#CECECE→#54545B`, `#6B6B6B→#818182`, `#909090→#FFFFFF`, `#FF8F4A→#E67A2E`, `#F1F1F1→#36363B`, `#DBDBDB→#4A4A51`, `#F0F0F1→#333337`. In light mode `#949494→#7C8282`, `#00FF00→#FFB07A`. Do the same replacement on the web.
- `dot.svg` is an **empty** image. Where the code says "dot", nothing is visible.
- "sel" = selection. "Snapshot" = one undo step (section 16).
- This fork is FFF only and Bambu only. The SLA branches (`sla_object_menu`, `layer_menu`, resin import) are dead: do not build them.

## 1. Where the list is and when it shows [web]

PL:2300-2388, 4071-4083; PP:264-301, 440-453, 569-660.

- The left sidebar, "Process" title bar: icon `process`, label "Process" (KO: "프로세스"), then a two-way switch "Global" (KO: "전역") | "Objects" (KO: "객체") (max width 12 em). Default: Global.
- **Global**: the list and its search box are hidden. The process settings are the global ones.
- **Objects**: below the title bar come, top to bottom: search box, object list, height range panel (section 11, only for layer items), per-object settings tab (section 10). List : settings share the remaining height 2 : 3 (sizer proportions; PL:2367, 2380).
- The word "Objects" of the switch turns to the "modified" colour (`#FD6F28`, `get_label_clr_modified`) while Global is active and any object or part has own settings (PP:661-693).
- The right end of the title bar has icon button `table`, tooltip "View all object's settings" (KO: "모든 객체 설정 보기"): opens the object table (section 12). Next to it `compare`, tooltip "Compare presets" (KO: "사전 설정 비교").
- After loading a project whose objects have own settings, the switch jumps to Objects by itself (PL:12415, PP:695).
- After adding a part/modifier from a menu, or "Edit Process Settings", it also switches to Objects, and `tips_arrow` (24 px icon, right of the switch) blinks: 300 ms on/off, 11 ticks, then hides (PP:166-224, 640-659).

### 1.1 Search box [web]

PL:2318-2369; `Search.cpp:826-1023`; DM:1543-1600.

- Full width box, no radius, border `#CECECE`/`#54545B`; with focus `#FF8F4A`/`#E67A2E`. Icon `search` 16 px at the left. Text 13 px, colour `#262E30`/`#EFEFF0`. Hint: "Search plate, object and part." (KO: "플레이트, 객체 및 부품을 검색합니다.")
- On focus a popup opens under the box (380 px × 400 px list area, white/`#2D2D31`, scrollbar thumb `#C4C4C4`), with all rows of the tree. Row height 30 px, text 14 px at x = 20, y = 5, colour `#323A3C`/`#E5E5E6`.
- Row text = path joined by ":" without spaces: plate → `Plate 1`; object → `Plate 1:Benchy`; part → `Plate 1:Benchy:Generic-Cube`; also instances, layers, info rows. The tooltip is the same text.
- Typing filters by substring, case-insensitive. The hits are bold (every occurrence).
- Click on a row: the popup closes, that row is selected and scrolled into view, the object is selected in 3D. Leaving the popup closes it and clears the text.

## 2. The tree [web]

DM:29-190, 380-600; OL:4027-4156; `ObjectDataViewModel.hpp:26-37`.

Tree levels (all expanded when created):

```
Plate 1 (custom name)          itPlate
  Object                       itObject
    Cut connectors             itInfo   (only this info type is ever added)
    Part / Negative / Modifier / Blocker / Enforcer     itVolume
    Layers                     itLayerRoot
      Range 0.00-2.00 (mm)     itLayer
    Instances                  itInstanceRoot
      Instance 1               itInstance
Outside                        itPlate, index -1, always the last row, always present
```

- **Plate row**: "Plate" (KO: "플레이트") + " N"; with a custom name " (name)" is added, e.g. `Plate 2 (Lid)`. Order = plate order. The row "Outside" is "Outside" (KO: "외부").
- **Object** sits under the plate that contains its **first instance completely** (`contain_instance_totally`), else under "Outside". When an object is moved, the row changes parent, stays selected and expanded (OL:846-879).
- **Part rows** exist only when the object has more than one volume. A one-part object is a single row without children. For cut objects connector volumes are not listed as parts; part rows appear only if there is more than one non-connector part, or any non-solid part (OL:4085-4156).
- Part order inside an object is always: solid parts, negative parts, modifiers, support blockers, support enforcers (`sort_volumes(true)`), then insertion order.
- **"Cut connectors"** "Cut connectors" (KO: "잘라내기 커넥터"), icon `cut_connectors`: shown when the object is a part of a cut, has connectors and more than one volume (OL:3862-3887).
- **Layers root** "Layers" (KO: "레이어"), icon `height_range_modifier`. Placed after the parts, before Instances.
- **Layer row**: "Range" (KO: "범위") + ` %.2f-%.2f ` + "(" "mm" (KO: same) ")", icon `height_range_layer`. Example `Range 0.00-2.00 (mm)`. Sorted by height.
- **Instances root** `Instances` and `Instance N` (literal, untranslated in the catalogue template; `[P2]Instance 1` when the instance is on plate ≥ 1 and the index was renumbered, DM:353-365). Shown only when the object has more than one instance.
- There is no "Settings" row: own settings are shown by the lock icon in the last column (`NEW_OBJECT_SETTING 1`, OL:3803-3827).
- Hidden in this fork: info rows for support painting, colour painting, fuzzy skin, sinking (they are columns or nothing). `INFO_ITEMS` still holds their names, but `update_info_items` only adds "Cut connectors". Fuzzy-skin and seam painting have **no** mark in the list.

## 3. Columns [web]

OL:402-482, 1030-1078; DM.hpp:39-52. No header row, no border, no row lines, multi-selection.

| # | Column | Width | Content | Shown when |
|---|---|---|---|---|
| 1 | Name | rest of the width | icon(s) + text, left | always |
| 2 | Variable height | 30 | `obj_variable_layer_height` | at least one object has a variable layer height profile (more than 4 numbers) |
| 3 | Printable | 30 | `check_on` / `check_off_focused` | always |
| 4 | "Fila." (KO: "필라멘트.") | 50 | colour field with number, 44 × 20 | more than 1 filament |
| 5 | Support painting | 30 | `objlist_support_painting` | any object has painted supports |
| 6 | Colour painting | 30 | `objlist_color_painting` | any object is colour painted |
| 7 | Sinking | 30 | `objlist_sinking` | any object is below the plate |
| 8 | Reset settings | 30 | `lock_normal` | always (empty cell when there is nothing to reset) |

Columns 2 to 8 are centred. Only the name column takes the free width. When a column disappears, Name gets its width at once.

What each row type shows:

| Row | Col 2 | Col 3 | Col 4 | Col 5-7 | Col 8 |
|---|---|---|---|---|---|
| Plate | – | – | – | – | lock if the plate has own settings |
| Object | if variable | yes (with several instances: on if any instance is on) | filament, 1 if none set | if painted / sinking | lock if own settings |
| Part (solid) | – | – | own filament, else the object's | – | lock |
| Modifier | – | – | own filament, or the text field "default" when 0 | – | lock |
| Negative, blocker, enforcer | – | – | empty, not editable | – | never |
| Layer | – | – | own filament, or "default" when 0 | – | lock (layer height counts only if it differs from the object's) |
| Instance | – | yes, its own | empty | – | – |

**Filament field** (`wxExtensions.cpp:493-581, 717-778`): 44 × 20 px solid colour, number centred, 12 px font shrunk to fit; text white if the colour's luminance < 0.51, else black; colours with R, G and B all > 224 get a grey 1 px border. Transparent colour: checkered `transparent.svg`. Multi-colour filaments: stripes or gradient. "default" field: 45 × 20, no fill, text "default" (KO: "기본값") centred, black.

## 4. Look of a row

- Font 13 px (`Label::sysFont(13)`), text `#262E30`/`#EFEFF0`, **the same colour for selected and unselected rows**.
- Selected background `#FFE0CC`/`#3D2A1F`; focus rectangle 1 px `#FF8F4A`/`#E67A2E`; expander: a filled triangle `#7C8282` (right = closed, down = open) (OL:90-133). These are the Windows values; on macOS the native selection is used. For the web use these values.
- List background: white / `#2D2D31`.
- Name cell: icon at the left edge, vertically centred, then 4 px, then the text, ellipsis at the end (ER:98-150).

### 4.1 Icons in the name column (DM:505-585)

Drawn left to right, 4 px apart: **warning**, **lock**, **part type**.

- Warning `obj_warning`: the mesh was repaired on load or is not manifold. An object gets it if any part has it.
- Lock `cut_`: the object belongs to a cut (also on its solid and negative parts).
- Part type icons (objects have none):

| Type | Mesh | Text | SVG |
|---|---|---|---|
| Part | `menu_add_part` | `add_text_part` | `svg_part` |
| Negative part | `menu_add_negative` | `add_text_negative` | `svg_negative` |
| Modifier | `menu_add_modifier` | `add_text_modifier` | `svg_modifier` |
| Support blocker | `menu_support_blocker` | – | – |
| Support enforcer | `menu_support_enforcer` | – | – |

[engine] `objects()` gives `open_edges` per object only. Missing: "repaired errors" and open edges **per part**, is_text / is_svg, is_cut / connector flags, layer ranges, variable profile, auto_drop.

## 5. Tooltips of the list [web]

OL:544-664. No tooltip while more than one row is selected.

| Where | Text (macOS) | Text (others) |
|---|---|---|
| Reset column, only if the lock is shown | "Right button click the icon to drop the object settings" (KO: "아이콘을 마우스 우클릭하여 객체 설정을 드롭합니다") | "Click the icon to reset all settings of the object" (KO: "아이콘을 클릭하여 객체의 모든 설정을 초기화합니다") |
| Printable column | "Right button click the icon to drop the object printable property" (KO: "아이콘을 마우스 우클릭하여 객체 출력 가능 속성을 드롭합니다") | "Click the icon to toggle printable property of the object" (KO: "아이콘을 쿨릭하여 객체의 출력 가능한 속성을 전환합니다") |
| Support painting | "Click the icon to edit support painting of the object" (KO: "아이콘을 클릭하여 객체의 서포트 칠하기를 편집합니다") | same |
| Colour painting | "Click the icon to edit color painting of the object" (KO: "아이콘을 클릭하여 객체의 색상 칠하기를 편집합니다") | same |
| Sinking | "Click the icon to shift this object to the bed" (KO: "아이콘을 클릭하여 이 객체를 베드로 옮깁니다") | same |
| Name column, x = 20…40 px, row with a warning | mesh error text, below | same |

On the web use the "others" texts: a left click does it.

Mesh error text: line 1 (if repaired) "%1$d error repaired" (KO: "%1$d 오류 수정됨"); plural "%1$d errors repaired" (KO: "%1$d 오류 수정됨"); if not manifold "Remaining errors" (KO: "남은 오류")`:` newline, tab, "%1$d non-manifold edge" (KO: "%1$d 비다양체 가장자리"); plural "%1$d non-manifold edges" (KO: "%1$d 비다양체 가장자리"); then an empty line and "Click the icon to repair model object" (KO: "아이콘을 클릭하여 모델 객체를 수리하세요"). The object info box uses instead "Error: %1$d non-manifold edge." (KO: "오류: %1$d 비 다양체 가장자리.") / "Error: %1$d non-manifold edges." (KO: "오류: %1$d 비 다양체 가장자리.") plus the "repaired" line.

## 6. Clicks [web] unless marked

OL:159-241, 1441-1567, 6330-6414.

| Click | Effect |
|---|---|
| Plate row | makes it the current plate (in Preview: `select_sliced_plate`), clears the 3D selection, shows the plate settings |
| Object / instance / part row | selects the same in 3D. Row "Cut connectors": all connector volumes |
| Layers root or layer row | selects the parent object; the layer band is highlighted in 3D; the height range panel opens |
| Variable height icon | opens the variable layer height tool, only if the object already has a variable profile [engine] |
| Printable box | toggles "printable" of all selected objects/instances to the opposite of the **first** selected one. Object row = all its instances |
| Filament field | first click selects, then the filament list opens (section 8) |
| Support painting icon | opens the support painting tool; if already open, closes it |
| Colour painting icon | the same for colour painting; not in the assembly view |
| Sinking icon | drops the object onto the bed. Snapshot "Shift objects to bed". Not in Preview |
| Lock icon | removes all own settings of the row (snapshot "Reset Options"); the filament is kept. Plate: bed type, skirt start angle, print sequence, layer sequences and spiral mode go back to default [engine for plates]. Layer: the layer height goes back to the object's |
| Warning icon (name cell, x 20…40 px) | runs "Fix model" |
| Right click | selects the row, opens its menu (section 9). Disabled while Preview is shown |
| Right click on empty area | default menu |
| Double click / click on a selected name | rename (section 7) |

Multi-selection rules (OL:5181-5361): Ctrl/Cmd + click and Shift + click. Objects and instances can be mixed; parts only with parts of the same object; layers only with layers of the same object. A wrong extra row is unselected again and an info box appears, title "VerSlicer - " + "Info" (KO: "정보"), text "Selection conflicts" (KO: "선택 출돌함") + empty line + "If the first selected item is an object, the second should also be an object." (KO: "첫 번째로 선택한 항목이 객체이면 두 번째 항목도 객체여야 합니다.") or "If the first selected item is a part, the second should be a part in the same object." (KO: "첫 번째로 선택한 항목이 부품이면 두 번째 항목은 동일한 객체의 부품이어야 합니다."). With Shift only the valid rows stay selected and the box is shown too. Selecting a row and its parent keeps only the child. In 3D the selection follows; a selection made in 3D selects the rows and scrolls to them. Nothing selected → the row of the current plate is selected.

While the Scale tool is open, selecting one piece of a cut object selects all pieces of that cut (OL:5378-5406).

### 6.1 Keys while the list has the focus

OL:243-299, 1745-1791. "Ctrl" is Cmd on macOS.

| Key | macOS | Windows/Linux |
|---|---|---|
| Delete selected | Backspace | Delete |
| Select all | Cmd+A | Ctrl+A |
| Copy, cut, paste | Cmd+C, X, V | Ctrl+C, X, V |
| Clone | Cmd+M | Ctrl+K |
| Undo, redo | Cmd+Z, Cmd+Y | Ctrl+Z, Ctrl+Y |
| Set filament 1-9 | 1-9 | 0-9 (0 = default) |
| Add / remove instance | – | + / - |
| Toggle printable | – | p |
| Toggle auto drop | – | d |

In the 3D view: `V` = printable, `+`/`-` = instances, Delete (macOS also Backspace) = delete, Cmd/Ctrl+K = clone, Cmd/Ctrl+D = delete all, Cmd/Ctrl+T = text (`GLCanvas3D.cpp:3310-3573`). The menus show "Printable\tV" and "Clone\tCtrl+K".

Select all: with nothing or an object selected → all objects. With a part, instance or layer selected → all siblings. Digits do nothing with a single filament. Shortcuts are off while a name is edited.

Copy/paste of list items (OL:1216-1370, 1688-1722): if a layer or the Layers root is selected, Copy takes the height ranges (root = all ranges) and Paste merges them into the selected object, then selects its Layers root [engine]. Everything else copies geometry (section 13.9).

## 7. Rename [web]

OL:417-420, 1124-1161, 6330-6449; ER:182-243.

- In place, in the name cell, for **plates, objects and parts**. Not for layers, instances, "Cut connectors", "Outside".
- The field covers the text right of the icon, takes the list's background and text colour, all text selected. Enter or losing focus saves, Esc cancels.
- Editing a plate shows only the custom part of the name (`Lid`, not `Plate 2 (Lid)`), empty if none. Empty is allowed for a plate and removes the custom name. For objects and parts an empty name is refused silently.
- Not allowed: `< > : / \ | ? * "`. Then the name stays and an error box says "Invalid name, the following characters are not allowed:" (KO: "잘못된 이름입니다. 다음 문자는 사용할 수 없습니다:") + ` <>:/\|?*"`.
- Snapshots: "Rename Object", "Rename Part"; plate rename has none here. Renaming a one-part object renames its part too (the web engine's `rename` does not: do both calls).
- There is **no** "Rename" entry in the menus of this build (only in the dead resin menu) and no rename dialog is reachable. Plates can also be renamed with "Edit Plate Name" (9.7).

## 8. Changing the filament in the list [web]

ER:290-345; OL:1080-1122, 1624-1661, 6452-6539.

- Editable for objects, parts, modifiers and layers. A drop-down opens at the cell at once: one row per filament, only the 44 × 20 colour field with the number, no text. For modifiers and layers the first row is "default" (KO: "기본값").
- Choosing closes it. Snapshot "Change Filament". Setting it on an **object** removes the own filament of all its parts, so the parts follow.
- With several rows selected use the menu or the digit keys: snapshot "Change Filaments", applies to all selected (instances → their object; skips negative, blocker, enforcer and the Layers root; "Cut connectors" → all connector volumes). 0 / "Default": object → 1; solid part → the object's filament; modifier and layer → 0.
- When a filament slot is removed: objects that used it get filament 1 (or the replacement), higher numbers move down by one; the same for parts, layers, support filament and support interface filament (OL:741-843).

## 9. Context menus

GF; which menu: OL:1569-1622 (list), PL:10759-10829 (3D view). Menus look native. An entry that is not possible now is **greyed, not removed**, unless the text says "only if". "──" = separator. Icons in menus are 16 px and only where named.

| Selection | Menu |
|---|---|
| nothing (empty area of list or 3D view) | 9.5 default |
| 1 object, or one/several instances in 3D | 9.1 object |
| 1 instance row, or several instances of one object, in the **list** | 9.4 instance |
| 1 part/modifier/negative/blocker/enforcer | 9.2 part; text part or SVG part: 9.3 |
| several objects or parts | 9.6 multi |
| plate row, or right click on the plate in 3D | 9.7 plate |
| layer, Layers root, Cut connectors | no menu |
| assembly view | 9.8 |

### 9.1 Object menu

Static part GF:1444-1505, then GF:1825-1834. Real order on screen:

| # | Entry | Shortcut shown | Enabled when | Action | Tag |
|---|---|---|---|---|---|
| 1 | "Add instance" (KO: "인스턴스 추가") | + | one object selected, all its instances printable, not cut, no tool editing, no job running | 13.8 | [web] |
| 2 | "Remove instance" (KO: "인스턴스 제거") | - | the object has > 1 instance, not cut | removes the last instance | [web] |
| 3 | "Set number of instances" (KO: "인스턴스 수 설정")… | | as 1 | number dialog, 13.8 | [web] |
| 4 | "Fill bed with instances" (KO: "베드를 인스턴스로 채우기")… | | as 1 | 13.8 | [engine] |
| ── | | | | | |
| 5 | "Set as an individual object" (KO: "개별 객체로 설정"); if all instances are selected "Set as individual objects" (KO: "개별 객체로 설정") | | the object has > 1 instance | 13.8 | [engine] |
| ── | | | | | |
| 6 | "Clone" (KO: "복제") | Ctrl+K (Cmd+K on macOS) | always | clone dialog, 13.7 | [engine] |
| 7 | "Fix model" (KO: "모델 수리") | | an object or part is selected (also healthy ones) | 13.4 | [web], per part [engine] |
| 8 | "Simplify Model" (KO: "모델 단순화") | | one object, tool not open | opens the simplify tool | [web] |
| 9 | "Subdivision mesh" (KO: "서브디비전 메쉬")"(Lost color)" (KO: "(색상 손실)") (two strings joined) | | no open edges | 13.5 | [engine] |
| ── | | | | | |
| 10 | "Mesh boolean" (KO: "메시 합집합/차집합/교집합") | | more than one part, or one part that can be split | 13.3 | [engine] |
| 11 | "Center" (KO: "중앙") | | not already in the middle of the plate | moves the middle of the selection (X, Y) to the plate centre. Snapshot "Move Object" | [web] |
| 12 | "Drop" (KO: "내리기") | | lowest point of the sel > -0.001 mm | puts it on the bed. "Move Object" | [web] |
| 13 | "Split" (KO: "분할") ▸ | | can split to objects | 13.2 | |
| | ▸ "To objects" (KO: "객체로") `menu_split_objects` | | more than one part, or the mesh has separate shells | | [web] |
| | ▸ "To parts" (KO: "부품으로") `menu_split_parts` | | the only part has separate shells | | [web] |
| 14 | "Mirror" (KO: "반전") ▸ | | one instance selected, not cut | | [web] |
| | ▸ "Along X axis" (KO: "X축") `menu_mirror_x`, "Along Y axis" (KO: "Y축") `menu_mirror_y`, "Along Z axis" (KO: "Z축") `menu_mirror_z` | | | mirrors in place | [web] |
| 15 | "Delete" (KO: "삭제") | "Backspace" (KO: same); Windows "Del" (KO: same) and icon `menu_delete` | sel not empty, not the prime tower | 13.6 | [web] |
| ── | | | | | |
| 16 | "Add part" (KO: "부품 추가") ▸ `menu_add_part` | | one object/instance selected | submenu A | [web] |
| 17 | "Add negative part" (KO: "비우기 부품 추가") ▸ `menu_add_negative` | | " | submenu A | [web] |
| 18 | "Add modifier" (KO: "수정자 추가") ▸ `menu_add_modifier` | | " | submenu A | [web] |
| 19 | "Add support blocker" (KO: "서포트 차단기 추가") ▸ `menu_support_blocker` | | " | submenu A without Text and SVG | [web] |
| 20 | "Add support enforcer" (KO: "서포트 강제기 추가") ▸ `menu_support_enforcer` | | " | same | [web] |
| 21 | "Height range Modifier" (KO: "높이 범위 수정자") `height_range_modifier` | | " | section 11, and switches to Objects | [engine] |
| ── | | | | | |
| 22 | ☑ "Printable" (KO: "출력 가능") | V | always | toggles, tick = printable | [web] |
| ── | | | | | |
| 23 | ☑ "Auto Drop" (KO: "자동 내려놓기") | | always | 13.10 | [engine] |
| ── | | | | | |
| 24 | "Edit Process Settings" (KO: "프로세스 설정에서 편집") | | an object, instance or part is selected | switches to Objects, tip dialog (10.4) | [web] |
| 25 | "Copy Process Settings" (KO: "프로세스 설정 복사") | | one object, instance or part | 10.5 | [web] |
| 26 | "Paste Process Settings" (KO: "프로세스 설정 붙여넣기") | | something of the **same row type** was copied | 10.5 | [web] |
| 27 | "Edit in Parameter Table" (KO: "객체/부품 설정에서 편집") | | one object, instance or part | section 12 | [web] |
| 28 | "Flush Options" (KO: "버리기 옵션") ▸ | | **only if** more than one filament is used on the current plate and the object lies in it | submenu B | [web] |
| ── | | | | | |
| 29 | "Reload from disk" (KO: "디스크에서 다시 불러오기") | | the part came from a file | 14.8 | [no]* |
| 30 | "Replace 3D file" (KO: "3D 파일 교체")… | | exactly one part, not cut | 14.9 | [engine] |
| 31 | "Replace all with 3D files" (KO: "모든 파트를 3D 파일로 교체")… | | not exactly one part, not cut | 14.9 | [engine]* |
| 32 | "Export as one STL" (KO: "하나의 STL로 내보내기")… | | one object/instance | 15.1 | [web] |
| 33 | "Export as one DRC" (KO: "하나의 DRC로 내보내기")… | | " | 15.1 | [engine] |
| 34 | "Convert from inches" (KO: "인치에서 변환") | | **only if** no part is converted from inches | 13.11 | [engine] |
| 35 | "Restore to inches" (KO: "인치로 복원") | | **only if** all parts are converted from inches | | [engine] |
| 36 | "Convert from meters" (KO: "미터에서 변환") | | **only if** no part is converted from meters | | [engine] |
| 37 | "Restore to meters" (KO: "미터로 복원") | | **only if** all parts are converted from meters | | [engine] |
| 38 | "Invalidate cut info" (KO: "잘못된 잘라내기 정보") | | **only if** the object is a cut piece | 13.12 | [engine] |
| 39 | "Edit text" (KO: "텍스트 편집") `cog` | | **only if** the sel is one text volume | opens the text tool | [engine] |
| 40 | "Edit SVG" (KO: "SVG 편집") `cog` | | **only if** the sel is one SVG volume | opens the SVG tool | [engine] |
| 41 | "Change Filament" (KO: "필라멘트 변경") ▸ | | **only if** there is more than one filament | submenu C | [web] |

"…" at the end = the three-dot suffix (`dots`). *see section 22 for what a browser can do here.
There is no "Rename", no "Scale to build volume" and no "Fill bed with copies" in this menu: they exist in the code but only in the dead resin/old menus.

**Submenu A** (GF:537-569): "Load..." (KO: "불러오기...") `menu_load` ── "Cube" (KO: "정육면체") `menu_obj_cube`, "Cylinder" (KO: "원기둥") `menu_obj_cylinder`, "Sphere" (KO: "구체") `menu_obj_sphere`, "Cone" (KO: "원뿔") `menu_obj_cone`, "Disc" (KO: "디스크") `menu_obj_disc`, "Torus" (KO: "토러스") `menu_obj_torus` ── "Text" (KO: "텍스트") `menu_obj_text` ── "SVG" (KO: same) `menu_obj_svg`. "Load..." is missing when the submenu adds a new object (9.5, 9.7). Text and SVG [engine] as editable shapes.

**Submenu B** (GF:1085-1176), three tick boxes, enabled only with the prime tower on (`enable_prime_tower`); each writes the object's own setting: "Flush into objects' infill" (KO: "객체의 채우기에서 버리기") `flush_into_infill`, "Flush into this object" (KO: "객체에서 버리기") `flush_into_objects`, "Flush into objects' support" (KO: "객체의 서포트에서 버리기") `flush_into_support`. Tick = own value, else the global one.

**Submenu C** (GF:2183-2265): one entry per filament: colour field 20 × 20 with the number, then the filament preset name (`label(false)`: name without the "modified" mark), or "Filament %d" (KO: "필라멘트 %d") if the preset is unknown. If a modifier is in the selection the first entry is "Default" (KO: "기본값") without a field. All entries are enabled; the current one is not marked.

### 9.2 Part menu (parts, negatives, modifiers, blockers, enforcers)

GF:1592-1624, 1847-1853.

1. "Delete" (KO: "삭제") 2. "Fix model" (KO: "모델 수리") 3. "Simplify Model" (KO: "모델 단순화") 4. "Subdivision mesh" (KO: "서브디비전 메쉬")"(Lost color)" (KO: "(색상 손실)") 5. "Center" (KO: "중앙") 6. "Drop" (KO: "내리기") 7. "Mirror" (KO: "반전") ▸ 8. "Split" (KO: "분할") ▸ (To objects / To parts; the submenu is enabled only if "to objects" is, which is never the case for a part row, so it is grey) ── 9. "Edit Process Settings" (KO: "프로세스 설정에서 편집") 10. "Copy Process Settings" (KO: "프로세스 설정 복사") 11. "Paste Process Settings" (KO: "프로세스 설정 붙여넣기") 12. "Change type" (KO: "유형 변경") ▸ 13. "Reload from disk" (KO: "디스크에서 다시 불러오기") 14. "Replace 3D file" (KO: "3D 파일 교체")… 15. "Replace all with 3D files" (KO: "모든 파트를 3D 파일로 교체")… 16. unit entries as 9.1 #34-37 17. "Change Filament" (KO: "필라멘트 변경") ▸ (not for negative, blocker, enforcer; only with > 1 filament) 18. "Edit in Parameter Table" (KO: "객체/부품 설정에서 편집").

**Change type** ▸ (GF:790-857), tick at the current type(s): "Part" (KO: "부품"), "Negative Part" (KO: "비우기 부품"), "Modifier" (KO: "수정자"), "Support Blocker" (KO: "서포트 차단기"), "Support Enforcer" (KO: "서포트 강제기"). The last two are grey if the sel contains a text or SVG part. Changing the only solid part shows the error "The type of the last solid object part is not to be changed." (KO: "마지막 꽉찬 객체 부품의 유형은 변경되지 않습니다."). Snapshot "Change part type"; parts are sorted again, the changed ones stay selected. [web]

### 9.3 Text part and SVG part menu

GF:1561-1590, 1855-1869. Text: 1. "Edit text" (KO: "텍스트 편집") `cog` 2. Delete 3. Fix model 4. Simplify Model 5. Center 6. Mirror ▸ ── 7. Edit / Copy / Paste Process Settings 8. Change type ▸ 9. Change Filament ▸ 10. Edit in Parameter Table.
SVG: the same with "Edit SVG" (KO: "SVG 편집") `cog` first and without Center. Status-bar help: "Ability to change text, font, size, ..." (KO: "텍스트, 글꼴, 크기 등을 변경하는 기능..."), "Change SVG source file, projection, size, ..." (KO: "SVG 소스 파일, 투영, 크기 변경...").

### 9.4 Instance menu

One entry: "Set as an individual object" (KO: "개별 객체로 설정") / "Set as individual objects" (KO: "개별 객체로 설정") (GF:859-879). [engine]

### 9.5 Default menu (empty area)

GF:1372-1399. "Add Primitive" (KO: "기본 모델 추가") ▸ (submenu A without Load) , "Add Handy models" (KO: "핸디 모델 추가") ▸, "Add Models" (KO: "모델 추가") (file dialog, same as Import, grey while slicing) ── ☑ "Show Labels" (KO: "이름표 보기") (only enabled in the 3D view). On Windows the first three have icon `menu_add_part`; on macOS and Linux no icon.

**Handy models** ▸ (GF:572-636) [web], no icons, files in `resources/handy_models/`:

| Entry | File |
|---|---|
| "Orca Cube" (KO: "Orca 큐브") | `OrcaCube_v2.3mf` |
| "Orca Tolerance Test" (KO: "Orca 공차 테스트") | `OrcaToleranceTest.drc` |
| "3DBenchy" (KO: "3D 벤치") | `3DBenchy.drc` |
| "Cali Cat" (KO: same) | `calicat.drc` |
| "Autodesk FDM Test" (KO: "Autodesk FDM 테스트") | `ksr_fdmtest_v4.drc` |
| "Voron Cube" (KO: "보론 큐브") | `Voron_Design_Cube_v7.drc` |
| "Stanford Bunny" (KO: "스탠포드 버니") | `Stanford_Bunny.drc` |
| "Orca String Hell" (KO: "Orca 스트링 지옥") | `Orca_stringhell.drc` |

They are loaded as geometry only. After "Orca String Hell", if `only_one_wall_top` is on and `min_width_top_surface` > 0: dialog "Suggestion" (KO: "제안"), warning icon, Yes/No: "This model features text embossment on the top surface. For optimal results, it is advisable to set the 'One Wall Threshold (min_width_top_surface)' to 0 for the 'Only One Wall on Top Surfaces' to work best.\nYes - Change these settings automatically\nNo  - Do not change these settings for me" (KO: "이 모델은 상단 표면에 텍스트 엠보싱이 있습니다. 최적의 결과를 얻으려면 '상단 표면의 한 벽만'에 대해 '한 벽 임계값(min_width_top_surface)'을 0으로 설정하는 것이 가장 좋습니다.\n예 - 이 설정을 자동으로 변경합니다\n아니요 - 이 설정을 변경하지 않음") Yes sets `min_width_top_surface` = 0.

### 9.6 Several rows

GF:1884-1968. The type of the **last** selected row decides.

Objects / instances: "Assemble" (KO: "병합") (only if every row is an object or instance and none is cut) · Center · Drop · Fix model · Delete ── ☑ Printable (tick if all are) ── ☑ Auto Drop ── Edit / Copy (grey) / Paste Process Settings ── unit entries · Replace all with 3D files… · "Set Filament for selected items" (KO: "선택한 항목의 필라멘트로 설정") ▸ ── Export as one STL… · "Export as STLs" (KO: "여러 STL로 내보내기")… · Export as one DRC… · "Export as DRCs" (KO: "DRC로 내보내기")….

Parts: Center · Drop · Fix model · Delete · unit entries · Replace all with 3D files… · Split ▸ · Edit / Copy / Paste Process Settings ── Change type ▸ · Set Filament for selected items ▸.

Several plates only: Replace all with 3D files…. Plates mixed with other rows: no menu.

### 9.7 Plate menu

GF:1681-1787, 2017-2022, 2320-2383. The entries act on the clicked plate, which becomes current.

1. "Select All" (KO: "모두 선택") 2. "Select All Plates" (KO: "모든 플레이트 선택") (grey without objects) 3. "Delete All" (KO: "모두 삭제") 4. "Arrange" (KO: "정렬") 5. "Reload All" (KO: "모두 다시 불러오기") [no]* 6. "Auto Rotate" (KO: "자동 회전") (= auto orient all objects of the plate) 7. "Delete Plate" (KO: "플레이트 삭제") (grey with one plate; Windows icon `menu_delete`) ── 8. "Add Primitive" (KO: "기본 모델 추가") ▸ 9. "Add Handy models" (KO: "핸디 모델 추가") ▸ 10. "Add Models" (KO: "모델 추가") 11. "Replace all with 3D files" (KO: "모든 파트를 3D 파일로 교체")… 12. "Lock" (KO: "잠금") or "Unlock" (KO: "잠금 해제") [engine] 13. "Edit Plate Name" (KO: "플레이트 이름 편집").

1 and 3-6 are grey when the plate is empty. All [web] unless marked. "Delete Plate" asks nothing and keeps the objects: they move beside the plates and appear under "Outside" (`PartPlate.cpp:4455-4530`). The web engine's `remove_plate` deletes them: different, [engine]. Snapshot "delete partplate".

**Edit Plate Name** dialog (`PlateSettingsDialog.cpp:644-714`): title "Edit Plate Name" (KO: "플레이트 이름 편집"), label "Plate name" (KO: "플레이트 이름") 14 px, field 240 px, max 250 characters, margin 30 px, buttons OK / Cancel; Enter = OK. No undo step. [web]

### 9.8 Assembly view menus

GF:1970-1988, 2024-2056. "Hide" (KO: "숨기기") or "Show" (KO: "보이기") (Hide if any selected volume is visible; hidden volumes are drawn nearly transparent) · Delete ── "Change filament" (KO: "필라멘트 변경") ▸ or "Set filament for selected items" (KO: "선택한 항목의 필라멘트로 설정") ▸. Here the submenu starts with "Default" (KO: "기본값") and the current one is greyed and has " (" + "current" (KO: "현재") + ")" behind its name. [web]

## 10. Settings for one object, part, layer or plate

### 10.1 Which tab shows [web], layers and plates [engine]

OS:181-291, PP:569-600, TAB:2928-3525. The settings tab under the list depends on the selection. Its fields look like the global ones.

| Selected | Tab pages | Settings offered | Compared with |
|---|---|---|---|
| Plate | one page "Plate Settings" (KO: "플레이트 설정") | `curr_bed_type`, `skirt_start_angle`, `print_sequence`, `spiral_mode`, `first_layer_sequence_choice`, `other_layers_sequence_choice` | global / project |
| Object(s) | "Frequent" (KO: "빈도") first, then the normal process pages (Quality, Strength, Speed, Support, Multimaterial, Others) | object + region settings | global process, plate settings |
| Part(s), modifier | same pages | region settings only: no layer height, support, brim, … ; empty groups and pages are removed | the object |
| Layer(s) | same pages | region settings + `layer_height` | the object |
| Layers root, Instances, Outside … | nothing (panel hidden) | | |

- Page "Frequent": `layer_height`, `sparse_infill_density`, `wall_loops`, `enable_support` (those that belong to the row type).
- Negative parts, blockers and enforcers get no lock icon and own settings have no effect.
- A changed value is stored in the row at once (snapshot "Change Option <key>"), even if equal to the global value. The field gets the "modified" mark and a reset arrow; the arrow deletes the own value again.
- Several objects (or several parts of one object) selected: a value that differs between them is shown **empty**; editing sets it for all.
- Own settings → lock icon in the last column. Extruder (filament) does not count.
- Exact option sets: object = `PrintObjectConfig` + `PrintRegionConfig` keys, part = `PrintRegionConfig` keys (`GF:159-176`, `TAB:3461-3493`), always limited to `Preset::print_options()`.

### 10.2 Plate settings

TAB:3251-3459. "Customize" for a layer sequence opens the plate settings dialog with only the sequence part; the first value is 1…N, and layers 2 to end for the other layers. The web engine keeps plate settings from a project (`m_plate_own`) but has no command to set them [engine].

### 10.3 When the last extra part goes away

If only one part is left after a delete, its own settings move to the object (OL:2789-2809).

### 10.4 Tip dialogs

PP:36-164. Shown after the action until "Don't show again" is ticked. Title / text / key:
- "Add Modifier" (KO: "수정자 추가") / "Switch to per-object setting mode to edit modifier settings." (KO: "객체별 설정 모드로 전환하여 수정자 설정을 편집합니다.") / `do_not_show_modifer_tips` (after adding any built-in shape as a part, OL:2478-2482)
- "Edit Process Settings" (KO: "프로세스 설정에서 편집") / "Switch to per-object setting mode to edit process settings of selected objects." (KO: "객체별 설정 모드로 전환하여 선택한 객체의 프로세스 설정을 편집합니다.") / `do_not_show_object_process_tips`

Layout: 1 px line `#A6A9AA` on top, 20 px, text 13 px `#6B6B6B` with 40 px side margins, bottom row: checkbox "Don't show again" (KO: "다시 표시하지 않음") 13 px `#909090` left, button "OK" (KO: "확인") right, 20 px.

### 10.5 Copy and paste settings [web]

OL:1274-1370. Copy: merges the settings of the object, then the part or layer, into a clipboard. Paste: only on rows of the same type; the row's settings are replaced, its filament is kept; for parts and layers only region settings are taken. Snapshot "Paste settings". Pasting works on several rows.

## 11. Height ranges [engine]

OL:3176-3215, 3296-3329, 4438-4684; LY; the engine must read and write `ModelObject::layer_config_ranges`.

- "Height range Modifier" on an object without ranges: creates one range 0-2 mm with the object's layer height and filament 0 (default). Snapshot "Add layers". The Layers root is selected and opened. If ranges exist it only selects the root.
- Panel under the list, no title, side margins 5 px, columns 10 px apart. One line per range when the root is selected, one line without buttons when a layer is selected:

  "Height Range" (KO: "높이 범위")  [min]  "to" (KO: "으로")  [max]  "mm" (KO: same)  (−) (+)

  Fields share the free width; minimum 10 px wide. Buttons: icon `delete`, tooltip "Remove height range" (KO: "높이 범위 제거"); icon `add`, tooltip "Add height range" (KO: "높이 범위 추가").
- The layer height itself is not in this panel: it is in the settings tab of the layer (`layer_height`).
- Enter or leaving the field applies. Comma and point are both decimal signs. Not a number or negative: error "Invalid numeric." (KO: "잘못된 숫자입니다."), old value back. min ≥ max → max becomes min + 0.5. max < min → refused, old value back. No check for overlaps with the neighbours.
- (+) after range R: last one → new range [R.max, R.max + 2]. If the next range touches R: the next one is split, the new range takes the lower half (needs at least two minimum layer heights, else nothing). If there is a gap of at least the minimum layer height: the gap is filled. New ranges get the object's layer height and the default filament.
- (−) removes the range (snapshot "Remove height range"). Removing the last one removes the Layers root and selects the object.
- While a field has the focus or a layer is selected, the band between min and max is highlighted in the 3D view (`handle_layers_data_focus_event`).
- A Delete key on a layer row removes that range, on the Layers root all ranges.

## 12. Object table ("Edit in Parameter Table") [web]

OT, OTS; PL:18900-18917. Modal dialog, title "Object/Part Settings" (KO: "객체/부품 설정"), resizable, centred, min height 480. Esc closes. Changes apply at once; there are no buttons. With a printer with more than one extruder the `table` icon shows only a warning: title "Not available" (KO: "사용할 수 없음"), "Currently, the object configuration form cannot be used with a multiple-extruder printer." (KO: "지금은 다중 압출기 프린터에서 객체 설정을 쓸 수 없습니다.") (the menu entry skips this check).

Left the grid, 2 px line `#A6A9AA`, right a 440 px wide scroll area with settings. Header text 13 px bold `#303A3C`/`#E5E5E5`, no grid lines. One row per object, followed by its parts.

| Column | Width | Cell |
|---|---|---|
| "Printable" (KO: "출력 가능") | text | check box; objects only |
| "Plate" (KO: "플레이트")`↑↓` | text | number or "Outside"; read-only; click on the header sorts |
| "Name" (KO: "이름")`↑↓` | 140 | editable text, 13 px, parts indented; header sorts |
| "Filament" (KO: "필라멘트")`↑↓` | 128 | colour list with `1: PLA` style short names (PLA, ABS, PETG, TPU; else the full name); not for negative, blocker, enforcer; header sorts |
| "Layer height" (KO: "레이어 높이") | text, min "000.00" | 2 decimals; objects only |
| "Wall loops" (KO: "벽 루프") | same | integer |
| "Infill density(%)" (KO: "채우기 밀도(%)") | text | 1 decimal, 0-100 |
| "Support" (KO: "서포트") | text | tick; text "Support Enabled" / "Support Disabled"; objects only |
| "Brim" (KO: "브림") | 56 | list "Auto" (KO: "자동"), "Mouse ear" (KO: "생쥐 귀"), "Painted" (KO: "칠해짐"), "Outer brim only" (KO: "외부 브림만"), "Inner brim only" (KO: "내부 브림만"), "Outer and inner brim" (KO: "내부와 외부 브림"), "No-brim" (KO: "사용안함"); objects only |
| "Outer wall speed" (KO: "외벽 속도") | text, min "000.00" | no decimals |

After Layer height, Wall loops, Infill density, Support, Brim and Outer wall speed comes a 28 px cell with `lock_normal` when the value is changed; a click resets it. The first sort click is ascending, the second descending; default order plate, then name ("Outside" = last).

Right side: for the chosen cell the settings of its group: Layer height → "Quality" (KO: "품질"), Wall loops and Infill → "Strength" (KO: "강도"), Support and Brim → "Support" (KO: "서포트"), speed → "Speed" (KO: "속도"); Name/Printable/Plate → all changed settings of the row; Filament → empty. Each line has a reset button `lock_normal`, tooltip "Reset parameter" (KO: "매개변수 초기화"). The option lists per group are in GF:78-157. Selecting a cell also selects the object or part in the list. Cells can be copied down a column with Ctrl+C / Ctrl+V; errors: "One cell can only be copied to one or more cells in the same column." (KO: none in use; unused fuzzy draft "하나의 셀은 동일한 열에 있는 하나 이상의 셀에만 복사할 수 있습니다"), "Copying multiple cells is not supported." (KO: "다중 셀 복사는 지원되지 않습니다")

## 13. What the commands do

### 13.1 Assemble (several objects → one object with parts) [engine]
OL:2889-3120. Snapshot "Assemble". A new object "Assembly" (KO: "조립") is made; each source volume becomes a part and keeps its place. Selected instances are first split off as objects. Own settings: the first object that has a key wins; parts of multi-part objects keep theirs; the filament of a source object goes to its parts. One not-printable source → the result is not printable; one source with Auto Drop off → off. Height ranges and brim ears are merged. The sources are deleted, the result goes to the end of the list, is put on the bed and selected.

### 13.2 Split [web]
- **To objects** (PL:7755-7820): one object per part / separate shell. Nothing to split: warning box "The selected object couldn't be split." (KO: "선택한 객체를 분할할 수 없습니다."). If Auto Drop is on and a piece floats ≥ 0.05 mm above the bed: dialog title "Object with floating parts was detected" (KO: "떠 있는 부품이 있는 객체를 감지했습니다"), question icon, Yes/No: "Disable Auto-Drop to preserve z positioning?\n" (KO: "Z 위치를 유지하려면 자동 내려놓기를 끌까요?\n"). Yes → the pieces keep their height and get Auto Drop off [engine]. Snapshot "Split to Objects". All pieces are selected.
- **To parts** (OL:2832-2887): snapshot "Split to parts"; the part is replaced by its shells, the row opens. Not splittable: "The target object contains only one part and can not be split." (KO: "대상 객체에는 파트가 하나뿐이며 분할할 수 없습니다.")

### 13.3 Mesh boolean (menu) [engine]
OL:3218-3294. Joins all solid parts and subtracts the negative ones into one mesh; new object with the old name and settings replaces the old one; snapshot "boolean". On failure the solid parts are only merged and an error notification appears: "Unable to perform boolean operation on model meshes. Only positive parts will be kept. You may fix the meshes and try again." (KO: "모델 메시에 대해 부울 연산을 수행할 수 없습니다. 긍정적인 부분만 유지됩니다. 메시를 수정하고 재시도해 볼 수 있습니다.") followed by the reason: "Reason: part "%1%" is empty." (KO: "이유: "%1%" 부분이 비어 있습니다.") · "Reason: part "%1%" does not bound a volume." (KO: "이유: "%1%" 부분이 볼륨을 바인딩하지 않습니다.") · "Reason: part "%1%" has self intersection." (KO: "이유: 부품 "%1%"에 자체 교차가 있습니다.") · "Reason: "%1%" and another part have no intersection." (KO: "이유: "%1%"과(와) 다른 부분에는 교차점이 없습니다.") (PL:15588-15640)

### 13.4 Fix model
OL:6025-6165, `Utils/FixModelByCgal.cpp`. Not while a tool is open. Works for all selected objects or parts, also healthy ones. Progress dialog "Repairing model object" (KO: "모델 객체 수리 중"), with Cancel; text: the same + `: <name>`, with several models a list with ` > ` before the current one. Steps: "Split into %1% parts" (KO: none), "Repair finished" (KO: "수리 완료"), "Repair canceled" (KO: "수리 취소됨"), "Repair failed" (KO: none). Snapshot "Repairing model object". End notification: "Following model object has been repaired" (KO: "다음 모델 객체가 수리되었습니다") (plural "Following model objects have been repaired" (KO: "다음 모델 객체가 수리되었습니다")) + `:` and a list `   - name`; "Failed to repair following model object" (KO: "다음 모델 객체 교정을 실패하였습니다") / "Failed to repair following model objects" (KO: "다음 모델 객체 교정을 실패하였습니다") + `:` with `name: reason`; or "Repairing was canceled" (KO: "수리가 취소되었습니다"). Painting is lost unless the preference "keep_painting" is on. [web] for a whole object with open edges; parts, healthy meshes and cancel [engine].

### 13.5 Subdivision mesh [engine]
OL:6184-6275. One step of smooth subdivision, 4 × triangles. If the result is over 1 000 000 triangles: warning Yes/No, "Object"/"Part" + space + ""%s" will exceed 1 million faces after this subdivision, which may increase slicing time. Do you want to continue?" (KO: ""%s"은(는) 이 서브디비전 후 100만 면을 초과하여 슬라이싱 시간이 증가할 수 있습니다. 계속하시겠습니까?"). Mesh with errors: ""%s" part's mesh contains errors. Please repair it first." (KO: ""%s" 파트의 메쉬에 오류가 있습니다. 먼저 수리하세요.") (OK). Snapshot "smooth_mesh". Painting is lost unless keep_painting is on.

### 13.6 Delete [web] unless marked
OL:2569-2830, 4184-4436; PL:7565-7601, 15030.
- Object: snapshot "Delete Selected Objects" (menu, 3D) or "Delete selected" (list). No question.
- Last solid part: error "Deleting the last solid part is not allowed." (KO: "마지막 꽉찬 부품을 삭제할 수 없습니다.")
- Instance: the last one cannot be deleted. Deleting the second to last removes the Instances group.
- After a delete the parent row is selected (the plate row after an object).
- Piece of a cut (object) [engine]: dialog, warning icon, title "Delete object which is a part of cut object" (KO: "잘라낸 객체의 일부인 객체 삭제"), "You try to delete an object which is a part of a cut object.\nThis action will break a cut correspondence.\nAfter that model consistency can't be guaranteed." (KO: "잘라낸 객체의 일부인 객체를 삭제하려고 합니다.\n이 작업을 수행하면 잘라낸 객체간 연결이 끊어집니다.\n그 이후 모델의 일관성은 보장되지 않습니다."), buttons "Delete" (KO: "삭제") / Cancel (default Cancel). Then all pieces of the cut are released.
- Part of a cut piece [engine]: title "Delete connector from object which is a part of cut" (KO: "잘라내기의 일부인 객체에서 커넥터 삭제") / "Delete solid part from object which is a part of cut" (KO: "잘라내기의 일부인 객체에서 꽉찬 부품 삭제") / "Delete negative volume from object which is a part of cut" (KO: "잘라내기의 일부인 객체에서 음수 비우기 용량 삭제"); text "This action will break a cut correspondence.\nAfter that model consistency can't be guaranteed.\n\nTo manipulate with solid parts or negative volumes you have to invalidate cut information first." (KO: "이 조치는 잘라내기 연결을 끊습니다.\n그 이후에는 모델 일관성을 보장할 수 없습니다.\n\n꽉찬 부품 또는 비우기 부피로 조작하려면 먼저 잘라내기 정보를 무효화해야 합니다."); for connectors also newline + "To save cut correspondence you can delete all connectors from all related objects." (KO: "잘라내기 연결을 저장하기 위해 모든 관련 객체에서 모든 커넥터를 삭제할 수 있습니다.") Buttons "Invalidate cut info" (KO: "잘못된 잘라내기 정보"), for connectors also "Delete all connectors" (KO: "모든 커넥터 삭제"), and Cancel (default). The part itself is not deleted.
- "Cut connectors" row: same dialog as for connectors.
- "Delete all" (Ctrl/Cmd+D) empties all plates without a question, snapshot "Delete All Objects".

### 13.7 Clone [engine]
`CloneDialog.cpp`. Dialog "Clone" (KO: "복제"), 14 px: "Number of copies:" (KO: "복제본 수:") spin field 120 px, 1-1000, default 1, focused; "Auto arrange plate after cloning" (KO: "복제 후 플레이트 자동 정렬")`:` checkbox, default = preference `auto_arrange` (on). Buttons: left "Fill" (KO: "채우기") (tooltip "Fill bed with copies" (KO: "베드에 복사본으로 채우기"); actually fills with **instances**), right OK, Cancel. Enter in the field = OK. While working: an 8 px progress bar replaces Fill and OK; Cancel undoes. Copies are independent **objects** (or parts, if parts are selected), each placed in the nearest free spot. Snapshot "Selection-clone"; then arrange if ticked. The web engine's `duplicate` makes instances: a separate command is needed.

### 13.8 Instances
PL:15049-15180.
- Add: a copy of the last instance moved by 5 % of the longer bed side in X and Y. Snapshot "Increase Instances". Remove: "Decrease Instances". [web: `duplicate`, then `transform`]
- Set number: number dialog, title "Copies of the selected object" (KO: "선택한 객체의 복제본"), label "Number of copies:" (KO: "복제본 수:"), 0-1000, start = current number. Snapshot "Set numbers of copies to N".
- Fill bed with instances: snapshot "Arrange" (KO: "정렬"); arranges as many instances as fit on the current plate; other objects there stay [engine].
- Set as individual object(s): snapshot "Instances to Separated Objects"; the chosen instances become own objects with the same name [engine].

### 13.9 Copy, cut, paste [engine]
`Selection.cpp:2121-2200, 3220-3350`; PL:17617-17648. Objects: paste creates new objects in the nearest free place next to the original (or the plate centre if the original is on another plate); several objects keep their arrangement and shift by the group's shorter side. Parts: paste into the selected object; same object → same place; other object → at its right front corner on the bed. Painting, settings, ranges and brim ears are copied. Snapshots "Paste From Clipboard", "Cut Selected Objects". Pasting needs the same kind of selection as was copied.

### 13.10 Printable and Auto Drop
Printable [web]: not printable objects stay on the plate but are not sliced; drawn pale in 3D. Multi: "Set Selection Printable" / "Set Selection Unprintable". Auto Drop [engine] (`ModelInstance::auto_drop`): on = the object is put on the bed after every change; off = it may float. Switching on drops it at once. Tooltip "Automatically drops the selected object to the build plate" (KO: "선택한 객체를 빌드 플레이트로 자동으로 내려놓습니다"), multi menu "Automatically snaps the selected object to the build plate" (KO: "선택한 객체를 빌드 플레이트에 자동으로 붙입니다").

### 13.11 Units [engine]
PL:15190-15223. Inches × 25.4, meters × 1000, for the object or only the selected parts; "Restore" divides back. The object is rebuilt, goes to the end of the list and is selected. Snapshots "Convert from imperial units", "Revert conversion from imperial units", "Convert from meters", "Revert conversion from meters".

### 13.12 Invalidate cut info [engine]
OL:3429-3447. For all pieces with the same cut id: no longer linked; lock icons and connector rows go away. Snapshot "Invalidate cut info" (KO: "잘못된 잘라내기 정보"). "Delete all connectors": snapshot "Delete all connectors" (KO: "모든 커넥터 삭제").

### 13.13 Adding parts
OL:2102-2483. Shape size: side = 10 % of the longer bed side (256 mm bed → 25.6). Cube side³; Cylinder and Cone ⌀ side × side; Sphere ⌀ side; Disc ⌀ side × 0.2 mm; Torus radius side/2, tube side/8.
- As a part: placed at the right front corner of the object, on the bed, turned like the bed; name "Generic" (KO: "일반") + "-" + shape name, e.g. `Generic-Cube`; filament of the object for solid parts, 0 (default) for the others. Snapshot "Add primitive". Then: selected, switch to Objects, tip dialog. [web: `add_shape` puts it in the middle and names it as told; move it with `transform`]
- As an object (default and plate menu): name = shape name, nearest free place, filament 1, snapshot "Add Primitive". Does nothing if something is selected in 3D.
- "Load...": file dialog 14.1, several files; each file becomes **one** part (all its objects merged) named like the file, placed relative to the first part by the file coordinates. Progress "Loading" (KO: "로드 중")… / "Loading file" (KO: "파일 로딩 중")`: name`. Error: "Error!" (KO: "오류!") + space + "Failed to get the model data in the current file." (KO: "현재 파일에서 모델의 데이터를 가져오지 못했습니다.") Snapshot "Load Part" / "Load Modifier". [web: `addMesh`/`load_file` make objects only → engine]

### 13.14 Drag in the list [engine]
OL:1793-2002. One row at a time. An object can be dropped on another object **of the same plate**: it takes that place, the others move up. A part can be dropped on a part of the **same object and the same type**; support blockers, enforcers, modifiers and negatives only among themselves. With one solid part it cannot move. The order matters: it is the print order "by object" and the drawing order of overlapping parts. Snapshot "Object order changed". Objects cannot be dragged to another plate in the list.

## 14. Import

### 14.1 Ways in

| Way | Dialog title | Files | 3MF handling | Snapshot |
|---|---|---|---|---|
| Menu Import, macOS (MF:2849) | below | several | **geometry only, never asks** | "Import Object: name" / "Import Objects: a, b" |
| Menu Import, Windows/Linux; toolbar; "Add Models" | below | several | 14.3 | "Import Objects: a, b" |
| Drop on the window (PL:4974-5007, 14419-14579) | – | several | 14.3 | "Load File: a" / "Load Files: a, b" |
| "Import Zip Archive" (KO: "ZIP 압축파일 가져오기") | "Choose ZIP file" (KO: "ZIP 파일 선택")`:` | one `.zip` | 14.7 | |
| Menu Open Project | "Choose one file (3MF):" (KO: "하나의 파일을 선택 (3MF):") | one `.3mf` | project (17) | "Load Project" |

File menu ▸ "Import" (KO: "가져오기"): "Import 3MF/STL/STEP/SVG/OBJ/AMF" (KO: "3MF/STL/STEP/SVG/OBJ/AMF 가져오기")… Ctrl/Cmd+I; "Import Zip Archive" (KO: "ZIP 압축파일 가져오기")…; "Import Configs" (KO: "설정 가져오기")…. Grey while slicing or in G-code preview mode.

Model dialog title: macOS "Choose one or more files (3MF/STEP/STL/SVG/OBJ/AMF/USD*/ABC/PLY):" (KO: "하나 이상의 파일 선택 (3MF/STEP/STL/SVG/OBJ/AMF/USD*/ABC/PLY):"); others "Choose one or more files (3MF/STEP/STL/SVG/OBJ/AMF):" (KO: "하나 이상의 파일 선택 (3MF/STEP/STL/SVG/OBJ/AMF):"). Filter "Supported files" (KO: "지원되는 파일"): 3mf, stl, oltp, stp, step, svg, amf, obj, drc; on macOS also usd, usda, usdc, usdz, abc, ply (converted by macOS ModelIO: [no] in a browser, except ply with an own reader).

Drop: accepted are stp, step, stl, oltp, obj, amf, 3mf, svg, zip, drc and gcode, g; others are ignored without a message. Files are sorted by name. The window switches to Prepare. Exactly one `.svg` → becomes an SVG shape at the drop point, on the surface of the object under the pointer (section 19) [engine]. More rules:
- one G-code → opened in Preview as a "G-code only" project (after the save question) [engine]; several: info "Only one G-code file can be opened at the same time." (KO: "동시에 하나의 Gcode 파일만 열 수 있습니다."), title "G-code loading" (KO: "Gcode 불러오는 중"); with models: "G-code files cannot be loaded with models together!" (KO: "Gcode 파일은 모델과 함께 로드할 수 없습니다!")
- in G-code preview mode: "Cannot add models when in preview mode!" (KO: "미리보기 모드에서는 모델을 추가할 수 없습니다!"), title "Add Models" (KO: "모델 추가")
- several files with 3MFs: the first 3MF by 14.3, further 3MFs as geometry, then the rest.
- After Import / Add Models an "Untitled" project takes the name of the first file (not after a drop).

### 14.2 Reading a model file [web] unless marked
PL:5969-7133.

Progress dialog, modal, title "Loading" (KO: "로드 중")…, text "Loading file: %s" (KO: "파일 로드 중: %s"), with Cancel; Cancel stops and adds nothing.

Checks, in this order, per file (not for projects):
1. Zero volume: info box, title "The volume of the object is zero" (KO: "물체의 부피는 0입니다"), text "Objects with zero volume removed" (KO: "부피가 0인 객체가 제거됨") [engine].
2. Volume < 0.008 mm³: Yes/No, title "Object too small" (KO: "객체가 너무 작음"), question icon: "The object from file %s is too small, and maybe in meters or inches.\n Do you want to scale to millimeters?" (KO: "%s 파일의 객체가 너무 작습니다. 단위가 미터나 인치일 수 있습니다.\n mm 단위로 확장하시겠습니까?") Yes → × 1000.
3. else volume < 8 mm³: the same dialog; Yes → × 25.4 for the small objects. (`load_file` has `scale`.)
4. Several objects with different lowest points: Yes/No, title "Multi-part object detected" (KO: "여러 부품으로 구성된 객체 감지됨"), warning icon: "This file contains several objects positioned at multiple heights.\nInstead of considering them as multiple objects, should \nthe file be loaded as a single object having multiple parts?" (KO: "이 파일에는 여러 높이에 배치된 여러 객체가 포함되어 있습니다.\n여러 객체로 간주하는 대신\n파일을 여러 부품이 있는 단일 객체로 로드하시겠습니까?") Yes → one object with parts [engine].
5. More than 10 × the bed in X or Y: title "Object too large" (KO: "객체가 너무 큼"), question icon, Yes/No: "Your object appears to be too large, do you want to scale it down to fit the print bed automatically?" (KO: "객체가 너무 큽니다. 자동으로 고온 베드에 맞게 크기를 줄이시겠습니까?") Yes → scaled to the bed minus 2 mm. More than 10 000 ×: only Yes, always scaled.

Several non-3MF files at once (import and drop; not "Load..."): dialog with checkbox, title "Object with multiple parts was detected" (KO: "여러 부품으로 구성된 객체가 감지되었습니다"), question icon, Yes/No: "Load these files as a single object with multiple parts?\n" (KO: "이 파일을 여러 부품이 있는 단일 객체로 로드하시겠습니까?\n"), checkbox "Auto-Drop" (KO: "자동 내려놓기") (ticked). Yes → one object. No + ticked → separate objects. Unticked → relative heights are kept, only lifted above the bed, Auto Drop off [engine].

Placing: an empty plate → plate centre; else the nearest free place. Rotated by the printer's `preferred_orientation`. The new objects are selected (not after a project).

Afterwards: more than 1 000 000 triangles in a one-part object → notification "Processing model '%1%' with more than 1M triangles could be slow. It is highly recommended to simplify the model." (KO: "1백만 개가 넘는 삼각형이 있는 모델 '%1%'의 처리 속도가 느릴 수 있습니다. 모델을 단순화하는 것이 좋습니다.") with link "Simplify model" (KO: "모델 단순화") (opens the simplify tool). No geometry at all: warning "The file does not contain any geometry data." (KO: "파일에 형상 데이터가 포함되어 있지 않습니다."), title "Warning" (KO: "경고"), one button "Yes" (KO: "예"). Cut pieces: notification "%1$d object was loaded as a part of cut object." (KO: "%1$d 객체가 잘라낸 객체의 부품으로 로드되었습니다.") / "%1$d objects were loaded as parts of cut object." (KO: "%1$d 객체가 잘라낸 객체의 부품으로 로드되었습니다.")

Errors: error box with the text: "Loading of a model file failed." (KO: "모델 파일 로드에 실패했습니다.") · "The supplied file couldn't be read because it's empty" (KO: "제공된 파일이 비어 있어 읽을 수 없습니다") · "Unknown file format. Input file must have .stl, .obj, .amf(.xml) extension." (KO: "알 수 없는 파일 형식: 입력 파일의 확장자는 .stl, .obj 또는 .amf(.xml)여야 합니다.") · "Meshing of a model file failed or no valid shape." (KO: none) (STEP) · for a bad config "Failed loading file "%1%". An invalid configuration was found." (KO: "파일 "%1%"를 로드하지 못했습니다. 잘못된 구성이 발견되었습니다.") + empty line + reason. The other files go on.

An `.svg` that comes through Import (not a single drop) is extruded 10 mm high and is a plain mesh.

### 14.3 Choosing what to do with a 3MF
PL:14581-14646, 14258-14416. Preference `project_load_behaviour` (Preferences ▸ General ▸ Project ▸ "Load behaviour" (KO: "행동 로드"), tooltip "Should printer/filament/process settings be loaded when opening a 3MF file?" (KO: ".3mf를 열 때 프린터/필라멘트/프로세스 설정이 로드되어야 합니까?")): "Load All" (KO: "모두 로드") `load_all`, "Ask When Relevant" (KO: "관련성 있는 경우 질문") `ask_when_relevant` (**default**), "Always Ask" (KO: "항상 물어보세요") `always_ask`, "Load Geometry Only" (KO: "형상만 로드") `load_geometry_only`.

- Dropped or imported: Load All → project. Ask When Relevant → dialog if there are objects on the plates, else project. Always Ask → dialog. Geometry Only → geometry.
- Menu Open Project: the same, but "Ask When Relevant" does **not** ask, it opens the project.

**Dialog** "Drop project file" (KO: "프로젝트 파일 삭제") [web]: 1 px line `#A6A9AA`; 15 px; "Please select an action" (KO: "작업을 선택하세요") 14 px; 10 px; the file name 14 px bold, wrapped at 300 px; 10 px; two radio buttons (18 px icons `radio_on` / `radio_off`), min width 300: "Open as project" (KO: "프로젝트로 열기"), "Import geometry only" (KO: "형상만 가져오기"); the **second is preselected**; 10 px; OK / Cancel. Side margins 20 px, text `#363636`/`#B2B3B5`. The "remember" checkbox is hidden in this fork.

Geometry only [web: `load_file` without `as_project`]: own settings of objects and parts are dropped, filament numbers are kept; missing filament slots are added with new colours. Snapshot "Import Object".

### 14.4 STEP
**[web]** with the page's own OpenCASCADE (`web/src/step.js`); PL:6663-6712.
Preference "Show options when importing STEP file" (KO: "STEP 파일을 가져올 때 옵션 표시") (`enable_step_mesh_setting`), default **off**: no dialog, linear 0.003, angle 0.5, no split. The page uses other values now (0.0005 of the size, 0.3): must be 0.003 mm absolute and 0.5 rad.

**Dialog** "Step file import parameters" (KO: none) (SM), margins 20 px:
1. Box `#F1F1F1`/`#36363B`, radius 6, inner margin 10: "Smaller linear and angular deflections result in higher-quality transformations but increase the processing time." (KO: "선형·각도 편차가 작을수록 변환 품질이 높아지지만 처리 시간이 늘어납니다.") 14 px, wrapped at 450; link "Wiki Guide" (KO: "위키 가이드") → `https://www.orcaslicer.com/wiki/import_export#step`.
2. "Linear Deflection" (KO: "선형 편차")`: ` … slider 220 × 25, range 0.001-0.100, step 0.001 · field 100 px centred, `%.3f`, start 0.003.
3. "Angle Deflection" (KO: "각도 편차")`: ` … slider 0.01-1.00, step 0.01 · field `%.2f`, start 0.50.
4. ☐ "Split compound and compsolid into multiple objects" (KO: "compound와 compsolid를 여러 객체로 나누기") (last value, default off).
5. "Number of triangular facets" (KO: "삼각형 면 수")`: ` number; while counting "Calculating, please wait..." (KO: "계산 중입니다. 잠시 기다리세요..."). Recounted when the slider is released or a field loses focus.
6. ☐ "Don't show again" (KO: "다시 표시하지 않음") (turns the preference off) … OK, Cancel.

Out of range: warning "Please input a valid value (0.001 < linear deflection < 0.1)" (KO: "올바른 값을 입력하세요 (0.001 < 선형 편차 < 0.1)") or "Please input a valid value (0.01 < angle deflection < 1.0)" (KO: "올바른 값을 입력하세요 (0.01 < 각도 편차 < 1.0)"), old value back. OK stores the three values. Cancel cancels the file. If names in the file are not UTF-8: info, title "VerSlicer - " + "Attention!" (KO: "주목!"): "Name of components inside STEP file is not UTF8 format!" (KO: none in use; unused fuzzy draft "단계 파일 내의 구성 요소 이름이 UTF8 형식이 아닙니다!") + empty line + "The name may show garbage characters!" (KO: "이름에 알 수 없는 문자가 표시될 수 있습니다!"), checkbox "Remember my choice." (KO: "선택 기억하기.").

### 14.5 OBJ with colours [engine]
OC. Appears for an `.obj` with vertex colours, or face colours from an `.mtl` without a picture. The web engine leaves out `ObjColorUtils.cpp`, so colours are ignored today.

Title "OBJ file import color" (KO: "Obj 파일 가져오기 색상"), min width 400, 1 px line `#A6A9AA` on top. From top to bottom:
1. "Specify number of colors:" (KO: "색상 수 지정:") 14 px bold · number field 45 px (1 … recommended) tooltip "Enter or click the adjustment button to modify number again" (KO: "숫자를 다시 바꾸려면 입력하거나 조정 버튼을 누르세요") · `(N ` "Recommended " (KO: "추천 ") `)`.
2. Preview picture 300 × 300, centred; at its lower right "view" (KO: "보기") and a 100 px list: "isometric" (KO: "등각"), "top_front" (KO: "위_앞"), "left" (KO: "왼쪽"), "right" (KO: "오른쪽"), "top" (KO: "위"), "bottom" (KO: "아래"), "front" (KO: "앞"), "rear" (KO: "뒤").
3. "Current filament colors" (KO: "현재 필라멘트 색") bold; the filaments as 16 px numbered fields, 16 per row.
4. "Matching" (KO: "매칭") bold; three columns, each: 16 px colour found in the file, `—> `, drop-down 50 px with colour fields. First entry = "not chosen" (green `#00FF00`, "-1"). Scrolls above 185 px.
5. "Quick set" (KO: "빠른 설정") 12 px bold: buttons "Append" (KO: "추가") (tooltip "Append to existing filaments" (KO: "기존 필라멘트에 추가")), "Color match" (KO: "색상 일치") (tooltip "Approximate color matching." (KO: "대략적인 색상 일치.")), "Reset" (KO: "초기화") (tooltip "Reset mapped extruders." (KO: "매핑된 압출기를 재설정합니다.")).
6. Note, grey: "Note" (KO: "참고")`: `"The color has been selected, you can choose OK \n to continue or manually adjust it." (KO: "색이 선택되었습니다. 확인을 눌러 \n 계속하거나 직접 조정하세요.")
7. Link "Wiki Guide" (KO: "위키 가이드") → `https://www.orcaslicer.com/wiki/import_export#obj`; OK (grey while a colour is not chosen), Cancel.

Start: colours are grouped automatically (at most 16); all are appended as new filaments; if that would be more than 16 in total, they are matched to the nearest ones instead. OK: adds the new filaments and paints the model. Cancel: the model is loaded without colours, filament 1.
Error form instead (only OK): "Some faces don't have color defined." (KO: "일부 면에 색이 정의되지 않았습니다.") or "MTL file exist error, could not find the material:" (KO: "MTL 파일 오류, 재료를 찾을 수 없습니다:")` name.`, and "Please check OBJ or MTL file." (KO: "OBJ 또는 MTL 파일을 확인하세요.")

### 14.6 3MF messages
See 17.2; the version messages only come when settings are loaded; the "geometry only" ones also here.

### 14.7 ZIP [web] (unpack in the page)
`FileArchiveDialog.cpp`, PL:14078-14256. Dialog "Archive preview" (KO: none), 450 × 400, resizable: tree with columns ✔ (check box) and file name; only stl, obj, amf, 3mf, step, stp; `__MACOSX` is left out; folder check box = all inside; with a single file it is already ticked. Buttons left "All" (KO: "모두"), "None" (KO: "없음"), right "Open" (KO: "열기") (primary), "Cancel" (KO: "취소"). One project (3MF) chosen → like a drop of that 3MF, the models are added; several → all as geometry. Error "Loading of a ZIP archive on path %1% has failed." (KO: "경로 %1%에 ZIP 아카이브를 로드하지 못했습니다.")

### 14.8 Reload from disk [no]
PL:8755-9200. Reads the original files again and replaces the meshes, keeping settings and place. A page cannot read a path again. Possible instead: keep a `FileSystemFileHandle` (Chrome/Edge only), or ask for the file as the desktop does for a missing one: file dialog "Please select a file" (KO: "파일을 선택하세요") (macOS + ` (name)`) + `:`; other name chosen → "Do you want to replace it" (KO: "교체하시겠습니까") + ` ?`, title "Message" (KO: "메시지"), Yes/No. Messages: "Reload from:" (KO: "다음에서 새로고침:"), "Unable to reload:" (KO: "새로고침할 수 없음:") + list, title "Error during reload" (KO: "새로고침 중 오류가 발생했습니다"). Snapshots "Reload from disk", "Reload all".

### 14.9 Replace with a 3D file [engine]
PL:8448-8731. One part: file dialog "Select a new file" (KO: "새 파일 선택")`:`. The new mesh takes over settings, type, filament, place and unit; painting is copied by triangle order (or mapped with keep_painting). A one-part object takes the new name. The file must have exactly one part: else warning "Unable to replace with more than one volume" (KO: "한 개 이상의 볼륨으로 교체할 수 없습니다"), title "Error during replace" (KO: "교체 중 오류 발생"). Snapshot "Replace with 3D file".
Several: folder dialog "Select folder to replace from" (KO: "교체할 파일이 있는 폴더 선택")`:`; each part looks for its own file name in it; at the end a box "Replaced volumes" (KO: "교체된 볼륨"): "Replaced with 3D files from directory:\n" (KO: "폴더의 3D 파일로 교체했습니다:\n") + path + lines "✔ Replaced %1%.\n" (KO: "✔ %1% 교체함.\n") / "✖ Skipped %1%: same file.\n" (KO: "✖ %1% 건너뜀: 같은 파일.\n") / "✖ Skipped %1%: file does not exist.\n" (KO: "✖ %1% 건너뜀: 파일이 없음.\n") / "✖ Skipped %1%: failed to replace.\n" (KO: "✖ %1% 건너뜀: 교체 실패.\n"). In a browser: folder upload (`webkitdirectory`).

## 15. Export

### 15.1 Models
PL:7315-7449, 15651-15980; MF:2863-2903.

| Entry | What | Tag |
|---|---|---|
| Object menu "Export as one STL" (KO: "하나의 STL로 내보내기")… / DRC | the selected object with all its instances, in one file, moved to its own origin | [web] / [engine] |
| Several: "Export as one STL" (KO: "하나의 STL로 내보내기")… | all selected, at their places | [engine] |
| Several: "Export as STLs" (KO: "여러 STL로 내보내기")… | one file per object, folder dialog "Choose a directory" (KO: "디렉토리 선택"), name `<object>.stl`, then `<object>(1).stl` … | [web] (several downloads or ZIP) |
| File ▸ "Export" (KO: "내보내기") ▸ "Export all objects as one STL" (KO: "모든 객체를 하나의 STL로 내보내기")…, "Export all objects as STLs" (KO: "모든 객체를 여러 STL로 내보내기")…, "Export all objects as one DRC" (KO: "모든 객체를 하나의 DRC로 내보내기")…, "Export all objects as DRCs" (KO: "모든 객체를 DRC로 내보내기")…, "Export Generic 3MF" (KO: "일반 3MF 내보내기")… | everything | DRC [engine] |

Save dialog titles: "Export STL file:" (KO: "STL 파일 내보내기:"), "Export Draco file:" (KO: "Draco 파일 내보내기:"), "Save file as:" (KO: "파일을 다른 이름으로 저장:") (3MF). Suggested name: the object's name if one is selected, else the project name, else the first object, else "Untitled" (KO: "제목 없음"). Filters "STL files" (KO: "STL 파일"), "Draco files" (KO: "Draco 파일"), "3MF files" (KO: "3MF 파일"). Negative parts are subtracted; if that fails: notification "Unable to perform boolean operation on model meshes. Only positive parts will be exported." (KO: "모델 메시에 부울 연산을 수행할 수 없습니다. 오직 양수 부품만 내보내집니다.") (the web `export_stl` uses `o->mesh()`: solid parts only, nothing subtracted → [engine]). Draco quality = preference `drc_bits`.
Do not copy: on the desktop, Cancel in the save dialog returns the text `<cancel>`, which `export_stl` then uses as a file name (PL:7426, 15680).

### 15.2 Project
`Save Project` Ctrl/Cmd+S, `Save Project as…` Ctrl/Cmd+Shift+S (PL:12427-12475). The first save asks for a name. "Save Project" is grey without unsaved changes. Failure: warning "Failed to save the project.\nPlease check whether the folder exists online or if other programs open the project file." (KO: "프로젝트를 저장하지 못했습니다.\n폴더가 온라인에 존재하는지 또는 다른 프로그램이 프로젝트 파일을 사용 중인지 확인하세요."), title "Save project" (KO: "프로젝트 저장"). The 3MF has all plates, settings, painting, ranges, text and SVG data, pictures. In a browser: download, or write in place with the File System Access API. [web]

## 16. Undo and redo

PL:11810-12114, `Utils/UndoRedo.*`.

- A step = the state **before** the action. The name is used in the tooltip/list of the undo and redo buttons; names are not translated (except those marked KO).
- What is stored: model, plates, selection, open tool, prime tower position. **Not** stored: the global printer, filament and process settings. (The web engine's snapshots do include presets: different.)
- Changes of the selection are steps too, but are skipped by Undo/Redo and do not make the project "changed". Names that end with "!" also do not count.
- Memory limit: 10 % of the RAM, at most 1 GB; then the oldest steps go. (Web engine: 40 steps.)
- An open tool has its own stack; when it closes, one step is left, named by the tool.
- New/Load/Reset project clears the stack.
- After undo/redo the list is rebuilt and the stored selection restored, including a selected layer or Layers root.
- Undo and redo work only in the 3D view, not in Preview.

Names of this area: "Add primitive", "Add Primitive", "Load Part", "Load Modifier", "Import Object: …", "Import Objects: …", "Load File: …", "Load Files: …", "Delete Selected Objects", "Delete selected", "Delete Object: <name>", "Delete part", "Delete All Objects", "Rename Object", "Rename Part", "Change Filament", "Change Filaments", "Change part type", "Object order changed", "Split to Objects", "Split to parts", "Assemble", "boolean", "Merge parts to an object", "Instances to Separated Objects", "Increase Instances", "Decrease Instances", "Set numbers of copies to N", "Selection-clone", "Cut Selected Objects", "Paste From Clipboard", "Paste settings", "Reset Options", "Change Option <key>", "Add layers", "Remove height range", "Shift objects to bed", "Move Object", "Repairing model object", "smooth_mesh", "Simplify <name>", "Reload from disk", "Reload all", "Replace with 3D file", "Convert from imperial units" …, "Invalidate cut info" (KO: "잘못된 잘라내기 정보"), "Delete all connectors" (KO: "모든 커넥터 삭제"), "Set Selection Printable", "Set Selection Unprintable", "Set Selection Auto-Drop Enabled", "Set Selection Auto-Drop Disabled", "Arrange" (KO: "정렬"), "Orient" (KO: "방향"), "add partplate", "delete partplate", "lock partplate", "Add Emboss text object" (KO: "엠보스 텍스트 객체 추가"), "Add Emboss text Volume" (KO: "엠보스 텍스트 볼륨 추가"), "Emboss attribute change" (KO: "엠보스 속성 변경"), "Embossing actions" (KO: "양각 작업"), "SVG actions" (KO: "SVG 작업"), "Change Text Type" (KO: "텍스트 유형 변경"), "Change SVG Type" (KO: "SVG 유형 변경"), "New Project", "Load Project", "Reset Project". An empty name is used for: toggling printable or auto drop in the list, editing the limits of a range, adding a range, deleting an instance.

## 17. Projects [web]

### 17.1 New, open, leave
PL:12212-12424, 14956-15000.
- Unsaved changes: question, title "VerSlicer - " + "Save" (KO: "저장"), buttons Yes (default), No, Cancel, checkbox "Remember my choice." (KO: "선택 기억하기."): "This project has unsaved changes. Do you want to save before continuing?" (KO: "이 프로젝트에 저장하지 않은 변경이 있습니다. 계속하기 전에 저장할까요?") Changed presets then bring the preset dialog: caption "Creating a new project" (KO: "새 프로젝트 생성"), text "Some presets are modified." (KO: "일부 사전 설정이 수정 되었습니다.") + newline + "You can keep the modified presets to the new project, discard or save changes as new presets." (KO: "수정된 사전 설정을 새 프로젝트에 유지하거나, 변경 내용을 삭제 또는 새 사전 설정으로 저장할 수 있습니다.") (after saving: "You can keep the modified presets to the new project or discard them" (KO: "수정된 사전 설정을 새 프로젝트에 유지하거나 삭제할 수 있습니다")); for loading: caption "Load project" (KO: "프로젝트 불러오기"), text "Some presets are modified." (KO: "일부 사전 설정이 수정 되었습니다.").
- New project: one empty plate, name "Untitled" (KO: "제목 없음"), view "topfront", zoom to bed, Prepare tab.
- Changed project: `*` before the name in the title.
- Open: name = file name without extension; plate 1 current; zoom to all plates; if an object has own settings the switch goes to Objects. A `.gcode.3mf` without geometry opens Preview with the first sliced plate.
- Recent file missing: "The project is no longer available." (KO: "프로젝트를 더 이상 사용할 수 없습니다."), title "Error" (KO: "오류"); it is removed from the list.
- [no] connected printer: "Connected printer is %s. It must match the project preset for printing.\n" (KO: "연결된 프린터는 %s입니다. 출력하려면 프로젝트 프리셋과 같아야 합니다.\n") "Do you want to sync the printer information and automatically switch the preset?" (KO: "프린터 정보를 동기화하고 프리셋을 자동으로 바꿀까요?") (needs the printer connection).

### 17.2 Messages while loading a 3MF
PL:6148-6298, 6370-6503. `show_info` boxes; title gets "VerSlicer - " in front.

| Case | Title | Text |
|---|---|---|
| PrusaSlicer file | "Load 3MF" (KO: none in use; unused fuzzy draft "3mf 불러오기") | "The 3MF is not supported by VerSlicer, loading geometry data only." (KO: "VerSlicer가 지원하지 않는 3MF라 형상 데이터만 불러옵니다.") (not shown if "Import geometry only" was the last answer in the 14.3 dialog) |
| own file without settings | "Load 3MF" (KO: none in use; unused fuzzy draft "3mf 불러오기") | "The 3MF file was generated by an old VerSlicer version, loading geometry data only." (KO: "이전 VerSlicer 버전으로 만든 3MF라 형상 데이터만 불러옵니다.") |
| file version ≤ 2.3.2 without tag and settings | "Load 3MF" (KO: none in use; unused fuzzy draft "3mf 불러오기") | "The 3MF file was generated by an older version, loading geometry data only." (KO: "이전 버전으로 만든 3MF라 형상 데이터만 불러옵니다.") |
| Bambu Studio without settings | "Load 3MF" (KO: none in use; unused fuzzy draft "3mf 불러오기") | "The 3MF file was generated by BambuStudio, loading geometry data only." (KO: "BambuStudio로 만든 3MF라 형상 데이터만 불러옵니다.") |
| own, newer, unknown keys | "Newer 3MF version" (KO: none in use; unused fuzzy draft "최신 3MF 버전") | "The 3MF file version %s is newer than %s's version %s, found the following unrecognized keys:" (KO: none in use; unused fuzzy draft "3mf의 버전 %s이(가) %s의 버전 %s보다 높습니다. 다음 키를 인식할 수 없습니다:") + 2 lines + "You'd better upgrade your software.\n" (KO: "소프트웨어를 업그레이드하는 것이 좋습니다.\n") |
| own, newer minor version | "Newer 3MF version" (KO: none in use; unused fuzzy draft "최신 3MF 버전") | "The 3MF file version %s is newer than %s's version %s, we suggest to upgrade your software." (KO: none in use; unused fuzzy draft "3mf의 %s 버전이 %s의 %s 버전보다 최신입니다. 소프트웨어를 업그레이드 하십시오.") |
| Bambu Studio, newer, unknown keys | "BambuStudio Project" (KO: "BambuStudio 프로젝트") | "The 3MF was created by BambuStudio (version %s), which is newer than the compatible version %s. Found unrecognized settings:" (KO: "이 3MF는 호환 버전 %s보다 새로운 BambuStudio(버전 %s)로 만들어졌습니다. 인식할 수 없는 설정:") + "You'd better upgrade your software.\n" (KO: "소프트웨어를 업그레이드하는 것이 좋습니다.\n") |
| Bambu Studio, newer | "BambuStudio Project" (KO: "BambuStudio 프로젝트") | "The 3MF was created by BambuStudio (version %s), which is newer than the compatible version %s. Some settings may not be fully compatible." (KO: "이 3MF는 호환 버전 %s보다 새로운 BambuStudio(버전 %s)로 만들어졌습니다. 일부 설정은 완전히 호환되지 않을 수 있습니다.") |
| Bambu Studio, same or older | "BambuStudio Project" (KO: "BambuStudio 프로젝트") | "The 3MF was created by BambuStudio. Some settings may differ from VerSlicer." (KO: "이 3MF는 BambuStudio로 만들어졌습니다. 일부 설정이 VerSlicer와 다를 수 있습니다.") |
| other CAD 3MF | – | silent, geometry only |

- Version 2.3.1-alpha with an infill rotation template that does not suit the pattern: warning Yes/No: "This project was created with an VerSlicer 2.3.1-alpha and uses infill rotation template settings that may not work properly with your current infill pattern. This could result in weak support or print quality issues." (KO: "이 프로젝트는 VerSlicer 2.3.1-alpha에서 만들어졌으며, 현재 채우기 패턴과 맞지 않을 수 있는 채우기 회전 템플릿 설정을 사용합니다. 서포트가 약해지거나 출력 품질이 떨어질 수 있습니다.") + empty line + "Would you like VerSlicer to automatically fix this by clearing the rotation template settings?" (KO: "회전 템플릿 설정을 지워 VerSlicer가 자동으로 해결하도록 할까요?")
- Bad values: notification "Invalid values found in the 3MF:" (KO: "3mf에서 잘못된 값이 발견됨:") + `-key: reason` lines + "Please correct them in the param tabs" (KO: "매개변수 탭에서 수정하세요").
- Changed G-code in presets: title "Modified G-code" (KO: "수정된 Gcode"): "The 3MF has the following modified G-code in filament or printer presets:" (KO: "3mf에는 필라멘트 또는 프린터 사전 설정에 다음과 같은 수정된 Gcode가 있습니다:") + list + "Please confirm that all modified G-code is safe to prevent any damage to the machine!" (KO: "이 수정된 Gcode가 손상을 방지하기 위해 안전한지 확인하세요.장치!"), checkbox "Don't show again" (`no_warn_when_modified_gcodes`).
- Own presets: title "Customized Preset" (KO: "사용자 정의 프리셋"): "The 3MF has the following customized filament or printer presets:" (KO: "3mf에는 다음과 같은 맞춤형 필라멘트 또는 프린터 사전 설정이 있습니다:") + list + "Please confirm that the G-code within these presets is safe to prevent any damage to the machine!" (KO: "이러한 사전 설정 내의 Gcode가 기계 손상을 방지할 수 있도록 안전한지 확인하세요!"), same checkbox.
- Values replaced: "Configuration file "%1%" was loaded, but some values were not recognized." (KO: "구성 파일 "%1%"가 로드되었지만 일부 값이 인식되지 않았습니다.") with a table.

[engine] The web `load_file` returns only `config_error`; it must also return the file kind, its version, unknown keys, replaced values and changed G-code names. 

## 18. Text tool ("Emboss") [engine]

EM. `libslic3r/Emboss.cpp` is already in the web engine (used for SVG import), so shapes from a font file are possible. System fonts are not readable by a page except with the Local Font Access API (Chrome/Edge); else bundle fonts (`resources/fonts/NotoSans-Regular.ttf` is the desktop's fallback, plus one Korean font) and offer "open font file".

**Start**: toolbar icon `toolbar_text` or Ctrl/Cmd+T, or menu Add … ▸ Text. Text selected → edits it. Nothing selected → new object on the plate; object selected → part on its surface at the pointer/centre. First text "Embossed text" (KO: "텍스트 양각"), depth 1 mm, height = font point size as mm. Not on cut objects.

**Window**: tool window style as the other tools, not movable, no title bar, under the toolbar. Label column, then fields of 12 "M" width. Changed values: label in `#FD6F28` and an `undo` icon at the end that sets the saved value back.

| Line | Content |
|---|---|
| text | field, 3 lines high, full width, shown in the chosen font. A warning icon `obj_warning` in the lower right corner; tooltips below |
| "Style" (KO: "모양") | list, double width, each with a sample of the text; items can be dragged to sort. Then icons `edit_button` (rename), `save`, `add_copies` (save as new), `delete` |
| "Font" (KO: "글꼴") | list with search, double width, 32 px rows with a sample. Then `make_italic`, `make_bold` (toggle) |
| "Height" (KO: "높이") | number, `%.1f mm`, step 0.1, 0.1-1000 |
| "Depth" (KO: "깊이") | number, `%.2f mm`, step 0.1, 0.01-10000 |
| ▸ "Advanced" (KO: "고급") | below |
| "Operation" (KO: "작업") | only if it is a part of an object: ○ "Join" (KO: "접합부") ○ "Cut" (KO: "자르기") ○ "Modifier" (KO: "수정자") (Modifier not in simple mode). Changes the part type, snapshot "Change Text Type" |
| ? | help button: "Drag" (KO: "드래그") = "Position on surface" (KO: "표면 위치") |

Advanced: ☐ "Use surface" (KO: "표면 사용") (cuts the text out of the surface; only for parts) · ☐ "Per glyph" (KO: "문자모양 당") (each letter follows the surface; only for parts; tooltips "Set position and orientation per glyph." (KO: "문자 모양별로 위치와 방향을 설정합니다.") / "Set global orientation for whole text." (KO: "전체 텍스트에 대한 전역 방향을 설정합니다.")) · "Alignment" (KO: "조정") six icons `align_horizontal_left|center|right`, `align_vertical_top|center|bottom`, tooltips "Left" (KO: "왼쪽"), "Center" (KO: "중앙"), "Right" (KO: "오른쪽"), "Top" (KO: "위"), "Middle" (KO: "가운데"), "Bottom" (KO: "아래") · "Char gap" (KO: "문자 간격") slider ± half the font ascent, "points" · "Line gap" (KO: "줄 간격") same, only with several lines · "Boldness" (KO: "두드러짐") slider ± half ascent (tooltip "Tiny / Wide glyphs" (KO: "작은/넓은 문자 모양")) · "Skew ratio" (KO: "기울어짐 비율") -1…1 (tooltip "Italic strength ratio" (KO: "이텔릭체 강도 비율")) · "From surface" (KO: "표면에서") slider ± 2 × depth mm (tooltip "Distance of the center of the text to the model surface." (KO: "텍스트 중심에서 모델 표면까지의 거리입니다.")); off with "Use surface" or for an own object · "Rotation" (KO: "회전") slider -180…180 `%.2f °` (tooltip "Rotate text Clockwise." (KO: "텍스트를 시계 방향으로 회전합니다.")) with lock icon `lock_closed`/`lock_open`: "Lock the text's rotation when moving text along the object's surface." (KO: "객체 표면을 따라 텍스트를 이동할 때 텍스트 회전을 잠급니다.") / "Unlock the text's rotation when moving text along the object's surface." (KO: "객체 표면을 따라 텍스트를 이동할 때 텍스트 회전을 잠금 해제합니다.") · "Collection" (KO: "수집") list only for .ttc files · button "Set text to face camera" (KO: "카메라를 향하도록 텍스트 설정"), tooltip "Orient the text towards the camera." (KO: "텍스트 방향을 카메라 쪽으로 향하게 합니다.").

Text field tooltips: "Embossed text cannot contain only white spaces." (KO: "양각 텍스트에는 공백만 포함될 수 없습니다.") · "Text contains character glyph (represented by '?') unknown by font." (KO: "텍스트에 글꼴로 알 수 없는 문자 모양('?'으로 표시)이 포함되어 있습니다.") · "Text input doesn't show font skew." (KO: "텍스트 입력에는 글꼴 기울어짐이 표시되지 않습니다.") · "Text input doesn't show font boldness." (KO: "텍스트 입력에는 글꼴의 굵기가 표시되지 않습니다.") · "Text input doesn't show gap between lines." (KO: "텍스트 입력 시 줄 사이의 간격이 표시되지 않습니다.") · "Too tall, diminished font height inside text input." (KO: "텍스트 입력 내에서 너무 길고 글꼴 높이가 줄어듭니다.") · "Too small, enlarged font height inside text input." (KO: "텍스트 입력 내 글꼴 높이가 너무 작아서 확대되었습니다.") · "Text doesn't show current horizontal alignment." (KO: "텍스트에 현재 가로 정렬이 표시되지 않습니다.") · "The text cannot be written using the selected font. Please try choosing a different font." (KO: "선택한 글꼴로는 텍스트를 쓸 수 없습니다. 다른 글꼴을 선택해 보세요.")

Behaviour: every change makes the mesh again in the background (a newer change cancels the old job), snapshot "Emboss attribute change" (KO: "엠보스 속성 변경"). Drag the text over the object: it follows the surface (white cross; red `rgba(255,77,77,.75)` when off the model). A grey ring turns it. Closing the tool with an empty text deletes it. The part name is the text with line breaks as spaces.

Styles: 5 defaults NORMAL, SMALL, ITALIC, SWISS, MODERN ("NORMAL" (KO: same), "SMALL" (KO: same), "ITALIC" (KO: same), "SWISS" (KO: same), "MODERN" (KO: same)), saved in the app settings. Dialogs: "Rename style" (KO: "스타일 이름 바꾸기") with "Rename style (%1%) for embossing text" (KO: "양각 텍스트의 스타일 이름 바꾸기(%1%)"); "Save as new style" (KO: "새 스타일로 저장") with "New name of style" (KO: "스타일의 새 이름"); both check "Name can't be empty." (KO: "이름은 비워둘 수 없습니다.") and "Name has to be unique." (KO: "이름은 고유해야 합니다."); delete: title "Remove style" (KO: "스타일 제거"), "Are you sure you want to permanently remove the "%1%" style?" (KO: ""%1%" 스타일을 영구적으로 제거하시겠습니까?"), last one "Can't remove the last existing style." (KO: "마지막 기존 스타일을 제거할 수 없습니다."); changing with unsaved edits: "Changing style to "%1%" will discard current style modification.\n\nWould you like to continue anyway?" (KO: "스타일을 "%1%"으로 변경하면 현재 스타일 수정 사항이 삭제됩니다.\n\n그래도 계속하시겠습니까?"), title "Warning" (KO: "경고"), Yes/No. Icon tooltips: "Rename current style." (KO: "현재 스타일의 이름을 바꿉니다."), "Can't rename temporary style." (KO: "임시 스타일의 이름을 바꿀 수 없습니다."), "Save %1% style" (KO: "%1% 스타일 저장"), "No changes to save." (KO: "저장할 변경사항이 없습니다."), "First Add style to list." (KO: "먼저 목록에 스타일을 추가합니다."), "Add style to my list." (KO: "내 목록에 스타일을 추가하세요."), "Save as new style." (KO: "새 스타일로 저장합니다."), "Delete "%1%" style." (KO: ""%1%" 스타일을 삭제합니다."), "Can't delete "%1%". It is last style." (KO: ""%1%"을(를) 삭제할 수 없습니다. 마지막 스타일입니다.")

Text in a 3MF whose font is missing: notification "Can't load exactly same font ("%1%"). Application selected a similar one ("%2%"). You have to specify font for enable edit text." (KO: "정확히 동일한 글꼴("%1%")을 로드할 수 없습니다. 응용 프로그램이 유사한 항목("%2%")을 선택했습니다. 텍스트 편집을 활성화하려면 글꼴을 지정해야 합니다."); everything but the font list is grey, with a button "Apply" (KO: "적용").

Errors: "Created text volume is empty. Change text or font." (KO: "생성된 텍스트 볼륨이 비어 있습니다. 텍스트 또는 글꼴을 변경하세요."), "Font doesn't have any shape for given text." (KO: "글꼴에 지정된 텍스트의 형태가 없습니다."), "There is no valid surface for text projection." (KO: "텍스트 프로젝션에 유효한 표면이 없습니다.")

## 19. SVG tool [engine]

SVG. Same engine base (nanosvg + Emboss are in the web build).

**Start**: menu Add … ▸ SVG, or one dropped `.svg`. File dialog "Choose SVG file for emboss:" (KO: "양각을 위한 SVG 파일 선택:"), filter "SVG files" (KO: "SVG 파일"). Depth **10 mm**, size from the file. Part name = file name without extension. There is no toolbar icon; "Edit SVG" or selecting it and opening the tool shows the window.

**Window**, top to bottom:
1. Preview picture of the shapes (max about the window width, square).
2. Warning icon `obj_warning` if the file has unsupported things (tooltip = list below) · file name + grey `.svg` (tooltip "SVG file path is "%1%"" (KO: "SVG 파일 경로는 "%1%"입니다.")) · `refresh` (only with a known path; "Reload SVG file from disk." (KO: "디스크에서 SVG 파일을 다시 로드합니다.")) · ▾ menu: `open` "Change file" (KO: "파일 변경")… ("Change to another SVG file." (KO: none in use; unused fuzzy draft "다른 .svg 파일로 변경")); `burn` "Forget the file path" (KO: "파일 경로 기억하지않음") ("Do NOT save local path to 3MF file.\nAlso disables 'reload from disk' option." (KO: "3mf 파일에 로컬 경로를 저장하지 마십시오.\n또한 '디스크에서 다시 로드' 옵션을 비활성화합니다.")); `burn` "Bake" (KO: "굽기") ("Bake into model as uneditable part" (KO: "편집할 수 없는 부분으로 모델에 굽기")); `save` "Save as" (KO: "다른 이름으로 저장")… ("Save as SVG file." (KO: none in use; unused fuzzy draft "'.svg' 파일로 저장"); dialog "Save SVG file" (KO: "SVG 파일 저장")).
3. "Depth" (KO: "깊이") `%.1f mm`, step 1, fast 10, 0.01-10000 ("Size in emboss direction." (KO: "양각 방향의 크기입니다."))
4. "Size" (KO: "크기") with lock icon ("Lock/unlock the aspect ratio of the SVG." (KO: "SVG의 종횡비를 잠금/잠금 해제합니다.")): locked = one slider for the width, 5-100 mm, showing `W x H mm`; open = two fields ("Width of SVG." (KO: "SVG의 너비."), "Height of SVG." (KO: "SVG의 높이.")). `undo` "Reset scale" (KO: "규모 재설정").
5. "Use surface" (KO: "표면 사용") ☐ (parts only)
6. "From surface" (KO: "표면에서") slider ± 2 × depth ("Distance of the center of the SVG to the model surface." (KO: "SVG 중심에서 모델 표면까지의 거리입니다.")), `undo` "Reset distance" (KO: "거리 재설정")
7. "Rotation" (KO: "회전") -180…180, `undo` "Reset rotation" (KO: "회전 재설정"), lock ("Lock/unlock rotation angle when dragging above the surface." (KO: "표면 위로 드래그할 때 회전 각도를 잠금/잠금 해제합니다."))
8. "Mirror" (KO: "반전"): `reflection_x` ("Mirror vertically" (KO: "수직으로 반전")), `reflection_y` ("Mirror horizontally" (KO: "수평으로 반전"))
9. Button "Face the camera" (KO: "카메라를 바라보세요")
10. "Operation" (KO: "작업") as for text, snapshot "Change SVG Type".

Warnings: "Shape is marked as invisible (%1%)." (KO: "모양이 보이지 않음(%1%)으로 표시되었습니다.") · "Fill of shape (%1%) contains unsupported: %2%." (KO: "도형 채우기(%1%)에는 지원되지 않는 %2%가 포함되어 있습니다.") · "Stroke of shape (%1%) contains unsupported: %2%." (KO: "모양의 획(%1%)에는 지원되지 않는 %2%가 포함되어 있습니다.") · "Stroke of shape (%1%) is too thin (minimal width is %2% mm)." (KO: "모양의 획(%1%)이 너무 얇습니다(최소 너비는 %2%mm).") · "Path can't be healed from self-intersection and multiple points." (KO: "자체 교차 및 여러 지점에서는 경로를 복구할 수 없습니다.") · "Final shape contains self-intersection or multiple points with same coordinate." (KO: "최종 모양에는 자체 교차점이나 동일한 좌표를 가진 여러 점이 포함되어 있습니다."); the unsupported things are "Opacity (%1%)" (KO: "불투명도(%1%)"), "Color gradient (%1%)" (KO: "색상 그라데이션(%1%)"), "Undefined fill type" (KO: "정의되지 않은 채우기 유형"), "Undefined stroke type" (KO: "정의되지 않은 스트로크 유형"), "Linear gradient" (KO: "선형 그래디언트"), "Radial gradient" (KO: "방사형 그라데이션"), "Open filled path" (KO: "채워진 경로 열기").
Errors: "File does NOT exist (%1%)." (KO: "파일이 존재하지 않습니다(%1%)."), "Filename has to end with ".svg" but you selected %1%" (KO: "파일 이름은 ".svg"로 끝나야 하지만 %1%를 선택했습니다"), "Nano SVG parser can't load from file (%1%)." (KO: "나노 SVG 파서는 파일(%1%)에서 로드할 수 없습니다."), "SVG file does NOT contain a single path to be embossed (%1%)." (KO: "SVG 파일에는 양각할 단일 경로(%1%)가 포함되어 있지 않습니다.")
Snapshots: enter "Enter SVG gizmo" (KO: "변형도구 - SVG 입력"), leave "Leave SVG gizmo" (KO: "변형도구 - SVG 나가기"), result "SVG actions" (KO: "SVG 작업"); moving "SVG move" (KO: "SVG 이동"), turning "SVG rotate" (KO: "SVG 회전").

## 20. Message boxes used here

`MsgDialog.cpp:28-235`. White/`#2D2D31`. Left 25 px, icon 64 px (`info`, `exclamation` for warnings, `question`; `exclamation` in grey for errors), text right of it, 20 px from the top. Bottom row: optional checkbox left, buttons right, 10 px apart, order OK/Yes, No, Cancel. OK and Yes are orange (primary), the others plain. Error boxes have the title "%s error" (KO: "%s 에러") with %s = VerSlicer. "OK" (KO: "확인"), "Yes" (KO: "예"), "No" (KO: "아니오"), "Cancel" (KO: "취소").

## 21. What the web engine still needs

Existing and enough: `objects`, `rename`, `remove`, `transform` (move, turn, scale, mirror, printable, plate), `set_part_type`, `set_object_options` (object and part, filament included), `add_shape`, `split`, `simplify`, `repair` (whole object), `orient`, `arrange`, `export_stl`, `export_3mf`, `load_file`, plates, undo.

New commands or extensions, largest effect first:

1. `objects()` more fields: per part `open_edges`, `repaired`, `is_text`, `is_svg`, `is_connector`, `splittable`, source file and unit flags; per object `is_cut`, `ranges`, `variable_height`; per instance `auto_drop`; per plate `locked`, own settings; sinking.
2. Height ranges: get / add / edit / remove / set options (`layer_config_ranges`).
3. `clone` (independent objects or parts, nearest free place), `copy` / `paste`, `fill_bed`, `instances_to_objects`.
4. `assemble` (objects → parts), `mesh_boolean`, "load as one object with parts", `add_part_from_file`.
5. Text: `emboss_text` (font bytes, text, style, place) and update; SVG: the same with the svg text; both must be kept in the 3MF.
6. `reorder` objects and parts.
7. `auto_drop` per instance; every command that calls `ensure_on_bed()` must respect it.
8. Per plate settings and lock; `remove_plate` that keeps the objects.
9. `replace_mesh` (keeps settings, place, painting), `subdivide`, `convert_units`, `repair` per part and for healthy meshes.
10. OBJ colours (`ObjColorUtils.cpp` back into the build), painting the result.
11. Cut links: keep `cut_id`, `invalidate_cut`, `delete_connectors`.
12. `load_file`: kind, version, unknown keys, replaced values, changed G-code; zero-volume count; G-code only files.
13. `export_stl` with negative parts, several objects, DRC.
14. Undo: do not store presets, take names, keep the selection; the page shows the names.

## 22. Not possible in a browser

- Reading a file again from its path (Reload from disk, Reload All, "Reload SVG file from disk"): only with a file handle in Chrome/Edge or by asking for the file.
- Opening USD, ABC (and PLY) as macOS does with ModelIO.
- The list of installed fonts, outside Chrome/Edge.
- Choosing a folder to write many files, outside Chrome/Edge: use a ZIP or several downloads.
- "New Window" as a second program: a new tab instead.
- Matching the project with the connected printer (LAN/cloud access and login).
- Cmd/Ctrl+N, Cmd+M (macOS), Cmd/Ctrl+T, Cmd/Ctrl+W are taken by the browser: they cannot be caught in a normal tab. Offer the menu entry; they work when installed as an app or in full screen with keyboard lock.
