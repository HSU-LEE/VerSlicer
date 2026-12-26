// Mesh Boolean (04 §5.8).
// Comes with stage 5 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'boolean', icon: 'toolbar_meshboolean', key: 'B', order: 6, tooltip: 'Mesh Boolean', built: false, reason: () => t('gzLater') });
