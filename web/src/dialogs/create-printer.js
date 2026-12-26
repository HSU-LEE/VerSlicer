// Create Printer/Nozzle (PLAN 10.3). The engine cannot make a preset from a template yet (E13); what helps until then is said here.
import { t, tr } from '../i18n.js';
import { openWindow } from '../settings/window.js';
import { ask } from './ask.js';

export async function open() {
  if (await ask({ title: tr('Create Printer/Nozzle'), text: t('sdCreate'), primary: 'edit', buttons: [{ id: 'edit', label: tr('Printer settings') }, 'cancel'] }) === 'edit') await openWindow('printer');
  return null;
}
