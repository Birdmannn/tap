#!/bin/bash
set -euo pipefail
test "$(id -u)" = 0
for domain in app.thetaprotocol.xyz api.thetaprotocol.xyz; do
    addresses=$(getent ahostsv4 "$domain" | awk '{print $1}' | sort -u) || addresses=""
    if [ "$addresses" != "51.21.14.251" ]; then
        printf 'DNS not ready for %s; expected only 51.21.14.251\n' "$domain" >&2
        exit 1
    fi
done
install -d -m 0755 /var/lib/tap/acme/.well-known/acme-challenge
/opt/certbot/bin/certbot certonly --webroot -w /var/lib/tap/acme \
    --cert-name tap-testnet -d app.thetaprotocol.xyz -d api.thetaprotocol.xyz \
    --non-interactive --agree-tos --register-unsafely-without-email \
    --keep-until-expiring
install -m 0644 /opt/tap/app/deploy/aws/nginx-https.conf /etc/nginx/conf.d/tap-https.conf
nginx -t
systemctl reload nginx
systemctl enable --now tap-cert-renew.timer
printf 'HTTPS configured for app.thetaprotocol.xyz and api.thetaprotocol.xyz\n'
