#!/bin/sh
# Checks that $1/login?provider=google sends people to sign in at $2, as only the deployed app does. Used by the deploy workflow.
# Plain /login answers with the app's own first page, which proves nothing about where signing in goes.
# Cloudflare Access's redirect to its sign-in page doesn't count, so staging needs CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET (an Access service token).
set -u
url="$1/login?provider=google" account="$2"
set -- -s --max-time 10 -o /dev/null -w '%{http_code} %{redirect_url}'
if [ -n "${CF_ACCESS_CLIENT_ID:-}" ]; then
  set -- "$@" -H "CF-Access-Client-Id: $CF_ACCESS_CLIENT_ID" -H "CF-Access-Client-Secret: ${CF_ACCESS_CLIENT_SECRET:-}"
fi
i=0
while [ "$i" -lt "${CHECK_TRIES:-6}" ]; do
  i=$((i + 1))
  out=$(curl "$@" "$url")
  code=${out%% *}
  case "${out#* }" in
    *.cloudflareaccess.com*)
      echo "::error::Cloudflare Access answered instead of the app. Add an Access service token as CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET."
      exit 1 ;;
    "$account/authorize?"*) exit 0 ;;
  esac
  sleep "${CHECK_DELAY:-10}"
done
echo "::error::$url doesn't send people to sign in after deploying (it answered $code). On a first deploy, attach the address in Cloudflare and run this again. Otherwise roll back with npx wrangler rollback --env ${TARGET:-<env>}"
exit 1
