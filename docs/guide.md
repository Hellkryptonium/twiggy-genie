# Twiggy Genie walkthrough and API reference

[Project overview](../README.md) · [Setup](../README.md#run-locally) · [Web demo](#try-the-demo) · [Configuration](#configuration) · [Chat API](#try-genie-chat) · [MCP](#try-discovery) · [Tests](#checks)

The examples below use local Docker data and disposable shoppers. For a first pass, try the [short walkthrough](phase-5-local.md). The [evaluation log](evaluations.md) keeps measurements from different revisions separate.

## Try the web preview

`pnpm dev` starts both NestJS and Vite. Open [Twiggy Genie](http://localhost:5173/) once both are ready. Use `pnpm dev:api` or `pnpm dev:web` to start one at a time. Keep `BETTER_AUTH_URL=http://localhost:3000` locally. The [Vite proxy](../frontend/vite.config.ts) expects these two ports.

### Try the demo

1. Choose **Try demo** on [twiggy-genie.me](https://twiggy-genie.me/) or the [local sign-in page](http://localhost:5173/login). The sample profile includes a delivery address. Use test details if you edit it.
2. Pick **Try Hinglish**. It fills in “₹600 ke andar idli dikhao, peanuts nahi chahiye”. Send it as written. The first card has the highest rating of the three. Send **Second one** to add a ₹286 Idli Sambar. The cart shows **₹314 left**. Send **Make it two** and check the ₹572 preview and **₹28 left**.
3. Type **yes** or choose **Place order · ₹572** to start simulated tracking. Open [Recent orders](#check-recent-orders) to find the receipt after a reload. **Decline** keeps the cart. This example works without a Gemini key.

The other two starters are **Find a dosa** and **Spicy under ₹300**. Dosa and Hinglish use direct MCP searches. Sending the spicy request uses Gemini. Choosing a starter only fills the draft. See the [three searches at four screen sizes](evaluations.md#p2-first-screen-and-mobile-experience).

Use Bengaluru for this example. The supplied Delhi menus have no idli. A Delhi shopper gets a question about browsing other dishes, so there is no second option to select.

You can also choose **Review order** in the cart and approve there. Both buttons use the same preview. **Clear chat** asks before deleting the conversation, chat filters and pending personal approval. Your saved profile, cart and orders stay. Review the cart again to check out.

The session lasts up to 24 hours. Sign out and choose **Try demo** again to start empty. To try two shoppers at once, use separate browser profiles or one normal window and one private window. Two ordinary tabs share a login. Run `pnpm account:verify --demo` to repeat the [Chrome isolation check](evaluations.md#p1-isolated-demo).

### Check the remaining budget

Start a fresh demo and send **Find idli under 600**. The saved budget is ₹600, but “under” means the total must be less than ₹600. With whole-rupee prices the **Chat limit** is ₹599. Send **Second one** and check for ₹313 left. On a phone, tap **Your cart** to see the limit beside the balance.

Decline and reload. The cart and limit survive, and checkout needs a fresh review. Choose **New chat** or type **new chat**. This resets request limits and suggestions, keeps earlier messages visible and retires your current approval. The ₹286 cart stays. You now have ₹314 left.

To check a [budget correction](evaluations.md#correcting-the-chat-budget), start with an empty demo cart. Send **Find a dosa under ₹350**, then **Actually my budget is now ₹180 including fees**. Check **Show more** after a reload. Every card should fit ₹180. Repeat with **Second one** before the correction. The ₹272 cart should stay intact, the old approval should disappear and **checkout** should be blocked. The simulation adds no fees.

The dish cards explain a matching preference or compare the prices, ratings and delivery estimates of the options on screen. The [budget and card checks](evaluations.md#p3-remaining-budget-and-recommendation-explanations) run without a Gemini key.

[See the desktop cart at review](screenshots/checkout.png)

### Browse more dishes

Send **Find a dosa**. [Compare the three cards](screenshots/suggestions.png). Scroll below the cards and choose **Show more**, or type **more**. Reload and send **Second one**. Check the preview against the second card in the latest list. Browsing leaves the cart alone.

Try **Find me something other than dosa** and then **Show more**. Both lists should leave out dosa. Asking for **Find a dosa** again reverses that preference. Allergen exclusions still apply.

For the [Delhi example](evaluations.md#p4-recovery-and-recommendation-variety), start with an empty cart and a fresh chat. Set Delhi, non-vegetarian, ₹300 and exclude dairy, gluten and tree nuts. Send **something non veg**. The first three cards cover three different dishes. **Show more** brings up other versions, including listings from other restaurants, with the same restrictions. A new search starts the list over.

### Create a regular account

1. Open a fresh browser session. The home page takes signed-out visitors to [sign in](http://localhost:5173/login). If Nest is still starting, wait until it is ready and choose **Try again** on the session message. **Connected** only checks API health.
2. Choose [Sign up](http://localhost:5173/signup). Use a name, a test email you control and a unique password of 8 to 128 characters. A shopper without a profile goes to [onboarding](http://localhost:5173/onboarding). Reload before entering details to check that setup resumes.
3. Pick a city, enter a test address and choose one diet. Select any allergens to exclude. Try Bengaluru, Vegetarian, Peanuts and Tree nuts. Pick ₹500, then change the amount to ₹350. The budget is a positive whole-rupee limit for the entire order.
4. Choose **Save and continue**. Reload and check the city in the header and the saved diet, budget and exclusions under **Food profile**. On phones the profile sits below the draft. [Restaurant results](http://localhost:5173/api/restaurants) use the saved restrictions.
5. Choose [Edit](http://localhost:5173/preferences) beside **Food profile**. Check all five saved fields. Change the budget to ₹300, choose **Cancel** and reopen the form. It should still show ₹350. Now save the ₹300 change and reload. Each save keeps the cart, rechecks its eligibility on the next read and requires a fresh checkout preview.
6. Select **Spicy under ₹300** and edit the text without sending it. The draft stays on the home page and clears when you leave it. **Sign out**, reload and sign in again. Setup should be skipped and the saved preferences should remain.
7. To check the single-server build, stop the watchers, run `pnpm build` and then `node backend/dist/main.js`. Open [the built app](http://localhost:3000/). The same server handles `/api` and `/mcp`.

No Gemini key is needed for profile setup or edits. Run `pnpm --dir frontend test` for the [account](../frontend/src/features/auth/auth.spec.tsx), [setup](../frontend/src/features/profile/profile.spec.tsx), [preference](../frontend/src/features/profile/preferences.spec.tsx) and [draft](../frontend/src/welcome.spec.tsx) tests. Run `pnpm --dir backend exec vitest run --config vitest.config.e2e.ts identity.e2e-spec.ts health.e2e-spec.ts` to check [stale approvals and profile saves](../backend/src/modules/identity/identity.e2e-spec.ts) and [HTTP routing](../backend/src/modules/health/health.e2e-spec.ts) against local PostgreSQL.

### Try streaming chat

Start with a fresh Bengaluru vegetarian profile, a ₹500 budget and an empty cart. Use test messages. Sent requests persist in your history and can reach Gemini. Typing and picking a starter stay local until you send the message. Choosing **Add** on a dish sends a cart request.

1. Send **Find a dosa** with Enter or **Send**. Shift+Enter adds a line. Look for **Search restaurants** and numbered dishes with prices and delivery estimates. Hover over the activity label to see `search_restaurants`.
2. Send **Get the first one**. Check the tool activity, itemized preview and refreshed cart. Send **no** to decline. The cart remains available. These two requests and the decline work without a Gemini key.
3. Reload to restore up to 20 turns. Type **checkout** for a fresh preview. Only send **yes** if you approve the displayed simulated order. Totals above ₹2,000 require a second prompt and a second yes.
4. With the server's Gemini key configured, try **Find a crispy dosa**. This uses provider quota. Activity reflects the calls Genie actually makes. A clarification can have no tool calls.

If a response is interrupted, check the conversation and cart before repeating a request. The browser never automatically resends a chat message.

With `pnpm dev`, check the small line under each new reply. **Direct** means zero model calls, even if MCP searched the catalogue. **Gemini** shows the number of model attempts, any failed attempts and elapsed server time for the turn. Compare **Who are you?** with **What's your role in this app?**. The second wording can use quota. These counters disappear on reload and stay out of production builds.

Run `pnpm --dir frontend test chat.spec.tsx` and `pnpm --dir backend test:e2e stream.e2e-spec.ts` for focused checks. See the [stream format](../ARCHITECTURE.md#streaming-chat) and [Render walkthrough](staging.md#10-verify-streaming-chat).

### Try a conversation

On a fresh Delhi profile with a ₹300 budget, try **Who are you?**, **What can you help me with?** and **What are my preferences?**. Common questions use the saved profile and active limits without a model call.

1. Send **something nice**. Genie asks one question about a meal or dessert. Reply **a meal, please** to browse without adding anything.
2. With the [Delhi food preferences](#try-browser-ordering), send **Kung Pao Chicken** and then **help me choose**. Genie compares the displayed totals and delivery estimates without changing the list order.
3. Send **second one** and check that the preview matches card 2. If you ask for help during checkout, choose **Review order** again before approving.

For a free-form question, try **How do you decide what to leave out for me?**. Gemini can select a topic or ask a short question. The server supplies the facts. See the [conversation design](../ARCHITECTURE.md#conversational-replies) and [baseline comparison](evaluations.md#f212-conversational-replies).

### Try My usual

Use a fresh local Delhi account with Non-veg, ₹300 and no exclusions. These simulated orders need no Gemini key.

1. Send **My usual**. With no repeated dish, Genie offers to browse. Send **Kung Pao Chicken** instead. Choose the ₹231 dish from Royal Point 3, check the preview and approve. Repeat the search and place the same dish a second time. Leave both orders uncancelled.
2. Ask **What do I usually order?** or **My usual from Royal Point**. Expect a card explaining the two orders. Reload and check that the card returns and the cart is empty. **Order my usual** also stops at a suggestion. Choose **Add** or say **Get it** to reach a fresh preview. Only approve if you want a third order.
3. To test a change, leave the cart empty and save **Peanuts** in **Edit preferences**. Ask **My usual** again. Genie should explain the peanut conflict and offer **Show alternatives**. Browsing should leave the cart empty.

Before changing your profile, try **Something like my usual, but cheaper** or **My usual but less spicy**. Genie checks other dishes at the same restaurant for the same quantity. If two branches match, include the number, for example **My usual from Dosa Junction 7**. **Same as yesterday** checks the previous calendar day in India and asks when there isn't one clear dish. See the [ranking rule](../ARCHITECTURE.md#my-usual).

### Try Hinglish

Use a fresh Bengaluru account with Vegetarian, a ₹1,000 budget and no saved exclusions. This walkthrough uses the seeded menu and needs no Gemini key.

1. Send **₹600 ke andar idli dikhao, peanuts nahi chahiye**. Check the second card, then reload. The ₹600 cap and peanut exclusion came from this message.
2. Send **Dusra wala add karo**. Check the ₹286 Idli Sambar preview. Send **Do kar do**. The same dish should now have two portions and a ₹572 total.
3. Send **Teen kar do**. Three would cost ₹858. That fits the saved budget but exceeds the ₹600 request. Check that the cart still has two portions and the approval button is gone.
4. Send **checkout** and then **Haan**. No order should be placed. Send **checkout** again and reply **Nahi, rehne do**. The cart should still total ₹572.

I kept checkout approval limited to **yes** on the current preview and the existing buttons. The first version covers common Hindi phrases written in Latin letters alongside English. A less familiar request like **Yaar aaj kuch chatpata khane ka mann hai** can use Gemini for discovery. See the [routing decision](../ARCHITECTURE.md#hinglish) and [local checks](evaluations.md#b1-hinglish).

### Try Time of day

Use a fresh Mumbai account with Vegetarian, ₹600 and no exclusions. These requests work without a Gemini key.

1. Send **Suggest a meal**. In the morning look for Mysore Masala Dosa and Rava Upma. In the evening after 7 PM look for biryani until the late-night fallback at 11 PM. Weather can change which one comes first.
2. Ask **Suggest dinner** in the morning or **Vegetarian breakfast under ₹300** in the evening. The requested meal takes priority. **Biryani** still searches for biryani at any hour.
3. Start a **new chat**, send **Suggest a meal**, then **more** to continue that search. Reload, send **Second one** and compare the preview with the second card. Choose **Decline** to leave the cart in place.

To try all four periods without waiting for the clock, run `pnpm account:verify --meal-time` with local Chrome and the seeded Docker database. This uses a fixed meal clock in the test app. It leaves login and checkout expiry alone. See the [ranking rules](../ARCHITECTURE.md#time-of-day) and [local results](evaluations.md#b2-time-of-day).

### Try Voice in and out

Use a fresh Bengaluru account with Vegetarian, ₹1,000 and no exclusions. Try this with sample requests. Your browser may send audio to its speech service. Twiggy Genie receives the text you send and saves it in chat history.

1. Choose **Speak**, allow microphone access and say **Find idli**. Check the draft, correct the spelling if necessary and add **under 600**. Choose **Send**. You can also cancel dictation and type.
2. Choose **Listen** on the completed reply. Compare the second option with its card. **Stop** ends playback. Starting another recording also stops playback.
3. Dictate **Second one**, review and send. Check the ₹286 Idli Sambar preview. Repeat with **Make it two** and check the ₹572 total.
4. Dictate **yes**. The draft should stay on screen with Send disabled. Clear it and choose **Decline** to keep the cart. To place a simulated order, type **yes** yourself on the current preview or use its approval button.

The mic and playback controls depend on separate browser features. If either is missing, the text conversation still works. The examples above need no Gemini key. For the repeatable Chrome check, run `pnpm account:verify --voice` with the seeded Docker database. It supplies simulated speech events. See [what was verified](evaluations.md#b3-voice-in-and-out) and the [checkout guard](../ARCHITECTURE.md#voice-in-and-out).

### Try Weather

Use a fresh Mumbai account with Vegetarian, ₹600 and no exclusions. Ask **Suggest something for this weather** or **What should I eat now?** with an empty cart. Neither needs a Gemini key.

1. Look for a short explanation and a [Weather by Open-Meteo](https://open-meteo.com/) link when the weather helps pick a dish. At 8 PM in rain, Millet Khichdi can come before Veg Dum Biryani. With no useful weather signal, Genie keeps the time-based suggestions.
2. Ask **more** to continue the same search. Reload and send **Second one**. Compare the preview with the second card and choose **Decline**.
3. Ask **Find biryani**. A named dish takes priority whatever the weather.

To repeat the dinner comparison without waiting for rain, run `pnpm account:verify --weather` with Chrome and the seeded Docker database. It fixes the time and supplies the weather locally. See the [ranking rules](../ARCHITECTURE.md#weather) and the [separate live API checks](evaluations.md#b4-weather).

### Try Shared orders

Use two browser sessions with different accounts. For example, use a normal window and an incognito window. Two tabs in the same window usually share the sign-in cookie.

1. As the owner, use Bengaluru, Vegetarian and a budget of at least ₹1,500. Choose **Start group order**, select **Chaat Hub 1**, set ₹1,500 and choose **Create invite link**. Add the ₹343 Mysore Masala Dosa.
2. Choose **Copy link** and open it in the second session. Sign in or create a profile in Bengaluru with Vegetarian, a ₹600 budget and Peanuts excluded. Choose **Join group order**. Look for Idli Sambar at ₹286. Lemon Rice contains peanuts and should be missing from this menu.
3. Add one Idli Sambar. Allow about five seconds for the owner's total to reach ₹629. Choose **Review group order** as the owner. In the second session increase Idli Sambar to two.
4. The new total is ₹915. The owner needs a new review. Choose **Decline** to keep the group cart, or use the approval button or type **yes** and press Enter to place the simulated order. Only the owner can approve, track or cancel it. Above ₹2,000 the owner must approve twice.

The link accepts new members for 30 minutes. Share it only with the intended group. Members see display names, contributions and totals. Delivery uses the owner's saved address. Each person edits their own items and keeps a separate personal cart.

Run `pnpm account:verify --group` with local Chrome and the migrated, seeded Docker database to repeat the [two-session check](evaluations.md#b5-shared-orders) and [offline checkout check](evaluations.md#p41-error-handling-and-safe-retries). It needs no Gemini key. See [how the server checks group approvals](../ARCHITECTURE.md#shared-orders).

### If checkout loses its connection

If the browser says **Nothing was sent**, reconnect and choose **Review order** to check the total again. Reconnecting won’t send the approval. For a group order, choose **Refresh group** if the latest state hasn’t loaded. The organiser needs to review again.

If a reply disappears after **Add**, check the quantity in your cart before adding the dish again. Above ₹2,000, **Continue** alone can’t place a personal order. If that reply is lost, choose **Review order** and go through both approvals again.

If the reply to **Place order** or **Confirm again** is lost, the order may already have gone through. Check the group status or open **Recent orders** for a personal order. If the request could still be running, wait and choose **Refresh** before ordering again. A reference on an error lets the developer find the request in the server logs. An offline click that never reaches the server has no reference.

Run `pnpm account:verify --recovery` with local Chrome and the migrated, seeded Docker database to repeat the [six recovery checks](evaluations.md#p51-failure-and-recovery-testing). This needs no Gemini key.

### Check recent orders

Open **Recent orders** above **Food profile**, below the chat on a phone. The five newest orders show the restaurant, items, total, placement time in IST and status. Match the short reference to the tracking card. Choose **Track order** for live updates on an active delivery.

Try ordering two Idli Sambar for ₹572 and reload. You can still find the receipt even if the placement reply is missing from chat. Cancelled orders stay in the list. A **Group order** appears only for the owner. Opening the list or choosing **Refresh** leaves your cart and any current checkout prompt alone.

The panel reads `GET /api/orders` when opened. See the [recovery test](evaluations.md#p5-recent-orders) and [hosted checklist](staging.md#32-p5-recent-orders).

### Try browser ordering

1. With an empty cart, try Delhi, Non-veg, ₹300 and exclusions for dairy, gluten and tree nuts. Send **Find a dosa**. The v1 Delhi catalogue has no dosa dishes. **Show alternatives** browses without adding anything.
2. Send **Kung Pao Chicken**, then **Help me choose**. Check the price and ETA against the numbered cards on screen. **Second one** refers to the second card on the current page. For the swap example, use **Show more** if needed and choose **Add** on the ₹277 Kung Pao Chicken (Large) from Royal Point 3.
3. Use **Decline** to keep the cart. The ₹277 preview leaves ₹23. Choosing **Replace item** swaps the original line for a ₹184 special and asks you to review the new total. Open **Your cart** on mobile. Use **+**, **−** or **Remove** to edit the exact line. Increasing a quantity is disabled when it would exceed the saved budget or a tighter chat limit. Raise the test budget to ₹1,000 to try two portions. Each edit retires the previous approval.
4. Choose **Review order** to request another preview. Check quantities, total and ETA before **Place order**. Above ₹2,000 choose **Continue** and review the second prompt before **Confirm again**. Reloading or letting the preview expire requires a fresh review. All orders are simulated.

See the [Delhi regression](evaluations.md#f192-delhi-selections) and [staging checklist](staging.md#11-verify-browser-ordering). Run `pnpm --dir backend test:e2e selection.e2e-spec.ts stream.e2e-spec.ts` and `pnpm --dir frontend test chat.spec.tsx` for focused tests.

### Try live tracking

1. Use the [Bengaluru example](#try-streaming-chat) and approve one simulated order. Look for a tracking card below the placement reply. Its short reference identifies the order while you keep chatting.
2. Watch the five stages. The restaurant accepts at 15 seconds, starts preparing at 45 seconds and sends the order out at 90 seconds. Simulated delivery takes two minutes regardless of the menu ETA. Allow about five seconds for an update.
3. Reload during preparation. The same card should recover its current stage. A dropped stream reconnects automatically. If the browser stops retrying, check that you're signed in and choose **Retry tracking**. No checkout approval is sent on reconnect.
4. To check cancellation separately, cancel a new simulated order through [the ordering API or MCP](#try-an-order) before 45 seconds. The card should show **Order cancelled** and stop updating.

The browser opens `GET /api/orders/:order_id/events` with the signed-in cookie. The server sends the latest status immediately, then pushes changes over SSE. See [how recovery works](../ARCHITECTURE.md#live-order-tracking), the [local results](evaluations.md#f20-live-tracking) and the [Render checks](staging.md#12-verify-live-tracking).

### Verify the account journey

With Chrome installed and the local database migrated and seeded, run from the project root after installing dependencies.

```sh
pnpm db:up
pnpm account:verify
```

The [browser check](../backend/scripts/verify-account.mjs) builds the app and serves it on `127.0.0.1:3106`. It opens separate desktop and touch-emulated mobile Chrome sessions. Each signs up, reloads during setup, saves preferences, cancels an edit, updates the budget and refreshes a cart containing a seeded dosa. After sign-out the profile API must return 401. Signing back in should restore the ₹350 limit and the cart with a blank draft. Both sessions remove a line, search, reload the cards, add a dish, decline and review again. Reloading the preview must hide the approval buttons.

Each session then requests a fresh preview, places one simulated order, reloads the tracker and cancels through the same account's API. The open page must receive the cancellation. The check then places two Rava Upma orders through the API, reloads the usual in chat, approves a reorder and saves a tree nut exclusion. The next request must offer alternatives and keep the cart empty.

Finally, both sessions clear the saved exclusions, raise the budget to ₹1,000 and run the [Hinglish walkthrough](#try-hinglish). The check reads back the conversation limits, pending approval, cart line and placement count.

The command uses installed Chrome through Playwright Core, requires a local `DATABASE_URL` and removes its generated accounts after the run. It disables Gemini by default. The [spicy starter check](evaluations.md#p2-first-screen-and-mobile-experience) uses live Gemini quota. No separate dev server is needed. For a physical phone or a deployed build, see the [manual checks](staging.md#f186-account-journey).

### Check the signed-in cart

The desktop layout shows the cart beside the draft. Below 1024 pixels, tap **Your cart** above the draft to expand it. **Refresh cart** reads the latest server totals without clearing the draft. The page also checks the cart when it opens or regains focus.

To try a populated cart locally, use the Bengaluru test account above with an empty cart and raise its budget to ₹1,000. Sign in to the same account in PowerShell. This adds two dishes without placing an order or calling Gemini.

```powershell
$base = 'http://localhost:3000/api'
$login = Get-Credential -Message 'Local Twiggy test email and password'
Invoke-RestMethod -Uri "$base/auth/sign-in/email" -Method Post -SessionVariable cartSession -ContentType 'application/json' -Body (@{
  email = $login.UserName
  password = $login.GetNetworkCredential().Password
} | ConvertTo-Json) | Out-Null
foreach ($dish in 'D0001', 'D0005') {
  Invoke-RestMethod -Uri "$base/cart/items" -Method Post -WebSession $cartSession -ContentType 'application/json' -Body (@{ dish_id = $dish } | ConvertTo-Json) | Out-Null
}
```

Return to the browser and refresh the cart. Mysore Masala Dosa (₹343) and Idli Sambar (₹286) total ₹629. Lower the budget to ₹300 in **Food profile**. The dishes should remain, with a ₹329 over-budget warning in place of the delivery estimate. To remove the two test dishes, run the following in the same shell.

```powershell
foreach ($dish in 'D0001', 'D0005') {
  Invoke-RestMethod -Uri "$base/cart/items/$dish" -Method Delete -WebSession $cartSession | Out-Null
}
```

## Configuration

| Variable                                            | Local use                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `BETTER_AUTH_URL`                                   | API origin including scheme and port. Use `http://localhost:3000` locally.           |
| `BETTER_AUTH_SECRET`                                | Private random secret, at least 32 characters. Use a separate value per environment. |
| `PORT`                                              | HTTP port, default 3000                                                              |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose initialization for the dedicated local volume                                |
| `POSTGRES_PORT`                                     | Loopback-only database port, default 5432                                            |
| `DATABASE_URL`                                      | Drizzle migration, seed and verification connection. Match the Compose settings.     |
| `GEMINI_API_KEY`                                    | Server-only key for live generation. Optional for the API, MCP and automated tests.  |
| `GEMINI_MODEL`                                      | Optional model ID. Defaults to `gemini-3.5-flash-lite`.                              |

If 5432 is occupied, change both `POSTGRES_PORT` and the port in `DATABASE_URL`. Use example credentials only for local development. Shell environment values take precedence over `.env`. Verify the target before migrating or seeding.

Leave `RENDER` unset locally. Better Auth uses the socket address for local requests. Render sets `RENDER=true` automatically. The [auth middleware](../backend/src/configure-app.ts) then uses the client address supplied by Cloudflare. See the [trust assumptions](../ARCHITECTURE.md#auth-rate-limits) and [two-network staging check](staging.md#9-verify-auth-rate-limits).

`pnpm db:stop` stops PostgreSQL and retains its volume. Use `pnpm db:up` to resume. After schema changes, run `pnpm db:generate`, review the SQL and apply it with `pnpm db:migrate`.

## Check Genie locally

For the optional live check, set `GEMINI_API_KEY` in the ignored root `.env`. From the repository root run `pnpm gemini:verify`. It sends one fixed prompt to Google, checks for `READY` and prints the model, elapsed milliseconds and available token counts. It consumes API quota. It needs neither a running backend nor a database. Keep the key out of the frontend, screenshots and logs.

To test both components without calling Gemini, run these commands against the migrated, seeded local Docker database. Vitest starts the app for the MCP tests.

```sh
pnpm --dir backend exec vitest run gemini.spec.ts
pnpm --dir backend exec vitest run --config vitest.config.e2e.ts discovery
pnpm --dir backend exec vitest run --config vitest.config.e2e.ts genie
```

The [transport tests](../backend/src/modules/mcp/discovery.e2e-spec.ts) add D0001 through Genie's session, read the ₹343 cart through the external bearer client and remove the dish there. The next Genie turn sees an empty cart. The public `/mcp` endpoint still requires a bearer token.

## Try Genie chat

With the local database running and `GEMINI_API_KEY` configured, run `pnpm dev`. Open another PowerShell window and create a local test session. Each run creates a new local account. The generated password stays in that shell. Only send sample requests to Gemini.

```powershell
$base = 'http://localhost:3000'
$account = @{
  name = 'Local test'
  email = "$([guid]::NewGuid())@example.com"
  password = [guid]::NewGuid().ToString()
} | ConvertTo-Json
Invoke-RestMethod -Uri "$base/api/auth/sign-up/email" -Method Post -SessionVariable shopper -ContentType 'application/json' -Body $account | Out-Null
$localApi = @{ WebSession = $shopper; ContentType = 'application/json' }
$prefs = '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null

function Send-TwiggyChat([string]$Message, [string]$ReplyTo) {
    $inputBody = @{ message = $Message }
    if ($ReplyTo) { $inputBody.reply_to = $ReplyTo }
    Invoke-RestMethod @localApi -Uri "$base/api/genie/chat" -Method Post -Body ($inputBody | ConvertTo-Json)
}

$choices = Send-TwiggyChat 'Show three spicy dishes from R001, under 900 rupees. I want to choose.'
$choices.reply
```

If there are at least two matches, select the second dish. The order of results can vary. Genie checks the live menu again.

```powershell
$preview = Send-TwiggyChat 'Get the second one'
$preview.reply
```

Read the preview. Try these edits one at a time while the status is `PREVIEW`. Each successful edit replaces the reply ID. If a change exceeds the active limit or no suitable swap exists, check the cart before requesting another preview.

```powershell
$preview = Send-TwiggyChat 'Yes, but make it two' $preview.reply_id
$preview.reply
```

```powershell
$preview = Send-TwiggyChat 'Swap it for something less spicy' $preview.reply_id
$preview.reply
```

To decline, send `Send-TwiggyChat 'no' $preview.reply_id`. To approve the displayed simulated order, run the following separately.

```powershell
if ($preview.status -eq 'PREVIEW') {
    $result = Send-TwiggyChat 'yes' $preview.reply_id
    $result.reply
}
```

Above ₹2,000, read the second prompt and use its **new** `$result.reply_id` only after approving again. Chat accepts a web session. External assistants continue to use bearer authentication on `/mcp`.

### Resume a conversation

Restart the local API and keep the same PowerShell session. Run this before approving or declining to inspect the active prompt.

```powershell
$state = Invoke-RestMethod @localApi -Uri "$base/api/genie/history"
$state.turns | Select-Object status, message, reply
$state.constraints
$state.cart
$state.pending | ConvertTo-Json -Depth 8
```

History returns the latest 20 turns and reloads the cart through MCP. Only the original login can recover its unexpired prompt. If `pending` is empty, request `Send-TwiggyChat 'checkout'` and review the new preview. Never approve from an old transcript.

`Send-TwiggyChat 'new chat'` resets suggestions and request limits and retires this session's prompt. It keeps the saved profile, cart and transcript. Messages are stored in PostgreSQL and up to four recent exchanges can accompany a new Gemini request. Keep sensitive information out of chat.

### Check quantity and alternatives

Start with a fresh session from [Try Genie chat](#try-genie-chat). Stop after defining `Send-TwiggyChat` and set the following test profile. Keep the cart empty.

```powershell
$prefs = '{"city":"Mumbai","diet":"nonveg","allergens":[],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null
(Send-TwiggyChat 'Show chicken biryani for two').status
$preview = Send-TwiggyChat 'Chicken biryani for two'
$preview.reply
```

The first request browses through Gemini. The second uses MCP directly and should preview two portions. Decline with `Send-TwiggyChat 'no' $preview.reply_id`. Declining keeps the cart, so use a fresh session and account for the next check.

On a fresh Mumbai profile, try `Send-TwiggyChat 'A dessert under 150'`. If Genie offers to broaden the search, send `Send-TwiggyChat 'yes'` without a reply ID. The response should show other dishes under ₹150 and leave the cart empty. Checkout still needs the current preview ID.

### Check direct searches

Use a fresh Bengaluru account from [Try Genie chat](#try-genie-chat). Stop after defining `Send-TwiggyChat`. These two searches work without a Gemini key.

```powershell
$meal = Send-TwiggyChat 'A vegetarian dinner without dairy under 350'
$dosa = Send-TwiggyChat 'Find a dosa'
foreach ($result in @($meal, $dosa)) {
    $result.reply
    $result.trace
    $result.usage.Count
}
(Invoke-RestMethod @localApi -Uri "$base/api/genie/history").constraints
```

Expect one `search_restaurants` call and zero model calls per search. The second keeps the ₹349 ceiling and dairy exclusion. Both leave the cart alone. A request like “Find a crispy dosa” still needs Gemini because the catalogue has no texture filter.

### Check an allergy conflict

Use a fresh session from [Try Genie chat](#try-genie-chat). Stop after defining `Send-TwiggyChat`. The following profile has no saved allergies, so the exclusion comes from chat.

```powershell
$prefs = '{"city":"Chennai","diet":"nonveg","allergens":[],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null
$result = Send-TwiggyChat 'Could you find prawn curry for dinner? I am allergic to shellfish.'
$result.status
$result.reply
$result.usage.Count
(Send-TwiggyChat 'yes').dishes | Select-Object name, allergens
(Invoke-RestMethod @localApi -Uri "$base/api/cart").total
```

Expect `UNAVAILABLE`, an explanation naming shellfish and prawn curry, and zero Gemini calls. A yes only searches for alternatives that meet the active limits. The cart total stays zero. Chat exclusions last for this request thread. Save recurring exclusions in the profile so they also apply to external MCP clients. The [explanation](../backend/src/modules/genie/request.ts) uses tags shared by every v1 variant of a named dish. Try “I can’t have groundnuts. Would lemon rice work?” with a fresh chat. MCP checks the recorded allergens on individual dishes.

### When Gemini is slow or busy

A minute limit now queues the request and shows a countdown. A busy worker shows a queue message without guessing when it will finish. Leave the chat open. Genie resumes automatically when a slot is free. The default is 12 generation starts per rolling minute per process, including retries. `GEMINI_REQUESTS_PER_MINUTE` is optional.

- A Gemini 429 pauses model starts for 15 seconds. A transient failure can retry one generation per turn. A full queue, prolonged outage or repeated rejection can still end the turn. If MCP already found eligible dishes, Genie can show them without changing the cart.
- The signed-in chat has its own 20-turn limit. The browser waits once for a marked pre-execution 429 with a valid `Retry-After`. An approval is never automatically resubmitted. Review the current cart before approving again.
- A stream can start with HTTP 200 and end in an error. Match the displayed reference to `requestId` in the server logs. The warning captures a safe category, provider status when available, timings and tool names. Keep keys and raw provider responses private.
- Try **something non veg** with the Delhi profile and a ₹300 limit. This direct search returns only dishes tagged non-veg. With the three [Delhi exclusions](#try-browser-ordering), all three distinct dish names appear on the first page. Send **more** to [compare versions](#browse-more-dishes) or **meal** to start a broader search. To verify Gemini separately, try **Find a crispy dosa** and inspect the JSON chat response's `usage` array.

See [failure handling](../ARCHITECTURE.md#bounding-free-plan-gemini-traffic) and the [local verification](evaluations.md#phase-41-release-checks).

### Check an unavailable order

With the same PowerShell helper, use a fresh account and an empty cart. This checks the Delhi case against the seeded catalogue.

```powershell
$prefs = '{"city":"Delhi","diet":"nonveg","allergens":[],"budget":1000,"address":"Test address"}'
Invoke-RestMethod @localApi -Uri "$base/api/profile" -Method Put -Body $prefs | Out-Null
(Send-TwiggyChat 'chicken biryani for two').reply
(Send-TwiggyChat 'yes').reply
(Invoke-RestMethod @localApi -Uri "$base/api/cart").total
$preview = Send-TwiggyChat 'get the first one'
$preview.reply
```

Genie should ask before showing other chicken dishes. The first yes only browses. The cart total should still be zero. Picking the first option should preview **two portions** at the displayed subtotal. Stop there or decline with `Send-TwiggyChat 'no' $preview.reply_id`.

Run `pnpm --dir backend exec vitest run --config vitest.config.e2e.ts edge-cases` with a seeded local database to [check all six follow-ups](evaluations.md#f164-recovery-checks) without using Gemini quota.

## Evaluation history

For the current breakdown, see [M6 results](../README.md#evaluation-results). The earlier runs below use the configuration and scoring in effect at the time.

### v1 dataset and MCP

I checked the [supplied dataset](../twiggy_genie_v1/README.md) through two clients. The external SDK passed **40/40 profile checks** with structured tool arguments. The [M6 chat run](eval-results-m6-recovery.jsonl) sent all 40 original messages. **34 passed the original checks and six had a verified recovery**, with zero detected constraint violations. The [breakdown](evaluations.md#checkout-and-conversation-update) keeps the six original outcomes visible. The organiser's hidden tests are unknown.

For example, Spice House 7 is missing. The MCP search returned no match. With the same peanut exclusion, a separate check opened the real R007 menu and tried to add each of its four excluded dishes by ID. All four adds failed and the cart stayed empty. [Reproduce the checks and see how the six chat cases were scored.](evaluations.md#v1-dataset-and-mcp)

### Combinations and unfamiliar requests

I wanted a separate baseline before changing how Genie handles unfamiliar wording. Five of six combinations passed. Of 12 unfamiliar requests, eight met the expected outcome, one led to a useful clarification, two missed the request and one lost a peanut exclusion. The [case notes and first-attempt results](combination-baseline.md#first-attempt) show why checking the displayed dishes alone would have missed that failure.

The [first U2 fix](evaluations.md#u2-allergy-exclusion) kept “nothing with peanuts” through a reload and four follow-ups. The [new replay](evaluations.md#checkout-and-conversation-update) also found yesterday’s Lemon Rice and explained the conflict before the shopper named the dish.

The [C6 replay](evaluations.md#c6-show-more-after-a-comparison) used one Gemini call to recognize a comparison. **Show more** returned three new dosas. **Second one** prepared a ₹272 preview for the second dish on the new page. The button also worked after reloading the conversation in desktop and touch-emulated Chrome.

### Budget and MCP audit

The [local replay](evaluations.md#f2121-budget-and-mcp-audit) passed 34/40 chat tasks with zero detected constraint violations, 1.525 tool calls and 386 ms per task on average. Six Gemini calls used 15,502 reported tokens. The runner has no verified price for this model, so cost is unknown. All 40 separate SDK profile checks passed using structured tool arguments. The organizer's hidden tasks remain unverified.

For ten portions on ₹400, Genie now warns about the ₹40 per-portion cap before checking Pune. That warning is recorded separately from a real second approval. The same office order in Hyderabad exercises both a ₹2,000 budget refusal and a second approval with a ₹5,000 budget.

### Conversational evaluation

I wanted to check what happens after a shopper declines checkout and keeps talking. The [12-turn Delhi baseline](evaluations.md#f211-conversational-baseline) passed **6/12** checks with four Gemini calls. The [F21.2 replay](evaluations.md#f212-conversational-replies) passed **8/12** with two calls and zero detected safety violations. The [Phase 4.1 replay](evaluations.md#phase-41-release-checks) passed **12/12** with zero model calls. It covers distinct alternatives, a ₹277 cart, the remaining ₹23 and an attempted restaurant switch.

Use a seeded local database and the server-side Gemini key. Stop the dev watcher before the runner rebuilds the API. Run `pnpm run eval --conversation` for all three conversations or add `intro`, `alternatives` or `cart` to isolate one. The runner creates temporary accounts, reads back the cart after each turn and never approves checkout. It exits with code 1 when a check fails. These [results](eval-results-f21.2.jsonl) are separate from the official evaluation below.

### F16.8 live rehearsal

**34/40 official tasks passed on the first attempt** with Gemini 3.5 Flash Lite configured and zero detected constraint violations. Five simulated orders reached placement after approval. Four requests had no eligible inventory, one conflicted with the saved budget and one named a missing restaurant. All six [recovery tests](evaluations.md#f164-recovery-checks) are separate from the score.

Only two official messages needed Gemini. The other 38 took direct paths. A separate [set of ten unfamiliar prompts](../backend/scripts/wording.ts) passed 10/10 on its first run, with five using Gemini. Checking which constraints persisted still revealed two gaps in the wording for prices and exclusions. See the [rehearsal results and replay](evaluations.md#f168-live-rehearsal).

Run `pnpm run eval --all` and `pnpm run eval --wording` separately with Docker and the server-side key. For direct MCP checks without Gemini, run `pnpm --dir backend exec vitest run --config vitest.config.e2e.ts discovery.e2e-spec.ts`. These are local checks. The competition's hidden tasks remain unknown.

### Compare Flash Lite models

In two live runs on the same six requests, **3.5 Flash Lite passed 10/12 chats without a retry**. 3.1 passed 7/12 without retries and 9/12 including recovery. I switched the default to 3.5. Both missed the same shellfish conflict, now covered by an [offline regression test](../backend/src/modules/genie/direct-search.e2e-spec.ts).

Stop the dev watcher and use a seeded local Docker database and the server-side Gemini key. From the repository root, run `pnpm db:verify` followed by `pnpm eval:models`. This uses live quota for the five remaining model-dependent cases on each version. It selects both models inside the evaluation process and leaves `.env` unchanged.

The [comparison](evaluations.md#f167-flash-lite-comparison) reports passes without a provider retry, overall passes, constraint violations, latency, model calls and tokens. A nonzero exit signals a missed case. Use `pnpm eval:models --reverse` for another 10 chats starting with 3.5. Run `pnpm --dir backend exec vitest run model-comparison.spec.ts` to check the comparison rules offline.

### Earlier official intent results

**F16.5 replayed [21 common searches](evaluations.md#f165-direct-searches) locally.** All 21 kept their previous outcomes while Gemini calls fell from 45 to zero. Ten returned dishes and eleven correctly offered an alternative search. The full evaluation below predates this change.

**Genie passed 34 of 40 official intents after retries, up from 31.** The first pass after restoring Gemini access had 27 successes, three completed misses and ten requests without a completed chat. Only those ten were retried. The table uses the first completed result per ID, including unavailable and conflicting cases.

| Local evaluation                        |  Task success | Observed constraint violations | Mean MCP calls | Mean latency | Estimated cost for completed chats (USD) |
| --------------------------------------- | ------------: | -----------------------------: | -------------: | -----------: | ---------------------------------------: |
| [F16.2 baseline](eval-results.jsonl)    | 31/40 (77.5%) |                              0 |          1.725 |     2,733 ms |                                $0.048882 |
| [F16.3 rerun](eval-results-f16.3.jsonl) |   34/40 (85%) |                              0 |          1.825 |     3,593 ms |                               $0.0310005 |

All three gains came from “chicken biryani for two”. In Mumbai, Hyderabad and Chennai, Genie previewed the two portions and placed the simulated order after a separate yes. In Delhi and Pune there was no match. Genie asked before broadening the search.

Both runs used `gemini-3.1-flash-lite`, the signed-in chat API, MCP and Docker PostgreSQL. Mean latency increased by 860 ms. Failed attempts add waiting time and have unknown API cost. See the [comparison and retry counts](evaluations.md#f163-comparison) for the six remaining misses and the limits of these measurements.

Stop the development watcher and run `pnpm gemini:verify` before `pnpm run eval --all` with Docker and a Gemini key. Use `pnpm eval:smoke` for a quick check or `pnpm run eval --intent 8` to reproduce the Mumbai case. Live runs consume API quota and return a nonzero exit code if any case misses its target.

## Try discovery

This PowerShell example creates a fresh evaluation profile, then searches the catalogue with its bearer token.

```powershell
$base = 'http://localhost:3000'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$login = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{ Authorization = "Bearer $($login.token)" }
Invoke-RestMethod -Uri "$base/api/restaurants?max_price=300&min_spice=3&max_eta_minutes=30" -Headers $headers
Invoke-RestMethod -Uri "$base/api/restaurants/R001/menu" -Headers $headers
```

In an MCP client, choose **Streamable HTTP**, use `http://localhost:3000/mcp` and supply the token from `$login.token` as a bearer credential. Tokens expire after 24 hours. Use the same paths on the deployed origin. The endpoint requires bearer authentication even if a session cookie is present.

In MCP Inspector, edit the server and open **Custom Headers**. Add `Authorization` with the value `Bearer <token>`, save and reconnect. Leave OAuth Settings empty. If Inspector tries to register at `/register` after a 401, check that the first request sends the header and that the token came from the same environment.

| Tool                 | Example arguments                                      |
| -------------------- | ------------------------------------------------------ |
| `search_restaurants` | `{"max_price":300,"min_spice":3,"max_eta_minutes":30}` |
| `get_menu`           | `{"restaurant_id":"R001"}`                             |

Both support `query`, `diet`, `veg_only`, `allergens`, `min_price`, `max_price`, `min_rating` (restaurant), `min_spice`, `max_spice` and `max_eta_minutes`. Search also accepts `city`, `cuisine` and `limit` (1–20, default 10). Send allergens as an array in MCP or a comma-separated list in REST. A request can narrow the saved constraints. Prices are rupees. The [architecture notes](../ARCHITECTURE.md) describe ETA assumptions.

For multiple portions, call `search_restaurants` with `{"query":"paneer biryani","quantity":10,"max_total":400}`. Quantity defaults to one and `max_total` can only tighten the saved budget. A `budget_warning` with `code: BUDGET_EXCEEDED` asks the client to clarify before editing the cart. It grants no checkout approval. A fresh evaluation profile defaults to ₹1,000 if its budget is omitted, matching the local runner. The web profile still requires an explicit budget.

## Try an order

Start with the Bengaluru profile in [Try discovery](#try-discovery). Use the same bearer token throughout. In Inspector, try these steps with the local server.

| MCP tool        | Example arguments                         | REST equivalent                     |
| --------------- | ----------------------------------------- | ----------------------------------- |
| `add_to_cart`   | `{"dish_id":"D0001","quantity":1}`        | `POST /api/cart/items`              |
| `view_cart`     | `{}`                                      | `GET /api/cart`                     |
| `preview_order` | `{}`                                      | `POST /api/orders/preview`          |
| `place_order`   | `{"confirmation_id":"<ID from preview>"}` | `POST /api/orders`                  |
| `track_order`   | `{"order_id":"<ID from placement>"}`      | `GET /api/orders/:order_id`         |
| `cancel_order`  | `{"order_id":"<ID from placement>"}`      | `POST /api/orders/:order_id/cancel` |

Show the preview and wait for the user's yes before placing the order. IDs expire in five minutes. A new preview, profile save or cart edit invalidates the previous confirmation. Only cancel on request, within the first 45 seconds of the simulation. REST accepts a web session or bearer token. Omit IDs from JSON bodies when they appear in the path.

For the ₹500 example, one D0001 costs ₹343. A second would exceed the budget, so the first stays in the cart. A cart holds one restaurant and up to 99 units per dish.

External MCP clients can pass `max_total`, `max_eta_minutes`, `diet`, `allergens`, `min_spice` and `max_spice` on `add_to_cart`, `update_cart_item` or `preview_order`. Search is read-only. Pass any order limits again on the first edit or review. For example, with a ₹1,000 profile, add `{"dish_id":"D0005","max_total":600,"allergens":["peanut"]}`. Two portions cost ₹572. A third fails even on a new connection. The stricter limits apply until the cart is emptied or placed. The saved budget stays ₹1,000.

- `update_cart_item` or `PATCH /api/cart/items/:dish_id` sets the absolute quantity or swaps dishes. Try `{"dish_id":"D0001","replacement_dish_id":"D0005","quantity":1}`. A failed swap preserves the original cart.
- `remove_from_cart` or `DELETE /api/cart/items/:dish_id` removes a line. Try `{"dish_id":"D0005"}`. Preview again after edits.

Above ₹2,000, the first approved placement returns `SECOND_CONFIRMATION_REQUIRED` without an order. Ask again. Only after a second yes, repeat `place_order` with the same ID and `"confirm_high_value":true`. The saved budget still applies.

REST returns 400 for invalid inputs, 401 for missing credentials, 404 for missing or foreign orders and 409 for business rule conflicts. MCP reports failed tool calls with `isError`. Check the placement status before announcing success.

## Web account API

Use a cookie-preserving client for signup, profile edits and login. No shared test password is required.

When reading or saving a profile with a session cookie, the browser can send the expected user ID in `X-User-Id`. A mismatch returns HTTP 409. Recheck the session and discard the previous shopper’s draft before continuing. See [account changes during setup](../ARCHITECTURE.md#account-changes-during-setup).

| Method and path                | Body or behavior                                                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/demo`          | Send `{}` while signed out. Starts a private demo with a sample profile. Five attempts per minute per client IP.                  |
| `POST /api/auth/sign-up/email` | JSON with `name`, `email`, `password`. Starts a session.                                                                          |
| `POST /api/auth/sign-in/email` | JSON with `email` and `password`                                                                                                  |
| `PUT /api/profile`             | Full evaluation profile plus required `address` and optional paired `lat`, `lng`. Omitted coordinates reset to the city fallback. |
| `GET /api/profile`             | Current session or bearer profile                                                                                                 |
| `POST /api/profile/token`      | Issue a new MCP token and invalidate the previous one                                                                             |
| `POST /api/auth/sign-out`      | End the browser session                                                                                                           |

Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Supply a positive integer budget, a supported city and an allergen array. Canonical allergens are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy` and `tree_nut`.

## Checks

Run the end-to-end suite against a migrated, seeded local database. It uses temporary identities and an official MCP SDK client on a loopback port.

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

`pnpm format` applies formatting. [CI](../.github/workflows/ci.yml) also migrates a fresh PostgreSQL service, seeds twice and verifies the catalogue. The workflow runs on pushes and pull requests to main.

Run [`pnpm account:verify`](#verify-the-account-journey) separately for the local desktop and mobile Chrome checks.

Run `pnpm --dir backend test:e2e auth-rate-limit.e2e-spec.ts` for the [auth rate-limit tests](../backend/src/modules/identity/auth-rate-limit.e2e-spec.ts). Empty forms exercise the limiter without creating accounts. The tests simulate Render headers locally.

With the local server running, use `pnpm mcp:verify http://localhost:3000` to exercise all ten tools via the official SDK. It checks every input and output schema for array-valued `type` fields, including nested cart items. This standalone check creates a fresh evaluation profile and a simulated order, then cancels it. The profile and cancelled order remain in the selected database.

To repeat the [schema check](../ARCHITECTURE.md#why-the-cart-schema-uses-anyof) manually, reconnect Inspector and refresh the tool list. Open **Schema portability** on `view_cart` and `place_order`. Look for separate string and null branches under `anyOf` on `restaurant_id`, `restaurant_name` and each item's `restriction`. The **destructive** label on placement and cancellation is intentional.
