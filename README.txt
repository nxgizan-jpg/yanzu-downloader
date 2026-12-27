BYANNZ DOWNLOADER — VERCEL VERSION

DEPLOY GITHUB + VERCEL
1. Extract ZIP.
2. Upload ALL contents of this folder to the ROOT of a GitHub repository. index.html, package.json, settings.js, style.css, app.js, media/, and api/ must be at the root level. Do not upload only the nested server/ folder.
3. In Vercel, Add New -> Project -> import this GitHub repository -> Deploy. No Build Command is needed for the static frontend; Vercel automatically detects api/*.js as serverless functions.
4. In Vercel Project -> Settings -> Environment Variables, add RAPIDAPI_KEY, YOUTUBE_API_HOST, TIKTOK_API_HOST, INSTAGRAM_API_HOST, YOUTUBE_ENDPOINT, TIKTOK_ENDPOINT, INSTAGRAM_ENDPOINT. Select Production (and Preview if needed), save, then redeploy.
5. Check https://YOUR-PROJECT.vercel.app/api/health. It should return {"ok":true,"service":"ByannZ Downloader API"}.

API CONFIGURATION IMPORTANT
The supplied mcpServers configuration is for MCP clients, not a REST endpoint. Fill the three *_ENDPOINT variables with exact REST endpoint URLs from each provider's RapidAPI documentation. The example function currently sends query parameters named url and (for mp3) format, and expects a response field named downloadUrl, download_url, or url. Adjust api/download.js if the provider's required parameter names or response fields differ.

SECURITY
Do not put API keys in settings.js or frontend files. Rotate any key posted in a chat and store the replacement only as Vercel environment variables. Do not commit .env files or API keys to GitHub.

NOTE
This starter deploys the UI and Vercel functions. Actual downloads will not work until each provider's REST endpoint, request schema, and response parser are configured and tested. Use only media you own or have permission to download, and follow platform terms.
