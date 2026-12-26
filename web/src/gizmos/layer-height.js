// Variable layer height: panel and bar at the right edge; a button of the toolbar (04 §3.4).
// Comes with stage 5 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'layer_height', icon: 'toolbar_variable_layer_height', key: '', order: 0, tooltip: 'Variable layer height', built: false, reason: () => t('gzLater'), inBar: () => false });
