#!/bin/bash
DOMAIN="gui/$(id -u)"
SERVICE="$DOMAIN/com.chrislouis.n8n"


if launchctl print "$SERVICE" >/dev/null 2>&1; then
    launchctl bootout "$SERVICE" || exit 1
    echo "n8n is now OFF."
else
    echo "n8n is already OFF."
fi
