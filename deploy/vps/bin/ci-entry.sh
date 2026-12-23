#!/usr/bin/env bash
# Forced command untuk kunci SSH GitHub Actions (authorized_keys user siakad-deploy). Kunci CI hanya
# bisa memuat image siakad-* dan memanggil deploy.sh, bukan shell bebas.
set -euo pipefail
read -r -a args <<<"${SSH_ORIGINAL_COMMAND:-}"

case "${args[0]:-}" in
  load)
    # stdin: `docker save <image> | gzip`. Image selain siakad-backend/-migrations:<sha> dihapus lagi.
    out=$(docker load)
    echo "$out"
    bad=0
    while read -r ref; do
      [ -z "$ref" ] && continue
      if [[ ! "$ref" =~ ^siakad-(backend|migrations):[0-9a-f]{7,40}$ ]]; then
        docker image rm "$ref" >/dev/null 2>&1 || true
        echo "ditolak: $ref" >&2; bad=1
      fi
    done < <(sed -n 's/^Loaded image: //p' <<<"$out")
    exit "$bad"
    ;;
  migrate | backend | rollback | status)
    exec /opt/siakad/bin/deploy.sh "${args[@]:0:2}"
    ;;
  *)
    echo "Perintah tidak diizinkan: ${args[0]:-<kosong>}" >&2
    exit 1
    ;;
esac
