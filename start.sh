#!/bin/bash
DOMAIN="gui/$(id -u)"
PLIST="$HOME/Library/LaunchAgents/com.chrislouis.n8bot.plist"
SERVICE="$DOMAIN/com.chrislouis.n8bot"


if launchctl print "$SERVICE" >/dev/null 2>&1; then
    echo "n8_bot is already switched ON."
else
    launchctl bootstrap "$DOMAIN" "$PLIST" || exit 1
    launchctl kickstart "$SERVICE" || exit 1
    echo "n8_bot is now ON."
fi
