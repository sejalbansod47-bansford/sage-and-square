# Sage & Square

A pixel art and animation studio for iPad. GitHub stores your saved projects and supplies the gallery. Export PNG, animated GIF, sprite sheet, and Piskel source; import existing `.piskel` projects.

## Use on iPad

Open the HTTPS app in Safari, then choose **Share → Add to Home Screen**. Visit once while online to cache the editor. Draw with Apple Pencil; pinch or drag with two fingers to zoom or pan, tap with two fingers to undo, and tap with three to redo. A mouse also works. Pencil hover depends on the model and browser; pressure-to-brush-size is optional. Squeeze, barrel roll, double tap and haptics are not available to this web app.

Only the current unpushed draft is stored on this device, so you can resume it after a reload or dropped connection. Push clears that draft once the active revision is saved. The gallery and Push require an internet connection.

## Push to GitHub

1. Choose **Link GitHub**, keep `sage-art` or enter your own repository name, and select **Create art repo on GitHub**. Keep it private if you don't want the art public and select **Add a README**.
2. Select **Get token on GitHub**. Choose **Only select repositories**, pick your art repository, and confirm **Contents: Read and write** before generating a fine-grained token.
3. Paste the token and save. Sage & Square detects your GitHub username; use **Advanced options** if an organization owns the repository. The gallery shows the projects saved there.
4. Choose **Push** in the editor to save the current drawing. The app sends its PNG preview, animated GIF, Piskel source, and gallery metadata in one commit. An empty repository gets a separate initialization commit before the first drawing.

The token stays in browser storage and is sent only to GitHub to read or save your art. Unlink to remove it from this browser, or revoke it in GitHub settings. Never paste a token into a ticket or commit it to a repository.

## Development

```sh
npm ci
npm run dev
npm test
npm run build
```

Use `VITE_BASE_PATH=/sage-and-square/ npm run build` for the GitHub Pages project path, or leave it unset for root hosting. In the app repository's **Settings → Pages**, set the publishing source to **GitHub Actions**. The Pages workflow builds and deploys on pushes to `main`. Do not use the hosted app repository as your art repository.
