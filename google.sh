#!/bin/bash
# Adds your own Google project to Tack, for Google Calendar and for signing in to boards. Run setup.sh first.
set -euo pipefail
cd "$(dirname "$0")"
URL=$(cat .tack-url 2>/dev/null || true)
[ -n "$URL" ] || read -rp "Your Tack address (https://...): " URL
URL="${URL%/}"
echo "In your Google client, the authorized redirect URI must be exactly:"
echo; echo "  $URL/api/google/callback"; echo
read -rp "Client ID: " ID
[[ "$ID" == *.apps.googleusercontent.com ]] || { echo "That isn't a client ID. It ends in .apps.googleusercontent.com"; exit 1; }
read -rsp "Client secret (hidden as you paste): " SECRET; echo
[ -n "$SECRET" ] || { echo "The client secret is empty."; exit 1; }
printf %s "$ID" | npx wrangler secret put GOOGLE_ID
printf %s "$SECRET" | npx wrangler secret put GOOGLE_SECRET
echo; echo "Done. Reload Tack, then open Settings and choose Connect Google Calendar."
