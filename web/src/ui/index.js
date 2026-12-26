/* The widgets of the program. import { button, comboBox, openMenu, im } from '../ui/index.js'.
   web/widgets.html shows all of them ("node test/widgets.mjs serve" opens the page). The look is in ui.css and im.css, the numbers in tokens.css.

   Every function takes one object and returns a DOM element ready to be placed. Values are properties of that element
   (node.value = 3 draws and does NOT call back); callbacks only tell what a person did. Common options: disabled, title (tooltip: text or
   () => text), className. label / name is what a screen reader says when nothing beside the control says it. Other attributes
   ('data-key': 'layer_height') go on the element of button, iconButton, comboBox, switchButton, colorField, staticBox; textInput and checkBox put them on the input.

   el.js      el(tag, { class, onclick, style: {}, data: {} }, …children)   newId(kind)   narrow() phone layout?   focusables(box)   focus(node)   single(fn) no second click
   icons.js   icon(name, size = 16, { state: 'hover'|'disabled'|'focused'|'active', mask, width, className }) → <img>, follows the theme
              setIcon(node, name, state)   iconUrl(name, state)   hasIcon(name)   loadIcons()   isDark()
              Write names in full in quotes ('menu_copy'): the build looks for them. mask: one colour, currentColor (canvas toolbar).
   button.js  button({ label, icon, iconSize = 20, type: 'window'|'choice'|'compact'|'parameter'|'expanded', style: 'regular'|'confirm'|'alert'|'disabled', onClick })   .setLabel(s) .setStyle(s) .disabled
              iconButton({ icon, size = 16, title, name, hover, pressed, onClick })   .setIcon(name)
              link({ label, href, bold = true, onClick })
              dialogButtons({ buttons: ['ok', 'cancel', { id, label, style }], left, extra, primary, onPick(id) })   .buttons[id] .primary
   input.js   textInput({ value, unit, icon, placeholder, width = 120, height = 31, align, type, inputmode, maxlength, parse(text) → value | undefined, onInput(text), onChange(value) })   .value .unit .disabled .input .select()
              spinInput({ value, min, max, step = 1, unit, width = 120, onChange(number) })   .value .disabled .input
              textArea({ value, width, height, code, onInput, onChange })
   list.js    comboBox({ items, value, width = 120, height = 31, editable, maxWidth: px | 'double', iconSize, text(item), placeholder, onChange(value, item), onOpen })   .value .items .disabled .open() .close()
              dropDown({ items, value, anchor | at, label, iconSize, maxWidth, onPick(item), onClose({ picked }) })   the list alone, e.g. at a cell
              item = { value, label, icon: name | element | () => element, name, title, disabled } | { split: true, label } | { label, items } | { label, run }
   toggles.js checkBox({ checked, half, label, big, name, onChange(checked) })   .checked .half .disabled .input
              radioGroup({ items: [{ value, label, title, disabled }], value, columns = 1, label, onChange(value) })   .value .disabled
              switchButton({ on, labels: ['Global', 'Objects'], name, warn: 0 | 1, maxWidth, onChange(on) })   .on .warn .disabled
              modeSwitch({ value: 'simple'|'advanced'|'expert', onChange(value) })   .value .next() .disabled
              multiSwitch({ items, value, label, onChange(value) })   .value .disabled
   boxes.js   staticBox({ radius = 8, badge, onClick }, …children)   labeledBox({ title }, …children)
              staticLine({ icon, label, bold, vertical })   group title: icon 18 px, bold label, line
              titleBar({ icon, title, left: [after the title], open, onToggle(open) }, …right)
              tabCtrl({ tabs: [{ id, label, changed }], value, label, onChange(id) })   .value .tabs      sideTabs({ tabs: [{ id, label, icon, dot }], value, width = 220, rowHeight = 46, arrow, label, onChange(id) })   .value
              progressBar({ value: 0-100 | null, width, height = 14, text })   .value
   color.js   colorField({ colors: ['#RRGGBB'], text, gradient, plain, width = 20, height = 20, onClick })   .colors .text      pickColor('#RRGGBB', { near }) → Promise<'#RRGGBB' | null>      luminance(hex)   colorFill(colors, gradient)
   tree.js    tree({ nodes, columns, multi, selected, canSelect, onSelect(ids), onOpen, onActivate, onRename(id, text), onMenu(ids, at, id), onKey(event, ids) })   .nodes .columns .selected .current .select(ids, { reveal }) .open(id, open) .edit(id)
              grid({ columns: [{ id, title, width, align, sortable, cell(row) }], rows: [{ id }], sort, onSort, onCell(row, column), onKey })   .rows .sort .cell
   popup.js   popup(element, { below | above | right: anchor, at: { x, y }, gap, align, keep, sheet, onClose })   → { element, place(), close({ focus }) }   closePopups()   popupOpen()
              tooltip(node, text | () => text | element, { look: 'canvas', delay = 500 })   showTooltip(node)   hideTooltip()   longPress(node, show(event, x, y))
   menu.js    openMenu(items, { x, y } | element, { ctx, label, align, gap, onSide }) → Promise<id | null>      contextMenu(node, (event) => items) right click, menu key, long press
              item = 'action.id' | '-' | { id, ctx, label } | { label, items } | { label, run, icon, keys, enabled, checked, radio }
   dialog.js  openDialog({ title, body, buttons, width, height, padding, modal, resizable, left, extra, primary, focus, className, canClose(result), onClose(result) })   → { close(result), closed: Promise<result>, buttons, body, box, setTitle }   dialogOpen()
   dialogs/ask.js    ask({ icon: 'info'|'question'|'warning'|'error'|'done', title, text, buttons: ['yes', 'no', 'cancel'], remember: 'key' }) → Promise<'yes' …>   forget(key)
   dialogs/about.js  about({ version, build })
   im.js      im.panel({ label, tight }, …rows)   im.slider({ label, value, min, max, step, digits, unit, onInput, onChange })   im.number({ value, min, max, digits, speed, width, name, onChange, onFocus, onBlur })
              im.track, im.check, im.combo, im.button({ label, primary }), im.iconButton, im.tools({ items: [{ value, icon, title }] }), im.tabs, im.sectionView({ value, onInput, onReset }), im.helpIcon([[keys, what]])
              im.row(…), im.table([[…], […]]), im.axis('X'), im.text(words), im.separator() */
export * from './el.js';
export * from './icons.js';
export * from './popup.js';
export * from './button.js';
export * from './input.js';
export * from './list.js';
export * from './toggles.js';
export * from './boxes.js';
export * from './color.js';
export * from './tree.js';
export * from './menu.js';
export * from './dialog.js';
export { ask, forget } from '../dialogs/ask.js';
export { about, license } from '../dialogs/about.js';
export * as im from './im.js';
