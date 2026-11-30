#!/bin/bash
DOMAIN="gui/$(id -u)"
PLIST="$HOME/Library/LaunchAgents/com.chrislouis.n8n.plist"
SERVICE="$DOMAIN/com.chrislouis.n8n"


if launchctl print "$SERVICE" >/dev/null 2>&1; then
    echo "n8n is already ON."
else
    launchctl bootstrap "$DOMAIN" "$PLIST" || exit 1
    launchctl kickstart "$SERVICE" || exit 1
    echo "n8n is now ON."
fi
