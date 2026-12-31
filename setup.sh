#!/bin/bash
# Puts your own private Tack online (Cloudflare free plan). Safe to run again to update.
set -euo pipefail
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js 22 or newer first: https://nodejs.org"; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Tack needs Node.js 22 or newer."; exit 1; }
echo "1/3  Installing"
npm install --no-fund --no-audit --loglevel=error
echo "2/3  Signing in to Cloudflare (a browser window opens; a free account is enough)"
npx wrangler whoami 2>/dev/null | grep -q "logged in" || npx wrangler login
echo "3/3  Putting Tack online"
umask 077
[ -s .sync-key ] || node -p 'crypto.randomBytes(32).toString("hex")' > .sync-key
OUT=$(mktemp); WRANGLER_OUTPUT_FILE_PATH="$OUT" npx wrangler deploy
npx wrangler secret put SYNC_KEY < .sync-key
URL=$(node -e 'for(const l of require("fs").readFileSync(process.argv[1],"utf8").split("\n"))try{const d=JSON.parse(l);if(d.type==="deploy"&&d.targets)console.log(d.targets.find(t=>/^https:|workers\.dev/.test(t))||"")}catch{}' "$OUT" | head -1)
rm -f "$OUT"
[ -n "$URL" ] || { read -rp "Paste the https://... address printed above: " URL; }
case "$URL" in https://*) ;; *) URL="https://$URL";; esac
echo "${URL%/}" > .tack-url
echo; echo "Tack is at $URL"; echo "Opening it, already linked, in Chrome. Add other devices from its Settings."
sleep 3
LINK="${URL%/}/#k=$(cat .sync-key)"
open -a "Google Chrome" "$LINK" 2>/dev/null || open "$LINK" 2>/dev/null || echo "Open this once (it holds your key, so keep it private): $LINK"
