// SVG; opens from the menus only (04 §5.15, 06 §19).
// Comes with stage 6 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'svg', icon: '', key: '', order: 0, tooltip: 'SVG', built: false, reason: () => t('gzLater'), inBar: () => false });
