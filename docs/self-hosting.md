# Self-hosting

You need a server with Docker, a domain name pointing at it, open ports 80 and 443, and an SMTP
account for confirmation mails.

1. Copy the settings and fill them in. The file explains each one.

   ```bash
   cp .env.example .env
   ```

2. Build and start. HTTPS certificates are obtained automatically.

   ```bash
   docker compose up -d --build
   ```

3. Check it. This should print `200`.

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://YOUR-DOMAIN/api/v1/auth/session
   ```

**Google sign-in** is optional. Create an OAuth client of type _Web application_ in the Google Cloud
console with the redirect URI `https://YOUR-DOMAIN/api/v1/auth/google/callback`, and put its ID and
secret in `.env`.

## Update

```bash
git pull && docker compose up -d --build
```

Migrations run before the new version starts. Running Jam sessions reconnect by themselves. Take a
backup first:

```bash
docker compose exec backup sh /scripts/backup.sh
```

## Backups

The `backup` service writes a dump every day to `BACKUP_DIRECTORY` and keeps 14 days. **Copy that
folder to another machine**, or losing the server loses the backups too. If one fails, its log says
`BACKUP FAILED`.

Test regularly that they can be restored. This restores into a temporary database, compares every
table and cleans up. It reports a difference if someone saves during the check; run it again then.

```bash
docker compose exec backup sh /scripts/test-restore.sh
```

To restore for real, stop the API, create an empty database, restore into it and swap the names:

```bash
docker compose stop api
```

```bash
docker compose exec backup sh -c 'createdb restored && PGDATABASE=restored sh /scripts/restore.sh /backups/FILE.dump'
```

```bash
docker compose exec backup psql -d postgres -c 'ALTER DATABASE sketch RENAME TO sketch_old' -c 'ALTER DATABASE restored RENAME TO sketch'
```

```bash
docker compose up -d
```

On a new server, start `db` first so that the API's role exists, then follow the same steps. Remove
`sketch_old` once you are satisfied.

## Monitoring

Set `GRAFANA_PASSWORD`, then:

```bash
docker compose --profile monitoring up -d
```

Grafana listens only on the server itself. Open a tunnel, then visit <http://localhost:3000> and sign
in as `admin`:

```bash
ssh -L 3000:localhost:3000 YOUR-SERVER
```

Prometheus evaluates the alerts in `infrastructure/monitoring/alerts.yml`, but sends no
notifications until you connect an Alertmanager.

## Limits

Run one API container. Jam sessions and rate limits live in its memory.
