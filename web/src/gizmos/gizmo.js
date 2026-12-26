// What every tool of the gizmo bar is. A tool file exports default gizmo({ … }) with what differs from this.
// Role H (spec/PLAN.md 2.4). canvas/gizmobar.js opens and closes it, canvas/input.js hands over pointer, wheel and keys.
const DEFAULTS = {
  id: '', icon: '', key: '', order: 0,
  tooltip: '',                          // the desktop's English text
  built: true,                          // false: later stage, the button is there but greyed
  inBar: () => true,
  enabled: (selection) => selection.length > 0,
  reason: () => '',                     // second line of the tooltip while disabled
  enter(ctx) {}, leave() {},            // ctx: { view, selection }
  refresh(ctx) {},                      // selection or model changed while it is open; draw() follows
  panel(host) {},                       // fills the panel under the bar
  pointer(type, event, hit, handle) { return false; }, // 'down' | 'move' | 'up' | 'cancel', hit: view.pick(); true: it is the tool's, the view must not move
                                        // { wait: handle }: the engine is still busy; 'down' comes again with this handle when it is done
  wheel(event) { return false; },
  key(event) { return false; },
  draw(group) {},                       // handles, in the emptied view.layer('gizmo'); afterwards change them and call view.request()
};
export const gizmo = (own) => ({ ...DEFAULTS, ...own });
