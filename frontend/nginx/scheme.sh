#!/bin/sh
# Run by the nginx image's entrypoint before nginx starts: serves the site
# over http or https, as WEB_SCHEME (from docker-compose.yml) says.
set -eu

scheme=${WEB_SCHEME:-http}
case $scheme in
    http | https) ;;
    *)
        echo "WEB_SCHEME must be http or https, not \"$scheme\"" >&2
        exit 1
        ;;
esac
cp "/etc/nginx/shelly/$scheme.conf" /etc/nginx/conf.d/shelly.conf
