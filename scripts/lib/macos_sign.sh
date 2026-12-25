#!/usr/bin/env bash
# Signing and notarization shared by package_macos_dmg.sh and package_macos_pkg.sh.
# Source it after setting ENTITLEMENTS. Reads APPLE_SIGNING_IDENTITY, APPLE_ID,
# APPLE_TEAM_ID, APPLE_APP_PASSWORD and SKIP_NOTARIZE (see package_macos_dmg.sh).

resolve_signing_identity() {
    if [ -n "${APPLE_SIGNING_IDENTITY:-}" ]; then
        echo "${APPLE_SIGNING_IDENTITY}"
        return
    fi
    local found
    found="$(security find-identity -v -p codesigning 2>/dev/null \
        | grep 'Developer ID Application' \
        | head -1 \
        | sed -E 's/^[[:space:]]*[0-9]+[[:space:]]+([0-9A-F]+)[[:space:]]+"(.+)"$/\2/' || true)"
    if [ -n "${found}" ]; then
        echo "${found}"
        return
    fi
    echo "-"
}

sign_file() {
    local target="$1"
    local identity="$2"
    local args=(--force --options runtime)
    if [ -f "${ENTITLEMENTS}" ]; then
        args+=(--entitlements "${ENTITLEMENTS}")
    fi
    if [ "${identity}" != "-" ]; then
        args+=(--timestamp)
    fi
    args+=(--sign "${identity}" "${target}")
    codesign "${args[@]}" 2>/dev/null || codesign --force --sign "${identity}" "${target}"
}

sign_app_bundle() {
    local app="$1"
    local identity="$2"

    echo "Signing ${app} (identity: ${identity})..."

    local sign_args=(--force --options runtime)
    if [ -f "${ENTITLEMENTS}" ]; then
        sign_args+=(--entitlements "${ENTITLEMENTS}")
    fi
    if [ "${identity}" != "-" ]; then
        sign_args+=(--timestamp)
        # Developer ID: sign nested Mach-O binaries before the bundle.
        while IFS= read -r -d '' f; do
            sign_file "${f}" "${identity}"
        done < <(find "${app}/Contents" -type f -print0 | while IFS= read -r -d '' f; do
            if file -b "${f}" | grep -q 'Mach-O'; then
                printf '%s\0' "${f}"
            fi
        done)
        sign_args+=(--deep)
    else
        sign_args+=(--deep)
    fi
    sign_args+=(--sign "${identity}" "${app}")
    codesign "${sign_args[@]}"

    codesign --verify --deep --strict --verbose=2 "${app}"
    echo "  codesign verify: OK"
}

# notarize_file <dmg or pkg> <identity it was signed with, "-" for none>
notarize_file() {
    local file="$1"
    local identity="$2"
    if [ "${SKIP_NOTARIZE:-}" = "1" ]; then
        return 0
    fi
    if [ -z "${APPLE_ID:-}" ] || [ -z "${APPLE_TEAM_ID:-}" ] || [ -z "${APPLE_APP_PASSWORD:-}" ]; then
        echo "Notarization skipped (set APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD to enable)."
        return 0
    fi
    if [ "${identity}" = "-" ]; then
        echo "Notarization requires a Developer ID certificate (not ad-hoc)."
        return 0
    fi

    echo "Submitting to Apple notarization (may take several minutes)..."
    xcrun notarytool submit "${file}" \
        --apple-id "${APPLE_ID}" \
        --team-id "${APPLE_TEAM_ID}" \
        --password "${APPLE_APP_PASSWORD}" \
        --wait

    xcrun stapler staple "${file}"
    xcrun stapler validate "${file}"
    echo "  notarization + staple: OK"
}
