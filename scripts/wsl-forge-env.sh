# Source from ~/.bashrc. It only discovers the Windows host address and exports
# FORGE_API_URL; it does not create the Windows port proxy (that needs admin).
# shellcheck shell=bash

if [ -z "${SDTOOLBOX_WSL_HOST_IP:-}" ]; then
    SDTOOLBOX_WSL_HOST_IP="$(ip route 2>/dev/null | awk '/^default/ { print $3; exit }')"
    export SDTOOLBOX_WSL_HOST_IP
fi

if [ -n "${SDTOOLBOX_WSL_HOST_IP:-}" ] && [ -z "${FORGE_API_URL:-}" ]; then
    export FORGE_API_URL="http://${SDTOOLBOX_WSL_HOST_IP}:7860"
fi
