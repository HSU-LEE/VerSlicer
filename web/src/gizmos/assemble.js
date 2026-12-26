// Assemble by faces or points (04 §5.17).
// Comes with stage 6 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'assemble', icon: 'toolbar_assembly', key: 'Y', order: 13, tooltip: 'Assemble', built: false, reason: () => t('gzLater') });
