// AboutDialog.cpp: "About VerSlicer" and "License Info".
import { el } from '../ui/el.js';
import { button, link } from '../ui/button.js';
import { openDialog } from '../ui/dialog.js';
import { isDark } from '../ui/icons.js';
import { tr } from '../i18n.js';

const TEXTS = [
  'Speak your intent. Print the result.',
  '3D printing turns ideas into physical objects. Yet achieving the desired result often requires understanding countless settings and technical terms. VerSlicer began with a simple question: "What if you could describe what you want in everyday language and have it reflected directly in your print setup?"',
  'VerSlicer adds an AI assistant to OrcaSlicer\'s powerful slicing engine. Describe your printing goals through chat or voice, and the assistant interprets your request and applies the relevant settings, connecting your intent with the details of print preparation.',
  'Open-source slicing has grown through the collaboration of countless developers and users. Slic3r laid the foundation; PrusaSlicer, Bambu Studio, and SuperSlicer expanded its capabilities; and OrcaSlicer built on this work with precise print controls and advanced calibration tools.',
  'VerSlicer carries that spirit of collaboration forward. We honor the work and contributions of the projects that came before us as we build an experience that helps more people move beyond complex settings and bring their ideas to life.',
];
const LIBRARIES = `Admesh|https://admesh.readthedocs.io/
Anti-Grain Geometry|http://antigrain.com
ArcWelderLib|https://plugins.octoprint.org/plugins/arc_welder
Boost|http://www.boost.org
Cereal|http://uscilab.github.io/cereal
CGAL|https://www.cgal.org
Clipper|http://www.angusj.co
libcurl|https://curl.se/libcurl
Draco|https://google.github.io/draco/
Eigen3|http://eigen.tuxfamily.org
Expat|http://www.libexpat.org
fast_float|https://github.com/fastfloat/fast_float
GLAD (Multi-Language GL Loader-Generator)|https://github.com/Dav1dde/glad
GLFW|https://www.glfw.org
GNU gettext|https://www.gnu.org/software/gettext
ImGUI|https://github.com/ocornut/imgui
ImGuizmo|https://github.com/CedricGuillemet/ImGuizmo
Libigl|https://libigl.github.io
libnest2d|https://github.com/tamasmeszaros/libnest2d
lib_fts|https://www.forrestthewoods.com
Mesa 3D|https://mesa3d.org
Miniz|https://github.com/richgel999/miniz
Nanosvg|https://github.com/memononen/nanosvg
nlohmann/json|https://json.nlohmann.me
Qhull|http://qhull.org
Open Cascade|https://www.opencascade.com
OpenGL|https://www.opengl.org
PoEdit|https://poedit.net
PrusaSlicer|https://www.prusa3d.com
Real-Time DXT1/DXT5 C compression library|https://github.com/Cyan4973/RygsDXTc
SemVer|https://semver.org
Shinyprofiler|https://code.google.com/p/shinyprofiler
SuperSlicer|https://github.com/supermerill/SuperSlicer
TBB|https://www.intel.cn/content/www/cn/zh/developer/tools/oneapi/onetbb.html
wxWidgets|https://www.wxwidgets.org
zlib|http://zlib.net
three.js|https://threejs.org
occt-import-js|https://github.com/kovacsv/occt-import-js`.split('\n').map((l) => l.split('|')); // the last two only the web app uses

/** about({ version: '3.2.2', build: 'ab12cd34' }); both come from the engine's version command. */
export function about({ version = '', build = '' } = {}) {
  const picture = isDark() ? 'OrcaSlicer_about_dark.png' : 'OrcaSlicer_about.png';
  const head = el('div', { class: 'vs-about-head', style: { backgroundImage: `url("data/images/${picture}")` } }, el('div', {}, el('p', { class: 'vs-about-version' }, version), build ? el('p', { class: 'vs-about-build' }, `Build ${build}`) : null));
  return openDialog({
    title: tr('About %s').replace('%s', 'VerSlicer'), padding: false, className: 'vs-about', focus: head, // not the first link, which stands at the end
    body: [
      head,
      el('div', { class: 'vs-about-text' }, TEXTS.map((t) => el('p', {}, tr(t)))),
      el('div', { class: 'vs-about-foot' },
        el('div', {}, el('p', {}, 'Copyright © 2026 VerSlicer.\nBased on OrcaSlicer. Original copyright and license notices are preserved.'), link({ label: 'https://hsu-lee.github.io/VerSlicer_Web/', href: 'https://hsu-lee.github.io/VerSlicer_Web/', bold: false }), link({ label: 'https://github.com/hsu-lee/VerSlicer', href: 'https://github.com/hsu-lee/VerSlicer', bold: false })),
        button({ label: tr('License Info'), onClick: license })),
    ],
  });
}

export function license() {
  const away = (label, href) => el('a', { href, target: '_blank', rel: 'noopener' }, label);
  return openDialog({
    title: `VerSlicer - ${tr('License Info')}`, className: 'vs-license', resizable: true,
    body: el('div', { class: 'vs-license-text', tabindex: '0', role: 'document' },
      el('h3', {}, tr('License')), el('h3', {}, tr('Orca Slicer is licensed under '), away(`${tr('GNU Affero General Public License, version 3')}.`, 'https://www.gnu.org/licenses/agpl-3.0.html')), el('h3', {}, `${tr('Orca Slicer is based on PrusaSlicer and BambuStudio')}.`),
      el('h3', { class: 'vs-gap' }, tr('Libraries')), el('h3', {}, `${tr('This software uses open source components whose copyright and other proprietary rights belong to their respective owners')}:`),
      LIBRARIES.map(([name, href]) => el('p', {}, name, el('br'), away(href, href)))),
  });
}
