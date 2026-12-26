# Review notes from the owner's side

The owner asked for more polish. Put page and program side by side for every row; nothing here is optional unless it says so. Pictures: `/opt/vw/ref/review/p-*.png` (program) and `w-*.png` (page while it was being built).

## Seen so far (Benchy, P1S, 1440x900, Korean)

1. **Fonts.** `Widgets/Label.cpp:22-27`: on a Korean system the program uses NanumGothic, everywhere else "HarmonyOS Sans SC". The reference here shows HarmonyOS even in Korean, because it does not see a Korean system: do not measure Korean text widths from it. The page is right to use NanumGothic for Korean. In English compare widths with the program and pick the closest free fallback; the tab strip must not jump.
2. **First view of the plate.** Program: plate about 410 px wide and centred at (921, 504). Page: about 535 px. Same start zoom and target as the program, also after "fit" and on Preview.
3. **Plate type of a new visitor.** The program starts with Cool Plate (`AppConfig.cpp:524`) and then remembers the choice per printer (`PresetBundle.cpp:2919`). The page takes the printer's default plate. Read what the program does on the first start and on changing printers, do the same, and check that filament and plate still go together (no warning on a plain first slice).
4. **Legend.** Program: 350 px wide, rows 21 px, x 992 to 1342, complete down to "Total time" at 900 px height. Page: 373 px, rows 22 px, last line cut off. It must never cut the totals; scroll only the rows if the window is low.
5. **Sliders.** Upper thumb y: program 193, page 196. Lower thumb: 777 and 774. Labels follow. Moves slider ends at x 1180 with "89", the page at 1175 with "85": count the moves of the top layer as the program does.
6. **Names.** The program keeps the ending of the file (`3DBenchy.drc`) in the information note and the object list.
7. **Settings pages.** Label x 29, field x 245 to 365, rows 32 px, group heads with icon at x 5; no underlined labels, reset arrow only when the value differs. The preset row: list x 35 to 314, save at 332, search at 368.
8. **Rounding.** Times differ by a second in places (2m58s and 2m57s, 38s and 39s). Find out why (rounding or a different sum) and use the program's way.
9. **Tool bar.** Without a selection the program greys the same buttons as the page must: compare both states.

## How to judge

- Overlay pictures (ImageMagick `composite -blend 50`, or `compare`) instead of looking only: positions within 1 px, colours equal. Text may differ by the font of rule 1.
- Every state, not only the resting one: hover, pressed, focus, disabled, open lists, long names, 1024x700, 1920x1080, 200 % zoom, dark, English.
- Then the feel: hover delays, what closes on Esc or outside clicks, scroll wheel in lists and number fields, keyboard, drag, double click, right click, cursor shapes, no flicker while the engine works, no layout jump while loading.
- After each fix run the picture again.
