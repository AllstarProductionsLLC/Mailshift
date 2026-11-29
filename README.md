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

1. Choose the ZIP. If it contains a single enclosing folder, Mailshift uses that name. If it contains several top-level folders or loose emails, the ZIP filename supplies their parent. You can also enter a parent mailbox name. An existing top folder of the same name is used only once.
2. Leave **Files in mbox format** selected for standard mailbox files. Click **Convert folders**. Review **Mailboxes in this import**, then download and unzip the result.
3. In Apple Mail choose **File > Import Mailboxes > Files in mbox format**. Select the extracted **Mailshift MBOX Import** folder and include all listed mailboxes. Expand **Import** under **On My Mac**. If Mail does not scan nested folders on your Mac, select the directory that directly contains the named .mbox files and select them together.

For example, `Outlook PST November 2026.zip` containing `Test 1/` and `Test 2/` produces one parent named **Outlook PST November 2026** with both test folders. Messages directly in a parent stay in that mailbox. Deeper folders and their messages retain their relative paths.

Standard mode creates a regular .mbox file for each folder containing messages. Empty folders are represented as directories in the ZIP. Mail controls how it displays imported directories.

The alternative **Apple Mail** mode produces a folder called **Mailshift Import**. Select **Apple Mail** in the import dialog for that folder. This mode uses named Apple Mail mailbox bundles with `Info.plist` and individual, byte-counted `.emlx` records in `Messages/`. Mailshift creates a separate import folder and never writes to Mail's live data. Non-email files and Finder metadata are ignored. Password-protected messages need an unencrypted ZIP.

If imported messages have subjects and attachments but blank bodies, select **Repair blank message bodies** before converting a small test ZIP. Open **Preview a rebuilt message** to check the recovered text before importing. This option decodes plain text or extracts text from HTML and keeps decoded attachments. Messages with no readable text, protected messages, and messages the parser cannot decode keep their original contents. The conversion report lists the counts. Body decoding uses the bundled PostalMime 2.7.3 library.

## Run locally

From the repository root, run `python3 -m http.server 8000 --directory public --bind 127.0.0.1` and open `http://localhost:8000`.

The browser reader and its third-party notices are in `public/vendor/`.
