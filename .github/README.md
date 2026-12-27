[![upstream](https://shields.kaki87.net/github/stars/grocy/grocy?label=upstream)](https://github.com/grocy/grocy)

[![github.com](https://shields.kaki87.net/badge/github.com-main-blue?style=flat&logo=github)](https://github.com/grocy-ng/grocy-ng)
[![GitHub stars](https://shields.kaki87.net/github/stars/grocy-ng/grocy-ng)](https://github.com/grocy-ng/grocy-ng)

[![git.kaki87.net](https://shields.kaki87.net/badge/git.kaki87.net-mirror-green?style=flat&logo=forgejo)](https://git.kaki87.net/grocy-ng/grocy-ng)
[![Forgejo stars](https://shields.kaki87.net/gitea/stars/grocy-ng/grocy-ng?gitea_url=https%3A%2F%2Fgit.kaki87.net&logo=forgejo)](https://git.kaki87.net/grocy-ng/grocy-ng)

# grocy-ng/grocy-ng

A community-centered fork of [Grocy](https://github.com/grocy/grocy) with friendly and open-minded collaboration at heart.

The upstream project README stays in [README.md](../README.md) at the repository root, and `master` follows upstream.

## What this fork changes

- **Maintainers without an attitude.** Cf. the [community feedback on Grocy's maintainer](https://github.com/grocy-ng/drama) for more information.
- **Built-in Docker support.** The repository has its own [Dockerfile](../Dockerfile) and [Compose file](../compose.yml), and a prebuilt image for `amd64` and `arm64` is on the GitHub container registry.
- **Easier non-Docker updates with `git pull`.** The [`prebuilt` branch](https://github.com/grocy-ng/grocy-ng/tree/prebuilt) has the PHP and JavaScript dependencies already installed.
- **Security, API and UI fixes.** Permission checks, input validation and other fixes that upstream does not have, including these reported issues:

| Upstream issue | Fix | Commits |
| --- | --- | --- |
| [grocy/grocy#2997](https://github.com/grocy/grocy/issues/2997) | Invalid API input answers 400 instead of 500, without stack traces or SQL errors | [`c172db3`](https://github.com/grocy-ng/grocy-ng/commit/c172db31), [`0eed6f0`](https://github.com/grocy-ng/grocy-ng/commit/0eed6f0a) |
| [grocy/grocy#3024](https://github.com/grocy/grocy/issues/3024) | Only the owner or an admin can delete an API key | [`c172db3`](https://github.com/grocy-ng/grocy-ng/commit/c172db31) |
| [grocy/grocy#3025](https://github.com/grocy/grocy/issues/3025) | Entity-encoded input can no longer store script | [`e0bae77`](https://github.com/grocy-ng/grocy-ng/commit/e0bae770) |
| grocy/grocy#3037 (deleted, [recovered](https://github.com/grocy-ng/drama/blob/main/grocy-grocy-issue-3037.md)) | Dialogs no longer flash light before turning dark | [`eb842ef`](https://github.com/grocy-ng/grocy-ng/commit/eb842ef) |

## Setup

### Prerequisites

You need [Git](https://git-scm.com/downloads).

### Docker

You need Docker with Compose.

```sh
git clone https://github.com/grocy-ng/grocy-ng.git
cd grocy-ng
cp .env.example .env
docker compose up -d
```

Open `http://localhost:8080` and log in with the user `admin` and the password `admin`, then change the password.

Your data is in the `config` folder. Back it up before an update.

To change the port, user, time zone or Grocy settings, edit `.env` and run `docker compose up -d` again. [.env.example](../.env.example) lists the common variables.

To update, run:

```sh
git pull
docker compose pull
docker compose up -d
```

### Caddy

You need [Caddy](https://caddyserver.com/docs/install). The commands below are for Debian and its derivatives, where PHP-FPM runs as `www-data`.

Ubuntu 26.04 has PHP 8.5. On Debian 13, Ubuntu 24.04 or another system without it, first add [Ondřej Surý's repository](https://deb.sury.org/):

```sh
sudo apt install curl ca-certificates
curl -sSL https://packages.sury.org/php/README.txt | sudo bash
```

Install PHP and its extensions:

```sh
sudo apt install php8.5-fpm php8.5-sqlite3 php8.5-gd php8.5-intl php8.5-mbstring
```

Then install Grocy:

```sh
sudo mkdir -p /var/www/grocy-ng
sudo chown "$USER" /var/www/grocy-ng
git clone --branch prebuilt --single-branch https://github.com/grocy-ng/grocy-ng.git /var/www/grocy-ng
cd /var/www/grocy-ng
cp config-dist.php data/config.php
sudo chgrp -R www-data data
sudo chmod -R g+w data
```

Add this site to your Caddyfile, with your own domain:

```caddyfile
grocy.example.com {
    root * /var/www/grocy-ng/public
    encode gzip
    php_fastcgi unix//run/php/php-fpm.sock
    file_server
}
```

Caddy needs access to the PHP-FPM socket. Add its user to the `www-data` group, then restart it:

```sh
sudo usermod -aG www-data caddy
sudo systemctl restart caddy
```

Open your domain and log in with the user `admin` and the password `admin`, then change the password.

Your data is in the `data` folder. Back it up before an update.

To update, run:

```sh
git pull
```

## Build from source

You need the [prerequisites](#prerequisites) above.

### Docker

You need Docker with Compose. [compose.dev.yml](../compose.dev.yml) builds the image from your checkout:

```sh
git clone https://github.com/grocy-ng/grocy-ng.git
cd grocy-ng
cp .env.example .env
docker compose -f compose.dev.yml up -d --build
```

It uses the same port, login, `.env` and `config` folder as the [Docker setup](#docker). After you change the code or run `git pull`, rebuild with the last command.

### Without Docker

Follow the [Caddy setup](#caddy), with two changes.

First, also install Composer, Yarn 1 and the extensions Composer needs:

```sh
sudo apt install composer npm unzip php8.5-curl php8.5-xml
sudo npm install -g yarn
```

Second, in place of the commands under "Then install Grocy", run:

```sh
sudo mkdir -p /var/www/grocy-ng
sudo chown "$USER" /var/www/grocy-ng
git clone https://github.com/grocy-ng/grocy-ng.git /var/www/grocy-ng
cd /var/www/grocy-ng
composer install --no-dev
yarn install --ignore-engines
cp config-dist.php data/config.php
sudo chgrp -R www-data data
sudo chmod -R g+w data
```

`--ignore-engines` is there because one JavaScript library asks for a newer Node.js than Debian and Ubuntu have. Its files run in the browser, not in Node.js.

To update, run:

```sh
git pull
composer install --no-dev
yarn install --ignore-engines
```
