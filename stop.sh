#!/bin/bash
DOMAIN="gui/$(id -u)"
SERVICE="$DOMAIN/com.chrislouis.n8bot"


if launchctl print "$SERVICE" >/dev/null 2>&1; then
    launchctl bootout "$SERVICE" || exit 1
    echo "n8_bot is now OFF."
else
    echo "n8_bot is already OFF."
fi
