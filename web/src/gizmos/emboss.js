// Text (04 §5.14, 06 §18).
// Comes with stage 6 (spec/PLAN.md): until then its button is there, greyed, and says why.
import { t } from '../i18n.js';
import { gizmo } from './gizmo.js';

export default gizmo({ id: 'text', icon: 'toolbar_text', key: 'T', order: 11, tooltip: 'Emboss', built: false, reason: () => t('gzLater') });
