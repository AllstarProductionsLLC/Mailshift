# Mailshift

Convert an Outlook PST archive into one MBOX mailbox for Apple Mail. Vercel serves the static app. A dedicated worker on your device reads the PST, builds the mailbox, and returns it to your browser for download. The parser is included with the app. Large archives need enough available browser memory for the finished mailbox.

## Launch on Vercel

1. Open [New Project on Vercel](https://vercel.com/new). In **Import Git Repository**, select **AllstarProductionsLLC/Mailshift**. If the repository is missing, grant the Vercel GitHub integration access to Mailshift.
2. Keep the repository root as the **Root Directory**. The included `vercel.json` selects the static `public` directory and skips installation and build steps. No environment variables are required.
3. Click **Deploy**, then open the production URL Vercel assigns to the project.

## Convert and import

1. On the deployed site, choose a PST file and select **Convert to MBOX**. Keep the tab open.
2. Select **Download MBOX**. Check any warnings about skipped items. The output combines mail folders and includes attachments the parser can read.
3. In Apple Mail, select **File > Import Mailboxes > Files in mbox format**, then locate the downloaded mailbox or its enclosing folder. Open **Import** in the sidebar.

## Run locally

From the repository root, run `python3 -m http.server 8000 --directory public --bind 127.0.0.1` and open `http://localhost:8000`.

The browser reader and its third-party notices are in `public/vendor/`.
