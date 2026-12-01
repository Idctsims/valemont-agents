# Fit Lab: the iPhone Shortcuts

Fit Lab Phase 6.1 (db/096; `docs/fitlab_phase61.md` §3 Step 3). The installed
app cannot appear in the iOS share sheet (WebKit bug 194593; `docs/fitlab_plan.md`
H1), so two Shortcuts do it. Both post to `/api/inbox` with your token.

- **Send to Valemont**: for images (screenshots, photos, anything shared as an
  image) and links shared from any app. An image is searched for items; a
  link waits for Fit Lab's ingest (Phase 6.2).
- **Capture for Valemont**: for a product page open in Safari. It reads the
  page inside your Safari (price, sizes and which sizes are in stock), so it
  works on sites that block servers (SSENSE, Farfetch, Depop, Grailed, ASOS).

**Two Shortcuts, not one:** "Run JavaScript on Webpage" only accepts a Safari
page, and Shortcuts cannot catch the error it raises on any other input.

These steps follow Apple's Shortcuts guide. They are not yet checked on your
iPhone: action names can differ slightly between iOS versions. Tell me if a
step doesn't match.

---

## Before you start

1. **A token.** In the app: Settings, then Shortcut inbox. Enter a name, then
   tap **Create token**. Copy it. It is shown once.
2. **Allow scripts, once.** iPhone Settings, Apps, Shortcuts, Advanced. Turn
   on **Allow Running Scripts**. Capture for Valemont needs it.
3. **The address:** `https://valemont-command.vercel.app/api/inbox`

---

## Send to Valemont (images and links)

In the Shortcuts app, tap **+**, then name it **Send to Valemont**.

1. Tap the **ⓘ** (Details):
   - turn on **Show in Share Sheet**;
   - set **Share Sheet Types** to **Images** and **URLs** only.
2. Add **Text**. Paste your token. Long-press the action and rename its output
   **Token**.
3. Add **Get Images from Input** (input: Shortcut Input).
4. Add **If**: *Images* **has any value**.
   1. Inside If, add **Convert Image**: *Images* to **JPEG**, quality about
      85%, metadata off.
   2. Add **Resize Image**: *Converted Image*, **by longest edge**, **1568**.
      If your iOS has no "longest edge", use width 1568 and height Auto for a
      landscape image (the inbox refuses anything over 4096 px).
   3. Add **Get Contents of URL**:
      - URL: the address above;
      - Method: **POST**;
      - Headers: `Authorization` = `Bearer ` + *Token* (one space after Bearer),
        and `Content-Type` = `image/jpeg`;
      - Request Body: **File**, *Resized Image*.
   4. Add **Show Notification**: "Sent to Valemont".
5. In **Otherwise**:
   1. Add **Get URLs from Input** (Shortcut Input).
   2. Add **Get Contents of URL**:
      - URL: the address above;
      - Method: **POST**;
      - Headers: `Authorization` = `Bearer ` + *Token*;
      - Request Body: **JSON**, with `kind` (Text) = `url` and `url` (Text) =
        *URLs*.
   3. Add **Show Notification**: "Link sent".

## Capture for Valemont (Safari product pages)

Tap **+**, then name it **Capture for Valemont**.

1. **ⓘ**: turn on **Show in Share Sheet**; set **Share Sheet Types** to
   **Safari web pages** only.
2. Add **Text** with your token, renamed **Token** (as above).
3. Add **Run JavaScript on Webpage** (input: Shortcut Input). Replace its
   script with the whole of `apps/web/public/shortcut/capture.js`. Signed in
   on the app, it is also at `/shortcut/capture.js`.
4. Add **Get Dictionary from Input** (input: *JavaScript Result*).
5. Add **Get Details of Safari Web Page**: **Page URL** of Shortcut Input.
6. Add **Get Contents of URL**:
   - URL: the address above;
   - Method: **POST**;
   - Headers: `Authorization` = `Bearer ` + *Token*;
   - Request Body: **JSON**, with `kind` (Text) = `page`, `url` (Text) =
     *Page URL*, and `page` (Dictionary) = *Dictionary*.
7. Add **Show Notification**: "Page captured".

---

## What you should see

| You share | The app shows |
|---|---|
| An image | Settings, Shortcut inbox: "Finding items", then "Items found" within about a minute, with a link to the boxed items. Also listed under Inspo. |
| A link | "Saved: waiting for Fit Lab ingest" |
| A Safari page | "Saved: waiting for Fit Lab ingest", with the page's sizes kept for Phase 6.2 |
| Anything, after you revoke the token | Nothing. The Shortcut gets "unauthorized" (401). |

**More than 20 sends in 10 minutes** are refused with "slow down" (429).
**An image that fails** shows the reason. The signed image link the worker
reads lasts 1 hour; past that, send the image again.

**Lost the phone?** Settings, Shortcut inbox, **Revoke**. Then create a new
token for the next device.
