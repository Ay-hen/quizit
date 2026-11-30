#!/usr/bin/env sh
# Creates .env from .env.example with freshly generated secrets. Never overwrites an existing .env.
set -eu
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env already exists, leaving it untouched."; exit 0; fi
command -v openssl >/dev/null 2>&1 || { echo "openssl is required to generate secrets (or copy .env.example to .env and fill it in by hand)."; exit 1; }
cp .env.example .env
jwt=$(openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48)
pg=$(openssl rand -hex 16)
sed -i.bak -e "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$jwt|" -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$pg|" .env && rm -f .env.bak
echo "Created .env with generated JWT_ACCESS_SECRET and POSTGRES_PASSWORD."
echo "Optional: set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env before running db:seed."
