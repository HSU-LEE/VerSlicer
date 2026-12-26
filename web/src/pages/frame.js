// A page of resources/web in a frame, with the messages the desktop exchanges with it (07 §16).
// Stub: role J, stage 4 (spec/PLAN.md).
/** name: 'homepage', 'guide/21', … onMessage gets what the page sends. */
export function framePage(host, name, { onMessage, lang } = {}) { return { send(message) {}, close() {} }; }
