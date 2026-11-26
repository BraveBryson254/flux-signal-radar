# Flux Signal Radar: start to finish (Windows, beginner)

You will end up with: a live website with working sign-up and login, a database,
your QORETRADE EA sending signals to it, a free Gold signal every day, paid plans,
an AI coach, a support inbox and an admin page. Everything except the EA is
installed by **one command**.

Time needed: about 40 minutes the first time.

## What each thing is

| Piece | What it does | Cost |
|---|---|---|
| **Supabase** | The database and the login system | Free plan is enough to start |
| **Vercel** | Puts the website on the internet | Free plan is enough to start |
| **GitHub** | Stores your code (private) | Free |
| **Stripe** (optional) | Takes card payments for paid plans | Fees per payment |
| **Anthropic** (optional) | Powers the AI coach | Pay per use |
| **MetaTrader 5 + your EA** | Finds the signals and sends them to the website | You already have it |

## Part 1: Make a Supabase project (5 minutes)

1. Go to https://supabase.com and sign up.
2. Click **New project**. Name it `flux`. Choose a region near your users.
   Write down the **Database password** you set, or let Supabase generate one and copy it now.
   Use letters and numbers only, so you do not hit special-character problems later.
3. Wait about two minutes until the project says it is ready.
4. Collect these three things (keep a Notepad window open and paste them in):
   - **Project URL**: *Project Settings* (gear icon) -> *API* -> **Project URL**.
     Looks like `https://abcdefghijklmnop.supabase.co`.
   - **Publishable key**: *Project Settings* -> *API Keys* -> **Publishable key** (`sb_publishable_...`).
   - **Secret key**: same page -> **Secret key** (`sb_secret_...`). Never share this one.
     (Older projects call these "anon" and "service_role". Those work too.)
5. Click the green **Connect** button at the top of the page, choose **Session pooler**, and copy the
   connection string. Replace `[YOUR-PASSWORD]` with your database password.
   It looks like `postgresql://postgres.abcdefghij:YourPassword@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`.
   **Use Session pooler, not "Direct connection"**: the direct one fails on most home internet.
6. Optional but recommended: in *Authentication* -> *Sign In / Providers* -> *Email*, you can turn
   **Confirm email** off while you test, so new accounts can log in immediately. Turn it back on before launch.

## Part 2: Run the installer (10 minutes)

1. Unzip `flux-signal-radar.zip` somewhere simple, for example `C:\flux-signal-radar`.
2. Open the folder in File Explorer, click the address bar, type `powershell` and press Enter.
   A blue PowerShell window opens already inside the folder.
3. Run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

4. What happens, in order:
   1. It checks for Node.js and installs it if missing (click **Yes** if Windows asks).
   2. It installs the website's packages.
   3. **`npm run setup`** asks for the values from Part 1, then:
      - writes your `.env.local`,
      - builds the whole database (tables, security rules, the signup trigger, the free Gold rule),
      - proves signup works by creating and deleting a test account,
      - creates **your admin account** if you type an admin email and password.
      Press Enter to skip the optional Stripe and Anthropic questions; you can add them later.
   4. It runs the self-test (about a minute).
   5. It offers to create a **private GitHub repo** and push the code. Say `y` the first time.
      A browser opens to sign in to GitHub. Your secrets are not uploaded.
   6. It offers to **deploy to Vercel**. Say `y`. A browser opens to sign in to Vercel.
      When it finishes it prints your live address, for example `https://flux-signal-radar.vercel.app`.
5. If anything stops, read the red message, fix it, and run the same command again. It is safe to repeat.

To try the site on your own computer instead: `npm run dev`, then open http://localhost:3000.

## Part 3: Tell Supabase your website address (2 minutes)

This makes the links in confirmation and password-reset emails open your site.
(If you gave `deploy` a `SUPABASE_ACCESS_TOKEN` it did this for you.)

1. Supabase -> *Authentication* -> *URL Configuration*.
2. **Site URL**: your live address, for example `https://flux-signal-radar.vercel.app`.
3. **Redirect URLs**: add `https://flux-signal-radar.vercel.app/**` and `http://localhost:3000/**`.
4. Save.

## Part 4: Check that login and signup work (3 minutes)

1. Open your live address, click **Sign up**, create an account.
2. You should land on the dashboard with your name. If email confirmation is on, check your inbox first.
3. Log out and log back in. Try **Forgot password?** on the login page.
4. Log in with your admin email. The **/admin** page shows real user counts and the support inbox.

## Part 5: Connect the QORETRADE EA (15 minutes)

You need two values: your **webhook URL** and the **INGEST_HMAC_SECRET** (printed at the end of setup
and stored in `.env.local`).

- Webhook URL: `https://YOUR-SITE/api/signals/ingest`

1. Unzip `qoretrade-ea-flux-bridge.zip`. Read its `README.txt`: it lists the 7 small edits to make in
   `QORETRADE_AI_v4.4.mq5` (or use the already patched file in the zip).
2. Copy the files into your MT5 data folder (*File -> Open Data Folder -> MQL5*), keeping the folder layout.
3. In MetaEditor open `QORETRADE_AI_v4.4.mq5` and press **F7** to compile. It must say 0 errors.
4. In MT5: *Tools -> Options -> Expert Advisors* -> tick **Allow WebRequest for listed URL** and add
   your site address (`https://YOUR-SITE`).
5. Attach the EA to a chart. In its inputs, turn the Flux bridge on and paste the URL and secret.
6. Signals appear on the website within seconds. The **first Gold (XAUUSD) signal each UTC day with
   confluence 75% or more is automatically the free one**. Everything else needs a plan.

Test without waiting for the market: run `node scripts/ingest-smoke.mjs` (see `docs/SIGNAL_INGEST.md`).

Note: MT5 does not send web requests in the Strategy Tester, so signals only flow on a live or demo chart.

## Part 6: Paid plans with Stripe (optional, 20 minutes)

1. Create a Stripe account. In the dashboard make three **Products** with monthly recurring prices:
   Basic $10, Pro $20, Elite $30. Copy each **Price ID** (`price_...`).
2. Copy your **Secret key** (`sk_test_...` to test, `sk_live_...` to go live).
3. Run `npm run setup` again and paste the key and the three price IDs (it keeps your other answers).
4. Run `npm run deploy`. It prints your webhook URL.
5. Stripe -> *Developers* -> *Webhooks* -> **Add endpoint**:
   URL `https://YOUR-SITE/api/billing/webhook`, events
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`. Copy the **Signing secret** (`whsec_...`).
6. Open `.env.local`, add the line `STRIPE_WEBHOOK_SECRET=whsec_...`, then run `npm run deploy` again.
7. Test with Stripe test mode and the card `4242 4242 4242 4242`. After paying, the user's plan
   changes automatically within a few seconds. Users cancel or change plan under **Profile -> Manage billing**.

## Part 7: AI coach (optional, 3 minutes)

Get an API key at https://console.anthropic.com, run `npm run setup`, paste it, then `npm run deploy`.
Without a key the coach still answers, but with a short built-in answer and says so.
Daily message limits: Free 5, Basic 25, Pro 60, Elite 150.

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Run the site on your computer at http://localhost:3000 |
| `npm run setup` | Change keys or re-install the database (safe to repeat) |
| `npm run deploy` | Publish the latest code and variables to Vercel |
| `npm test` | Run all automated checks |

## When something goes wrong

| What you see | Fix |
|---|---|
| `Could not connect to the database` | Use the **Session pooler** string and check the password. |
| `Signup did not create a profile` | Run `npm run setup` again; if it persists the database password or string is wrong. |
| Sign-up works but you cannot log in | Email confirmation is on: click the email link, or turn **Confirm email** off while testing. |
| Email links open the wrong address | Part 3 (Site URL and Redirect URLs). |
| Dashboard says your account has no profile | The database install did not finish: run `npm run setup`. |
| EA log says `WebRequest error 4060` | Add your site address to the allowed WebRequest URLs in MT5 (Part 5, step 4). |
| EA log says 401 | The secret in the EA differs from `INGEST_HMAC_SECRET`. Copy it again. |
| Upgrade button says payments are not switched on | Stripe keys or price IDs are missing (Part 6). |
| User paid but is still on Free | The Stripe webhook is not set up or its signing secret is missing (Part 6, steps 5 and 6). |

## Things to know honestly

- Games and Arena scores are reported by the browser, so a determined user could cheat them. The server
  caps XP per claim and per day, but cannot prove a game was played fairly. Do not attach real cash prizes to them.
- Missions are checked on the server against real activity, so they cannot be claimed without doing them.
- The legal pages are sensible templates, not legal advice. Have a lawyer review them before you charge money.
- Trading signals are not financial advice and carry risk. The Risk Disclosure page says so.
- The Vercel, GitHub, Stripe and Anthropic steps use those services' own tools and could not be run in the
  environment where this was built, so follow the messages they print if a step differs.
