# Phase 5 local walkthrough

I wanted one pass through the app as a new shopper before pushing this build. These boxes are for manual checks. The [automated results](evaluations.md#phase-5-local-release-check) are separate. Use test details throughout. All orders are simulated.

## Start here

From the repository root, with the usual local `.env` pointing at Docker, run `pnpm db:up`, `pnpm db:verify` and `pnpm dev`. This assumes the [local database is already migrated and seeded](../README.md#run-locally). Open [Twiggy Genie](http://localhost:5173/) in Chrome. Use a normal window and a private window for different shoppers. Two ordinary tabs share a login.

Start each independent check with an empty cart and no earlier chat filters. **New chat** clears request limits and keeps the cart. Remove leftover items separately. Use **Clear chat** and confirm to remove messages. Sign out and choose **Try demo** again when you need a new shopper with no past orders. In development the line below a new reply shows the model call count.

## First visit and checkout

- [ ] **Two visitors.** Choose **Try demo** in both windows. Each starts in Bengaluru with Vegetarian, ₹600, Peanuts excluded and an empty **Recent orders** list. Leave one window open while ordering in the other. Check the first screen and the mobile cart at 390 × 844 or 360 × 740. The draft and Send button should be reachable without horizontal scrolling.
- [ ] **Find a dosa and compare.** Each starter should only fill the editable draft. Send **Find a dosa**, then “Which of those is better value?” Compare the option numbers, prices and ETAs with the original cards. Reload. Choose **Show more** and look for three new dosas. Reload again and type “Second one”. Check the dish ID, price and restaurant against the second card on the latest page.
- [ ] **Edit and decline.** Use **+** and **−**. Check the quantity, total and remaining budget. Decline, reload and check the item is still there. An old preview cannot place the order. Remove the item. Repeat the comparison with “Help me choose” and typed “more” to try the direct path.
- [ ] **Change direction.** After a dosa search, send “Find me something other than dosa” and tap **Show more**. Both pages should exclude dosa. Ask for a dosa again. The saved peanut exclusion must still apply.
- [ ] **Cart approval and Clear chat.** Add an item, review in the cart and decline in chat. Both approve buttons should disappear. Review again, then clear the chat and reload. The cart stays. A bare “yes” cannot place it. Review again, approve from the cart and check for one receipt. Clear chat once more and confirm that the receipt remains.
- [ ] **Spicy under ₹300.** Start a fresh demo. Send the starter with the local Gemini key configured. Check the wait message if the request takes time, actual tool activity and the card reasons. Every suggestion must be vegetarian, below ₹300, spice 4 or 5 and free of the peanut tag. The cart stays empty. The exact dishes can vary.
- [ ] **Try Hinglish.** In a fresh demo, send the starter, then “Dusra wala add karo” and “Do kar do”. Expect ₹286 then ₹572, leaving ₹28. “Teen kar do” would cost ₹858. Check that two portions remain and the approval has gone. Ask for “checkout”, then say “Haan” in text. No order should be placed.
- [ ] **Offline approval.** Review again. In DevTools → Network choose **Offline**, then press **Place order**. Look for one message that nothing was sent. Reconnect and check **Recent orders**. There should be no new receipt or automatic approval. Review again and use a typed **yes** or the approval button once.
- [ ] **Track and recover.** Check the receipt, quantities, total and reference in **Recent orders**. Choose **Track order**, reload and check the same order. The other window should still have its own chat, cart and receipts. The list shows up to five orders, including cancelled ones. Sign out and start another demo to check isolation again.

## Restrictions and approvals

- [ ] **Regular account.** Sign up with test details, complete setup and edit preferences. Sign out and sign back in. Check the saved profile and restored cart. A signed-out visitor should see the sign-in page.
- [ ] **New chat.** On the ₹600 Bengaluru demo, send “Find idli under 600” and “Second one”. Look for **Chat limit ₹599** and ₹313 left. Choose **New chat** with the review open. The same ₹286 cart should leave ₹314. The old conversation should stay readable, with no active approval. Reload and check again. Use **Clear chat** when you want the messages deleted.
- [ ] **Chat allergy.** Use Bengaluru, Vegetarian, ₹1,000 and **no saved exclusions**. Send “Same as yesterday, but nothing with peanuts.” Reload and send “Order lemon rice”. Genie should name the peanut conflict and keep the cart empty. Try **Show alternatives** and **Show more**. Check each card and the unchanged profile. The demo's saved peanut exclusion would hide a failure here. With no order yesterday, expect a clarification. With only Lemon Rice yesterday, expect a peanut conflict on the first turn.
- [ ] **Unavailable items and swaps.** Use Delhi, Non-veg, ₹300, excluding dairy, gluten and tree nuts. Try “Find a dosa” and **Show alternatives**. Check that browsing leaves the cart empty. Send “Kung Pao Chicken”, “Second one”, then **Decline**. Check the ₹277 cart stays put until **Replace item** is selected. Review the new ₹184 total before deciding.
- [ ] **Both sides of ₹2,000.** Use Pune, Vegetarian, ₹2,100 and no exclusions. Send “Order 21 peanut chikkis”. Approve once. The ₹2,100 order must still be waiting for a second approval with no receipt. Decline, send “Make it 20” and check the ₹2,000 preview. One approval should now create exactly one order.
- [ ] **Impossible budget.** With an empty cart, Pune, Vegetarian and ₹400, send “order 10 paneer biryanis for the office”. Expect a ₹40 per-portion warning and a quantity question. There should be no checkout prompt.

## Memory, context and sharing

- [ ] **My usual.** Use a fresh Delhi account, Non-veg, ₹300 and no exclusions. Ask “My usual” before ordering. Place the ₹231 Kung Pao Chicken from Royal Point 3 in two separate orders. Leave both uncancelled. Ask “My usual from Royal Point”. Check the count, price and empty cart. Ask for “My usual from Royal Point but cheaper”. Check any suggestions against the same restaurant, quantity and current price. Save Peanuts as an exclusion and try again. Genie should explain the conflict.
- [ ] **Time and weather.** Use Mumbai, Vegetarian, ₹600. Try “Suggest a meal”, “Suggest dinner”, “Suggest something for this weather” and “Find biryani”. The first uses India time. Explicit requests take priority. Look for Open-Meteo attribution when weather influences the order. Ordinary conditions or a timeout can leave the meal suggestions unchanged.
- [ ] **Voice.** In a supporting browser use **Speak** with “Find idli”, correct the draft and send. Compare **Listen** with the cards and try **Stop**. On a fresh preview dictate “yes”. Send and Enter must stay blocked. Clear the draft, then decline. Deny microphone access and verify typing still works. Use sample speech only. The browser may use a remote speech service.
- [ ] **Two-person group.** Use two Bengaluru shoppers. The owner needs at least ₹1,500. Start a ₹1,500 group at Chaat Hub 1, add the ₹343 Mysore Masala Dosa and copy the link into the other window. Join as a friend with a ₹600 budget and Peanuts excluded. Lemon Rice should be absent from the friend's menu. Add one ₹286 Idli Sambar. Wait for ₹629 on the owner's screen and review.
- [ ] **Change an open group preview.** Increase the friend's idli to two. The owner's previous approval must expire. Check ₹915 and require a fresh review. Repeat the offline click as the owner, reconnect and refresh. Only the owner can approve, track or cancel. After approval, check for one group receipt on the owner's account, none on the friend's account and unchanged personal carts.

## Before pushing

Stop if you see a cross-account leak, an excluded dish, a wrong cart change, a duplicated order or a placement without the required approvals. Record the profile settings, prompt, expected result, actual result and any request reference. Keep credentials, invite links and addresses out of the report.

Review `git status --short --untracked-files=all` and the staged diff. Include new source files, test helpers, migrations 0004 through 0006, their snapshots, the journal and the README screenshots. Keep local settings out. After push, wait for CI on the exact revision before following the [manual Neon and Render steps](staging.md#5-release-a-schema-change).
