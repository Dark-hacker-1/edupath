# EDUPATH

AI-powered learning platform: React + Vite front end, Cloudflare Worker API, Workers AI.

## Run locally
```bash
npm install
npx wrangler login               # Workers AI runs on your Cloudflare account, even locally
npm run build                    # first run only: wrangler needs dist/
npm run dev                      # http://localhost:3000
```

## Push to GitHub
```bash
git init
git add .
git commit -m "EDUPATH: Cloudflare-ready"
git branch -M main
git remote add origin https://github.com/<your-username>/edupath.git
git push -u origin main
```

## Deploy to Cloudflare (Workers, not Pages)
**Dashboard:** Workers & Pages → Create → Import a repository → select the repo.
- Project name: `edupath` (must match `name` in `wrangler.jsonc`)
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`

**Or from your computer:**
```bash
npx wrangler login
npm run deploy
```

## Verify
Open `https://<your-worker>.workers.dev/api/health`. It should show `"status": "ok"`.
It should also show `"aiConfigured": true`. Then send a message in the AI chat.

AI runs on Cloudflare Workers AI (no API key). Usage beyond the free daily allowance needs a paid plan.
To change the model, set an `AI_MODEL` variable in `wrangler.jsonc`.

## Voice conversations
- Click **Voice mode** in the EDUPATH AI chat. Speak your question; when you pause, it is sent automatically and the reply is read aloud. Then it listens again.
- **Dictate** (microphone button, voice mode off) speaks into the text box so you can edit before sending.
- **Read aloud** on any reply plays that answer. **Stop** cancels speech.
- Uses the browser's Web Speech API, so it needs Chrome, Edge, or Safari with microphone permission. Speech is recognized by the browser's speech service; EDUPATH does not store audio.
- Voice replies are shorter and conversational (set server-side when `voiceMode` is on).

## Notes
- Learner data is stored in each browser's localStorage. There is no login or cloud sync.
- The AI endpoints are public. The rate limit slows abuse but does not stop it; add authentication or Cloudflare Access before sharing widely.
- Never commit `.dev.vars` or an API key.
