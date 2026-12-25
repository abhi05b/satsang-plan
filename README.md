# Content plan (श्री रामाश्रम सत्संग)

A page for planning the satsang's ready posts and reels: see each card or reel, change the order, set the planned
date, mark it approved, and record when and where it was published.

- The page is password-protected: the item list (`items.enc`) and every preview (`media/*.bin`) are encrypted
  (AES-256-GCM, key from the password with PBKDF2-SHA256) and only the browser, given the password, decrypts them.
  Nothing in this repository is readable without it.
- What people change is kept in a Google Sheet through a small Apps Script (`apps-script.gs`), whose `PASSCODE`
  must be the same password.
- Built from the satsang's archive tooling (`scripts/plan_site.py` in the main repository); re-run it to add items.

## Connecting the shared sheet (once)

1. Create a Google Sheet (any name). Extensions → Apps Script.
2. Replace everything in `Code.gs` with `apps-script.gs` from this repository. Set `PASSCODE` to the page's password.
3. Deploy → New deployment → type **Web app**. Execute as **Me**; Who has access **Anyone**. Deploy, allow access.
4. Copy the web app URL into `config.js` (`window.PLAN_API = "…"`) and commit.
