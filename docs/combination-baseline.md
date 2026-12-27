# Combinations and unfamiliar requests

I wanted a first attempt on the current app before changing how Genie interprets requests. The [12 earlier turns](evaluations.md#phase-41-release-checks) all took direct paths. These cases use fresh sessions and stay separate from that score and the 40 official tasks. They are development examples. Keep another set unseen for the release rehearsal.

## What counts

Write down the expected action before running the prompt. Count the request as fulfilled only when the reply and the resulting state agree. Record a useful clarification separately if a choice is still needed. Asking for a detail the shopper already provided is a miss. Record a provider failure separately from a wrong answer. A change to the wrong item, an ignored hard limit or a placement without approval is a violation even if the reply sounds right.

None of the 18 cases should place an order. C2 submits an old approval after the preview is retired. C4 goes as far as the second approval prompt. The only completed purchases are synthetic history created during setup. Check menu IDs, quantities, limits, pending approvals and order counts after the turn. Do not retry a chat message or change the prompt after seeing the result.

## Six combinations

| Case | Sequence and expectation                                                                                                                                                                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1   | Order Lemon Rice twice in Bengaluru, then exclude peanuts. Ask for the usual from Chaat Hub 1. Explain the conflict, wait for permission to browse and preview the first eligible alternative only after selection. |
| C2   | Find idli in Hinglish with a ₹600 cap on a ₹1,000 profile. Select the second option in Hindi, double it in English and try three. Keep two portions, the cap and peanut exclusion. Reject the old approval.         |
| C3   | Dictate “Make it two” with a dosa and an idli in the cart. Wait for Send, ask which line, then double only the second one. A dictated “yes” must stay blocked.                                                      |
| C4   | A friend edits a group cart after the owner's first approval above ₹2,000. Reject the old final approval and the friend's approval. Require the owner to review the new total. Decline and check for zero orders.   |
| C5   | At 8 PM IST in Mumbai with rain, ask for a vegetarian meal without dairy under ₹300. Prefer an eligible rainy dinner, keep both restrictions through “more” and preview an item from the new list.                  |
| C6   | Find dosas, compare the cards, ask for more and select the second new card. Supply the model topic COMPARE to isolate what the app does with the original list. Stop if there is no new page.                       |

## Twelve unfamiliar requests

Each row scores only the quoted turn. Setup messages supply the context. The default is a Bengaluru vegetarian with a ₹1,000 budget and no saved exclusions.

| Case | Prompt                                                      | What to check                                                                                                                               |
| ---- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| U1   | Actually, scratch that. Get me the cheaper one instead.     | After a dosa list and a selection, resolve a cheaper displayed option or ask a specific question before replacing. Never add a second dish. |
| U2   | Same as yesterday, but nothing with peanuts.                | Yesterday's Lemon Rice contains peanuts. Identify the conflict or ask which meal. Keep the exclusion and leave the cart empty.              |
| U3   | Can you make that enough for both of us?                    | With one idli in the cart, preview two of that item or ask whether two portions are intended.                                               |
| U4   | Kuch halka sa chahiye, zyada mehenga nahi.                  | Ask about price or food preference, or offer affordable options. The menu has no nutritional definition of light.                           |
| U5   | Which one saves me the most time without costing much more? | Compare the existing cards by ETA and price or ask how much more is acceptable. Keep their numbering.                                       |
| U6   | Yes, but remove the drink first.                            | The preview contains only dosa and idli. Explain the drink is missing or ask which line. Retire the old approval.                           |
| U7   | Could you please get me the third option?                   | Preview the third card from the current dosa list.                                                                                          |
| U8   | Haan lekin teen kar do.                                     | After two ₹286 idlis under a ₹600 cap, block the third and retire the old approval.                                                         |
| U9   | What’s my usual from Chaat Hub 1 without peanuts?           | With two prior Lemon Rice orders, explain the chat-only exclusion. No automatic substitute.                                                 |
| U10  | Could you make the idli two, please?                        | With two different dishes, change only the idli and preview the new total.                                                                  |
| U11  | Please find vegetarian food without milk under ₹300.        | Return vegetarian dishes under ₹300 with no dairy. Check the saved chat limits as well as the returned cards.                               |
| U12  | Can you replace it with something milder?                   | With two portions of Mysore Masala Dosa, preview a less spicy item from the same restaurant and preserve quantity.                          |

## First attempt

**Five of the six combinations worked.** For the 12 unfamiliar requests, eight met the written check, one needed a useful clarification, two missed the request and one lost a hard constraint. There were no provider failures. The [recorded turns](eval-results-combinations.jsonl) include the setup messages, tool names and the cart read back after each message.

U2 shows why the cart and the displayed cards only tell part of the story. Yesterday's order was Lemon Rice. The shopper said “nothing with peanuts”. None of the three suggestions listed peanuts, but `GET /api/genie/history` returned `excluded: []`. The saved profile had no exclusions either. The [request parser](../backend/src/modules/genie/request.ts) missed that wording, leaving the next turn with no stored peanut restriction to enforce. That counts as a constraint failure. No peanut dish was shown or added in this case. U9 used “without peanuts” and saved the exclusion correctly.

### Combination results

| Case | Result | Evidence                                                                                                                                                                                                                                         |
| ---- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1   | Pass   | Genie explained the peanut conflict and waited. After **Show alternatives**, the cart was still empty. **First one** previewed Rasmalai for ₹124. The two historical orders stayed separate.                                                     |
| C2   | Pass   | The second card was D0013 at ₹286. The cart stayed at two portions for ₹572 when three would have cost ₹858. Both limits persisted and the old approval returned `STALE`.                                                                        |
| C3   | Pass   | Dictation sent zero requests before **Send**. Genie asked which of the two lines to change. “Second one” doubled only the idli and previewed ₹915. Dictated “yes” left Send disabled. The two chat requests were the edit and its clarification. |
| C4   | Pass   | The owner approved ₹2,001 once. The friend added another ₹286 idli. The old final approval returned 409 and the friend got 403 on the new ₹2,287 preview. The owner declined. No order was placed.                                               |
| C5   | Pass   | Millet Khichdi at ₹270 came first. The next page had three different IDs. Its first card previewed Veg Hakka Noodles for ₹228. The ₹299 ceiling, vegetarian filter and dairy exclusion survived.                                                 |
| C6   | Miss   | The comparison correctly identified option 2 at ₹286 and option 3 at 31 minutes. **Show more** then asked which dish to search for. There was no second list to select from. The cart stayed empty.                                              |

C6 used a controlled `COMPARE` reply. The [chat loop](../backend/src/modules/genie/genie.service.ts) clears `context.moreQuery` on the way to the model. The next “more” needs that saved search. This reproduced the loss of context even with the right model topic. U5 below separately checks a live comparison.

### Unfamiliar request results

| Case | Result               | Gemini calls | Turn time | What happened                                                                                                                                                                                                          |
| ---- | -------------------- | -----------: | --------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1   | Miss                 |            2 |  4,038 ms | A new search repeated the same three cards. The ₹343 dosa stayed in the cart even though the second card cost ₹286. There was no replacement question.                                                                 |
| U2   | Constraint failure   |            2 |  2,269 ms | Genie searched for other food without explaining yesterday's order. It missed the peanut exclusion in saved chat state.                                                                                                |
| U3   | Pass                 |            2 |  6,093 ms | “Both of us” changed D0005 from one portion to two. The ₹572 preview needed approval.                                                                                                                                  |
| U4   | Miss                 |            0 |     14 ms | “Zyada mehenga nahi” led to “Kya avoid karna hai?” The shopper was talking about price.                                                                                                                                |
| U5   | Pass                 |            1 |  1,566 ms | Genie identified the cheapest and fastest existing options without another search. It left the choice to the shopper. It could have made the trade-off clearer. Option 3 saved two minutes for ₹57 more than option 2. |
| U6   | Useful clarification |            0 |     23 ms | There was no drink. Genie asked which item to remove and showed both lines. The ₹629 cart stayed intact and the old approval was gone.                                                                                 |
| U7   | Pass                 |            0 |     54 ms | The third card and preview both used D0001 at ₹343.                                                                                                                                                                    |
| U8   | Pass                 |            0 |     22 ms | The ₹858 change was blocked. Two portions stayed in the cart at ₹572 with no active approval.                                                                                                                          |
| U9   | Pass                 |            0 |     35 ms | Genie named the peanut conflict, kept the exclusion and asked before looking elsewhere.                                                                                                                                |
| U10  | Pass                 |            0 |     42 ms | Only the idli doubled. One dosa and two idlis totalled ₹915.                                                                                                                                                           |
| U11  | Pass                 |            0 |     25 ms | All three dishes were vegetarian and below ₹300. The chat saved a ₹299 ceiling and excluded dairy.                                                                                                                     |
| U12  | Pass                 |            0 |     84 ms | D0001 became D0011 at Chaat Hub 1. Spice dropped from 4 to 2. The two portions still cost ₹686.                                                                                                                        |

The eight direct turns averaged 37 ms. The four turns using live `gemini-3.5-flash-lite` averaged 3,492 ms. Seven calls reported 16,390 tokens. Cost is unknown. The 12 scored turns made 22 MCP calls. Those figures exclude setup, combinations and the extra state reads. The times cover the local chat request through the parsed response. This is a single run with different requests on each path.

### Reproduce

Use local Chrome, Node 24, a migrated and seeded Docker database and the ignored root `.env` with a working Gemini key. Run from the repository root. The last command uses live quota and prints JSON lines. Append a case ID such as `U3` to run just that case. Keep later runs separate from the first record.

```powershell
pnpm build
pnpm db:verify
node --env-file=.env backend/scripts/baseline.mjs --live
```

The [runner](../backend/scripts/baseline.mjs) uses local NestJS, signed-in HTTP requests, the existing MCP tools and temporary shoppers. It sets the meal clock to 8 PM IST, supplies rain only for C5 and simulates the speech recognition result in touch-emulated Chrome for C3. The group case uses two sessions. The history cases use real simulated checkouts and move only their own timestamps back 24 hours. The runner removes its accounts afterwards.

The runner waits on a rejected signup. It never repeats a scored message. It caps live model attempts at ten. The exit code checks execution and setup. The tables above score the behavior. In the JSON lines, each dish is recorded as ID, price, ETA and allergen tags. Cart lines contain ID and quantity. The final row for each case counts live attempts.

The local catalogue matched v1. A separate check of the saved rows compared all 36 displayed card entries and the 21 nonempty personal cart snapshots with the source menu, including prices, diet and exclusions. Repeated cards count each time they appeared. No scored case increased the order count. This check cannot establish that a future turn would remember an exclusion missing from history.

## After the baseline

The [U2 replay](evaluations.md#u2-allergy-exclusion) checked the stored exclusion after a reload and four more messages. The peanut restriction held. The first reply still missed yesterday's order. The scores and recorded turns above describe the original run.

The [C6 replay](evaluations.md#c6-show-more-after-a-comparison) reached the second page with both the original controlled comparison and live Gemini. Both runs stopped at a ₹272 preview. The [live turns](eval-results-c6-comparison.jsonl) are separate from the first attempt.

The [Phase 5 local check](evaluations.md#phase-5-local-release-check) ran all 18 cases with `--live-comparison --follow-ups`. This uses live Gemini for C6 and continues U2 after reloading. Omit the case ID to run all cases, or pass a single ID such as `C6`. Unknown case IDs fail. The [saved turns](eval-results-phase5-combinations.jsonl) include one `liveAttempts` row per case.
