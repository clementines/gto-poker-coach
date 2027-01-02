# GTO Heads-Up Coach

A coaching table for heads-up No-Limit Texas Hold'em. Signed-in players sit 100 bb cash against AI opponents with different skill and rationality, watch GTO play a weaker seat, or play a friend with a short invite code. The coach grades decisions against an abstracted MCCFR strategy.

This is abstracted GTO, not a commercial solver. The live game uses full heads-up rules. The solver groups hands into buckets and uses a small bet menu (fold, check, call, 33% / 50% / 75% / 100% pot, and all-in) so training can finish on a laptop.

Source: [https://github.com/clementines/gto-poker-coach](https://github.com/clementines/gto-poker-coach)

## Requirements

- Node.js 20 or newer
- npm

Play also needs a Cognito Lite user pool. See [Auth](#auth).

## Clone and setup

```bash
git clone https://github.com/clementines/gto-poker-coach.git
cd gto-poker-coach
npm install
cp .env.example .env
```

Fill in the Cognito values in `.env` before you start the app. Vite reads the `VITE_*` names from that same file.

## Blueprint

`data/blueprint.json` is not in git. `.gitignore` excludes `data/*.json` because a trained strategy file is large and specific to the iteration count you ran. The repo only keeps `data/.gitkeep`.

Train a blueprint before starting the server:

```bash
npm run train -- 20000
```

If `data/blueprint.json` is missing, startup fails. The server loads that file from disk and does not train.

## Run

```bash
npm install
npm run train -- 20000
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The API listens on [http://127.0.0.1:8787](http://127.0.0.1:8787). `PORT` overrides the API port. The Vite dev server proxies `/api` and `/ws` to that port.

## Auth

Play requires Cognito Lite email/password sign-in. Copy `.env.example` to `.env` and fill in:

- `COGNITO_USER_POOL_ID` / `VITE_COGNITO_USER_POOL_ID`
- `COGNITO_CLIENT_ID` / `VITE_COGNITO_CLIENT_ID`
- `COGNITO_REGION` / `VITE_COGNITO_REGION`

Use a public app client with no secret. Enable `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`. Treat email as the username and auto-verify email. Stay on the Cognito Lite tier.

`/api/health` stays public. Every other `/api/*` route and `/ws` connection needs a valid Cognito access token.

Each signed-in user gets an independent AI table, keyed by Cognito user id. Opponent choice, coach advice, hidden-coach review, and session stats stay on that user's session. Those sessions live in server memory and reset when the process restarts.

## Play a friend

One signed-in player creates a table and shares the short invite code. The other signed-in player joins with that code. The server deals the cards and checks every action. Each player only sees their own hole cards until showdown. Coach advice is optional, private to the player who asked, and never includes the opponent's cards. If a player disconnects, the seat is held for 30 seconds; after that the server folds if it is their turn, otherwise it pauses the table.

## What you can do

- Sign in with Cognito Lite email and password
- Play against recreational, aggressive amateur, TAG, GTO, or exploitative opponents
- Watch GTO play a weaker opponent in demo mode
- Play a friend at an invite-code table
- See the solver mix, equity, pot odds, and a short reason for the current spot
- Hide the coach until the hand ends, then review
- Hear short table sounds for deals, both seats' actions, and the end of a hand
- Track bb/100, GTO match rate, and the most common leaks

## Training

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

```bash
npm install
npm run train -- 20000
npm start
```

`npm start` runs `scripts/start-production.sh`. That script refuses to start without `data/blueprint.json`, builds the engine, server, and web app, then starts one Node process. The process binds `0.0.0.0`, reads `PORT` from the environment (default `8787`), serves `apps/web/dist` and the API from the same origin, and loads the blueprint from disk.

## Lightsail

This repository does not create AWS resources. Host the app on one Lightsail Linux instance with 1 GB of RAM. The $5 / 0.5 GB plan is too small for the loaded blueprint.

1. Train the blueprint on a laptop with `npm run train`. Copy `data/blueprint.json` to the instance. Do not train on the Lightsail box.
2. Install Node.js 20 or newer. Copy the repository, or copy the built server, `apps/web/dist`, and the blueprint.
3. Copy `.env.example` to `.env` and fill in the Cognito Lite pool, client, and region. Set `PORT` if you are not using `8787`.
4. Run `npm ci` and `npm start`. Keep the process alive with a restart policy such as systemd.
5. Point the browser at the instance. The same Node process serves the React app, `/api`, and `/ws`.
6. Open only 80/443, or 80 plus the app port if no domain is ready yet. If you already own a domain, terminate TLS with Caddy in front of the Node process.

Cognito stays on the Lite tier. Do not add snapshots, a load balancer, a managed database, or a CDN for this small-group setup.

## Project layout

- `packages/engine` — cards, heads-up rules, hand evaluation, abstraction, MCCFR, opponent styles, and coach grading
- `packages/training` — CLI that trains Kuhn or the Hold'em blueprint
- `apps/server` — Express API, Cognito auth, per-user AI sessions, invite-code tables, and WebSocket play
- `apps/web` — React table, sign-in screen, coach panel, and friend-table UI
- `data/` — local blueprint output (`blueprint.json` is generated, not committed)
- `scripts/start-production.sh` — production start: require the blueprint, build, then run one Node process

## Limits

- Heads-up No-Limit Hold'em only
- Abstracted MCCFR with hand buckets and a small bet menu, not a commercial solver
- Cognito Lite accounts are required for play
- AI sessions and friend tables live in server memory
- The trained blueprint is local; clone and train before you run
