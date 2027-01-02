# GTO Heads-Up Coach

A coaching table for heads-up No-Limit Texas Hold'em. Signed-in players sit 100 bb cash against AI opponents with different skill and rationality, watch GTO play a weaker seat, or play a friend with a short invite code. The coach grades decisions against an abstracted MCCFR strategy.

This is abstracted GTO, not a commercial solver. The live game uses full heads-up rules. The solver groups hands into buckets and uses a small bet menu (fold, check, call, 33% / 50% / 75% / 100% pot, and all-in) so training can finish on a laptop.

Source: [https://github.com/clementines/gto-poker-coach](https://github.com/clementines/gto-poker-coach)

Hosted app: [http://32.199.89.198](http://32.199.89.198) on one Lightsail instance in `us-east-1`. Open that `http://` address. Browsers may show an insecure-connection warning because the host has no HTTPS certificate yet. <!-- pragma: allowlist secret -->

## Requirements

- Node.js 20 or newer
- npm

Play also needs a Cognito Lite user pool. See [Auth](#auth). The hosted app already has its pool configured.

## Clone and setup

```bash
git clone https://github.com/clementines/gto-poker-coach.git
cd gto-poker-coach
npm install
cp .env.example .env
```

Fill in the Cognito values in `.env` before you start the app. Vite reads the `VITE_*` names from that same file. Those pool and client IDs are public app config. Do not put AWS access keys, a Cognito client secret, or passwords in `.env` or in this repository.

## Blueprint

`data/blueprint.json` is not in git. `.gitignore` excludes `data/*.json` because a trained strategy file is large and specific to the iteration count you ran. The repo only keeps `data/.gitkeep`.

Train a blueprint locally before starting the server:

```bash
npm run train -- 20000
```

If `data/blueprint.json` is missing, startup fails. The server loads that file from disk and does not train.

## Run locally

```bash
npm install
npm run train -- 20000
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The API listens on [http://127.0.0.1:8787](http://127.0.0.1:8787). `PORT` overrides the API port. The Vite dev server proxies `/api` and `/ws` to that port.

A local clone needs these steps even though the hosted app already serves a built web UI and a pre-trained blueprint.

## Auth

Play requires Cognito Lite email/password sign-in.

1. Sign up with an email address and password.
2. Cognito emails a confirmation code. Enter that code on the confirm screen. Use **Resend code** if you need a new one.
3. After the account is confirmed, sign in with the same email and password.

Unconfirmed accounts cannot play. If you try to sign in before confirming, the app returns you to the confirmation-code screen.

Copy `.env.example` to `.env` and fill in:

- `COGNITO_USER_POOL_ID` / `VITE_COGNITO_USER_POOL_ID`
- `COGNITO_CLIENT_ID` / `VITE_COGNITO_CLIENT_ID`
- `COGNITO_REGION` / `VITE_COGNITO_REGION`

Use a public app client with no secret. Enable `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`. Treat email as the username. Leave email confirmation on so signup sends a code. Stay on the Cognito Lite tier.

The hosted web build already includes the public Cognito region, user pool ID, and app client ID for that pool. Those IDs are public app config.

`/api/health` stays public. Every other `/api/*` route and `/ws` connection needs a valid Cognito access token.

## Per-user AI tables

Each signed-in user gets an independent AI table, keyed by Cognito user id. Opponent choice, coach advice, hidden-coach review, and session stats stay on that user's session. Those sessions live in server memory and reset when the process restarts.

## Play a friend

One signed-in player creates a table and shares the short invite code. The other signed-in player joins with that code. The server deals the cards and checks every action. Each player only sees their own hole cards until showdown. Coach advice is optional, private to the player who asked, and never includes the opponent's cards. If a player disconnects, the seat is held for 30 seconds; after that the server folds if it is their turn, otherwise it pauses the table.

## Table sounds

After you sign in, the table plays short sounds for a deal, fold, check, call, bet, raise, all-in, and hand over. Street cards and all-in runouts use the deal sound. Both seats' actions play. Sounds start after a click or other user gesture, because browsers block audio until then.

## What you can do

- Sign up with email and password, then confirm the account with the emailed code
- Sign in with Cognito Lite email and password
- Play against recreational, aggressive amateur, TAG, GTO, or exploitative opponents
- Watch GTO play a weaker opponent in demo mode
- Play a friend at an invite-code table
- See the solver mix, equity, pot odds, and a short reason for the current spot
- Hide the coach until the hand ends, then review
- Hear table sounds for deal, fold, check, call, bet, raise, all-in, and hand over
- Track bb/100, GTO match rate, and the most common leaks

## Training

Train the Hold'em blueprint on a laptop, not on the Lightsail instance:

```bash
npm run train:kuhn
npm run train
```

`train` writes `data/blueprint.json`. The default Hold'em train is 20,000 iterations when you omit a count. More iterations produce a stabler strategy and take longer. The GTO opponent samples well-visited solver spots and falls back to a tight baseline on thin spots, because a short abstracted train is still noisy.

`train:kuhn` runs a small Kuhn poker MCCFR check and prints the trained betting frequencies. It does not write the Hold'em blueprint.

## Tests

```bash
npm test
```

This runs the engine Vitest suite and the server Node tests.

## Production

The production server serves the built web app and loads a pre-trained blueprint from disk.

```bash
npm ci
npm start
```

Copy `data/blueprint.json` onto the machine first. `npm start` runs `scripts/start-production.sh`. That script refuses to start without `data/blueprint.json`, builds the engine, server, and web app, then starts one Node process. The process binds `0.0.0.0`, reads `PORT` from the environment (default `8787`), serves `apps/web/dist` and the API from the same origin, and loads the blueprint from disk.

## Hosted app

The current public host is one Lightsail Linux instance in `us-east-1`: <!-- pragma: allowlist secret -->

- URL: [http://32.199.89.198](http://32.199.89.198)
- Open the `http://` address
- Browsers may show an insecure-connection warning because there is no HTTPS certificate yet
- The same Node process serves the built web app, `/api`, and `/ws`
- The process loads a pre-trained blueprint and does not train on boot
- `/api/health` stays public for checks

This repository does not create AWS resources.

## Lightsail

Host the app on one Lightsail Linux instance with 1 GB of RAM. The $5 / 0.5 GB plan is too small for the loaded blueprint.

1. Train the blueprint on a laptop with `npm run train`. Copy `data/blueprint.json` to the instance. Do not train on the Lightsail box.
2. Install Node.js 20 or newer. Copy the repository, or copy the built server, `apps/web/dist`, and the blueprint.
3. Copy `.env.example` to `.env` and fill in the Cognito Lite pool, client, and region. Set `PORT` if you are not using `8787`.
4. Run `npm ci` and `npm start`. Keep the process alive with a restart policy such as systemd.
5. Point the browser at the instance with `http://`. The same Node process serves the React app, `/api`, and `/ws`.

The live host currently listens on port 80 over HTTP only. Cognito stays on the Lite tier. Do not add snapshots, a load balancer, a managed database, or a CDN for this small-group setup.

## Project layout

- `packages/engine` — cards, heads-up rules, hand evaluation, abstraction, MCCFR, opponent styles, and coach grading
- `packages/training` — CLI that trains Kuhn or the Hold'em blueprint
- `apps/server` — Express API, Cognito auth, per-user AI sessions, invite-code tables, and WebSocket play
- `apps/web` — React table, sign-in and email-confirmation screens, coach panel, friend-table UI, and table sounds
- `data/` — local blueprint output (`blueprint.json` is generated, not committed)
- `scripts/start-production.sh` — production start: require the blueprint, build, then run one Node process

## Limits

- Heads-up No-Limit Hold'em only
- Abstracted MCCFR with hand buckets and a small bet menu, not a commercial solver
- Cognito Lite accounts are required for play, including email confirmation
- AI sessions and friend tables live in server memory
- The trained blueprint is not in git; clone and train before you run locally
- The hosted site is HTTP only until an HTTPS certificate is added
