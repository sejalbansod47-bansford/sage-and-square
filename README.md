# Sage & Square

A pixel art and animation studio for iPad. GitHub stores your saved projects and supplies the gallery. Export PNG, animated GIF, sprite sheet, and Piskel source; import existing `.piskel` projects.

## Use on iPad

Open the HTTPS app in Safari, then choose **Share → Add to Home Screen**. Visit once while online to cache the editor. Draw with Apple Pencil; pinch or drag with two fingers to zoom or pan, tap with two fingers to undo, and tap with three to redo. A mouse also works. Pencil hover depends on the model and browser; pressure-to-brush-size is optional. Squeeze, barrel roll, double tap and haptics are not available to this web app.

Only the current unpushed draft is stored on this device, so you can resume it after a reload or dropped connection. Push clears that draft once the active revision is saved. The gallery and Push require an internet connection.

## Push to GitHub

If **Sign in with GitHub** is available, use it instead of creating a token. Install the GitHub App on your art repository if it isn't listed, then select that same repository on each device. GitHub handles verification; Sage & Square does not ask for an email or password. Pushed art is available on every linked device, but an unpushed draft stays on the device where it was made.

### Use a token instead

1. Choose **Link GitHub**, keep `sage-art` or enter your own repository name, and select **Create art repo on GitHub**. Keep it private if you don't want the art public and select **Add a README**.
2. Select **Get token on GitHub**. Choose **Only select repositories**, pick your art repository, and confirm **Contents: Read and write** before generating a fine-grained token.
3. Paste the token and save. Sage & Square detects your GitHub username; use **Advanced options** if an organization owns the repository. The gallery shows the projects saved there.
4. Choose **Push** in the editor to save the current drawing. The app sends its PNG preview, animated GIF, Piskel source, and gallery metadata in one commit. An empty repository gets a separate initialization commit before the first drawing.

The token stays in browser storage and is sent only to GitHub to read or save your art. Unlink to remove it from this browser, or revoke it in GitHub settings. Never paste a token into a ticket or commit it to a repository.

### Enable GitHub sign-in (owner setup)

1. In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. Name it `Sage and Square Art` (if taken, use a distinct name and note the resulting slug). Set **Homepage URL** and **Callback URL** to `https://sejalbansod47-bansford.github.io/sage-and-square/`. Keep **Expire user authorization tokens** checked, leave **Request user authorization (OAuth) during installation** unchecked, disable webhooks, and grant only **Repository permissions → Contents: Read and write** (GitHub adds read-only Metadata). Choose **Only on this account** for a personal installation.
2. On the app's **General** settings page, copy the **Client ID** (not the App ID) and choose **Generate a new client secret**. Go to **Install App**, choose the account that owns the art, then **Only select repositories** and choose the art repository. You do not need to install it on the repository that hosts this web app.
3. Deploy the `worker/` directory to Cloudflare using its Wrangler config. In Cloudflare **Workers & Pages → sage-square-auth → Settings → Variables and Secrets**, add `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` as **Secret** entries. Never put the secret in the frontend, a GitHub repository variable, a commit, or chat.
4. The Pages workflow has public defaults for this repository's GitHub App and Worker. To use a different app or Worker, override `VITE_GITHUB_APP_CLIENT_ID` (the public Client ID), `VITE_AUTH_WORKER_URL` (the deployed Worker origin), and `VITE_GITHUB_APP_SLUG` under **Settings → Secrets and variables → Actions → Variables**, then rerun the Pages workflow. Builds without a Client ID or Worker URL hide the sign-in button.

For a local OAuth test, register the exact local root callback URL on the GitHub App, run `wrangler dev --env dev` from `worker/` with local Worker secrets, and set the Vite variables to point at the local Worker. GitHub sign-in keeps an expiring access token and a refresh token in this browser so you do not have to copy a personal token; the Worker sees the authorization code and refresh token only to exchange them with GitHub. **Unlink** removes credentials from this browser. Revoke the app from **GitHub Settings → Applications** to stop its access entirely.

## Development

```sh
npm ci
npm run dev
npm test
npm run build
```

Use `VITE_BASE_PATH=/sage-and-square/ npm run build` for the GitHub Pages project path, or leave it unset for root hosting. In the app repository's **Settings → Pages**, set the publishing source to **GitHub Actions**. The Pages workflow builds and deploys on pushes to `main`. Do not use the hosted app repository as your art repository.
