// Brim ears (04 §5.18).
// Comes with stage 5 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'brim_ears', icon: 'toolbar_brimears', key: 'E', order: 14, tooltip: 'Brim Ears', built: false, reason: () => t('gzLater') });
