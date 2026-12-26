# GTO Heads-Up Coach

A local coaching table for heads-up No-Limit Texas Hold'em. You play 100 bb cash against opponents with different skill and rationality, and the coach grades decisions against an abstracted MCCFR strategy.

This is abstracted GTO, not a commercial solver. The live game uses full heads-up rules. The solver groups hands into buckets and uses a small bet menu so training can finish on a laptop.

## Run

```powershell
npm install
npm run train -- 20000
npm run dev
```

Open http://127.0.0.1:5173. The API listens on http://127.0.0.1:8787.

If `data/blueprint.json` is missing, the server trains a starter blueprint on first launch.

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

## Tests

```powershell
npm test
```
