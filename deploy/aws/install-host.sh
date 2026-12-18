#!/bin/bash
# Install service definitions without starting payment processes before migration.
set -euo pipefail
test "$(id -u)" = 0
cd /opt/tap/app
id tap >/dev/null 2>&1 || useradd --system --home-dir /var/lib/tap --shell /sbin/nologin tap
install -d -m 0755 /var/lib/tap
install -d -m 0750 -o tap -g tap /var/lib/tap/runtime /var/lib/tap/nodes
install -d -m 0755 /var/lib/tap/acme /var/www/tap
chgrp tap /opt/tap /opt/tap/app
chmod 0750 /opt/tap /opt/tap/app
for name in .tap-runtime .fiber; do
    test ! -e "$name" || test -L "$name"
done
ln -sfn /var/lib/tap/runtime .tap-runtime
ln -sfn /var/lib/tap/nodes .fiber
install -m 0644 deploy/aws/*.service deploy/aws/*.timer /etc/systemd/system/
install -m 0644 deploy/aws/nginx-http.conf /etc/nginx/conf.d/tap-http.conf
systemctl daemon-reload
nginx -t
systemctl enable --now nginx
systemctl reload nginx
