# Mailshift

Convert an Outlook PST into one MBOX, or a ZIP of .eml files into a hierarchy of Apple Mail mailboxes. Vercel serves the static app. A dedicated worker on your device reads the PST, builds the mailbox, and returns it to your browser for download. The parser is included with the app. Large archives need enough available browser memory for the finished mailbox.

## Launch on Vercel

1. Open [New Project on Vercel](https://vercel.com/new). In **Import Git Repository**, select **AllstarProductionsLLC/Mailshift**. If the repository is missing, grant the Vercel GitHub integration access to Mailshift.
2. Keep the repository root as the **Root Directory**. The included `vercel.json` selects the static `public` directory and skips installation and build steps. No environment variables are required.
3. Click **Deploy**, then open the production URL Vercel assigns to the project.

## Convert and import a PST

1. On the deployed site, choose a PST file and select **Convert to MBOX**. Keep the tab open.
2. Select **Download MBOX**. Check any warnings about skipped items. The output combines mail folders and includes attachments the parser can read.
3. In Apple Mail, select **File > Import Mailboxes > Files in mbox format**, then locate the downloaded mailbox or its enclosing folder. Open **Import** in the sidebar.

## Import folders of .eml messages

1. Drop the ZIP onto Mailshift, or click **Choose PST or ZIP**. Select **Convert folders**, then **Download mailbox ZIP**.
2. Double-click the downloaded ZIP in Finder. In Mail, choose **File > Import Mailboxes > Apple Mail**. Select the extracted **Mailshift Import** folder and import the whole tree. Expand **Import** in the sidebar.
3. Check your folders and message counts. For example, messages directly in `Projects` and in `Projects/Invoices` go into their respective mailboxes. Messages at the ZIP root go into **Archive messages**.

Each mailbox uses an Apple Mail export-style package with a standard `mbox` file inside it. Parent messages and child mailboxes are stored separately. Non-email files and Finder metadata are ignored. Password-protected messages need an unencrypted ZIP. For a single mailbox, you can also import its inner `mbox` file using **Files in mbox format**.

## Run locally

From the repository root, run `python3 -m http.server 8000 --directory public --bind 127.0.0.1` and open `http://localhost:8000`.

The browser reader and its third-party notices are in `public/vendor/`.
