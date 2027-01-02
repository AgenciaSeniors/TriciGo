# NETOPIA in-app payment proxy — VPS squid

The NETOPIA hosted card page (`secure.mobilpay.ro/ui/card`) returns **HTTP 403**
(Google Cloud Armor) to reputation-flagged client IPs (Cuban ETECSA, etc.). The
in-app payment WebView (`NetopiaCheckout`, gated by `platform_config.netopia_proxy_enabled`)
routes through a **CONNECT proxy on the VPS** (`187.77.214.236:13128`, clean IP),
so NETOPIA's edge sees the VPS IP. TLS passthrough (no SSL-bump) → the VPS never
sees the card → stays **PCI SAQ-A**. **NEVER enable `ssl_bump`.**

## Authentication (so it isn't an open proxy)

Android's `ProxyController` can't carry proxy credentials. The intended auth path
is: the squid is an **HTTP proxy** (`http_port`), so the `407` *should* surface to
the WebView's `onReceivedHttpAuthRequest` → answered by the `basicAuthCredential`
prop.

> ⚠️ **UNVERIFIED on Android — device-test this BEFORE activation.** Android may
> handle a CONNECT-proxy `407` internally (no public WebView hook), in which case
> an auth-required squid would **brick** the in-app checkout on Android (the very
> platform this feature targets). If the on-device test fails, the squid must run
> **no-auth** and be protected another way (e.g. a dst-allowlist that still permits
> the unpredictable 3DS bank ACS domains). iOS 17+ is fine either way
> (`ProxyConfiguration.applyCredential`).

`hmac_auth.sh` (this dir) is the squid Basic-auth helper. It accepts:

- **(a) static cred** `tricigo:<pass>` — validated against the existing
  `/etc/squid/passwd` via `basic_ncsa_auth`. **squid-side curl/dev smoke ONLY** —
  the APP no longer sends a static cred (it was removed from getNetopiaProxyConfig
  because `platform_config` is client-readable; do NOT set `netopia_proxy_user/_pass`).
- **(b) ephemeral token** minted by the `mint-netopia-proxy-credential` EF:
  - `username = <expiry-unix-epoch>` · `password = hex(HMAC-SHA256(username, SECRET))`
  - Stateless: the helper re-derives the HMAC + checks expiry. A leaked token
    dies at expiry (~10 min). Secret lives only in `/etc/squid/hmac_secret` and
    the EF secret `NETOPIA_PROXY_HMAC_SECRET` (same value). Verified: the EF's
    `crypto.subtle` HMAC == the helper's `openssl dgst -sha256 -hmac`.

## Activation runbook (manual — touches the prod VPS + EF; authorize each)

1. **Install the helper + generate the secret on the VPS:**
   ```sh
   scp ops/squid/hmac_auth.sh root@187.77.214.236:/etc/squid/hmac_auth.sh
   ssh root@187.77.214.236 'chmod 755 /etc/squid/hmac_auth.sh
     [ -s /etc/squid/hmac_secret ] || openssl rand -hex 32 > /etc/squid/hmac_secret
     # squid spawns auth helpers as the cache_effective_user (proxy on Debian/Ubuntu),
     # so the secret MUST be readable by that user — root:root + 600 makes the helper
     # read it empty and ALL ephemeral tokens silently 407. chown to proxy:
     chown proxy:proxy /etc/squid/hmac_secret && chmod 600 /etc/squid/hmac_secret'
   ```
   ⚠️ The static-cred `curl` smoke (below) returns 200 even if the HMAC secret is
   unreadable — so ALSO run the helper unit-test (below) to confirm the EPHEMERAL
   path before flipping the flag.
2. **Point squid at the helper** — set `/etc/squid/squid.conf`:
   ```
   http_port 13128
   auth_param basic program /etc/squid/hmac_auth.sh
   auth_param basic children 5
   auth_param basic realm tricigo
   auth_param basic credentialsttl 2 minutes
   acl authed proxy_auth REQUIRED
   acl SSL_ports port 443
   acl CONNECT method CONNECT
   http_access deny CONNECT !SSL_ports
   http_access allow CONNECT SSL_ports authed
   http_access deny all
   cache deny all
   ```
   Then `squid -k parse && squid -k reconfigure`. (Back up the old conf first.)
3. **Give the EF the same secret:** `supabase secrets set NETOPIA_PROXY_HMAC_SECRET=<the value of /etc/squid/hmac_secret>` (run from an empty dir). Optionally `NETOPIA_PROXY_HOST` / `NETOPIA_PROXY_PORT`.
4. **Deploy the EF:** `npx supabase functions deploy mint-netopia-proxy-credential --project-ref lqaufszburqvlslpcuac` (config.toml pins `verify_jwt = false`; it does its own `auth.getUser`).
5. **Flip the client flag:** `platform_config.netopia_proxy_enabled = 'true'`. (The app uses ONLY the ephemeral mint EF for proxy auth — the static `netopia_proxy_user`/`_pass` keys were removed from the app, so do NOT set them.)
6. **Rebuild the apps** (the `webview-proxy` native module must be in the APK — driver + store builds don't have it yet) and run the on-device validation (below).

## Validation (no app needed)

```sh
# squid auth required (no creds -> rejected; static cred -> tunnels)
curl -s -x http://187.77.214.236:13128 -o /dev/null -w '%{http_code}\n' https://secure.mobilpay.ro/ui/card        # 000 (denied)
curl -s -x "http://tricigo:<pass>@187.77.214.236:13128" -o /dev/null -w '%{http_code}\n' https://secure.mobilpay.ro/ui/card  # 200

# helper unit-test (on the VPS): fresh token OK, expired/forged ERR
ssh root@187.77.214.236 'S=$(cat /etc/squid/hmac_secret); E=$(( $(date +%s)+600 ));
  P=$(printf %s "$E" | openssl dgst -sha256 -hmac "$S" -r | cut -d" " -f1);
  printf "%s %s\n" "$E" "$P" | /etc/squid/hmac_auth.sh;          # OK
  printf "%s %s\n" 1000000000 "$P" | /etc/squid/hmac_auth.sh;    # ERR (expired)
  printf "%s %s\n" "$E" deadbeef | /etc/squid/hmac_auth.sh'      # ERR (bad sig)
```

On-device (Android): open `/dev/proxy-test`, fill `user`+`pass` (static cred for a
quick check, or leave blank for no-auth if testing the no-auth path), Proxy ON +
Load → the squid `access.log` shows the CONNECT with the authenticated user.

## Status

- **2026-06-27:** activated in prod — squid uses `hmac_auth.sh` (ephemeral HMAC
  tokens), `netopia_proxy_enabled=true`, 3-D Secure validated E2E through the
  tunnel. The static `basic_ncsa_auth` path is now curl/dev-smoke ONLY.
- **2026-07-02:** observability + hardening added (this dir). See the sections
  below. Files are versioned here; apply to the VPS with the runbooks.

---

## Observability + hardening (2026-07-02)

Files in this dir map to the VPS as follows:

| Repo file | VPS path | What |
|---|---|---|
| `squid.conf` | `/etc/squid/squid.conf` | canonical hardened config (auth + abuse limits) |
| `logrotate-squid` | `/etc/logrotate.d/squid` | 30-day log retention (was 2) |
| `healthcheck.sh` | `/etc/squid/healthcheck.sh` | watchdog v2: probes squid+np-proxy, classifies VPS-fault vs NETOPIA-fault, reports per-layer, restarts only on real service fault |
| `anomaly-alert.sh` | `/etc/squid/anomaly-alert.sh` | log-only digest of non-payment CONNECT destinations |
| `systemd/tricigo-proxy-healthcheck.{service,timer}` | `/etc/systemd/system/` | runs the watchdog every 5 min |
| `systemd/squid.service.d-override.conf` | `/etc/systemd/system/squid.service.d/override.conf` | `Restart=always` |
| `systemd/nginx.service.d-override.conf` | `/etc/systemd/system/nginx.service.d/override.conf` | `Restart=always` |
| `fail2ban/filter-squid-auth.conf` | `/etc/fail2ban/filter.d/tricigo-squid-auth.conf` | 407/403 abuse filter |
| `fail2ban/jail-squid-auth.conf` | `/etc/fail2ban/jail.d/tricigo-squid-auth.conf` | ban after 20×407 in 5 min |

### 1. Env file for the watchdog + anomaly scripts

```sh
mkdir -p /etc/tricigo
cat > /etc/tricigo/proxy-health.env <<'EOF'
PROXY_HEALTH_URL=https://lqaufszburqvlslpcuac.supabase.co/functions/v1/proxy-health
PROXY_HEALTH_SECRET=<same value as the EF secret PROXY_HEALTH_SECRET>
NP_PROXY_SECRET=<same value as the nginx /np-proxy/ x-proxy-secret guard>
EOF
chmod 600 /etc/tricigo/proxy-health.env
```

### 2. Apply the hardened squid.conf

```sh
cp /etc/squid/squid.conf /etc/squid/squid.conf.bak.$(date +%s)
scp ops/squid/squid.conf root@187.77.214.236:/etc/squid/squid.conf
ssh root@187.77.214.236 'squid -k parse && systemctl restart squid'   # restart, NOT reconfigure
```
> ⚠️ A `reconfigure` does NOT swap the auth helper. Use `systemctl restart squid`
> whenever `auth_param`/ACLs change. If `squid -k parse` fails, restore the `.bak`.

### 3. Log retention

```sh
cp /etc/logrotate.d/squid /etc/logrotate.d/squid.bak
scp ops/squid/logrotate-squid root@187.77.214.236:/etc/logrotate.d/squid
ssh root@187.77.214.236 'logrotate -d /etc/logrotate.d/squid'   # dry-run, no errors
```

### 4. Watchdog + auto-restart (systemd)

```sh
scp ops/squid/healthcheck.sh ops/squid/anomaly-alert.sh root@187.77.214.236:/etc/squid/
ssh root@187.77.214.236 'chmod 755 /etc/squid/healthcheck.sh /etc/squid/anomaly-alert.sh'
scp ops/squid/systemd/tricigo-proxy-healthcheck.service \
    ops/squid/systemd/tricigo-proxy-healthcheck.timer root@187.77.214.236:/etc/systemd/system/
ssh root@187.77.214.236 '
  mkdir -p /etc/systemd/system/squid.service.d /etc/systemd/system/nginx.service.d'
scp ops/squid/systemd/squid.service.d-override.conf root@187.77.214.236:/etc/systemd/system/squid.service.d/override.conf
scp ops/squid/systemd/nginx.service.d-override.conf root@187.77.214.236:/etc/systemd/system/nginx.service.d/override.conf
ssh root@187.77.214.236 '
  systemctl daemon-reload
  systemctl enable --now tricigo-proxy-healthcheck.timer
  systemctl restart squid
  systemctl status tricigo-proxy-healthcheck.timer --no-pager'
```

### 5. fail2ban

```sh
scp ops/squid/fail2ban/filter-squid-auth.conf root@187.77.214.236:/etc/fail2ban/filter.d/tricigo-squid-auth.conf
scp ops/squid/fail2ban/jail-squid-auth.conf   root@187.77.214.236:/etc/fail2ban/jail.d/tricigo-squid-auth.conf
ssh root@187.77.214.236 'fail2ban-client reload && fail2ban-client status tricigo-squid-auth'
```

### 6. The two firewalls (and how to close the port)

The VPS has **two** firewalls, and 13128 has to be open in both: `ufw`, and
`firewalld`, which came with the hosting panel in February 2026. `ufw` let the
port through and `firewalld` rejected it, so no phone could open the tunnel
until 2027-01-02, while the watchdog said `ok`: it goes through `127.0.0.1`,
which no firewall looks at.

```sh
# what each one lets in (read only)
ssh root@187.77.214.236 'ufw status verbose; firewall-cmd --get-active-zones; firewall-cmd --list-all'
# from any other machine, never from the VPS: 407 means it is open and asks for a credential
curl -s -o /dev/null -w '%{http_connect}\n' --max-time 10 -x http://187.77.214.236:13128 https://secure.mobilpay.ro/
```

Going back, i.e. closing the tunnel to everybody. Turn it off for the apps
first, or they keep trying a closed port:

```sh
# 1. platform_config.netopia_proxy_enabled = false (the outside check then says 'off' and sends no email)
# 2. take the port out of the zone that --list-all showed it in
ssh root@187.77.214.236 'firewall-cmd --permanent --remove-port=13128/tcp && firewall-cmd --reload'
# 3. the curl above must answer 000
```

If `--list-all` shows the port in a rich rule or a service instead of in
`ports:`, remove it there. Each of these needs Eduardo's OK.

### 7. proxy-health EF + secret + cron

```sh
# secret (shared with the VPS env file above)
supabase secrets set PROXY_HEALTH_SECRET=<random-hex> --project-ref lqaufszburqvlslpcuac
# deploy (from a temp dir with a minimal config.toml — the repo config.toml drifts).
# It is NOT one file: it goes with _shared/service-key.ts and _shared/netopia-tunnel-probe.ts
npx supabase functions deploy proxy-health --project-ref lqaufszburqvlslpcuac
# migration 00475 seeds the config keys + schedules the edge-side probe cron
```

The outside check reads the same secrets as `mint-netopia-proxy-credential`
(`NETOPIA_PROXY_HMAC_SECRET`, and `NETOPIA_PROXY_HOST` / `_PORT` if they are
set), so there is no new secret.

### 8. Rotate the static htpasswd cred (Track 3a)

The app never sends the static cred (it uses only the ephemeral HMAC). Rotate it
so the standing credential on a money-path proxy is fresh, and store the new pass
in `.secrets/netopia/`:

```sh
ssh root@187.77.214.236 'htpasswd -b /etc/squid/passwd tricigo <NEW_PASS> && systemctl reload squid'
# save <NEW_PASS> to .secrets/netopia/squid-proxy.txt (gitignored)
```

### Verify

```sh
# watchdog ran + reported
ssh root@187.77.214.236 'journalctl -u tricigo-proxy-healthcheck.service -n 20 --no-pager'
# force a squid failure → recorded as squid=down; NO email yet (debounce) and
# no restart on the 1st strike (RESTART_THRESHOLD=2)
ssh root@187.77.214.236 'systemctl stop squid; sleep 1; /etc/squid/healthcheck.sh; systemctl start squid; /etc/squid/healthcheck.sh'
# health recorded in the DB
#   SELECT key, value FROM platform_config WHERE key LIKE 'netopia_proxy_health%';
```

---

## Health states + debounced alerts (v2, 2026-07-21)

Why v2: the v1 alerting kept ONE shared state key written by two reporters
with different scopes, so a squid-only incident flapped the state every ~2 min
→ **10 emails for one incident** (2026-07-20 — which was a NETOPIA-side edge
stall; the VPS was healthy and the 4 auto-restarts were useless). Single-probe
blips (2026-07-21 NETOPIA 502s) also emailed immediately.

**Layers** (each `platform_config` key has exactly ONE writer — no flapping):

| Key | Writer | What it probes |
|---|---|---|
| `netopia_proxy_health_squid` | vps-watchdog | CONNECT tunnel :13128 → NETOPIA card page |
| `netopia_proxy_health_npproxy` | vps-watchdog | nginx `/np-proxy/` → NETOPIA `/pay/` |
| `netopia_proxy_health_edge` | edge-probe (pg_cron) | `/np-proxy/` fetched from the Supabase edge |
| `netopia_proxy_health_tunnel_public` | edge-probe (pg_cron) | CONNECT tunnel :13128 from the internet, at the address and with the credential the apps get (2027-01) |
| `netopia_proxy_health` | EF (rollup) | worst-of all of them (back-compat) |

Each layer also has `_since` (episode start) and `_alerted` (down email sent).
`netopia_proxy_watchdog_last_at` = last vps-watchdog report of any kind.

**States**: `ok` · `down` (the VPS service itself is broken → ssh/restart
useful) · `upstream` (NETOPIA failing both **through and around** the proxy —
decided with a direct-from-VPS control probe → do NOT touch the VPS) ·
`config` (broken configuration — a reload/restart can't fix it): `/np-proxy/`
403 = x-proxy-secret drift, **or** the watchdog's own probe could not run at
all (`NP_PROXY_SECRET` unset in `/etc/tricigo/proxy-health.env`, or
`/etc/squid/hmac_secret` missing/empty — squid's auth helper reads that same
file, so real checkouts are likely 407ing too). HTTP code `-` in the
journal/report means exactly that: the probe never ran.

**The tunnel from outside** (`tunnel_public`, TG-491): `proxy-health?probe=1`
opens a TCP connection to the address `mint-netopia-proxy-credential` gives the
apps, asks `CONNECT secure.mobilpay.ro:443` with a token it signs itself, reads
the first line and hangs up. No card page is loaded. The email shows the answer
under «Túnel desde internet» (`tunnel_http` in `netopia_proxy_health_detail`, which holds the last report of
either writer: look at the one whose `source` is `edge-probe`):

| Answer | State | What it means |
|---|---|---|
| `200` | `ok` | phones can get in |
| `407` | `config` | the secret in Supabase and `/etc/squid/hmac_secret` are not the same, or the clock of the VPS is ahead |
| `403` | `config` | a rule of `squid.conf` (or its connection limits) refuses it |
| `5xx` | `upstream` | squid is reachable and cannot reach NETOPIA |
| `000` | `down` | the port does not open: see «The two firewalls» |
| `timeout` / `closed` / `other` | `down` | it opened, and squid said nothing (or NETOPIA says nothing to it), hung up, or it is not squid |
| `-` | `config` | `NETOPIA_PROXY_HMAC_SECRET` is missing in Supabase; nothing was tried |

- It is `off`, without emails, while `netopia_proxy_enabled` is not `true`.
- It stays quiet when another layer already tells the same incident: Supabase
  does not reach the VPS at all (`edge`), or a live watchdog has `squid` as not ok.
- It does not see what happens inside a phone, nor NETOPIA hanging after the
  tunnel is open: that one is the `squid` layer.
- It leaves about 288 `CONNECT secure.mobilpay.ro:443` a day in squid's
  `access.log`, from addresses of Supabase. They are not payments: leave them out
  when counting the tunnels of the phones.

**Debounce**: a layer must be continuously non-ok for
`platform_config.netopia_proxy_alert_after_s` (default 600 s ≈ 3 probe cycles)
before the ONE alert email; the recovery email is sent only if that alert went
out. The `edge` layer alerts only if the vps-watchdog has ALSO been silent
>15 min (⇒ the whole VPS is likely down); edge-only failures with a live
watchdog are recorded but never emailed (Supabase↔VPS path noise).

**Auto-restart** (watchdog): only on `down` (2 consecutive strikes), never on
`upstream`/`config` — restarting a healthy squid kills live payment tunnels
and fixes nothing.
