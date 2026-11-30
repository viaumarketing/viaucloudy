# Access from the internet

Out of the box ViauCloudy answers on your home network at `http://NAS-IP:8080`. To let customers, family or
your own phone in from anywhere, pick one of these:

| | A. Cloudflare Tunnel | B. Tailscale | C. Own domain + port forwarding |
|---|---|---|---|
| Who can connect | anyone (public website) | only devices you invite | anyone (public website) |
| Router changes | none | none | forward ports 80 and 443 |
| Works behind CGNAT / mobile internet | yes | yes | no |
| Needs a domain | yes (on Cloudflare) | no | yes (any provider) |
| HTTPS | Cloudflare | not needed (encrypted VPN) | Caddy, automatic (Let's Encrypt) |
| Video travels through | Cloudflare's network, [see the terms note](#cloudflare-terms-and-media-caveats) | directly or via Tailscale relays | directly |
| Best for | trying it out, small services | family and friends | a public subscription service |

After switching, always set **`PUBLIC_URL`** in `.env` to the new address and apply it
(`sudo docker compose up -d`, or re-create the project/app in your NAS app). ViauCloudy uses it in e-mails,
for the TV sign-in page (`PUBLIC_URL/activate`) and for Stripe's return pages.

**Safety first:**

- **Never forward port 8080** (`HTTP_PORT`) on your router. It is plain HTTP: passwords and sign-in codes would
  cross the internet unencrypted. Options A and C give you HTTPS; option B is encrypted by Tailscale.
- **Never forward your NAS's own admin ports** (for example Synology 5000/5001, QNAP 8080/443, TrueNAS and
  Unraid 80/443) and turn on two-step sign-in for the NAS administrators. Keep the NAS system and ViauCloudy
  updated.
- Use a long, unique password for the ViauCloudy owner account: it controls payments and all accounts.

[A. Cloudflare Tunnel](#option-a-cloudflare-tunnel) · [B. Tailscale](#option-b-tailscale) ·
[C. Own domain](#option-c-your-own-domain-with-automatic-https) ·
[Another reverse proxy](#another-reverse-proxy-in-front) ·
[PUBLIC_URL, TRUST_PROXY, TRUSTED_PROXIES](#public_url-trust_proxy-and-trusted_proxies)

## Option A: Cloudflare Tunnel

The `cloudflared` container connects from your NAS out to Cloudflare. Visitors open
`https://watch.example.com`, Cloudflare passes the traffic through the tunnel. No router ports are opened.

You need a free Cloudflare account and a domain whose DNS is managed by Cloudflare
(**Add a domain** in the Cloudflare dashboard, then change the nameservers at your domain registrar as shown).

**In the Cloudflare dashboard** (as of 2025/2026; Cloudflare renames these pages from time to time):

1. Open **Zero Trust** (one.dash.cloudflare.com). The first time, choose a team name and the **Free** plan.
2. **Networks → Tunnels** (newer dashboards: **Networks → Connectors → Cloudflare Tunnels**) →
   **Create a tunnel** → **Cloudflared** → name it `viaucloudy` → **Save tunnel**.
3. On **Install and run a connector**, pick **Docker**. The command shown ends with `--token eyJ...`: copy only
   that long token (everything after `--token `). You do not run the command: ViauCloudy's `cloudflared`
   container does that. Click **Next**.
4. **Public Hostname** (newer dashboards: **Published application routes**) → add:
   - **Subdomain:** `watch`, **Domain:** `example.com` (leave **Path** empty)
   - **Service Type:** `HTTP`, **URL:** `caddy:8090`

   Use **8090, not 8080**. Port 8090 is an entrance that exists only inside ViauCloudy's Docker network. It
   trusts the visitor address Cloudflare passes on, so the sign-in attempt limit applies to each visitor
   separately. Through 8080, all visitors would share one address and lock each other out.
5. **Save** / **Complete setup**. Leave the optional settings (TLS, HTTP settings, connection settings) at their
   defaults. Nothing needs disabling: ViauCloudy's proxy already streams video without buffering, and
   *No TLS Verify* is not needed because the tunnel talks plain HTTP inside your NAS.

**In `.env`** in the ViauCloudy folder:

```text
TUNNEL_TOKEN=eyJhIjoi...the whole token...
COMPOSE_PROFILES=tunnel
PUBLIC_URL=https://watch.example.com
```

Then `sudo docker compose up -d`. A `cloudflared` container starts, and the tunnel shows **Healthy** in the
dashboard within a minute. Open `https://watch.example.com`.

**Running ViauCloudy from a NAS app with an `include:` file** (QNAP, Unraid, TrueNAS, openmediavault)? NAS
apps do not read `COMPOSE_PROFILES` from ViauCloudy's `.env`. Use the add-on file `docker-compose.tunnel.yml`
from the ViauCloudy folder instead: add it to the app's `include:` list and to `COMPOSE_FILE` in `.env` (for
example `COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml`), and keep `TUNNEL_TOKEN` in `.env`
(`COMPOSE_PROFILES` is then not needed). This needs Docker Compose 2.24.4 or newer (`docker compose version`).
On Synology, where Container Manager uses the ViauCloudy folder directly, `COMPOSE_PROFILES=tunnel` in `.env`
works as described above.

### Cloudflare terms and media caveats

- **Video through Cloudflare.** Cloudflare's Service-Specific Terms for its free and self-serve plans do not
  allow serving video or a disproportionate amount of large files through its network, unless you use a
  Cloudflare product made for that (such as Cloudflare Stream). Traffic through a tunnel to a public hostname goes
  through that network. Read the current terms at cloudflare.com and decide for yourself. For a public service
  with paying customers, [option C](#option-c-your-own-domain-with-automatic-https) avoids the question.
- **Nothing is cached.** ViauCloudy marks streams as private, so Cloudflare does not cache them: every viewer's
  video comes from your NAS, and your **upload** speed limits how many people can watch at once.
- **100-second limit.** Cloudflare gives up if your NAS takes more than 100 seconds to start answering (error
  524). This can happen when a slow NAS converts a 4K video in software. Use
  [hardware transcoding](hardware-transcoding.md) or lower-quality versions.
- **Do not put Cloudflare Access** (a Zero Trust login page) in front of this hostname: the TV and phone apps
  cannot get through it. ViauCloudy has its own accounts.
- **Bot protection** (Security → Bots → *Bot Fight Mode*) can block the TV and phone apps. If the website works
  in a browser but an app cannot connect, turn it off for the domain.

## Option B: Tailscale

[Tailscale](https://tailscale.com) builds a private network between your devices. Only people you invite can
reach ViauCloudy. Nothing is exposed to the internet, and you need no domain.

1. Install Tailscale on the NAS:
   - **Synology:** Package Center → **Tailscale**.
   - **QNAP:** App Center → **Tailscale**.
   - **Unraid:** Apps → **Tailscale** plugin (Unraid 7 also has Tailscale built into Docker settings).
   - **TrueNAS SCALE:** Apps → Discover Apps → **Tailscale**.
   - **openmediavault / Linux:** `curl -fsSL https://tailscale.com/install.sh | sh`, then `sudo tailscale up`.
2. Sign in on the NAS with your Tailscale account. In the Tailscale admin console the NAS gets a name and a
   `100.x.y.z` address (with **MagicDNS** a name such as `nas.tailnet-name.ts.net`).
3. Install the Tailscale app on each phone, tablet or computer that should watch, and sign in (family and friends:
   invite them to your tailnet, or share the NAS with them from the admin console).
4. Open `http://<NAS Tailscale name or 100.x.y.z address>:8080`.
5. If most viewers use Tailscale, set `PUBLIC_URL` to that address, e.g. `PUBLIC_URL=http://nas.tailnet-name.ts.net:8080`.

Samsung and LG TVs cannot run Tailscale (Android TV / Google TV and Apple TV have a Tailscale app). They can
watch at home through the LAN address. Tailscale connections reach ViauCloudy directly, so each device's own
address is seen: nothing to configure for the sign-in limit. Online payments need option A or C: Stripe cannot
reach a Tailscale address.

## Option C: Your own domain with automatic HTTPS

Caddy, ViauCloudy's front door, gets a free Let's Encrypt certificate and renews it by itself.

**Before you start:** your internet connection needs a public IPv4 address. Compare the WAN address shown in
your router with what a "what is my IP" website shows. If they differ, or the router's address starts with
`100.64`–`100.127`, you are behind CGNAT: use option A or B instead, or ask your provider for a public address.

1. **DNS:** at your domain provider, create an **A record** `watch.example.com` → your public IP address.
   If the address changes now and then, use dynamic DNS (most routers and NAS have a DDNS client) and create a
   **CNAME** to the DDNS name instead. (With Cloudflare DNS: set the record to **DNS only**, grey cloud.)
2. **Ports on the NAS.** The add-on publishes ports 80 and 443. If the NAS already uses them (Synology, QNAP,
   TrueNAS and Unraid web interfaces often do), choose free ones in `.env`, for example
   `HTTP_REDIRECT_PORT=8081` and `HTTPS_PORT=8443`.
3. **Router:** forward **TCP 80** to the NAS's `HTTP_REDIRECT_PORT` (default 80), and **TCP and UDP 443** to its
   `HTTPS_PORT` (default 443). Let's Encrypt connects to ports 80/443 from the internet, so the outside ports must
   be 80 and 443 even if the inside ones differ. Give the NAS a fixed address (DHCP reservation) in the router.
4. **`.env`:**

   ```text
   SITE_ADDRESS=watch.example.com, :8080
   PUBLIC_URL=https://watch.example.com
   COMPOSE_FILE=docker-compose.yml:docker-compose.https.yml
   ```

   `watch.example.com, :8080` means: HTTPS for the domain, and plain `http://NAS-IP:8080` keeps working at home.
   Add other add-ons to the same `COMPOSE_FILE` line, separated by `:`. NAS apps with an `include:` file: add
   `docker-compose.https.yml` there as well.
5. `sudo docker compose up -d`. Within a minute `sudo docker compose logs caddy` reports `certificate obtained
   successfully`, and `https://watch.example.com` opens with a padlock.

Inside your home, opening `https://watch.example.com` may fail if your router does not support "NAT
loopback". Then use the LAN address at home, or add the domain to your local DNS (Pi-hole, router).

On Synology you can also use DSM's own reverse proxy and certificate instead:
[synology.md → Access from the internet](synology.md#8-access-from-the-internet).

## Another reverse proxy in front

If Nginx Proxy Manager, Traefik, the Synology/QNAP reverse proxy or your router's proxy should stay the front
door, ViauCloudy must be able to tell that proxy's connections apart, so it sees each visitor's own address (the
sign-in attempt limit counts per address). No special buffering or WebSocket settings are needed; allow long read
timeouts in the proxy (300 seconds or more). Set `PUBLIC_URL` to the proxy's public address. Then, depending on
where the proxy runs:

- **On the NAS itself** (Synology **Login Portal → Reverse Proxy**, QNAP's reverse proxy, a proxy container with
  host networking): switch on the add-on `docker-compose.nas-proxy.yml` (in `.env`:
  `COMPOSE_FILE=docker-compose.yml:docker-compose.nas-proxy.yml`, plus your other add-ons; NAS apps: its line in
  the project file; Synology: [synology.md](synology.md#8-access-from-the-internet)) and run
  `sudo docker compose up -d`. Point the proxy at **`http://127.0.0.1:8091`**. Port 8091 listens only on the
  NAS's own `127.0.0.1` (`NAS_PROXY_PORT` in `.env` changes the number), so nobody on the network can reach it.
  `TRUSTED_PROXIES` stays empty.
- **In a Docker container on the NAS** (Nginx Proxy Manager, Traefik on a bridge network): connect the proxy's
  container to ViauCloudy's network, for example
  `sudo docker network connect viaucloudy_frontend <proxy-container>` (or add the network `viaucloudy_frontend` as
  `external: true` to the proxy's compose file; `sudo docker network ls` shows its name if your NAS app named the
  project differently), and point it at **`http://caddy:8091`**. No add-on needed, `TRUSTED_PROXIES` stays empty.
- **On another machine** (router, second server): point it at `http://NAS-IP:8080` and put that machine's IP
  address in `.env`: `TRUSTED_PROXIES=192.168.1.5` (several separated by spaces).

Never list your whole home network in `TRUSTED_PROXIES`, and never `172.16.0.0/12` or another Docker address
range: Docker hands some visitors of port 8080 (those on IPv6, or on the NAS itself) to Caddy from its own network,
so they could pretend to be someone else and get around the sign-in attempt limit. Older instructions suggested
`TRUSTED_PROXIES=172.16.0.0/12` for a proxy on the NAS: remove that line and use port 8091 as described above
(`update.sh` and the installer warn while it is set). If your home network itself uses `172.16.x`–`172.31.x`
addresses, port 8091 cannot tell visitors from that network apart from Docker's own; such networks are rare.

## PUBLIC_URL, TRUST_PROXY and TRUSTED_PROXIES

- **`PUBLIC_URL`**: the one address people use, without a trailing slash, for example
  `https://watch.example.com`. Wrong values show up as TV sign-in codes pointing to the wrong address, links in
  e-mails that do not open, or Stripe returning to the wrong page after payment.
- **`TRUST_PROXY`**: already set in `docker-compose.yml`, so the media server uses the visitor address that
  Caddy passes on. This is safe because only Caddy can reach the media server and Caddy always replaces that
  address with the one it checked itself. You do not need to change it.
- **`TRUSTED_PROXIES`**: which proxies *on another machine* may report the visitor's address on port 8080 / the
  HTTPS port. Leave it empty unless you use [such a proxy](#another-reverse-proxy-in-front). Cloudflare Tunnel
  (through `caddy:8090`), a reverse proxy on the NAS (through port 8091) and Tailscale need nothing here.

**Sign-in says "too many attempts" for everyone?** All visitors arrive from one address: the tunnel points to
`caddy:8080` instead of `caddy:8090`, a proxy on the NAS uses port 8080 instead of 8091, or a proxy on another
machine is missing from `TRUSTED_PROXIES`. With none of these, run
`sudo docker compose logs server | grep remoteAddress`: when every request shows a `172.x.0.1` address, Docker's
userland proxy hands Caddy the connections instead of the visitors' own addresses (typical for visitors on IPv6).
Set `"userland-proxy": false` in Docker's `daemon.json` (usually `/etc/docker/daemon.json`) and restart Docker,
or let visitors connect over IPv4. Do not add `172.16.0.0/12` to `TRUSTED_PROXIES` for this: these connections
carry no visitor address to trust.
