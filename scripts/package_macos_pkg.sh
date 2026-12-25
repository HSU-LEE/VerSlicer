#!/usr/bin/env bash
# Package VerSlicer.app into a .pkg installer. The Installer screens
# (scripts/pkg/*.html) hold the Terminal fix as selectable, copyable text, and
# apps installed by Installer do not get the download quarantine flag.
#
# Usage:
#   ./scripts/package_macos_pkg.sh [path/to/VerSlicer.app] [output.pkg]
# Environment (optional):
#   APPLE_SIGNING_IDENTITY   — "Developer ID Application: Your Name (TEAMID)" to sign the app
#   APPLE_INSTALLER_IDENTITY — "Developer ID Installer: Your Name (TEAMID)" to sign the .pkg
#   APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD — notarize the .pkg (needs both identities)
#   SKIP_NOTARIZE=1          — skip notarization even if credentials are set

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ARCH="${ARCH:-arm64}"
ENTITLEMENTS="${PROJECT_DIR}/scripts/disable_validation.entitlements"
# shellcheck source=scripts/lib/macos_sign.sh
source "${SCRIPT_DIR}/lib/macos_sign.sh"

APP_PATH="${1:-${PROJECT_DIR}/build/${ARCH}/dist/VerSlicer.app}"
VERSION="$(grep -E '^set\(VERSLICER_VERSION' "${PROJECT_DIR}/version.inc" 2>/dev/null \
    | sed -E 's/.*"([^"]+)".*/\1/' || echo "0.0.0")"
OUT_PKG="${2:-${PROJECT_DIR}/build/${ARCH}/dist/VerSlicer-macOS-${ARCH}-${VERSION}.pkg}"

if [ ! -d "${APP_PATH}" ]; then
    echo "error: app bundle not found: ${APP_PATH}" >&2
    exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

echo "Staging VerSlicer.app..."
mkdir -p "${WORK}/root"
ditto --noqtn --noextattr "${APP_PATH}" "${WORK}/root/VerSlicer.app"
xattr -cr "${WORK}/root/VerSlicer.app" 2>/dev/null || true
SIGN_ID="$(resolve_signing_identity)"
sign_app_bundle "${WORK}/root/VerSlicer.app" "${SIGN_ID}"

# Install exactly where we put it, even if another VerSlicer.app exists elsewhere.
pkgbuild --analyze --root "${WORK}/root" "${WORK}/components.plist" >/dev/null
/usr/libexec/PlistBuddy -c "Delete :0:BundleIsRelocatable" "${WORK}/components.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :0:BundleIsRelocatable bool false" "${WORK}/components.plist"

pkgbuild --root "${WORK}/root" \
    --component-plist "${WORK}/components.plist" \
    --identifier com.verslicer.app \
    --version "${VERSION}" \
    --install-location /Applications \
    "${WORK}/VerSlicer-component.pkg" >/dev/null

mkdir -p "${WORK}/resources"
cp "${PROJECT_DIR}/scripts/pkg/welcome.html" "${PROJECT_DIR}/scripts/pkg/conclusion.html" "${WORK}/resources/"

HOST_ARCHS="${ARCH}"
[ "${ARCH}" = "universal" ] && HOST_ARCHS="arm64,x86_64"
cat > "${WORK}/distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
    <title>VerSlicer ${VERSION}</title>
    <welcome file="welcome.html" mime-type="text/html"/>
    <conclusion file="conclusion.html" mime-type="text/html"/>
    <options customize="never" require-scripts="false" hostArchitectures="${HOST_ARCHS}"/>
    <domains enable_localSystem="true"/>
    <choices-outline><line choice="default"/></choices-outline>
    <choice id="default" title="VerSlicer"><pkg-ref id="com.verslicer.app"/></choice>
    <pkg-ref id="com.verslicer.app" version="${VERSION}" onConclusion="none">VerSlicer-component.pkg</pkg-ref>
</installer-gui-script>
XML

mkdir -p "$(dirname "${OUT_PKG}")"
rm -f "${OUT_PKG}"
PB_ARGS=(--distribution "${WORK}/distribution.xml" --resources "${WORK}/resources" --package-path "${WORK}")
[ -n "${APPLE_INSTALLER_IDENTITY:-}" ] && PB_ARGS+=(--sign "${APPLE_INSTALLER_IDENTITY}" --timestamp)
productbuild "${PB_ARGS[@]}" "${OUT_PKG}"

if [ -n "${APPLE_INSTALLER_IDENTITY:-}" ]; then
    notarize_file "${OUT_PKG}" "${SIGN_ID}"
else
    echo "Installer package is unsigned (set APPLE_INSTALLER_IDENTITY to sign and notarize it)."
fi

echo "Done: ${OUT_PKG}"
ls -lah "${OUT_PKG}"
