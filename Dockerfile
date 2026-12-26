# syntax=docker/dockerfile:1
# Adapted from https://github.com/linuxserver/docker-grocy (GPL-3.0)

FROM ghcr.io/linuxserver/baseimage-alpine-nginx:3.24

RUN <<EOF
set -e
apk add --no-cache php85-gd php85-intl php85-ldap php85-pdo php85-pdo_sqlite php85-tokenizer
sed -i 's/^;\?clear_env *=.*/clear_env = no/' /etc/php85/php-fpm.d/www.conf
grep -qxF 'clear_env = no' /etc/php85/php-fpm.d/www.conf || echo 'clear_env = no' >> /etc/php85/php-fpm.d/www.conf
EOF

COPY --exclude=.git --exclude=.env --exclude=config --exclude=data --exclude=packages --exclude=public/packages --exclude=AGENTS.md . /app/www

RUN <<EOF
set -e
apk add --no-cache --virtual=build-dependencies git yarn
composer install -d /app/www --no-dev
cd /app/www
yarn --production
yarn cache clean
ln -s /config/data /app/www/data
apk del --purge build-dependencies
rm -rf /tmp/* "$HOME/.cache" "$HOME/.composer"
EOF

COPY <<EOF /etc/php85/conf.d/grocy.ini
variables_order = "EGPCS"
upload_max_filesize = 200M
post_max_size = 100M
cgi.fix_pathinfo = 0
memory_limit = 256M
EOF

COPY --chmod=755 <<"EOF" /etc/s6-overlay/s6-rc.d/init-grocy-config/run
#!/usr/bin/with-contenv bash
mkdir -p /config/data/viewcache /config/data/plugins
[[ -f /config/data/config.php ]] || cp /app/www/config-dist.php /config/data/config.php
lsiown -R abc:abc /config
EOF

RUN <<EOF
set -e
cd /etc/s6-overlay/s6-rc.d
echo oneshot > init-grocy-config/type
echo /etc/s6-overlay/s6-rc.d/init-grocy-config/run > init-grocy-config/up
mkdir init-grocy-config/dependencies.d
touch init-grocy-config/dependencies.d/init-nginx-end init-config-end/dependencies.d/init-grocy-config user/contents.d/init-grocy-config
EOF

EXPOSE 80 443
VOLUME /config
