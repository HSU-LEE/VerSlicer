# 04 - 3D canvas of the Prepare tab

Source: `src/slic3r/GUI/` unless a path is given (short names: `Canvas` = `GLCanvas3D.cpp`, `Gizmos/x` = `Gizmos/GLGizmo x.cpp`). UI strings are in curly quotes, exactly as in the source; the Korean for every one of them is in the table in section 19 (from `localization/i18n/ko/OrcaSlicer_ko.po`).

LMB = “Left mouse button”, RMB = “Right mouse button” in tooltips. Files cited in backticks like `toolbar_move.svg` are in `resources/images/`.

Marks: **[web]** can be done in the page with the engine as it is. **[engine]** needs a new engine command or a new argument. **[no]** impossible in a browser. The engine today has: `add_shape transform rename duplicate remove clear set_part_type set_object_options split cut orient lay_flat arrange paint repair simplify export_stl set_plate add_plate rename_plate remove_plate snapshot undo redo` (`web/engine/src/engine.cpp:1786-1960`).

Units: every "px" below is a logical (CSS) pixel at 100 %. The desktop multiplies by the display scale. The panels are Dear ImGui windows drawn inside the canvas, not native widgets; `em` below = ImGui font size (15 px, NotoSans-like UI font), and `imgui->scaled(n)` = n x em.

---

## 1. The three canvases

One camera is shared; three canvases use it (`GUI_Preview.cpp:60-95, 270-290, 785-810`).

| Canvas | Shown by | Top toolbar | Gizmo bar | Plate list at left | Bottom-left buttons | Navigator |
|---|---|---|---|---|---|---|
| **View3D** (Prepare tab) | Prepare tab, Tab key toggles with Preview | yes | yes | no | yes | yes |
| **Preview** | Preview tab | no | no | yes (`im_all_plates_*`, one 100x100 thumbnail per plate) | yes | yes |
| **AssembleView** | button “Assembly View” at the right end of the top toolbar | replaced by “Return” button and filament colour strip | 5 gizmos only | no | yes | hidden entry |

Draw order in View3D (`Canvas:1909-2215`): background, opaque objects, selection box, bed model + axes, plate list, transparent objects, sequential-print clearance, sidebar hints, current gizmo, selection rectangle, then 2D overlays: object labels (9.3), toolbars, gizmo panel, navigator, bottom-left buttons, notifications, tooltip.

---

## 2. Colours used everywhere on the canvas

| Thing | Light | Dark | Source |
|---|---|---|---|
| Canvas background (flat, the shader's top and bottom colour are equal) | rgb(231,231,231) `#E7E7E7` | rgb(84,84,90) `#54545A` | `Canvas:98-99, 7590` |
| Background when an object / tool path is outside the plate (only with "dynamic background", which nothing switches on: never seen) | `#C0310A` | `#C0310A` | `Canvas:100-101` |
| Accent (ORCA colour of this fork) | `#FF8F4A` | `#FF8F4A` | `libslic3r/Color.hpp:141` |
| X / Y / Z | `#FF3C5B` / `#64C818` / `#2F88E9` | same | `Color.hpp:143-145` |
| X / Y / Z hovered grabber | channel x1.2 (X: r x1.2, g,b x1.4) | same | `Gizmos/GLGizmoBase.cpp:28` |
| Toolbar background | white, alpha 0.8 | `#3C3C41` opaque | `resources/images/toolbar_background.png`, `toolbar_background_dark.png` |
| Toolbar icon normal | whole icon tinted `#2B3436` | `#B6B6B6` | `GLTexture.cpp:286-291` |
| Toolbar icon hovered or pressed | original two-colour SVG (dark lines + `#FF8F4A`) | original dark SVG | same |
| Toolbar icon disabled | `#C8C8C8` | `#4C4C55` | same |
| Gizmo / tool panel background | `#FFFFFF` | `#2D2D31` | `ImGuiWrapper.cpp:182-183` |
| Panel text | `#323A3D` | white 88 % | `ImGuiWrapper.cpp push_toolbar_style` |
| Panel separator | `#EDEDED` | `#3D3D45` | |
| Panel button / hover / active | `#FFFFFF` / `#EEEEEE` / `#ACACAC`, 1 px border | `#3E3E45` / `#49494E` / `#49494E` | |
| Panel input: background transparent; hover | `#EEEEEE` | `#54545A` | |
| Checkbox and slider "on" colour in panels | `#009688` (teal; not rebranded in this fork, so it really is teal, not orange), white tick | same | `ImGuiWrapper::bbl_checkbox`, `Canvas:314` |
| Tool icon button active: fill | `rgba(0,150,135,.25)`, border `#FF8F4A` 1 px, radius 3 | same | `GLGizmoFdmSupports.cpp` |
| Tool icon button hover (inactive) | `rgba(153,153,153,.2)` | same | |
| Confirm button (Text/SVG style panels) | `#FF8F4A`, hover `#FFB07A` | `#E67A2E`, hover `#FF9F5A` | `push_confirm_button_style` |
| Popup toolbar colour (bottom-left menu, assembly toolbar) | `#FAFAFA` | `#393C42` | `ImGuiWrapper.cpp:184-185` |

Panel metrics (`push_toolbar_style`): padding 20 x 10, corner radius 3, no window border, frame radius 2, frame border 1, item spacing 10 x 10 (move / rotate / scale panels override it to 0 x 6; the button row at the bottom of painting and cut panels uses 6 x 10 with frame padding 6 x 4). No title bar.

---

## 3. Top toolbar

### 3.1 Geometry [web]
`Canvas:6692-6860, 7905-8000, 8202-8236`, `GLToolbar.cpp:236, 662-722`.

- One strip touching the **top edge** of the canvas, made of: main toolbar + separator + gizmo bar + separator + assembly toolbar. The whole strip is **centred horizontally**: `offset = (canvasWidth - total - 2 x collapseToolbarWidth) / 2`; if it does not fit, it starts at 0 (or after the collapse button when the sidebar is on the left).
- Icon 40 x 40, gap 4, border 4 on all sides → strip height **48**. Separator inside the main toolbar: 4 wide. Icons are square, no rounded corners on the strip (the background texture has none).
- Between main toolbar and gizmo bar, and between gizmo bar and assembly button, there is a 24 px wide zone with a thin vertical line (`resources/images/seperator.svg`, 1 px line from y = 4 to 35, 50 % opacity; drawn in the disabled grey).
- When the canvas is too narrow the icon size shrinks so that everything fits in one row (`_check_and_update_toolbar_icon_scale`); it changes in steps of more than 5 % and is stored in `toolkit_size` (max 100 %).
- No text under icons. Tooltip: plain dark box (`rgba(26,26,26,.8)`, white text, square corners), 16 px under the cursor, after **500 ms** (`Canvas:874-918`). Tooltips of disabled items are shown too.
- Click = press. "Toggle" items stay pressed and show their panel; clicking another toolbar item does nothing to a toggled one until it is released, except that clicking the same one closes it. Opening a gizmo closes the open Arrange / layer-height panel, and opening one of these closes the gizmo (`Canvas:4201, 4252`).

### 3.2 Main toolbar items, in order
| # | name | Icon (light / dark) | Tooltip | Enabled when | Action |
|---|---|---|---|---|---|
| 1 | add | `toolbar_open.svg` / `toolbar_open_dark.svg` | “Add” + ` [⌘+I]` (mac) / ` [Ctrl+I]` | not slicing | opens the file dialog, adds the file(s) to the scene [web] |
| 2 | addplate | `toolbar_add_plate(_dark).svg` | “Add plate” | not slicing and plates < 36 | snapshot, new plate at the end, selects it, camera zooms to all plates [web] |
| 3 | orient | `toolbar_orient(_dark).svg` | “Auto orient all/selected objects” + ` [Q]` newline “Auto orient all objects on current plate” + ` [Shift+Q]` | at least one object and no job running | auto-orient the selected objects, or all if nothing is selected. Not a toggle; the options window (`_render_orient_menu`) is **never shown** [web] |
| 4 | arrange | `toolbar_arrange(_dark).svg` | “Arrange all objects” + ` [A]` newline “Arrange objects on selected plates” + ` [Shift+A]` | same | toggle; opens the Arrange panel (3.3). The click alone arranges nothing [web] |
| - | separator (4 px) | | | | |
| 5 | more | `instance_add(_dark).svg` | “Add instance” + ` [+]` | one object selected, not a cut part, all its instances printable, no job running | adds one instance, shifted by 5 % of the largest bed size in +X +Y [web] `duplicate` |
| 6 | fewer | `instance_remove(_dark).svg` | “Remove instance” + ` [-]` | as above and the object has more than one instance | removes the last instance [web] |
| 7 | splitobjects | `split_objects(_dark).svg` | “Split to objects” | object is splittable (more than one volume, or a mesh with more than one shell) | [web] `split` |
| 8 | splitvolumes | `split_parts(_dark).svg` | “Split to parts” | the volume's mesh has more than one shell | [web] `split into:parts` |
| 9 | layersediting | `toolbar_variable_layer_height(_dark).svg` | “Variable layer height” | FFF, one object selected, height > 0 | toggle, see 3.4 [engine] |

Exact enable code: `Plater.cpp can_*` (`can_add_model`, `can_add_plate`, `can_arrange`, `can_increase_instances` ...).

### 3.3 Arrange panel (`Canvas:5842-5996`) [web, except "Avoid…" and per-plate locking]
Window "Arrange options" (no title shown), top-left corner under the arrange icon (x = left of icon, y = toolbar height). Rows:

1. “Spacing” | slider 0 – 100, step free | number box `%.2f`. Default 0. Minimum 0.
2. text “0 means auto spacing.”
3. line
4. checkbox “Auto rotate for arrangement”, default off
5. checkbox “Allow multiple materials on same plate”, default on
6. checkbox “Avoid extrusion calibration region”, default on; only for Bambu printers whose `scan_first_layer` is on (X1 family)
7. checkbox “Align to Y axis”, default off; on for `printer_structure = i3` after Reset. Disabled and cleared while "Auto rotate" is on
8. line
9. buttons “Arrange” (runs arrange for all plates, panel stays open) and “Reset” (defaults of all rows)

Values are remembered in the app config section `arrange` (`min_object_distance_fff`, `enable_rotation_fff`, `allow_multi_materials_on_same_plate`, `avoid_extrusion_cali_region`, `align_to_y_axis`); print sequence "By object" uses its own set. Esc, or a click in the scene, closes the panel. Engine: `arrange` already takes `gap` and `rotate`; multi-material, Y-align, avoid-region and arranging over several plates are missing **[engine]**.

### 3.4 Variable layer height (`Canvas:184-730, 9639`) [engine]
Panel "Variable layer height" under its icon:

1. button “Adaptive” | “Quality / Speed” | slider 0 – 1 (default 0.5) | number `%.2f`
2. button “Smooth” | “Radius” | slider 1 – 10 integer (default 5) | number
3. checkbox + “Keep min” (default off)
4. line
5. shortcut help icon (see 5.2) with: “Left mouse button”: “Add detail”; “Right mouse button”: “Remove detail”; Shift+“Left mouse button”: “Reset to base”; Shift+“Right mouse button”: “Smoothing”; “Mouse wheel”: “Increase/decrease edit area”; then button “Reset”.

At the right edge of the canvas a **70 px** wide bar over the full height shows the object from bottom to top coloured by layer height, with a black vertical line at the base layer height and a blue curve for the profile. The object itself is painted with the same colour ramp and a band shows the edited zone. Moving in the bar shows the height as tooltip (`%.3f`). Hold a mouse button in the bar to edit continuously; the wheel changes the band width by 10 % per notch, 1.5 – 10 mm. Needs engine: get/set `layer_height_profile`, adaptive and smooth.

### 3.5 Assembly button
`toolbar_assemble(_dark).svg`, tooltip “Assembly View”, alone in the last part of the strip. Enabled when at least one object has two or more model parts, or the 3MF carried assembly positions (`Plater.cpp:11391`); otherwise grey. Opens section 12. [web]

### 3.6 Sidebar collapse button (`Plater.cpp init_collapse_toolbar`, `Canvas:9005`) [web]
`collapse.svg`, 20 x 20 icon (half size), border 4; sits in the top corner of the canvas next to the sidebar (top-left when the sidebar is docked left, top-right when right). Hidden when the sidebar floats. Tooltip “Collapse sidebar” / “Expand sidebar”. Same as Shift+Tab.

---

## 4. Gizmo bar (`Gizmos/GLGizmosManager.cpp:60-280`)

Same look as the main toolbar (40 px icons, 4 gap, 4 border). The open gizmo's icon keeps its original colours; the others are grey. Hovering a disabled one shows its tooltip but no highlight. Tooltip = name + ` [KEY]`.

| # | Gizmo | Icon | Tooltip | Key | In the bar when | Enabled when |
|---|---|---|---|---|---|---|
| 1 | Move | `toolbar_move(_dark).svg` | “Move” | M | always | something selected |
| 2 | Rotate | `toolbar_rotate(_dark).svg` | “Rotate” | R | always | selected, not the prime tower |
| 3 | Scale | `toolbar_scale(_dark).svg` | “Scale” | S | always | same |
| 4 | Lay on face | `toolbar_flatten(_dark).svg` | “Lay on face” | F | always | exactly one whole instance |
| 5 | Cut | `toolbar_cut(_dark).svg` | “Cut” | C | user mode is not Simple (default mode is Advanced, so it is visible) | one whole instance, not the prime tower, no layer editing, not a lone dowel |
| 6 | Mesh Boolean | `toolbar_meshboolean(_dark).svg` | “Mesh Boolean” | B | always | one whole instance with more than one volume |
| 7 | Support painting | `toolbar_support(_dark).svg` | “Support Painting” | L | FFF | one whole instance |
| 8 | Seam painting | `toolbar_seam(_dark).svg` | “Seam painting” | P | FFF | same |
| 9 | Fuzzy skin painting | `toolbar_fuzzy_skin_paint(_dark).svg` | “Paint-on fuzzy skin” | H | FFF | same |
| 10 | Color painting | `mmu_segmentation(_dark).svg` | “Color Painting” | N | FFF and more than one filament | one whole instance or any volume, more than one filament |
| 11 | Emboss (text) | `toolbar_text(_dark).svg` | “Emboss” | T | always | always, also with nothing selected: adds a text at the cursor |
| 12 | Measure | `toolbar_measure(_dark).svg` | “Measure” | U | always | something selected, not the prime tower |
| 13 | Assemble | `toolbar_assembly(_dark).svg` | “Assemble” | Y | always | at least two volumes selected |
| 14 | Brim ears | `toolbar_brimears(_dark).svg` | “Brim Ears” | E | always | one whole instance |
| - | SVG | none | “SVG” | - | never; opens from the context menu or a double click on an SVG part, shown at the place of Emboss | |
| - | Simplify | none | “Simplify” | - | never; opens from the context menu | |

Disabled tooltips have a second line: Move / Rotate / Scale / Measure “Please select at least one object.”, Assemble “Please select at least two volumes.”, Brim Ears “Please select single object.” (format: name + `:` newline + text). In the assembly view: Measure “Please confirm explosion ratio = 1, and please select at least one object.”, Assemble “Please confirm explosion ratio = 1 and select at least two volumes.”

Not in this build: SLA support points, Hollow, Face recognition, the old Text and Advanced Cut gizmos (files exist, never created).

Rules:
- One gizmo at a time. Its key or icon again closes it. Esc closes it (Measure/Assemble: first clears the picked features).
- Losing the selection (click on empty) closes the gizmo at the next mouse move. Right click while a gizmo is open never opens the context menu.
- The panel opens directly under the bar, left edge at the gizmo's icon, and is pushed left if it would leave the canvas.
- Keys need no modifier and work only with a selection (except T).
- Entering and leaving painting gizmos, cut etc. creates undo entries ("Entering …", "Leaving …"); inside a gizmo undo steps are the gizmo's own.

---

## 5. Gizmo panels

### 5.1 Common parts
- **Slider + number**: `bbl_slider_float_style` = thin grey track, round thumb (grey `#CFCFCF`, `#009688` while dragged); number box to its right (`BBLDragFloat`: drag changes the value, click/double click types it). Slider width 7 em (105 px); layout = label | slider | number, columns aligned.
- **Section view** row (painting gizmos, Measure excluded): label “Section view” | slider 0 – 1 (`%.2f`) | number. Cuts the object with a plane parallel to the screen; the cut face is filled. As soon as the value is not 0 the label turns into the button “Reset direction”, which turns the cutting plane to the current camera. Alt + wheel changes it by 0.01. [web]
- **Shortcut help icon** (5.2) and action buttons are always the last row, after a line.
- Colour-coded letters X, Y, Z above the number columns, in the axis colours.

### 5.2 Shortcut help icon (`Gizmos/GLGizmoUtils.cpp:39`)
`toolbar_tooltip.svg` / `toolbar_tooltip_hover.svg`, 25 x 25, no border, bottom-left of each panel. Hover shows a dark tooltip under the panel: two columns, key names in grey `#ACACAC` followed by `:`, description in white. macOS writes `⌘+`, `⌥+`, “Shift+”; others “Ctrl+”, “Alt+”, “Shift+”.

### 5.3 Move (`Gizmos/GizmoObjectManipulation.cpp:726`, `Gizmos/GLGizmoMove.cpp`) [web]
Row 1: combo without label: “World coordinates” / “Object coordinates” (second entry missing for multiple objects and the prime tower), then X Y Z headings.
Row 2: “Position” (or “Translate(Relative)” when one whole object is selected and Object coordinates is on) | x | y | z (`%.2f`) | `mm` or `in`.
Last row: help icon: Alt+“Left mouse button”: “Part selection”; Shift+“Left mouse button”: “Fixed step drag”.
Default coordinate system: World for objects, Object for a selected part. Values limited to +-9999.99. A value is applied when the field loses focus or Enter is pressed. While a field has focus the canvas shows an arrow hint for that axis (`Selection::render_sidebar_hints`).
In the scene: three axes from the centre of the selection box to 20 px outside its max sides, each ending in a cone (16 px base) in the axis colour; the line is thin. Drag = move along that axis; Shift = steps of 1 mm. In Object coordinates a small cross marks the object origin.

### 5.4 Rotate (`Gizmos/GizmoObjectManipulation.cpp:873`, `Gizmos/GLGizmoRotate.cpp`) [web]
Row 1: text “World coordinates”, X Y Z.
Row 2: “Rotate (relative)” | x y z | ° | reset icon `toolbar_reset.svg` (16 px, shown only when the rotation differs from the one at opening; tooltip “Reset current rotation to the value when open the rotation tool.”).
Row 3: “Rotate (absolute)” | x y z | ° | `toolbar_reset_zero.svg` (only when not 0; tooltip “Reset current rotation to real zeros.”).
Help: Alt+“Left mouse button”: “Part selection”.
In the scene: three circles (radius = half the box diagonal + 5) with 72 scale marks (every 5°, every second one longer by 10 % of the radius) and one grabber each (offset 15 % of the radius). While one is dragged only that circle is shown. Snapping depends on where the pointer is: between 1/3 and 2/3 of the radius snaps to 45°, on the scale ring (radius to 1.1 x radius) to 5°, elsewhere free. Tooltip while dragging: `X: 45` style (`%.2f`). Alt while dragging rotates each selected object about its own centre.

### 5.5 Scale (`Gizmos/GizmoObjectManipulation.cpp:1066`, `Gizmos/GLGizmoScale.cpp`) [web]
Row 1: combo “World coordinates” / “Object coordinates” / “Part coordinates” (third only for a selected part; only the first for multiple objects), X Y Z.
Row 2: “Scale” | x y z | % | reset icon when not 100 %.
Row 3: “Size” | x y z | mm.
Line. Checkbox “Uniform scale” (default **on**; then a change on one axis scales all).
Help: Alt+LMB “Part selection”, Shift+LMB “Fixed step drag”, Ctrl/Cmd+LMB “Single sided scaling”.
In the scene: cubes 16 px: 2 for X, 2 for Y, 1 for Z (top) in the axis colours, and 4 at the bottom corners in cyan `#00FFFF` (hover `#00B2B2`) for uniform scaling. Axis cubes are hidden when several objects are selected. Shift = steps of 5 %, Ctrl/Cmd = the opposite side stays. Scaling keeps the bottom on the plate. Tooltip `X: 100.0000%`; corner: three lines.

### 5.6 Lay on face [web]
No panel. Every flat face of the convex hull (area >= 5 mm², side >= 1 mm) gets an inset plate `rgba(245,237,237,.5)`, hovered `rgba(255,255,255,.75)`. Click turns the object so that this face lies on the plate. The gizmo stays open. Engine: `lay_flat`; the page must compute hull faces itself or get them from a new command **[engine, small]**.

### 5.7 Cut (`Gizmos/GLGizmoCut.cpp:2642-2790`) partly [engine]
Control width 9 em. Rows:
1. “Mode” combo: “Planar” / “Dovetail” (disabled while connectors exist)
2. “Build Volume” | `x x y x z mm` (size of the object in the plane's axes)
3. “Cut position” | `Z:` number | revert icon (`revert_btn`, tooltip “Reset cutting plane”, disabled at the start position)
4. Planar: button “Add connectors” (or “Edit connectors”), disabled unless both parts are kept, "Cut to parts" is off; button “Reset cut” (tooltip “Reset cutting plane and remove connectors”).
   Dovetail instead: orange heading “Groove”`: `, then “Depth” and “Width” (slider, number, tolerance slider, tolerance number, revert), “Flap Angle” (30 – 120°, default 60°), “Groove Angle” (0 – 15°, default 0). Defaults: depth = max(1, half the mean grabber size), width = 4 x depth, tolerances 0.1 mm.
5. line, “After cut”`: `
6. coloured dot (cyan `#00FFFF`) “Upper part” | checkbox “Keep” (on) | “Place on cut” | “Flip”
7. dot (magenta `#FF00FF`) “Lower part” | “Keep” (on) | “Place on cut” | “Flip”. Place on cut and Flip exclude each other; both disabled if the part is not kept.
8. checkbox “Cut to parts” (default off; disabled with connectors or Dovetail)
9. line, help icon, button “Perform cut” (disabled if nothing is kept or the plane misses the object).
Then warnings as text, each starting “Warning”`: `: “Invalid connectors detected” (with a list: “%1$d connector is out of cut contour”, “%1$d connector is out of object”, “Some connectors are overlapped”), “Select at least one object to keep after cutting.”, “Cut plane is placed out of object”, “Cut plane with groove is invalid”.
Help: “Drag”: “Move cut line”; Shift+“Drag”: “Draw cut line”.

**Connector page** (replaces the rows above): orange “Connectors” + revert icon (“Remove connectors”) + button “Flip cut plane”; “Type” radio “Plug” (default) / “Dowel” / “Snap”; “Style” combo “Prism” (default) / “Frustum” (only for Plug); “Shape” combo “Triangle” / “Square” / “Hexagon” / “Circle” (default Circle, fixed for Snap); “Depth” (default 3 mm, tolerance 0.1); “Size” (default 2.5 mm, tolerance 0); “Rotation” 0 – 180°; for Snap also “Bulge” 15 % (5 – …) and “Space” 30 % (10 – 50 %). Line, help icon, “Confirm connectors”, right-aligned “Cancel”.
Help: “Left mouse button”: “Add connector”; “Right mouse button”: “Remove connector”; “Drag”: “Move connector”; Shift+LMB “Add connector to selection”; Alt+LMB “Remove connector from selection”; Ctrl+A “Select all connectors”.

Scene: cut plane `rgba(230,230,230,.5)` (red-tinted `rgba(255,204,204,.5)` when invalid) with a yellow centre sphere/arrow for Z and rotation grabbers for X, Y, Z (snap 45° / 5° as in Rotate); upper half cyan, lower half magenta. Up / Down arrow keys move the plane by 1 mm. Click on the plane flips it, drag moves it; right click on a piece moves it to the other side. Plane tooltip: “Click to flip the cut plane\nDrag to move the cut plane\nRight-click a part to assign it to the other side”. Z handle tooltip: `12.34  mm (Object A)` newline `7.66  mm (Object B)`; “Part” instead of “Object” when cutting to parts. Connectors: plug yellow, dowel dark yellow, hovered cyan, selected grey, bad `rgba(255,77,77,.5)`.
After a cut that leaves open edges: question “Non-manifold edges be caused by cut tool, do you want to fix it now?”.
Undo text “Cut by Plane”.
Engine today: one plane, keep upper/lower, place upper on cut **[web]**. Missing: place lower, flips, cut to parts, connectors, dovetail, contour selection, keep painting **[engine]** (all are flags of the same `Cut` class).

### 5.8 Mesh Boolean (`Gizmos/GLGizmoMeshBoolean.cpp:204`) [engine]
Three joined tabs “Union” / “Difference” / “Intersection” (selected or hovered `#009688`, white text). Row “Part 1” (Difference: “Subtract from”) | button “Select” → `1 `“selected” | part name | x. Row “Part 2” (“Subtract with”) same. Click a part in the scene to fill the highlighted slot; after the first, the second becomes active. For Difference / Intersection: checkbox “Delete input” (default off). Button with the operation's name, disabled until both are set. Source gets a white box, tool a teal `#009688` box. Failure shows the warning “Unable to perform boolean operation on selected parts”.

### 5.9 Support painting (`Gizmos/GLGizmoFdmSupports.cpp:188`)
1. “Tool type”, then icons 16 px: `circle_paint.svg` “Circle” (key C, default), `toolbar_modifier_sphere.svg` “Sphere” (S), `fill_paint.svg` “Fill” (F), `gap_fill.svg` “Gap Fill” (G). Dark files `*_dark.svg`.
2. Circle / Sphere: “Brush size” 0.4 – 8 mm, default 1 (`%.2f`). Fill: “Smart fill angle” 0 – 90°, default 30. Gap Fill: “Gap area” 0 – 5 mm², default 0.
3. checkbox “On highlighted overhangs only”, default off; tooltip “Allows painting only on facets selected by: \"%1%\"” with “Highlight overhang areas”
4. line; “Highlight overhang areas” slider 0 – 90°, starts at the support threshold angle; tooltip “Highlight faces according to overhang angle.”; below it “Auto support threshold angle: ”`30` or “No auto support”
5. line; Section view row
6. line; help icon; “Perform” (only Gap Fill); “Erase all painting”
Help (brush): “Left mouse button”: “Enforce supports”; “Right mouse button”: “Block supports”; Shift+LMB: “Erase”; Ctrl/Cmd+“Mouse wheel”: “Brush size” (fill: “Smart fill angle”, gap: “Gap area”); Alt+wheel: “Section view”.
Colours: enforcer `#80FF80`, blocker `#FF8080`. Overhangs are shown by mixing in red (see 9.2). [web] with `paint kind=support`; Gap Fill **[engine]**.

### 5.10 Seam painting (`Gizmos/GLGizmoSeam.cpp:119`) [web]
“Tool type”: Circle (C, default), Sphere (S). “Brush size” 0.05 – 8, default 1. Checkbox “Vertical” (paint only straight up/down strokes). Line, Section view. Line, help icon, “Erase all painting”. Help: LMB “Enforce seam”, RMB “Block seam”, Shift+LMB “Erase”, Ctrl+wheel “Brush size”, Alt+wheel “Section view”. Same two colours as supports.

### 5.11 Fuzzy skin painting (`Gizmos/GLGizmoFuzzySkin.cpp:114`) [web]
“Tool type”: Circle, Sphere, “Triangle” (`triangle_paint.svg`), Fill. Circle / Sphere: “Brush size”; Fill: “Smart fill angle”. Section view. Help icon, “Erase all painting”. Help: LMB “Add fuzzy skin”, Shift+LMB “Remove fuzzy skin”. If fuzzy skin is off for the object: yellow-orange text “Warning: Fuzzy skin is disabled, painted fuzzy skin will not take effect!” and an underlined bold `#FF8F4A` link “Enable painted fuzzy skin for this object” (sets the object's `fuzzy_skin` to “Painted only”).

### 5.12 Color painting (`Gizmos/GLGizmoMmuSegmentation.cpp:347`)
1. “Filaments”; then one button per filament, 27 x 27, radius 7, filled with its colour, number inside (black or white by luminance 0.51), 8 per row, gap 7; selected one has a 2 px `#FF8F4A` ring, others 1 px `#D9D9D9` / dark `#595959`. Tooltip “Shortcut Key ”`3`.
2. collapsed section “Remap filaments”: one button per filament used in the painting; click opens a popup (radius 8, 2 px `#FF8F4A` border) “To:” with all filaments; a mapped one gets a small bubble of the new colour and the tooltip `1 >> 3`. Button “Remap” (disabled without a mapping), and “Reset” when there is one. **[engine]**
3. “Tool type”: “Circle” (C), “Sphere” (S), “Triangle” (T), “Height Range” (`height_range.svg`, H), “Fill” (F), “Gap Fill” (G)
4. Circle / Sphere: “Brush size” 0.1 – 8, checkboxes “Vertical”, “Horizontal” (exclusive). Triangle: the two checkboxes. Height Range: “Height range”`:` 0.1 – 8 mm, default 0.2. Fill: checkbox “Edge detection” (default on) and, if on, “Smart fill angle” default 30. Gap Fill: “Gap area”`:` 0 – 5.
5. Section view; help icon; “Perform” (gap fill); “Erase all painting”.
Help: LMB “Paint”, Shift+LMB “Erase”, Ctrl+wheel, Alt+wheel, Alt+Shift+“Enter”: “Toggle Wireframe”.
Number keys choose the filament (1 waits 0.5 s: 1 then 0-6 = 10-16). Right button does nothing here. Works in the assembly view too. [web] for circle/sphere/fill with `paint kind=color`; triangle, height range, bucket fill without edges and gap fill **[engine]**.

### 5.13 Painting in the scene (all four; `GLGizmoPainterBase.cpp:654, 985`) [web]
- Circle brush: a dashed white-ish circle at the pointer, radius in mm x zoom; Sphere brush: translucent ball, blue `rgba(0,0,255,.25)` for left, red `rgba(255,0,0,.25)` for right, `rgba(0,0,0,.25)` when idle (Seam and Fuzzy the same). Colour painting uses the filament colour.
- Drag on the object paints; drag on empty space rotates the camera **around the selected object**, without the vertical limit. With Ctrl/Cmd held, dragging over the object also moves the camera.
- Fill tools highlight the area under the pointer (colour x 1.25) before the click.
- Ctrl/Cmd + wheel: brush +-0.2 mm, angle +-1°, gap +-0.2, height +-0.2.
- The plate, the other objects and the bed model are hidden while painting.
- Each stroke is one undo step; leaving stores the painting.

### 5.14 Emboss / text (`Gizmos/GLGizmoEmboss.cpp:1349`) [engine]
Opening with nothing or something other than a text selected creates a text part “Embossed text” at the pointer (as part of the object under it, or a new object on empty bed). Rows:
1. multi-line text box (warnings as icon + tooltip: “Embossed text cannot contain only white spaces.”, “Text contains character glyph (represented by '?') unknown by font.” and others)
2. “Style” combo with preview images of saved styles; icons rename (“Rename current style.”), save, add (“Save as new style.”), delete. Built-in styles “NORMAL”, “SMALL”, “ITALIC”, “SWISS”, “MODERN”
3. “Font” combo with search, previews of all system fonts, “Apply”; buttons Bold (“Set bold” / “Unset bold”), Italic (“Set italic” / “Unset italic”), revert (“Revert font changes.”)
4. “Height” number, default 10 mm (0.1 – 1000); 5. “Depth” number, default 1 mm (0.01 – 10000)
6. collapsible “Advanced”: checkboxes “Use surface”, “Per glyph”; “Alignment” 3 horizontal + 3 vertical icons; “Char gap”, “Line gap”, “Boldness”, “Skew ratio” (-1 – 1), “From surface” (+-2 x depth), “Rotation” (-180 – 180°) with a lock icon “Keep up”; “Collection” if the font file has several; button “Set text to face camera” (“Orient the text towards the camera.”)
7. if the object has other parts: “Operation” radio “Join” / “Cut” / “Modifier” (Modifier not in Simple mode)
8. help icon: “Drag”: “Position on surface”
Changed values are drawn in `#FD6F28` with a revert arrow. Double click on a text in the scene opens this gizmo.
Browser: the system font list is not readable except through the Local Font Access API (Chrome/Edge desktop only, asks permission); otherwise ship fonts or let the visitor open a font file. libslic3r has the outline code (`Emboss.cpp`), the engine needs `add_text` / `edit_text`.

### 5.15 SVG (`Gizmos/GLGizmoSVG.cpp:1310`) [engine]
Preview picture; file name + grey `.svg`, reload icon (“Reload SVG file from disk.” **[no]** in a browser: the page cannot re-read a disk file without the File System Access API), menu: “Change file”`...`, “Forget the file path”, “Bake” (“Bake into model as uneditable part”), “Save as”`...`. Line. “Depth” (“Size in emboss direction.”), “Size” (one slider while the ratio is locked, else “Width of SVG.” and “Height of SVG.” boxes; lock icon), “Use surface”, “From surface”, “Rotation” with lock, “Mirror” (two icons “Mirror vertically”, “Mirror horizontally”), button “Face the camera”. Line and “Operation” as in Emboss.

### 5.16 Measure (`Gizmos/GLGizmoMeasure.cpp:1810-2190`) [engine, or page-side geometry]
Hover highlights features of the selected object(s): vertex, edge, circle, plane (green `#00FF00`); first pick `#40BFBF`, second `#BF40BF`. Rows: “Selection”` 1` | feature name (“Vertex”, “Edge”, “Circle”, “Plane”, “Point on edge”, “Point on circle”, “Point on plane”, “Center of edge”, “Center of circle”, “None”) with ` (`“Diameter”`: …)` or “Length” | reset icon; “Selection”` 2` the same. Button “Restart selection”. Line. “Measure” table, labels `#FF8F4A`: “Angle”, “Distance” (or “Perpendicular distance” + “Direct distance”), “Distance XYZ”, each with a copy icon `copy_menu.svg` (“Copy to clipboard”); then X / Y / Z boxes (read-only here). Help: LMB “Select”; Shift+LMB “Select point”; “Delete”: “Restart selection”; “Esc”: “Cancel a feature until exit”.
In the scene the distance is drawn as a dimension line with the value in a box; the pen icon (`edit_button`, “Edit to scale”) lets you type a new length, and “Scale” scales the object to it.

### 5.17 Assemble (`Gizmos/GLGizmoAssembly.cpp:70`) [engine]
“Mode” combo “Face and face assembly” (default) / “Point and point assembly”. Tip “Select 2 faces on objects and \n make objects assemble together.” or “Select 2 points or circles on objects and \n specify distance between them.”. Rows “Face”` 1`“ (Fixed)” and “Face”` 2`“ (Moving)” (or “Point”). “Restart selection”. Two picked faces of different parts: buttons “Center coincidence” (teal, white text) and “Parallel”; then checkbox “Flip by Face 2”, “Parallel distance:” number, “Rotate around center:” number °. Point mode: X / Y / Z distance boxes move the second part. Warnings: “Warning: please select two different meshes.”, “Warning: please select Plane's feature.”, “Warning: please select Point's or Circle's feature.”, and in the Prepare view for two objects “It is recommended to assemble the objects first,\nbecause the objects is restriced to bed \nand only parts can be lifted.”

### 5.18 Brim ears (`Gizmos/GLGizmoBrimEars.cpp:622`) [engine]
“Head diameter” 5 – 20 mm (default 16 x first-layer line width); “Max angle” 0 – 180°, default 125; “Detection radius” 0 – object size, default 1. Line. “Section view”. Line. “Auto-generate points”. “Remove selected points” “Remove all”. Help icon: LMB “Add a brim ear”; RMB “Delete a brim ear”; Ctrl+wheel “Adjust head diameter”; Alt+wheel “Adjust section view”. If the brim type is not "Painted": warning “Warning: The brim type is not set to \"painted\", the brim ears will not take effect!” + link “Set the brim type of this object to \"painted\"”. Error line “Warning”`: 2`“ invalid brim ears”. Ears are flat discs 0.2 high on the plate: grey `#B3B3B3`, selected `#008080`, hovered cyan, invalid `rgba(255,77,77,.5)`. Shift/Alt drag = rectangle select/deselect, Delete removes. The grid is hidden when looking from below.

### 5.19 Simplify (`Gizmos/GLGizmoSimplify.cpp:145`) [web]
Floating window **with** title “Simplify” (common window style: title bar `#F5F5F5` / `#36363C`), opened near the pointer or in the middle when started from a notification. “Mesh name”`:` name; “Triangles”`:` count; line; radio “Detail level” with a 5-step slider “Extra high” / “High” / “Medium” (default) / “Low” / “Extra low” (max error 0.001, 0.01, 0.1, 0.5, 1 mm); radio “Decimate ratio” slider 0 – 100 % (default 50) + number, below “%d triangles”; checkbox “Show wireframe”; progress bar; “Apply” (orange confirm button) and “Cancel”. The preview in the scene updates live. For several parts: message “Simplification is currently only allowed when a single part is selected”. Engine: `simplify ratio` exists; max-error mode, one volume only and preview need arguments **[engine, small]**.

---

## 6. Mouse, trackpad, wheel (`Canvas:3916-4160, 4159-4798, 4835-4850`) [web]

Preferences that change it (defaults in `libslic3r/AppConfig.cpp:204-262`): `camera_navigation_style` 0 = Default / 1 = Touchpad; `swap_mouse_buttons` false; `reverse_mouse_wheel_zoom` false; `zoom_to_mouse` **false** (zoom goes to the window centre); `use_free_camera` false; `camera_orbit_mult` 1.0; `use_perspective_camera` **true**; `auto_perspective` false.

| Input | On an object / part | On the plate | On empty space |
|---|---|---|---|
| Left click | select the whole object instance (replaces the selection) | on the plate body: makes it the current plate and deselects; on a plate icon: runs it (10.3) | deselect all; closes gizmo |
| Cmd/Ctrl + left click | add to / remove from the selection | - | keeps selection |
| Alt + left click | select the single part (volume) under the pointer | | |
| Left drag | moves the selection in X/Y at the height of the grabbed point (starts after 5 px if it was not selected before; in an exact side view it moves in the view plane) | orbit camera | orbit camera |
| Shift + left drag | selection rectangle (dashed orange line `#FF8F4A`, no fill); on release every object touched is selected; with Ctrl added to the selection | same | same |
| Right drag, middle drag | pan | pan | pan |
| Right click (no drag) | selects the object and opens its menu | selects the plate, opens the plate menu | deselects, opens the default menu |
| Double click | switches the parameter panel to "Objects"; on a text or SVG part opens its gizmo | switches the parameter panel to "Global" | same |
| Wheel | zoom by 1/(1 - 0.1 x notches), clamped to 4 notches per event | | |
| Ctrl/Cmd + left drag on an object while a gizmo is open | orbit instead of selecting | | |
| Ctrl/Cmd + left drag | orbit about the point at the screen centre (on z = 0) | | |

Orbit: angle = pixels x 0.8° x multiplier, horizontal = around world Z, vertical limited to +-90°. Centre: selection box centre; without selection the centre of the objects on the current plate; on an empty plate the plate centre. In painting gizmos and the assembly view the centre is the selection and there is no vertical limit.
Zoom limits: max 250 px/mm, min 0.2 x "zoom that shows the whole scene".
Touchpad style: moving **without** a button: Alt = orbit, Shift = pan; two-finger scroll = zoom. Trackpad gestures (all styles): pinch = zoom, two-finger rotate = orbit around Z about the plate centre, two-finger pan = pan (`on_gesture`, `Canvas:4124`; in a browser pinch arrives as `wheel` with `ctrlKey`, rotate only in Safari `gesturechange`).
A gizmo grabber under the pointer wins over everything. The pointer shape never changes (the cursor calls are commented out).
Objects dropped partly below the plate keep their position ("sinking") and show a white 0.5 mm contour line at z = 0; the contour is drawn over the model while the object moves.
Undo names: “Move Object”, “Tool Move”, “Gizmo-Move”, “Gizmo-Scale”, “Gizmo-Place on Face”, `Select by rectangle`.

3Dconnexion mice **[no]** (needs a native HID driver; WebHID could read one only in Chromium after permission).

---

## 7. Keyboard on the canvas (what the code does, `Canvas:3278-3914`, `GLGizmosManager.cpp` on_char/on_key) [web]

Cmd on macOS = Ctrl elsewhere.

| Key | Action |
|---|---|
| Cmd+A | select all on the current plate (not while painting or in layer editing) |
| Cmd+Shift+A | select all objects on all plates |
| Cmd+C / X / V | copy / cut / paste objects |
| Cmd+Z / Cmd+Y | undo / redo. Cmd+Shift+Z also **undoes** (Shift is ignored) |
| Cmd+D | “Delete all”: question “All objects will be removed, continue?” |
| Cmd+K | Clone dialog (11.6) |
| Cmd+E | show / hide object labels |
| Cmd+0 | default view + zoom to bed |
| Cmd+1 … 6 | top, bottom, front, rear, left, right |
| Cmd+7 | look at the current plate from the default angle |
| Cmd+M | macOS: minimise the window; Cmd+Shift+M (mac) / Ctrl+M (others) 3Dconnexion settings **[no]** |
| Delete (and Backspace on macOS) | delete the selection |
| Esc | closes the Arrange panel, else the gizmo, else deselects |
| 0-9 | set filament of the selection; 1 waits 500 ms for a second digit: 1 then 0-6 = filament 10-16 |
| + / - | add / remove an instance |
| ? | keyboard shortcut dialog |
| A / Shift+A | arrange all plates (or the selected objects) / current plate only |
| Q / Shift+Q | auto-orient selected or all / current plate only |
| C | with a selection: Cut gizmo; without: show/hide the G-code window |
| I / O | zoom in / out by one notch |
| V | toggle printable |
| M R S F C B L P H N T U Y E | gizmos (section 4) |
| Arrow keys | move the selection 10 mm in X / Y; Shift 1 mm; Cmd: directions of the screen instead of the axes |
| Page Up / Page Down | rotate the selection by +45° / -45° around Z |
| Tab | Prepare <-> Preview |
| Shift+Tab | collapse / expand the sidebar |
| Shift+Ctrl+Enter, Shift+Alt+Enter | wireframe on/off |
| In Cut: Up / Down | cut plane +-1 mm |

Browser clash: Cmd+1…7, Cmd+D, Cmd+K, Cmd+M, Tab and Cmd+0 are taken by the browser. `preventDefault` works for D, K, E, A, 0 (zoom reset) and Tab on a focused canvas; **Cmd/Ctrl+1…8 (switch tab) and Cmd+M cannot be intercepted in Chrome, Edge and Safari [no]** except in an installed app window or full screen with keyboard lock. Offer the same views through the navigator and the View menu.

---

## 8. Camera, view presets, navigator

### 8.1 Camera (`Camera.cpp`) [web]
Perspective by default; the perspective frame is chosen so that the plane at distance 1000 keeps the zoom scale (fov follows the zoom, max 60°). Default view (`plate` = `topfront`): looks from front above at 45° (`-Y, +Z` equally), up = +Z. `iso` (45°/45°) exists but nothing in the canvas calls it.

| View | Eye direction | Up |
|---|---|---|
| Default (Cmd+0) | (0, -0.707, 0.707) | +Z | 
| Top / Bottom | +Z / -Z | +Y / -Y |
| Front / Rear | -Y / +Y | +Z |
| Left / Right | -X / +X | +Z |

With `auto_perspective` on, the six flat views switch to orthographic, and any orbit returns to perspective. View changes from keys are immediate; only the navigator animates.
Zoom to fit: bed margin 2.0 x, plate 1.25 x, objects and selection 1.025 x of the box. After start-up: zoom to bed; after adding a plate: zoom to all plates.

### 8.2 Navigation cube (`Canvas:6000-6086`, `deps_src/imguizmo/ImGuizmo.cpp`) [web]
Bottom-left corner of the canvas, **128 x 128** px, no background. A cube with face labels “Front” “Back” “Top” “Bottom” “Left” “Right” drawn on the faces (as perspective-correct text, not on a texture), face colour light `#C4C4C4` / dark `#3B3B3B`, text `#333333` / `#E0E0E0`. Three axis lines from the cube's lower-left-front corner, X red, Y green, Z blue (colours of section 2), labels X Y Z at 1.2 x the edge; an axis hidden behind the cube is drawn with 35 % opacity.
Each face is split into 3 x 3 zones (25 % / 50 % / 25 %): centre = face view, border strips = edge view, corners = corner view. The zone under the pointer is tinted `rgba(240,160,96,.5)` on all faces it belongs to. Click: the camera turns there in 40 frames. Drag: orbits, 0.01 rad per px, vertical +-90°. Shown when `show_3d_navigator` (default on); not in the assembly view menu.

### 8.3 Bottom-left buttons (`Canvas:8707-8973`)
Column of 36 x 36 icon buttons (each SVG brings its own round background, `#FAFAFA` light), gap 6, bottom margin 10; x = 128 (right of the cube) or 10 when the cube is hidden. From top to bottom:

| Icon (light / dark, `_hover` variants) | Tooltip | Action |
|---|---|---|
| `images/canvas_menu.svg` / `canvas_menu_dark.svg` | none | opens the menu below **[web]** |
| `web/image/canvas_chat.svg` / `canvas_chat_dark.svg` | “Open AI assistant” | opens / closes the assistant pane docked at the right **[web]** (the pane itself: other spec) |
| `web/image/canvas_mic.svg` / `canvas_mic_dark.svg` | “Voice input (speech)” | start/stop dictation; notifications “Listening… Tap mic again when done speaking.” / “Processing voice…”; the text is put into the assistant's input. **[web]** with the Web Speech API (Chrome, Safari; not Firefox) |
| `images/canvas_zoom.svg` / `canvas_zoom_dark.svg` | “Fit camera to scene or selected object.” | default view, then zoom to the selection, else to the bed; hidden when "Zoom button" is off **[web]** |

Menu (popup above the button, radius 8, padding 4 x 10, row gap 8, background `#FAFAFA` / `#393C42`; hovered row gets a 1 px `#FF8F4A` border; the eye icon left of each row is `im_visible` / `im_hidden`): “3D Navigator”, “Zoom button”, line, “Overhangs” (Prepare only), “Outline” (not Preview), line, “Perspective”, line, “Axes”, “Gridlines”, line, “Labels” (Prepare only). Defaults: navigator on, zoom button on, overhangs off, outline off, perspective on, axes on, gridlines on, labels off. Items stay open except the first two, which close the menu.

---

## 9. How objects look

### 9.1 Base (`3DScene.cpp:150-360`, `resources/shaders/110/gouraud.*`) [web]
Colour = the filament colour of the part (black below a threshold is lifted slightly, fully transparent filament is drawn as white glass). Lighting: ambient 0.3, top light direction (-0.457, 0.457, 0.762) diffuse 0.48 with specular 0.075 (shininess 20), front light (0.699, 0.140, 0.699) diffuse 0.18, all in **camera space**, no shadows.

| State | Look |
|---|---|
| Selected | same hue, HSL lightness x 1.25; plus white corner brackets of the selection box: at each of the 8 corners three lines of 20 % of the box size, 1.5 – 2 px, depth-tested. In the assembly view the brackets are yellow |
| Selected with "Auto Drop" off | additionally a small arrow (5 mm, head 2 mm) under each of the 4 bottom corners |
| "Outline" on (off by default) | the selected object's silhouette and creases are drawn as 2 px lines in `#FCFCFC`, or `#1C2A35` on bright models |
| Hovered | **no change at all** (hover colours are commented out); only tooltip-less picking. Hover only matters for the rectangle and for sinking contours |
| Partly outside the plate | the part of the mesh outside the build volume is darkened by 1/3 |
| Not printable | black, 50 % opacity (selected: slightly lighter) |
| Hidden (assembly view) | black, 30 % |
| Error object after slicing | red `#FF0000` |
| Modifier | yellow `rgba(255,255,0,.6)` |
| Negative part | `rgba(77,77,77,.4)` |
| Support enforcer / blocker | `rgba(77,77,255,.4)` / `rgba(255,77,77,.4)` |

Transparent parts are drawn after the plate, sorted by depth. Anti-aliasing: MSAA, optional FXAA (Preferences).

### 9.2 Overhang view
Menu "Overhangs" or the support gizmo: faces whose downward angle is steeper than the support threshold angle are mixed 50 % with `rgb(199,0,0)`; faces within 0.1 mm of the plate are light blue `rgb(186,255,255)`; alpha 0.8.

### 9.3 Labels (Cmd+E, menu "Labels" or "Show Labels")
For each object on the **current plate** a box centred on the object: background `rgba(26,26,26,.8)`, white text, border 1.5 px `#BFBFBF`, selected 3 px `#C16737`. Text: name, with ` (2)` if there are several instances; for "By object" printing a line and “Sequence”`#: 1`. Hidden while a gizmo is open.

### 9.4 Print by object
While moving objects with print sequence "By object": every object's clearance area is drawn on the plate as `rgba(204,204,255,.5)` fill with outline `rgba(179,179,255,.5)`; when only shown (not moving) the outline is `rgba(191,191,191,.75)`. Too tall objects get a translucent plane at the allowed height. The plate can show height-limit boxes: lower limit `#6666FF`, upper `#9999FF`. [web] outline; the exact clearance test needs the engine **[engine]**.

---

## 10. Plates

### 10.1 Layout (`PartPlate.cpp:3816-3865, 4737-4760`, `PartPlate.hpp:38`) [web]
All plates are in one scene. Columns = round-up of sqrt(count) (1, 2, 2, 2, 3 …: 1→1, 2-4→2, 5-9→3, 10-16→4); step = plate size x 1.2 in X, rows go to -Y. Maximum 36 plates. Objects that belong to no plate stay where they are. New objects go to the current plate.
The web engine keeps each plate at the same origin (`m_plate_of`); the page must add the offset itself when drawing and picking.

### 10.2 Plate drawing [web]
From bottom to top at z about 0:

| Layer | Current plate | Other plates |
|---|---|---|
| Printer bed model (`*_bed.stl` of the printer, or a flat polygon for custom beds) | `#535656` / dark `#414148`, only seen from above | not drawn |
| Plate surface | none (the bed model shows) | light `#D1D1D1`, dark `#626269` |
| Excluded area | `rgba(230,219,209,.7)` | `rgba(153,153,153,.3)` |
| Grid thin (every 10 mm; 20 / 50 / 100 mm for beds >= 600 / 1200 / 6000 mm) and plate outline | `#878B88` / dark `#4C4C55` | `#E3E3E3` / dark `#6E6E76` |
| Grid bold, every 5th line, about twice as wide | same colours | same |
| Grid seen from below | `rgba(204,204,204,.4)` | same |
| Plate-type picture | yes | no |
| Icons, number, name | yes | yes |

Grid lines start at the plate origin, only if “Gridlines” is on. The world axes are three plain cylinders (no arrow heads) from the current plate's origin, X, Y, Z colours, if “Axes” is on.

**Plate-type picture** (Bambu printers; `PartPlate.cpp:6325`): two SVGs positioned in mm for a 256 x 256 plate and scaled with the plate:

| Plate type | Left picture (x, y, w, h) | Front strip (74, -10, 148, 12) |
|---|---|---|
| Smooth Cool Plate (PC) | `bbl_bed_pc_left.svg` (10,130,10,110) | `bbl_bed_pc_bottom.svg` |
| Textured Cool Plate (PCT) | `orca_bed_pct_left.svg` (10,130,10,110) | `bbl_bed_pc_bottom.svg` |
| Engineering (EP) | `bbl_bed_ep_left.svg` (7.5,90,12.5,150) | `bbl_bed_ep_bottom.svg` |
| Smooth High Temp Plate (PEI) | `bbl_bed_pei_left.svg` (7.5,50,12.5,190) | `bbl_bed_pei_bottom.svg` |
| Textured PEI (PTE) | `bbl_bed_pte_left.svg` (10,80,10,160) | `bbl_bed_pte_bottom.svg` |
| SuperTack | `bbl_bed_st_left.svg` (9,70,12.5,170) | `bbl_bed_st_bottom.svg` |

Some printers replace the names and rectangles (`bottom_texture_end_name`, `bottom_texture_rect`, `middle_texture_rect` in the printer JSON); two-nozzle printers use `*_middle.svg` and `*_left_bottom.svg` and show the areas that only the left or only the right nozzle reaches (picture `extruder_only_area_info`). Printers with calibration lines also show the cali picture (`init_cali_texture_info`, `PartPlate.cpp:6609`). Other brands: the printer's own `*_buildplate_texture.svg/png` over the whole plate.

### 10.3 Plate icons (`PartPlate.cpp:658-685, 1098-1212, 3155-3167`, click: `Plater.cpp:18213`) [web]
Flat on the bed plane, **to the right** of the plate's top-right corner: size 16 x f, 3 x f to the right, first one 3 x f below the top edge, step 21 x f, with f = plate depth / 200 (in mm, so they scale with the plate). On round beds they are centred vertically. Order from top:

| # | Icon (`_hover`, `_dark`, `_hover_dark`) | Tooltip | Click |
|---|---|---|---|
| 1 | `plate_close.svg` | “Remove current plate (if not last one)” | delete plate; its objects are kept and moved beside the plates (outside) |
| 2 | `plate_orient.svg` | “Auto orient objects on current plate” | selects the plate, orients its objects |
| 3 | `plate_arrange.svg` | “Arrange objects on current plate” | selects the plate, arranges it |
| 4 | `plate_unlocked.svg` / `plate_locked.svg` | “Lock current plate” / “Unlock current plate” | a locked plate is skipped by arrange, orient and their notifications complain |
| 5 | `plate_settings.svg`, `plate_settings_changed.svg` if the plate has its own settings | “Customize current plate” | Plate Settings dialog (10.4) |
| 6 | `plate_move_front.svg` | “Move plate to the front” | plate becomes number 1 (undoable) |

Two-nozzle Bambu printers have one more: `plate_set_filament_map.svg` “Filament grouping” at place 6 (opens the filament grouping dialog), and "move to front" moves to place 7.

Tooltips: dark box `rgba(26,26,26,.8)`, white text, padding 6 x 3, radius 3, immediately.
Engine: lock, move-to-front, and "delete plate but keep objects" are missing (`remove_plate` deletes them) **[engine, small]**.

**Number**: `01`, `02` ... bold, colour `#F2754E`, size of an icon, at the **bottom right** corner outside the plate, 3 x f to the right.
**Name**: above the **top left** corner, height 9 x f, bold, `#F2754E`, “Untitled” if empty; right after it the pen icon `plate_name_edit.svg` (same size), tooltip “Edit current plate name” → dialog “Edit Plate Name”: line 1 px, label “Plate name”, text box 240 wide, max 250 characters, buttons “OK” “Cancel”; width 400.

### 10.4 Plate Settings dialog (`PlateSettingsDialog.cpp:366`) partly [engine]
Title “Plate Settings”, width 650, padding 30, label left, 240-wide control right:
1. “Plate name” text
2. “Bed type” combo: “Same as Global Plate Type”, “Smooth Cool Plate”, “Engineering Plate”, “Smooth High Temp Plate”, “Textured PEI Plate”, “Textured Cool Plate”, “Cool Plate (SuperTack)”, minus those in the printer's `not_support_bed_types`; disabled for other brands
3. “Print sequence”: “Same as Global Print Sequence”, “By Layer”, “By Object”
4. “Spiral vase”: “Same as Global”, “Enable”, “Disable”
5. “First layer filament sequence”: “Auto” / “Customize” (shows draggable filament colour chips)
6. “Other layer filament sequence”: “Auto” / “Customize”; then icons add `add_filament` and remove `delete_filament` and rows “Layer” [2] “to” [end] + chips; error “Please input layer value (>= 2).”
Buttons “OK”, “Cancel”.
The engine reads these per-plate settings from a 3MF (`m_plate_own`) but has no command to set them **[engine, small]**.

### 10.5 Prime tower
Shown as a translucent block (66 % opacity, one stripe per filament colour in Y direction) per plate when more than one filament is used, movable by dragging, own selection, no context menu, not rotatable. The web engine places it automatically and needs a command to set `wipe_tower_x/y` (settings exist: `set_options`) [web].

---

## 11. Context menus (`GUI_Factories.cpp`; choice in `Plater.cpp on_right_click`)

Native menus. `>` = submenu, `✓` = check item, `—` = separator. On macOS most items have no icon; icons named are for submenus shown everywhere. Items not available are greyed, not removed, unless noted. A menu opens at the pointer on right-button release without drag.

### 11.1 Empty space (`create_default_menu`, line 1372) [web]
- “Add Primitive” > “Cube” (`menu_obj_cube`), “Cylinder”, “Sphere”, “Cone”, “Disc”, “Torus” (`menu_obj_*`), —, “Text” (`menu_obj_text`) [engine], —, “SVG” (`menu_obj_svg`) [engine]
- “Add Handy models” > “Orca Cube”, “Orca Tolerance Test”, “3DBenchy”, “Cali Cat”, “Autodesk FDM Test”, “Voron Cube”, “Stanford Bunny”, “Orca String Hell” (files `resources/handy_models/*`, 1.6 MB in all; the last asks to set `min_width_top_surface` to 0)
- “Add Models” (file dialog)
- —
- ✓ “Show Labels”

### 11.2 Plate (`create_plate_menu`, line 1681)
- “Select All” [web] · “Select All Plates” [web] · “Delete All” (objects of the current plate) [web] · “Arrange” [web] · “Reload All” (from disk) **[no]**, a page cannot reopen files by path · “Auto Rotate” [web] · “Delete Plate” (needs more than one plate) [web]
- —
- “Add Primitive” > · “Add Handy models” > · “Add Models” as above
- “Replace all with 3D files”`...` (choose a folder) [web] only with a folder picker
- “Lock” or “Unlock” [engine, small]
- “Edit Plate Name” [web]

### 11.3 Object (`create_extra_object_menu` 1444 + `object_menu` 1825)
1. “Add instance” `+` · “Remove instance” `-` · “Set number of instances”`...` (number dialog) · “Fill bed with instances”`...` [web; fill bed: engine]
2. —
3. “Set as an individual object” (text “Set as individual objects” if all instances are selected; needs > 1 instance) [engine]
4. —
5. “Clone” `Ctrl+K` · “Fix model” · “Simplify Model” · “Subdivision mesh”“(Lost color)” [engine] · — · “Mesh boolean” [engine] · “Center” (greyed if centred) · “Drop” (greyed if on the plate) · “Split” > “To objects” (`menu_split_objects`), “To parts” (`menu_split_parts`) · “Mirror” > “Along X axis”, “Along Y axis”, “Along Z axis” (`menu_mirror_x/y/z`) · “Delete” `Backspace` (Windows: `Del`, icon `menu_delete`)
6. —
7. “Add part” > (`menu_add_part`), “Add negative part” > (`menu_add_negative`), “Add modifier” > (`menu_add_modifier`), “Add support blocker” > (`menu_support_blocker`), “Add support enforcer” > (`menu_support_enforcer`). Each submenu: “Load...” (`menu_load`), —, Cube … Torus, and for the first three also “Text” and “SVG”
8. “Height range Modifier” (`height_range_modifier`) [engine]
9. —
10. ✓ “Printable” `V`
11. —
12. ✓ “Auto Drop” (default on; off lets the object float)
13. —
14. “Edit Process Settings” (switches the parameter panel to the object) · “Copy Process Settings” · “Paste Process Settings”
15. “Edit in Parameter Table” (object table dialog)
16. “Flush Options” > ✓ “Flush into objects' infill”, ✓ “Flush into this object”, ✓ “Flush into objects' support”: only if the plate uses more than one filament; greyed without prime tower
17. —
18. “Reload from disk” **[no]** · “Replace 3D file”`...` [engine, small] · “Replace all with 3D files”`...` (only for several parts) · “Export as one STL”`...` [web] · “Export as one DRC”`...` [engine]
19. unit items, each only if it makes sense: “Convert from inches”, “Restore to inches”, “Convert from meters”, “Restore to meters” [engine, small]
20. “Invalidate cut info” (only cut objects) · “Edit text” / “Edit SVG” (`cog`; only if the object is one text / SVG)
21. “Change Filament” > one entry per filament with its colour chip and preset name (only with more than one filament)

### 11.4 Part (`create_bbl_part_menu` 1592 + `part_menu` 1847)
“Delete” · “Edit text” (only text) · “Fix model” · “Simplify Model” · “Subdivision mesh”“(Lost color)” · “Center” · “Drop” · “Mirror” > · “Split” > “To objects”, “To parts” · — · “Edit Process Settings” · “Copy Process Settings” · “Paste Process Settings” · “Change type” > ✓ “Part”, “Negative Part”, “Modifier”, “Support Blocker”, “Support Enforcer” (last two disabled for text and SVG) · “Reload from disk” · “Replace 3D file”`...` · “Replace all with 3D files”`...` · unit items · “Change Filament” > (for a modifier the list starts with “Default”) · “Edit in Parameter Table”.
Text part (1561): “Edit text” · “Delete” · “Fix model” · “Simplify Model” · “Center” · “Mirror” > · — · process-settings items · “Change type” > · “Change Filament” > · “Edit in Parameter Table”. SVG part (1577): the same with “Edit SVG” and without “Center”.

### 11.5 Multiple selection (`multi_selection_menu` 1884)
Several objects: “Assemble” (if they can be merged; undo as one object with parts) [engine] · “Center” · “Drop” · “Fix model” · “Delete” · — · ✓ “Printable” `V` · — · ✓ “Auto Drop” · — · process-settings items · — · unit items · “Replace all with 3D files”`...` · “Set Filament for selected items” > · — · “Export as one STL”`...` · “Export as STLs”`...` · “Export as one DRC”`...` · “Export as DRCs”`...`
Several parts: “Center” · “Drop” · “Fix model” · “Delete” · unit items · “Replace all with 3D files”`...` · “Set Filament for selected items” > · “Split” > · process-settings items · — · “Change type” >
Several plates in the object list: only “Replace all with 3D files”`...`.
Objects mixed with other list items: no menu. Prime tower: no menu.

Assembly view: “Hide” / “Show” · “Delete” · — · “Change filament” > (with “Default” first, current one marked ` (`“current”`)` and greyed; “Set filament for selected items” for several).

### 11.6 Clone dialog (`CloneDialog.cpp`) [web]
Title “Clone”: “Number of copies:” spin box 1 – 1000, width 120, default 1; “Auto arrange plate after cloning”`:` checkbox; buttons left “Fill” (tooltip “Fill bed with copies”), right “OK” “Cancel”. While copying, a progress bar replaces Fill/OK. Clones are separate objects, not instances.

---

## 12. Assembly view (`Canvas:8631-8705, 9025-9371`, `GUI_Preview.cpp:785`)

Second scene with the same objects in their assembled positions (`assemble_transformation` of each instance), no plate, no bed, no axes. Moving objects is done with the Move and Rotate gizmos (direct dragging and the selection rectangle do nothing). Selection box yellow. Orbit without vertical limit around the selection. Double click, plate menu, labels and layer editing do not exist here. **[engine]**: the web engine has no assembly positions; show explode ratio 1 with real positions as a start **[web]**.

- **“Return”** button, top left (x 30, y 14), pill (radius 18) `#FAFAFA` / `#393C42`, text `#323A3D` / white 88 %, back-arrow icon 20 x 20. Goes back to Prepare.
- **Filament strip**, centred at the top edge: one 64 x 48 block per filament in its colour, gap 4: bold number, first word of the filament type, rest of the type; text black, or white on dark colours (grey value < 80). Click gives the filament to the selection. Tooltip “Shortcut Key ”`1`. If it is too wide: arrow zones 24 px wide left and right (black 40 %, hover 64 %) scroll by one block.
- **Gizmo bar** right of the strip: Move, Rotate, Color Painting, Measure, Assemble.
- **Control bar**, centred at the bottom (10 px margin), panel style: help icon, `|`, “Section View” (or button “Reset direction” when not 0) slider 0 – 1 (60 px wide) + number; “Explosion Ratio” slider 1 – 3 + number; “Selection Mode”`:` combo “Object” / “Part”. Help: “Left mouse button”: “Object Selection”; Alt+“Left mouse button”: “Part Selection”; `1~16 `“number keys”: “Number keys can quickly change the color of objects”. Hidden while Color Painting is open.
- Alt + wheel: section +-0.01; Cmd/Ctrl + wheel: explosion ratio +-0.01.
- **Info box**, bottom right, titled “Assembly Info” when something is selected: “Volume:” (box volume x·y·z, `%.2f`) and “Size:” `x x y x z`.

---

## 13. Notifications (`NotificationManager.cpp`)

### 13.1 Look and place [web]
Bottom right of the canvas, right margin 10, bottom margin 10 (in Preview with sliders: left of the vertical slider and 64 above the bottom), stacked upwards, gap 10. Order from the bottom: progress, hint, regular, info, important, warning, serious warning, **error on top**. While the layer-height panel is open they move left.
Width 25 x line height (about 375 px), height = lines + 1 line, at least 3 lines; radius 4, border 1 px.

| Level | Look |
|---|---|
| Regular / info / important / progress | background white / `#2D2D31`; text `#333333` / `#E0E0E0`; 8 px bar at the left edge and 1 px border (dark: border `#3E3E45`) in `#FF8F4A`; close x at the right (`notification_close`), link in `#FF8F4A` underlined, hover `#FFB07A` (dark `#E67A2E`) |
| Warning | same, bar `#F59B16` |
| Serious warning | whole box `#F59B16`, white text, exclamation icon at the left |
| Error | whole box `#E14747`, white text, exclamation icon |

More than 6 lines: shortened to 2 with the link “More”; more than 3: a minimise arrow. Regular ones fade after 10 s (2 s fade; the timer restarts on hover); warnings and errors stay until the cause is gone or the user closes them. Texts start with “Warning:”, “Serious warning:” or “Error:” + newline. Errors about one object get the link “Jump to”, which selects it.

### 13.2 Those that belong to the Prepare canvas
| When | Level | Text |
|---|---|---|
| one object selected | info, stays | “Object name: %1%\n”“Size: %1% x %2% x %3% mm\n”“Volume: %1% mm³\n”“Triangles: %1%\n”; with open edges in red the error count, then “Tips:” “Use \"Fix Model\" to repair the mesh.” and link “ (Repair)”, bar in warning colour |
| one part selected | info | “Part name: %1%\n” + the same |
| several | info | “Number of currently selected objects: %1%\n” / “Number of currently selected parts: %1%\n” |
| object partly outside | error | “Following objects are laid over the boundary of plate or exceeds the height limit:\n” + names + “Please solve the problem by moving it totally on or off the plate, and confirming that the height is within the build volume.\n” |
| prime tower outside | warning | “The prime tower extends beyond the plate boundary.” |
| filament has no flush volume | warning | “Partial flushing volume set to 0. Multi-color printing may cause color mixing in models. Please readjust flushing settings.”, link “Flushing Volume” |
| several TPU filaments | error | “Not support printing 2 or more TPU filaments.” |
| filament cannot be printed on this nozzle side | error | link “Click here to regroup” |
| PLA + PETG | warning | “PLA and PETG filaments detected in the mixture. Adjust parameters according to the Wiki to ensure print quality.”, link “Click Wiki for help.” |
| two-nozzle printer, object out of reach | error | “The position or size of the model %s exceeds the %s's printable range.” + “ Please check and adjust the part's position or size to fit the printable range:\n” + ranges |
| only the edited object visible | warning | “Only the object being edited is visible.” |
| model with > 1M triangles loaded | info, stays | “Processing model '%1%' with more than 1M triangles could be slow. It is highly recommended to simplify the model.”, link “Simplify model” |
| print sequence set to by object | info | “Print By Object: \nSuggest to use auto-arrange to avoid collisions when printing.” |
| arrange running / problems | regular / warning | “Arranging...”; “This plate is locked.\nCannot auto-arrange on this plate.”; “All the selected objects are on a locked plate.\nCannot auto-arrange these objects.”; “No arrangeable objects are selected.”; “Arrangement ignored the following objects which can't fit into a single bed:\n%s” |
| orient problems | warning | “This plate is locked.\nCannot auto-orient on this plate.”; “All the selected objects are on a locked plate.\nCannot auto-orient these objects.” |
| gizmo still open | info | “Error: Please close all toolbar menus first” |
| painting removed by repair | info | “Custom supports and color painting were removed before repairing.” |

After slicing (Preview): “A G-code path goes beyond the max print height.”, “A G-code path goes beyond the plate boundaries.”, “Conflicts of G-code paths have been found at layer %d, Z = %.2lfmm. Please separate the conflicted objects farther (%s <-> %s).”, “Your model needs support! Please enable support material.”, “Exported successfully”. Notices about network plug-in, printer config and removable drives are **[no]** in a browser (native plug-in, file system).

---

## 14. Preview's plate list (in the same canvas code, `Canvas:8238-8611`) [web]
Left edge, x 5, from the top (under the collapse button if the sidebar is left); column of 100 x 100 thumbnails in a rounded panel: background light `rgba(255,255,255,.7)`, dark `rgba(33,33,38,.5)`, padding 8, gap 4, no title, scroll bar 10 px only when needed and hovered; may not cover the navigator (128 px).
With more than one non-empty plate the first cell is the all-plates button: picture `im_all_plates_idle/slicing/failed/stats(_dark).svg`, text “Slice all” + `1 / 3` (while running “Slicing”`: 2`), a 5 px progress bar grey `#808080` / `#FF8F4A`; “Failed” with a red bar `#E14A4A`; done: “All Plates” / “Stats”.
Plate cells: thumbnail, number top left (18 px); not sliced = covered by a veil (light `rgba(224,224,230,.85)`, dark `rgba(51,51,56,.75)`); while slicing the veil shrinks from the top; failed = dark red veil with a red round `!` 28 px; border 2 px: selected `#999A9E` / dark `#808085`, hover `#ABABAB`. Click selects and, if needed, slices the plate; ignored while slicing.

---

## 15. Keyboard shortcut dialog (`KBShortcutsDialog.cpp`) [web]
Opens with `?` or Help menu. Title “Keyboard Shortcuts”. Left column 150 wide on `#F8F8F8`: entries 28 high, indent 22, 13 px, selected bold on `#FFE0CC`: “Global”, “Prepare”, “Toolbar”, “Objects list”, “Preview”. Right 870 x 500, scrolling; two columns: key (bold) and description (wrapped at 600), row gap 10, column gap 20, text `#323A3D`. Keys use ⌘ and ⌥ on macOS, “Ctrl+” “Alt+” elsewhere; “Shift+” everywhere.

**Global**: ⌘N “New Project” · ⌘O “Open Project” · ⌘S “Save Project” · ⌘Shift+S “Save Project as” · ⌘I “Import geometry data from STL/STEP/3MF/OBJ/AMF files” · ⌘G “Export plate sliced file” · ⌘R “Slice plate” · ⌘Shift+G “Print plate” · ⌘X “Cut” · ⌘C “Copy to clipboard” · ⌘V “Paste from clipboard” · ⌘P “Preferences” · ⌘Shift+M (others Ctrl+M) “Show/Hide 3Dconnexion devices settings dialog” · ⌘Tab “Switch table page” · `fn+⌫` (others “Del”) “Delete selected” · ? “Show keyboard shortcuts list”

**Prepare**: “Left mouse button” “Rotate view” · “Right mouse button” “Pan view” (swapped if the preference is on) · “Mouse wheel” “Zoom view” · A “Arrange all objects” · Shift+A “Arrange objects on selected plates” · Q “Auto orients selected objects or all objects. If there are selected objects, it just orients the selected ones. Otherwise, it will orient all objects in the current project.” · Shift+Q “Auto orients all objects on the active plate.” · Shift+Tab “Collapse/Expand the sidebar” · ⌘“Any arrow” “Movement in camera space” · ⌥LMB “Select a part” · ⌘LMB “Select multiple objects” · Shift+LMB “Select objects by rectangle” · “Arrow Up” “Move selection 10 mm in positive Y direction” · “Arrow Down” “Move selection 10 mm in negative Y direction” · “Arrow Left” “Move selection 10 mm in negative X direction” · “Arrow Right” “Move selection 10 mm in positive X direction” · Shift+“Any arrow” “Movement step set to 1 mm” · “Esc” “Deselect all” · 1-9 “Keyboard 1-9: set filament for object/part” · ⌘0 “Camera view - Default” · ⌘1 “Camera view - Top” · ⌘2 “Camera view - Bottom” · ⌘3 “Camera view - Front” · ⌘4 “Camera view - Behind” · ⌘5 “Camera Angle - Left side” · ⌘6 “Camera Angle - Right side” · ⌘A “Select all objects” · ⌘D “Delete all” · ⌘Z “Undo” · ⌘Y “Redo” · M “Gizmo move” · R “Gizmo rotate” · S “Gizmo scale” · F “Gizmo place face on bed” · C “Gizmo cut” · B “Gizmo mesh boolean” · H “Gizmo FDM paint-on fuzzy skin” · L “Gizmo SLA support points” · P “Gizmo FDM paint-on seam” · T “Gizmo text emboss/engrave” · U “Gizmo measure” · Y “Gizmo assemble” · E “Gizmo brim ears” · I “Zoom in” · O “Zoom out” · V “Toggle printable for object/part” · “Tab” “Switch between Prepare/Preview”

**Toolbar**: “Esc” “Deselect all” · Shift+ “Move: press to snap by 1mm” · ⌘wheel “Support/Color Painting: adjust pen radius” · ⌥wheel “Support/Color Painting: adjust section position”

**Objects list**: 1-9 “Set extruder number for the objects and parts” · “Del” “Delete objects, parts, modifiers” · “Esc” “Deselect all” · ⌘C, ⌘V, ⌘X, ⌘A as above · ⌘K “Clone selected” · ⌘Z, ⌘Y · “Space” “Select the object/part and press space to change the name” · “Mouse click” “Select the object/part and mouse click to change the name”

**Preview**: “Arrow Up” “Vertical slider - Move active thumb Up” · “Arrow Down” “Vertical slider - Move active thumb Down” · “Arrow Left” “Horizontal slider - Move active thumb Left” · “Arrow Right” “Horizontal slider - Move active thumb Right” · L “On/Off one layer mode of the vertical slider” · C “On/Off G-code window” · “Tab” · Shift+ or ⌘+“Any arrow” / “Mouse wheel” “Move slider 5x faster” · “Home” “Horizontal slider - Move to start position” · “End” “Horizontal slider - Move to last position”

The dialog text is wrong in two places, kept as it is: L really opens **Support Painting** (FFF), and N (Color Painting), +/-, Cmd+E, Cmd+7, Cmd+Shift+A, Page Up/Down are not listed.

---

## 16. Hidden or dead in this fork (do not build)
- AI Coach cards on the canvas (`AICoach/AICoachController.cpp:66` returns false) and the "Getting started" checklist (`AICoach/BeginnerJourney.cpp:38` returns false). The daily-tips panel lives inside the slicing progress notification (Preview spec).
- Orient options window, Mode radio of connectors, cut debug window, view toolbar (3D/Preview buttons on the canvas), select-plate label window, fps overlay (only with the developer preference), render statistics.
- SLA gizmos and the SLA object menu unless a resin printer is chosen; the web has no resin printers.
- Hover colours of objects (commented out), cursor shapes.

## 17. What the web engine must learn for this area
In order of use: (1) convex-hull faces for "Lay on face"; (2) object merge ("Assemble") and "Set as an individual object"; (3) plate lock, move to front, delete plate keeping its objects, per-plate settings; (4) arrange over all plates with multi-material, Y-align, avoid-region options; (5) cut: place lower, flip, cut to parts, connectors, dovetail, contours; (6) variable layer height profile (get, set, adaptive, smooth) and height-range modifiers; (7) text and SVG parts; (8) mesh boolean, subdivision, simplify by error and per part, unit conversion, replace mesh, DRC export, fill bed; (9) painting: triangle, height range, gap fill, remap; Horizontal/Vertical limits can be done in the page; (10) brim ears; (11) feature detection for Measure and Assemble, assembly positions; (12) sinking contour and clearance polygons.

## 18. Impossible or limited in a browser
| Item | Why |
|---|---|
| 3Dconnexion mouse and its settings window | native HID driver |
| Cmd/Ctrl+1…8 view keys, Cmd+M, Cmd+N, Cmd+Tab | reserved by the browser or the system; only in an installed app window or with keyboard lock in full screen |
| “Reload from disk”, “Reload All”, SVG reload | a page cannot reopen a file by its path. With the File System Access API (Chrome, Edge) it can keep a handle and re-read after permission |
| Full system font list for text | only Local Font Access (Chrome, Edge on desktop) after permission; else bundled fonts or a font file |
| Voice input in Firefox | no speech recognition there |
| Notices for network plug-in, printer config updates, removable drives | native parts of the desktop program |
| Two-finger rotate gesture | only Safari sends it |

---

## 19. Korean texts

From `localization/i18n/ko/OrcaSlicer_ko.po`. The desktop shows these when its language is Korean.

| English | Korean |
|---|---|
| Left mouse button | 마우스 왼쪽 버튼 |
| Right mouse button | 마우스 오른쪽 버튼 |
| Assembly View | 조립 보기 |
| Return | 돌아가기 |
| Add | 추가 |
| Add plate | 플레이트 추가 |
| Auto orient all/selected objects | 모든/선택한 객체 자동 방향 지정 |
| Auto orient all objects on current plate | 현재 플레이트의 모든 객체를 자동으로 방향 지정 |
| Arrange all objects | 모든 객체 정렬 |
| Arrange objects on selected plates | 선택한 플레이트의 객체 정렬 |
| Add instance | 인스턴스 추가 |
| Remove instance | 인스턴스 제거 |
| Split to objects | 객체로 분할 |
| Split to parts | 부품으로 분할 |
| Variable layer height | 레이어 높이 가변 |
| Spacing | 간격 |
| 0 means auto spacing. | 0은 자동 간격을 의미합니다. |
| Auto rotate for arrangement | 자동 회전 후 정렬 |
| Allow multiple materials on same plate | 동일한 플레이트에 여러 재료 허용 |
| Avoid extrusion calibration region | 압출 교정 영역을 피하세요 |
| Align to Y axis | Y축에 정렬 |
| Arrange | 정렬 |
| Reset | 초기화 |
| Adaptive | 적응형 |
| Quality / Speed | 품질 / 속도 |
| Smooth | 유연 |
| Radius | 반경 |
| Keep min | 최소로 유지 |
| Add detail | 세부정보 추가 |
| Remove detail | 세부정보 삭제 |
| Reset to base | 기본으로 초기화 |
| Smoothing | 스무딩 |
| Mouse wheel | 마우스 휠 |
| Increase/decrease edit area | 편집 영역 증가/감소 |
| Collapse sidebar | 사이드바 접기 |
| Expand sidebar | 사이드바 확장 |
| Move | 이동 |
| Rotate | 회전 |
| Scale | 배율 |
| Lay on face | 바닥면 선택 |
| Cut | 잘라내기 |
| Mesh Boolean | 메시 합집합/차집합/교집합 |
| Support Painting | 서포트 칠하기 |
| Seam painting | 재봉선 칠하기 |
| Paint-on fuzzy skin | 퍼지 스킨 칠하기 |
| Color Painting | 색 칠하기 |
| Emboss | 양각 |
| Measure | 측정 |
| Assemble | 병합 |
| Brim Ears | 브림 귀 |
| SVG | SVG |
| Simplify | 단순화 |
| Please select at least one object. | 객체를 하나 이상 선택하세요. |
| Please select at least two volumes. | 최소 두 개의 볼륨을 선택하세요. |
| Please select single object. | 단일 객체를 선택하세요. |
| Please confirm explosion ratio = 1, and please select at least one object. | 폭발 비율 = 1인지 확인하고 하나 이상의 객채를 선택하십시오 |
| Please confirm explosion ratio = 1 and select at least two volumes. | 분해 비율이 1인지 확인하고 최소 두 개의 볼륨을 선택하세요. |
| Section view | 단면도 |
| Reset direction | 방향 초기화 |
| Shift+ | Shift+ |
| Ctrl+ | Ctrl+ |
| Alt+ | Alt+ |
| World coordinates | 영역 좌표 |
| Object coordinates | 객체 좌표 |
| Position | 위치 |
| Translate(Relative) | 이동(상대) |
| Part selection | 파트 선택 |
| Fixed step drag | 고정 단계 드래그 |
| Rotate (relative) | 회전 (상대) |
| Reset current rotation to the value when open the rotation tool. | 회전 도구를 열었을 때의 값으로 현재 회전을 초기화합니다. |
| Rotate (absolute) | 회전 (절대) |
| Reset current rotation to real zeros. | 현재 회전을 0으로 초기화합니다. |
| Part coordinates | 파트 좌표 |
| Size | 크기 |
| Uniform scale | 균일 배율 |
| Single sided scaling | 단면 스케일링 |
| Mode | 모드 |
| Planar | 평면 |
| Dovetail | 도브테일 |
| Build Volume | 빌드 볼륨 |
| Cut position | 자르기 위치 |
| Reset cutting plane | 절단면 재설정 |
| Add connectors | 커넥터 추가 |
| Edit connectors | 커넥터 편집 |
| Reset cut | 절단 초기화 |
| Reset cutting plane and remove connectors | 절단면 재설정 및 커넥터 제거 |
| Groove | 그루브 |
| Depth | 깊이 |
| Width | 너비 |
| Flap Angle | 플랩 각도 |
| Groove Angle | 홈 각도 |
| After cut | 잘라내기 후 |
| Upper part | 상부 부품 |
| Keep | 유지 |
| Place on cut | 자른 위치에 놓기 |
| Flip | 뒤집기 |
| Lower part | 하부 부품 |
| Cut to parts | 부품으로 자르기 |
| Perform cut | 잘라내기 실행 |
| Warning | 경고 |
| Invalid connectors detected | 잘못된 커넥터가 감지됨 |
| %1$d connector is out of cut contour | %1$d 커넥터가 절단 윤곽에서 벗어남 |
| %1$d connector is out of object | %1$d 커넥터가 물체에서 벗어남 |
| Some connectors are overlapped | 일부 커넥터가 겹칩니다 |
| Select at least one object to keep after cutting. | 잘라낸 후 보관할 객체를 하나 이상 선택합니다. |
| Cut plane is placed out of object | 절단면이 객체 밖으로 배치됨 |
| Cut plane with groove is invalid | 홈이 있는 절단면은 유효하지 않습니다 |
| Drag | 드래그 |
| Move cut line | 절단선 이동 |
| Draw cut line | 절단선 그리기 |
| Connectors | 커넥터 |
| Remove connectors | 커넥터 제거 |
| Flip cut plane | 절단면 뒤집기 |
| Type | 유형 |
| Plug | 플러그 |
| Dowel | 도웰 |
| Snap | 스냅 |
| Style | 모양 |
| Prism | 프리즘 |
| Frustum | 원뿔대 |
| Shape | 형태 |
| Triangle | 삼각형 |
| Square | 사각형 |
| Hexagon | 육각형 |
| Circle | 원 |
| Rotation | 회전 |
| Bulge | 부풀림 |
| Space | 스페이스 |
| Confirm connectors | 커넥터 승인 |
| Cancel | 취소 |
| Add connector | 커넥터 추가 |
| Remove connector | 커넥터 제거 |
| Move connector | 커넥터 이동 |
| Add connector to selection | 선택 항목에 커넥터 추가 |
| Remove connector from selection | 선택 항목에서 커넥터 제거 |
| Select all connectors | 모든 커넥터 선택 |
| Click to flip the cut plane\nDrag to move the cut plane\nRight-click a part to assign it to the other side | 클릭하여 잘라낸 면을 뒤집습니다\n드래그하여 절단 면을 이동합니다\n파트를 마우스 오른쪽 버튼으로 클릭하여 다른 쪽에 할당합니다 |
| Part | 부품 |
| Object | 객체 |
| Non-manifold edges be caused by cut tool, do you want to fix it now? | 절단 도구로 인해 메인폴드가 아닌 가장자리가 발생했는데 지금 수정하시겠습니까? |
| Cut by Plane | 평면으로 자르기 |
| Union | 합집합 |
| Difference | 차집합 |
| Intersection | 교집합 |
| Part 1 | 부품 1 |
| Subtract from | 다음에서 잘라내기 |
| Select | 선택 |
| selected | 선택됨 |
| Part 2 | 부품 2 |
| Subtract with | 다음으로 잘라내기 |
| Delete input | 입력객체 삭제 |
| Unable to perform boolean operation on selected parts | 선택한 부품에서 부울 연산을 수행할 수 없습니다 |
| Tool type | 도구 유형 |
| Sphere | 구체 |
| Fill | 채우기 |
| Gap Fill | 간격 채우기 |
| Brush size | 붓 크기 |
| Smart fill angle | 스마트 채우기 각도 |
| Gap area | 간격 영역 |
| On highlighted overhangs only | 강조된 오버행에만 칠하기 |
| Allows painting only on facets selected by: \"%1%\" | "%1%"에서 선택한 영역에만 칠하기 허용 |
| Highlight overhang areas | 오버행 영역 강조 |
| Highlight faces according to overhang angle. | 오버행 각도에 따라 면을 강조 표시합니다. |
| Auto support threshold angle:  | 자동 서포트 임계값 각도:  |
| No auto support | 자동 서포트 비활성 |
| Perform | 수행 |
| Erase all painting | 칠하기 모두 지우기 |
| Enforce supports | 서포트 강제 |
| Block supports | 서포트 차단 |
| Erase | 지우기 |
| Vertical | 수직 |
| Enforce seam | 재봉선 적용 |
| Block seam | 재봉선 차단 |
| Add fuzzy skin | 퍼지 스킨 추가 |
| Remove fuzzy skin | 퍼지 스킨 제거 |
| Warning: Fuzzy skin is disabled, painted fuzzy skin will not take effect! | 경고: 퍼지 스킨이 비활성화되어 있습니다. 칠한 퍼지 스킨이 적용되지 않습니다! |
| Enable painted fuzzy skin for this object | 이 객체의 칠한 퍼지 스킨 활성화 |
| Painted only | 도색만 |
| Filaments | 필라멘트 |
| Shortcut Key  | 단축키  |
| Remap filaments | 필라멘트 재매핑 |
| To: | 대상: |
| Remap | 재매핑 |
| Height Range | 높이 범위 |
| Horizontal | 수평 |
| Height range | 높이 범위 |
| Edge detection | 가장자리 감지 |
| Paint | 칠하기 |
| Enter | Enter |
| Toggle Wireframe | 와이어프레임 전환 |
| Embossed text | 텍스트 양각 |
| Embossed text cannot contain only white spaces. | 양각 텍스트에는 공백만 포함될 수 없습니다. |
| Text contains character glyph (represented by '?') unknown by font. | 텍스트에 글꼴로 알 수 없는 문자 모양('?'으로 표시)이 포함되어 있습니다. |
| Rename current style. | 현재 스타일의 이름을 바꿉니다. |
| Save as new style. | 새 스타일로 저장합니다. |
| NORMAL | NORMAL |
| SMALL | SMALL |
| ITALIC | ITALIC |
| SWISS | SWISS |
| MODERN | MODERN |
| Font | 글꼴 |
| Apply | 적용 |
| Set bold | 굵게 설정 |
| Unset bold | 굵게 설정해제 |
| Set italic | 이탤릭체 설정 |
| Unset italic | 이탤릭체 설정해제 |
| Revert font changes. | 글꼴 변경 사항을 되돌립니다. |
| Height | 높이 |
| Advanced | 고급 |
| Use surface | 표면 사용 |
| Per glyph | 문자모양 당 |
| Alignment | 조정 |
| Char gap | 문자 간격 |
| Line gap | 줄 간격 |
| Boldness | 두드러짐 |
| Skew ratio | 기울어짐 비율 |
| From surface | 표면에서 |
| Keep up | 유지하다 |
| Collection | 수집 |
| Set text to face camera | 카메라를 향하도록 텍스트 설정 |
| Orient the text towards the camera. | 텍스트 방향을 카메라 쪽으로 향하게 합니다. |
| Operation | 작업 |
| Join | 접합부 |
| Modifier | 수정자 |
| Position on surface | 표면 위치 |
| Reload SVG file from disk. | 디스크에서 SVG 파일을 다시 로드합니다. |
| Change file | 파일 변경 |
| Forget the file path | 파일 경로 기억하지않음 |
| Bake | 굽기 |
| Bake into model as uneditable part | 편집할 수 없는 부분으로 모델에 굽기 |
| Save as | 다른 이름으로 저장 |
| Size in emboss direction. | 양각 방향의 크기입니다. |
| Width of SVG. | SVG의 너비. |
| Height of SVG. | SVG의 높이. |
| Mirror | 반전 |
| Mirror vertically | 수직으로 반전 |
| Mirror horizontally | 수평으로 반전 |
| Face the camera | 카메라를 바라보세요 |
| Selection | 선택 |
| Vertex | 꼭지점 |
| Edge | 가장자리 |
| Plane | 평면 |
| Point on edge | 가장자리의 점 |
| Point on circle | 원 위의 점 |
| Point on plane | 평면 위의 점 |
| Center of edge | 가장자리 중심 |
| Center of circle | 원의 중심 |
| None | 없음 |
| Diameter | 직경 |
| Length | 길이 |
| Restart selection | 다시 선택 |
| Angle | 각도 |
| Distance | 거리 |
| Perpendicular distance | 수직 거리 |
| Direct distance | 직접적인 거리 |
| Distance XYZ | XYZ 거리 |
| Copy to clipboard | 클립보드로 복사 |
| Select point | 위치 선택 |
| Delete | 삭제 |
| Esc | Esc |
| Cancel a feature until exit | 종료할 때까지 기능 취소 |
| Edit to scale | 규모에 맞게 편집 |
| Face and face assembly | 면과 면 조립 |
| Point and point assembly | 점과 점 조립 |
| Select 2 faces on objects and \n make objects assemble together. | 객체에서 2개의 면을 선택하고\n 객체를 함께 조립합니다. |
| Select 2 points or circles on objects and \n specify distance between them. | 객체 위의 점이나 원 2개를 선택하고\n 그들 사이의 거리를 지정하십시오. |
| Face | 얼굴 |
|  (Fixed) |  (고정된) |
|  (Moving) |  (움직이는) |
| Point | 가리키다 |
| Center coincidence | 중심 일치 |
| Parallel | 평행한 |
| Flip by Face 2 | 면 2로 뒤집기 |
| Parallel distance: | 평행 거리: |
| Rotate around center: | 중심을 중심으로 회전: |
| Warning: please select two different meshes. | 경고: 서로 다른 두 개의 메시를 선택하십시오. |
| Warning: please select Plane's feature. | 경고: 평면의 기능을 선택하세요. |
| Warning: please select Point's or Circle's feature. | 경고: 점 또는 원의 특징을 선택하십시오. |
| It is recommended to assemble the objects first,\nbecause the objects is restriced to bed \nand only parts can be lifted. | 먼저 객체를 조립하는 것이 좋습니다.\n객체는 베드에 고정되어 있으며\n파트만 들어올릴 수 있습니다. |
| Head diameter | 헤드 직경 |
| Max angle | 최대 각도 |
| Detection radius | 감지 반경 |
| Auto-generate points | 점 자동 생성 |
| Remove selected points | 선택한 점 제거 |
| Remove all | 모두 제거 |
| Add a brim ear | 브림 귀 추가 |
| Delete a brim ear | 브림 귀 삭제 |
| Adjust head diameter | 머리 지름 조정 |
| Adjust section view | 단면 보기 조정 |
| Warning: The brim type is not set to \"painted\", the brim ears will not take effect! | 경고: 브림 유형이 “페인트”로 설정되어 있지 않으면 브림 귀가 적용되지 않습니다! |
| Set the brim type of this object to \"painted\" | 이 객체의 브림 종류를 "칠하기"로 설정 |
|  invalid brim ears |  잘못된 브림 귀 |
| Mesh name | 메시 이름 |
| Triangles | 삼각형 |
| Detail level | 세부 레벨 |
| Extra high | 매우 높음 |
| High | 높음 |
| Medium | 중간 |
| Low | 낮음 |
| Extra low | 매우 낮음 |
| Decimate ratio | 감소 비율 |
| %d triangles | %d 삼각형 |
| Show wireframe | 와이어프레임 보기 |
| Simplification is currently only allowed when a single part is selected | 단순화는 현재 단일 부품이 선택된 경우에만 허용됩니다 |
| Move Object | 객체 이동 |
| Tool Move | 툴 이동 |
| Gizmo-Move | 변형도구 - 이동 |
| Gizmo-Scale | 변형도구 - 배율 |
| Gizmo-Place on Face | 변형도구 - 면에 배치 |
| Delete all | 모두 삭제 |
| All objects will be removed, continue? | 모든 객체가 제거됩니다. 계속하시겠습니까? |
| Front | 앞 |
| Back | 뒷면 |
| Top | 위 |
| Bottom | 아래 |
| Left | 왼쪽 |
| Right | 오른쪽 |
| Open AI assistant | AI 도우미 열기 |
| Voice input (speech) | 음성 입력 |
| Listening… Tap mic again when done speaking. | 듣는 중… 말을 마치면 마이크를 다시 누르세요. |
| Processing voice… | 음성을 처리하는 중… |
| Fit camera to scene or selected object. | 장면 또는 선택한 객체에 카메라 맞추기. |
| 3D Navigator | 3D 네비게이터 |
| Zoom button | 줌 버튼 |
| Overhangs | 오버행 |
| Outline | 외곽선 |
| Perspective | 원근법 |
| Axes | 축 |
| Gridlines | 그리드 라인 |
| Labels | 레이블 |
| Sequence | 순서 |
| Remove current plate (if not last one) | 현재 플레이트 제거(마지막 플레이트가 아닌 경우) |
| Auto orient objects on current plate | 현재 플레이트의 객체 자동 방향 지정 |
| Arrange objects on current plate | 현재 플레이트의 객체 정렬 |
| Lock current plate | 현재 플레이트 잠금 |
| Unlock current plate | 현재 플레이트 잠금 해제 |
| Customize current plate | 사용자 정의 플레이트 |
| Move plate to the front | 플레이트를 앞쪽으로 이동 |
| Filament grouping | 필라멘트 그룹핑 |
| Untitled | 제목 없음 |
| Edit current plate name | 현재 번호판 이름 수정 |
| Edit Plate Name | 플레이트 이름 편집 |
| Plate name | 플레이트 이름 |
| OK | 확인 |
| Plate Settings | 플레이트 설정 |
| Bed type | 베드 유형 |
| Same as Global Plate Type | 글로벌 플레이트 타입과 동일 |
| Smooth Cool Plate | 부드러운 쿨 플레이트 |
| Engineering Plate | 엔지니어링 플레이트 |
| Smooth High Temp Plate | 부드러운 고온 플레이트 |
| Textured PEI Plate | 텍스처 PEI 플레이트 |
| Textured Cool Plate | 텍스처 쿨 플레이트 |
| Cool Plate (SuperTack) | 쿨 플레이트(슈퍼택) |
| Print sequence | 출력 순서 |
| Same as Global Print Sequence | 전역 출력 순서와 동일 |
| By Layer | 레이어별 |
| By Object | 객체별 |
| Spiral vase | 나선형 꽃병 모드 |
| Same as Global | 글로벌과 동일 |
| Enable | 활성화 |
| Disable | 비활성 |
| First layer filament sequence | 첫 번째 레이어 필라멘트 순서 |
| Auto | 자동 |
| Customize | 사용자 정의 |
| Other layer filament sequence | 다른 층 필라멘트 순서 |
| Layer | 레이어 |
| to | 으로 |
| Please input layer value (>= 2). | 레이어 값(>= 2)을 입력하세요. |
| Add Primitive | 기본 모델 추가 |
| Cube | 정육면체 |
| Cylinder | 원기둥 |
| Cone | 원뿔 |
| Disc | 디스크 |
| Torus | 토러스 |
| Text | 텍스트 |
| Add Handy models | 핸디 모델 추가 |
| Orca Cube | Orca 큐브 |
| Orca Tolerance Test | Orca 공차 테스트 |
| 3DBenchy | 3D 벤치 |
| Cali Cat | Cali Cat |
| Autodesk FDM Test | Autodesk FDM 테스트 |
| Voron Cube | 보론 큐브 |
| Stanford Bunny | 스탠포드 버니 |
| Orca String Hell | Orca 스트링 지옥 |
| Add Models | 모델 추가 |
| Show Labels | 이름표 보기 |
| Select All | 모두 선택 |
| Select All Plates | 모든 플레이트 선택 |
| Delete All | 모두 삭제 |
| Reload All | 모두 다시 불러오기 |
| Auto Rotate | 자동 회전 |
| Delete Plate | 플레이트 삭제 |
| Replace all with 3D files | 모든 파트를 3D 파일로 교체 |
| Lock | 잠금 |
| Unlock | 잠금 해제 |
| Set number of instances | 인스턴스 수 설정 |
| Fill bed with instances | 베드를 인스턴스로 채우기 |
| Set as an individual object | 개별 객체로 설정 |
| Set as individual objects | 개별 객체로 설정 |
| Clone | 복제 |
| Fix model | 모델 수리 |
| Simplify Model | 모델 단순화 |
| Subdivision mesh | 서브디비전 메쉬 |
| (Lost color) | (색상 손실) |
| Mesh boolean | 메시 합집합/차집합/교집합 |
| Center | 중앙 |
| Drop | 내리기 |
| Split | 분할 |
| To objects | 객체로 |
| To parts | 부품으로 |
| Along X axis | X축 |
| Along Y axis | Y축 |
| Along Z axis | Z축 |
| Add part | 부품 추가 |
| Add negative part | 비우기 부품 추가 |
| Add modifier | 수정자 추가 |
| Add support blocker | 서포트 차단기 추가 |
| Add support enforcer | 서포트 강제기 추가 |
| Load... | 불러오기... |
| Height range Modifier | 높이 범위 수정자 |
| Printable | 출력 가능 |
| Auto Drop | 자동 내려놓기 |
| Edit Process Settings | 프로세스 설정에서 편집 |
| Copy Process Settings | 프로세스 설정 복사 |
| Paste Process Settings | 프로세스 설정 붙여넣기 |
| Edit in Parameter Table | 객체/부품 설정에서 편집 |
| Flush Options | 버리기 옵션 |
| Flush into objects' infill | 객체의 채우기에서 버리기 |
| Flush into this object | 객체에서 버리기 |
| Flush into objects' support | 객체의 서포트에서 버리기 |
| Reload from disk | 디스크에서 다시 불러오기 |
| Replace 3D file | 3D 파일 교체 |
| Export as one STL | 하나의 STL로 내보내기 |
| Export as one DRC | 하나의 DRC로 내보내기 |
| Convert from inches | 인치에서 변환 |
| Restore to inches | 인치로 복원 |
| Convert from meters | 미터에서 변환 |
| Restore to meters | 미터로 복원 |
| Invalidate cut info | 잘못된 잘라내기 정보 |
| Edit text | 텍스트 편집 |
| Edit SVG | SVG 편집 |
| Change Filament | 필라멘트 변경 |
| Change type | 유형 변경 |
| Negative Part | 비우기 부품 |
| Support Blocker | 서포트 차단기 |
| Support Enforcer | 서포트 강제기 |
| Default | 기본값 |
| Set Filament for selected items | 선택한 항목의 필라멘트로 설정 |
| Export as STLs | 여러 STL로 내보내기 |
| Export as DRCs | DRC로 내보내기 |
| Hide | 숨기기 |
| Show | 보이기 |
| Change filament | 필라멘트 변경 |
| current | 현재 |
| Set filament for selected items | 선택한 항목의 필라멘트로 설정 |
| Number of copies: | 복제본 수: |
| Auto arrange plate after cloning | 복제 후 플레이트 자동 정렬 |
| Fill bed with copies | 베드에 복사본으로 채우기 |
| Section View | 단면도 |
| Explosion Ratio | 분해 비율 |
| Selection Mode | 선택 모드 |
| Object Selection | 객체 선택 |
| Part Selection | 부품 선택 |
| number keys | 숫자 키 |
| Number keys can quickly change the color of objects | 숫자 키로 객체의 색상을 빠르게 변경할 수 있습니다 |
| Assembly Info | 조립 정보 |
| Volume: | 용량: |
| Size: | 크기: |
| More | 더보기 |
| Warning: | 경고: |
| Serious warning: | 심각한 경고: |
| Error: | 오류: |
| Jump to | 다음으로 이동 |
| Object name: %1%\n | 객체 이름: %1%\n |
| Size: %1% x %2% x %3% mm\n | 크기: %1% x %2% x %3% mm\n |
| Volume: %1% mm³\n | 부피: %1% mm³\n |
| Triangles: %1%\n | 삼각형: %1%\n |
| Tips: | 팁: |
| Use \"Fix Model\" to repair the mesh. | 메시를 고치려면 "모델 수리"를 쓰세요. |
|  (Repair) |  (수리) |
| Part name: %1%\n | 부품 이름: %1%\n |
| Number of currently selected objects: %1%\n | 현재 선택된 객체 수: %1%\n |
| Number of currently selected parts: %1%\n | 현재 선택된 부품 수: %1%\n |
| Following objects are laid over the boundary of plate or exceeds the height limit:\n | 다음 객체가 플레이트 경계를 벗어나거나 높이 제한을 초과합니다:\n |
| Please solve the problem by moving it totally on or off the plate, and confirming that the height is within the build volume.\n | 객체를 플레이트 위 또는 밖으로 완전히 이동하고 높이가 빌드 볼륨 내에 있는지 확인하세요.\n |
| The prime tower extends beyond the plate boundary. | 프라임 타워가 플레이트 경계를 초과합니다. |
| Partial flushing volume set to 0. Multi-color printing may cause color mixing in models. Please readjust flushing settings. | 부분 플러싱 볼륨이 0으로 설정되었습니다. 멀티컬러 인쇄 시 모델에 색상 혼합이 발생할 수 있습니다. 플러싱 설정을 재조정하세요. |
| Flushing Volume | 플러싱 볼륨 |
| Not support printing 2 or more TPU filaments. | 2개 이상의 TPU 필라멘트 인쇄는 지원되지 않습니다. |
| Click here to regroup | 재그룹핑하려면 여기를 클릭하세요 |
| PLA and PETG filaments detected in the mixture. Adjust parameters according to the Wiki to ensure print quality. | PLA와 PETG 필라멘트의 혼합이 감지되었습니다. 인쇄 품질을 보장하기 위해 위키에 따라 매개변수를 조정하세요. |
| Click Wiki for help. | 도움말은 위키를 클릭하세요. |
| The position or size of the model %s exceeds the %s's printable range. | 모델 %s의 위치 또는 크기가 %s의 인쇄 가능 범위를 초과합니다. |
|  Please check and adjust the part's position or size to fit the printable range:\n |  파트의 위치 또는 크기를 인쇄 가능 범위에 맞게 확인하고 조정하세요:\n |
| Only the object being edited is visible. | 편집 중인 객체만 표시됩니다. |
| Processing model '%1%' with more than 1M triangles could be slow. It is highly recommended to simplify the model. | 1백만 개가 넘는 삼각형이 있는 모델 '%1%'의 처리 속도가 느릴 수 있습니다. 모델을 단순화하는 것이 좋습니다. |
| Simplify model | 모델 단순화 |
| Print By Object: \nSuggest to use auto-arrange to avoid collisions when printing. | 객체별 출력:\n출력 시 충돌을 방지하기 위해 자동 정렬을 사용할 것을 제안합니다. |
| Arranging... | 정렬 중... |
| This plate is locked.\nCannot auto-arrange on this plate. | 이 플레이트는 잠겨 있습니다,\n이 플레이트에서 자동 정렬을 할 수 없습니다. |
| All the selected objects are on a locked plate.\nCannot auto-arrange these objects. | 선택한 모든 물체는 잠긴 플레이트에 있습니다,\n이러한 객체에 대해 자동 정렬을 수행할 수 없습니다. |
| No arrangeable objects are selected. | 정렬 가능한 객체를 선택하지 않았습니다. |
| Arrangement ignored the following objects which can't fit into a single bed:\n%s | 정렬이 단일 플레이트에 들어갈 수 없는 다음 객체를 무시했습니다:\n%s |
| This plate is locked.\nCannot auto-orient on this plate. | 이 플레이트는 잠겨 있습니다,\n이 플레이트에서 자동 방향 지정을 할 수 없습니다. |
| All the selected objects are on a locked plate.\nCannot auto-orient these objects. | 선택한 모든 물체는 잠긴 플레이트에 있습니다,\n이러한 객체에 대해 자동 방향 지정을 수행할 수 없습니다. |
| Error: Please close all toolbar menus first | 오류: 먼저 모든 도구 모음 메뉴를 닫으십시오. |
| Custom supports and color painting were removed before repairing. | 수리 전 사용자 정의 서포트와 컬러 페인트가 제거되었습니다. |
| A G-code path goes beyond the max print height. | Gcode 경로가 출력 최대 높이를 넘어갑니다. |
| A G-code path goes beyond the plate boundaries. | Gcode 경로가 플레이트 경계를 넘어갑니다. |
| Conflicts of G-code paths have been found at layer %d, Z = %.2lfmm. Please separate the conflicted objects farther (%s <-> %s). | 레이어 %d, Z = %.2lf mm에서 Gcode 경로 충돌이 발견되었습니다. 충돌하는 객체를 더 멀리 분리하세요 (%s <-> %s). |
| Your model needs support! Please enable support material. | 모델에 서포트가 필요합니다! 서포트를 활성화하세요. |
| Exported successfully | 내보내기 성공. |
| Slice all | 모두 슬라이스 |
| Slicing | 슬라이싱 |
| Failed | 실패 |
| All Plates | 전체 플레이트 |
| Stats | 통계 |
| Keyboard Shortcuts | 키보드 단축키 |
| Global | 전역 |
| Prepare | 준비 하기 |
| Toolbar | 도구 모음 |
| Objects list | 객체 목록 |
| Preview | 미리 보기 |
| New Project | 새 프로젝트 |
| Open Project | 프로젝트 열기 |
| Save Project | 프로젝트 저장 |
| Save Project as | 프로젝트 다른 이름으로 저장 |
| Import geometry data from STL/STEP/3MF/OBJ/AMF files | STL/STEP/3MF/OBJ/AMF 파일에서 형상 데이터 가져오기 |
| Export plate sliced file | 플레이트 슬라이스 파일 내보내기 |
| Slice plate | 플레이트 슬라이스 |
| Print plate | 플레이트 출력 |
| Paste from clipboard | 클립보드에서 붙여넣기 |
| Preferences | 기본 설정 |
| Show/Hide 3Dconnexion devices settings dialog | 3D 연결 장치 설정 표시/숨기기 대화상자 |
| Switch table page | 테이블 페이지 전환 |
| Del | Del |
| Delete selected | 선택된 항목 지우기 |
| Show keyboard shortcuts list | 키보드 단축키 목록 보기 |
| Rotate view | 시점 회전 |
| Pan view | 시점 이동 |
| Zoom view | 시점 확대/축소 |
| Auto orients selected objects or all objects. If there are selected objects, it just orients the selected ones. Otherwise, it will orient all objects in the current project. | 선택한 객체 또는 모든 객체의 방향을 자동으로 조정합니다. 선택한 객체가 있는 경우 선택한 객체만 조정되고, 그렇지 않은 경우 프로젝트의 모든 객체가 조정됩니다. |
| Auto orients all objects on the active plate. | 현재 플레이트에 있는 모든 객체의 방향을 자동으로 지정합니다. |
| Collapse/Expand the sidebar | 사이드바 접기/펼치기 |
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
| Undo | 실행 취소 |
| Redo | 다시 실행 |
| Gizmo move | 변형도구 이동 |
| Gizmo rotate | 변형도구 회전 |
| Gizmo scale | 변형도구 배율 |
| Gizmo place face on bed | 변형도구 바닥면 선택 |
| Gizmo cut | 변형도구 잘라내기 |
| Gizmo mesh boolean | 변형도구 합집합/차집합/교집합 |
| Gizmo SLA support points | 변형도구 서포트 칠하기 |
| Gizmo FDM paint-on seam | 변형도구 재봉선 칠하기 |
| Gizmo text emboss/engrave | 변형도구 - 텍스트 엠보싱/인그레이빙 |
| Gizmo measure | 변형도구 측정 |
| Gizmo assemble | 변형도구 병합 |
| Gizmo brim ears | 변형도구 브림 귀 |
| Zoom in | 확대 |
| Zoom out | 축소 |
| Tab | 탭 |
| Switch between Prepare/Preview | 준비 하기/미리 보기 전환 |
| Move: press to snap by 1mm | 이동: 눌러서 1mm씩 이동 |
| Support/Color Painting: adjust pen radius | 서포트/색상 칠하기: 펜 반경 조정 |
| Support/Color Painting: adjust section position | 서포트/색상 칠하기: 단면 위치 조정 |
| Set extruder number for the objects and parts | 객체 및 부품에 대한 압출기 번호 설정 |
| Delete objects, parts, modifiers | 객체, 부품, 수정자 삭제 |
| Clone selected | 선택된 객체 복제 |
| Select the object/part and press space to change the name | 객체/부품을 선택하고 스페이스바를 눌러 이름을 변경합니다 |
| Mouse click | 마우스 클릭 |
| Select the object/part and mouse click to change the name | 객체/부품을 선택하고 마우스를 클릭하여 이름을 변경합니다 |
| Vertical slider - Move active thumb Up | 수직 슬라이더 - 활성 레이어 위로 이동 |
| Vertical slider - Move active thumb Down | 수직 슬라이더 - 활성 레이어 아래로 이동 |
| Horizontal slider - Move active thumb Left | 수평 슬라이더 - 활성 라인 왼쪽으로 이동 |
| Horizontal slider - Move active thumb Right | 수평 슬라이더 - 활성 라인 오른쪽으로 이동 |
| On/Off one layer mode of the vertical slider | 수직 슬라이더의 한 레이어 모드 켜기/끄기 |
| On/Off G-code window | Gcode 창 켜기/끄기 |
| Move slider 5x faster | 슬라이더를 5배 빠르게 이동 |
| Home | 홈 |
| Horizontal slider - Move to start position | 수평 슬라이더 - 시작 위치로 이동 |
| End | 끝 |
| Horizontal slider - Move to last position | 수평 슬라이더 - 마지막 위치로 이동 |

No Korean in the catalogue (the desktop shows English): “Any arrow” · “Gizmo FDM paint-on fuzzy skin” · “Toggle printable for object/part”
