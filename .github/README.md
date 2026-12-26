[![upstream](https://shields.kaki87.net/github/stars/grocy/grocy?label=upstream)](https://github.com/grocy/grocy)

[![github.com](https://shields.kaki87.net/badge/github.com-main-blue?style=flat&logo=github)](https://github.com/grocy-ng/grocy-ng)
[![GitHub stars](https://shields.kaki87.net/github/stars/grocy-ng/grocy-ng)](https://github.com/grocy-ng/grocy-ng)

[![git.kaki87.net](https://shields.kaki87.net/badge/git.kaki87.net-mirror-green?style=flat&logo=forgejo)](https://git.kaki87.net/grocy-ng/grocy-ng)
[![Forgejo stars](https://shields.kaki87.net/gitea/stars/grocy-ng/grocy-ng?gitea_url=https%3A%2F%2Fgit.kaki87.net&logo=forgejo)](https://git.kaki87.net/grocy-ng/grocy-ng)

# grocy-ng/grocy-ng

A community-centered fork of [Grocy](https://github.com/grocy/grocy) with friendly and open-minded collaboration at heart.

The upstream project README stays in [README.md](../README.md) at the repository root, and `master` follows upstream.

## What this fork changes

- **Built-in Docker support.** The repository has its own [Dockerfile](../Dockerfile) and [Compose file](../compose.yml), which build the image from the source you cloned.

## Setup

### Docker

You need Git and Docker with Compose.

```sh
git clone https://github.com/grocy-ng/grocy-ng.git
cd grocy-ng
cp .env.example .env
docker compose up -d --build
```

Open `http://localhost:8080` and log in with the user `admin` and the password `admin`, then change the password.

Your data is in the `config` folder. Back it up before an update.

To change the port, user, time zone or Grocy settings, edit `.env` and run `docker compose up -d` again. [.env.example](../.env.example) lists the common variables.

To update, run:

```sh
git pull
docker compose up -d --build
```