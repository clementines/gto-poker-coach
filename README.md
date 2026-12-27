# GTO Heads-Up Coach

A local coaching table for heads-up No-Limit Texas Hold'em. You play 100 bb cash against opponents with different skill and rationality, and the coach grades decisions against an abstracted MCCFR strategy.

This is abstracted GTO, not a commercial solver. The live game uses full heads-up rules. The solver groups hands into buckets and uses a small bet menu so training can finish on a laptop.

## Run

```powershell
npm install
npm run train -- 20000
npm run dev
```

Open http://127.0.0.1:5173. The API listens on port `8787` (`PORT` overrides that).

Train a blueprint before starting the server. If `data/blueprint.json` is missing, startup fails. The server loads that file from disk and does not train.

## Auth

Play requires Cognito Lite email/password sign-in. Copy `.env.example` to `.env` and fill in:

- `COGNITO_USER_POOL_ID` / `VITE_COGNITO_USER_POOL_ID`
- `COGNITO_CLIENT_ID` / `VITE_COGNITO_CLIENT_ID`
- `COGNITO_REGION` / `VITE_COGNITO_REGION`

Use a public app client with no secret. Enable `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`. Treat email as the username and auto-verify email. Stay on the Cognito Lite tier.

`/api/health` stays public. Every other `/api/*` route and `/ws` connection needs a valid Cognito access token.

Each signed-in user gets an independent AI table, keyed by Cognito user id. Opponent choice, coach advice, hidden-coach review, and session stats stay on that user's session.

## Play a friend

One signed-in player creates a table and shares the short invite code. The other signed-in player joins with that code. The server deals the cards and checks every action. Each player only sees their own hole cards until showdown. Coach advice is optional, private to the player who asked, and never includes the opponent's cards. If a player disconnects, the seat is held for 30 seconds; after that the server folds if it is their turn, otherwise it pauses the table.

## What you can do

- Play against recreational, aggressive amateur, TAG, GTO, or exploitative opponents
- Watch GTO play a weaker opponent in demo mode
- See the solver mix, equity, pot odds, and a short reason for the current spot
- Hide the coach until the hand ends, then review
- Track bb/100, GTO match rate, and the most common leaks

## Training

```powershell
npm run train:kuhn
npm run train
```

`train` writes `data/blueprint.json`. More iterations produce a stabler strategy and take longer. The shipped local blueprint in this workspace was trained for 40,000 iterations. The GTO opponent samples well-visited solver spots and falls back to a tight baseline on thin spots, because a short abstracted train is still noisy.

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

## Tests

```powershell
npm test
```
