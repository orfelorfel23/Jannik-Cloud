# Outline — Wiki & Knowledge Base

## Subdomain
`outline.orfel.de`

## Port Mapping
`688:3000`

## Dependencies
- PostgreSQL (DB: `outline_db`)
- Redis

## Setup
1. Run `bash generate-env.sh`
2. Create an OAuth2 application in Gitea (`https://git.orfel.de/user/settings/applications`) with redirect URI `https://outline.orfel.de/auth/oidc.callback`
3. Replace `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` in `.env` with the real values from Gitea
4. Re-encrypt: `age -r "$(cat ../../keys/age-public-key.txt)" -o .env.age .env`
5. Commit `.env.age`

## Persistent Data
`/mnt/Jannik-Cloud-Volume-01/outline/`
