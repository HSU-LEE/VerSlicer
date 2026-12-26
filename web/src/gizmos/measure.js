// Measure (04 §5.16).
// Comes with stage 6 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'measure', icon: 'toolbar_measure', key: 'U', order: 12, tooltip: 'Measure', built: false, reason: () => t('gzLater') });
