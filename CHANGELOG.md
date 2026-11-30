# Changelog

## 1.0.7 - November 2026

Keshi in Chinese, a Pearl price alert, the history as a file, Gate in the price comparison, and the corrections asked by the November 29 review. Same keys, same addresses, same fees. This is the version that follows 1.0.6 on the Store. Earlier test packages also carried the number 1.0.7: only the package named below, with the hash below, is this release.

Removed since the test packages
- Keshi swap (Pearl against USDT, testnet only) is taken out of the wallet. It will be tested in a separate testnet build, and comes back only once its recovery, finality and secret handling are reviewed. With it go its two hosts (swap.keshiwallet.com and the Robinhood Chain testnet server), and the one case where the background signed something: the background signs nothing again.
- Buying and selling through NEAR Intents, which was switched off, is taken out too, with its fee settings.
- On the testnet, Buy and Sell say again that practice coins cannot be traded.

Written down before it is sent
- A bridge deposit (Pearl to wPRL) is listed under "Your crossings" from the moment it is signed, before the Pearl network sees it. If the answer is lost or the window closes, the payment is still listed and followed. A clear refusal by the network removes the line; an unclear answer leaves it, marked "Keshi could not confirm this payment went out", and the message says to check Activity before sending again.
- The return (wPRL to Pearl) is recorded the same way before Ethereum sees it.
- The swap that ends a "Buy with USDT" is recorded with its purchase before it is sent, no longer just after.
- An Ethereum transaction whose record cannot be saved on the device is not sent at all. Until now it was sent anyway.
- Selling or buying on Uniswap: once the amount typed changes, the price read for the previous amount can no longer be signed. The button waits for the new price, and the amount is checked again at the moment of signing.

Say what is known, no more
- Activity, Export CSV: before the download, the screen says what the file holds for each chain: complete, the most recent part only, or missing (Ethereum could not be read, or is switched off). It also says that amounts are written in full even when "Hide amounts" is on. The words "whole history" are gone.
- Price alert: a price reached is kept until its notification is really shown. If the browser cannot show it, Keshi tries again every minute for six hours. Settings no longer says "Watching" for an alert that is done: it shows the price reached and when. The text says that alerts need the browser to be running and that a brief touch between two readings can be missed.
- New wallet: "this wallet has never been used" becomes "no payment was found on this wallet's first addresses", which is what is checked.
- Mining: "Real yield" becomes "Payouts vs. today's estimate".

Ethereum history
- Activity, Ethereum history: when the public explorer (Blockscout) answers with a server error, Keshi tries once more before giving up. If only its third list fails (ETH paid out by contracts), the rest is shown and said to be incomplete, instead of no Ethereum history at all. The requests no longer end with a stray "?" or "&". The message names Blockscout and says to try again.

Speed
- Faster tabs: Wallet, Swap and Activity keep their last figures in memory while the popup is open, so coming back to a tab shows them at once (assets, price curve, Ethereum balances and history) and refreshes them behind. Until now each visit drew the tab again from nothing and waited for the network. What is kept is per wallet and network, and is forgotten when the wallet is locked or the popup closes. A swap's price is still asked fresh every time.

Your choices stay yours
- "Check Ethereum automatically", once off, stays off. Opening Swap, Bridge, Buy with USDT or Receive ETH still reads Ethereum for that screen while it is open, but no longer turns the setting back on.
- With "Hide amounts" on, the bars of the mining chart no longer show the exact amount when the pointer rests on them.
- The hint about hidden balances points to Settings > Display, where the setting is.
- Chinese: a wallet's name in the wallet picker is never rewritten. Named Chinese system fonts are listed first, so Chinese text is drawn on systems whose default font has no Chinese glyphs. Keshi ships no Chinese font: a system with none installed still shows boxes.
- Terms screen: the box to tick and the two buttons stay in view while the five points scroll.

Not changed in this version, and why
- A first bridge deposit address is still confirmed by comparing it by eye with pearlbridge.xyz: PearlBridge is the only source of that address, so Keshi has no independent one to check it against.
- The option to swap USDT when LI.FI reports a purchase complete but Keshi cannot find the matching transfer is kept, with its warning: taking it out would leave that USDT with no way to wPRL from the same screen.
- The fees charged by the LI.FI relay are set on the relay, not in this package.

Permissions
- No new permission. Compared with 1.0.6, Chrome's build can also reach api.gateio.ws (Gate's public prices); Chrome shows no new warning for it.

Chinese, a price alert and the history as a file
- Keshi in Simplified Chinese, for the whole wallet. The screens follow the browser's language (Chinese, or else English), and Settings > Display > Language chooses one. Every screen, the wallet's own messages and the notifications have their Chinese text. What Keshi did not write stays as it is, in any language: news headlines, the names of pools, exchanges, tokens and wallets, a server's own error text. A sentence the phrasebook does not know is left whole, in English: never half in each language. In English nothing is installed and the screens are drawn exactly as before.
- What is never rewritten, whatever it says: the message a site asks to sign, the site's name, addresses and transaction IDs, recovery words, the two-step setup key, anything typed in a field, and what fills a hole in a sentence (an amount, a name). The word ERASE is typed as it is. Translations are put in as text only, and a text with holes is matched in one pass, so a very long text from outside cannot stall a screen.
- Pearl price alert (Settings > Alerts, mainnet): a price above and a price below. One notification when Pearl reaches one of them, and that alert is then done. It works with Keshi closed or locked: while an alert is set, the background reads Pearl's public price about every five minutes (SafeTrade's last trade, or CoinGecko's figure when SafeTrade does not answer). Nothing is asked when no alert is set. Only the two prices are kept, outside the encrypted storage: they say nothing about the wallet.
- Activity: "Export CSV" saves the history as a spreadsheet file, made on the device: every Pearl payment Keshi read for the wallet and every movement of its Ethereum address, one line each, suspicious entries marked. Every cell is a fixed word, a date, a number or a checked address or transaction ID, so nothing in the file can run as a formula.
- Gate's public prices: Chrome's build now names api.gateio.ws among the hosts it may reach, so the price reads whatever headers Gate sends. Chrome shows no new warning and does not disable Keshi on update: the content script already covers every https site, and Chrome compares warnings, not lists. Firefox's build is unchanged.
- The Chrome Web Store title is now "Keshi Pearl (PRL) Wallet". The summary and the fees are unchanged.
- No new permission. The price alert uses safe.trade and api.coingecko.com, which Keshi already reached.

Also
- The real marks of USDT, USDC, SOL, BTC, BNB and DAI, from the CC0 "cryptocurrency-icons" set, wherever Keshi shows those coins.
- Relay (relay/worker.js): it asked Cloudflare never to follow a redirect with an option Cloudflare does not support, so every request through it failed, LI.FI's included (Buy with USDT). It now uses the supported option and refuses a redirect itself.
- Selling wPRL on Uniswap now pays out ETH or USDT, your choice ("Receive ETH" / "Receive USDT"). The route signed always pays what you picked: a price read before you switched is never used.
- Bridge: "Planning to sell it afterwards?" shows what the wPRL would fetch in ETH and in USDT, and when it arrives you can sell it for either in one tap, after checking the price.
- Bridge and Swap: a Max button. To Ethereum, Max is everything spendable less Keshi's fee and the Pearl network fee; back to Pearl and in Swap, all your wPRL, or your ETH less what the swap's own fee needs.
- First crossing to an Ethereum address: the check stays, and can now be done. Buttons copy your Ethereum address and the deposit address and open pearlbridge.xyz, and the bridge form (amount and address only) is kept 15 minutes, since the wallet's window closes when another page is clicked.
- Selling for USDT on Uniswap: if Uniswap has no USDT price for your amount, the sale goes back to ETH and says so. The Uniswap line shows which coin it pays.
- Bridge: the long fee text is folded under "How the fees work". Gate's line notes that it lists PRL as PEARL.
- Buy with USDT: once your USDT has been swapped to wPRL, a "Bring it home as PRL" button opens the bridge directly on the way back to Pearl.
- Buy and Sell on the mainnet: Gate joins BigONE, SafeTrade and Uniswap in the price comparison, with its own order book walked for your amount. Gate is reached for its public prices only (no account, no key), and you trade on Gate's own site, as on the other exchanges.
- Explore: a fork Pearl's code names "Fp8" is shown as "FP8".

## 1.0.6 - November 2026

Pearl Fortune workers read as the pool really answers, a payment alert, payouts in USDT at PearlHash, Peryn's 18 servers, a calculator with 40 cards, Pearl's releases, new exchanges and scheduled forks in Explore, and Keshi's terms shown once with an optional, anonymous wallet count. Same keys, same addresses, same fees, same permissions.

Mining
- Pearl Fortune workers showed 0 H/s, no time of last work, and "online" even when disconnected: the pool nests those figures per session, which 1.0.5 did not read. Each worker now shows the hashrate its miner reports, the hashrate the pool measured over 1 hour and 24 hours, its graphics card and miner version, when it connected and when it last sent work. A worker whose sessions are all stale is offline. Checked against the pool's answer for a farm of 221 rigs (16 November 2026), three of which are kept as a test fixture. The stop and hashrate alerts for Pearl Fortune rely on these figures and were unreliable before.
- Payment alert, next to the worker alert in "My miner": a notification when PRL arrives on the address you follow, even with Keshi closed or locked, while Chrome is running. Keshi asks Pearl's public indexer once a minute what the address received; only the address is sent. When the address is one of the wallet's, the payment is announced once, as "PRL received on your mining address", not a second time as "PRL received". Any PRL sent to that address counts, so the notification does not claim it comes from the pool. On for a miner followed from 1.0.6; off, until ticked, for one followed before.
- PearlHash can pay in USDT (its Auto-Exchange): Connect offers "PEARL" or "USDT on Ethereum". With USDT, the username is AE- followed by the wallet's own Ethereum address, and the command is PearlHash's own. PearlHash sells the PRL and sends the USDT; Keshi holds nothing and takes no fee. The terms shown (paid in batches from the equivalent of 5 PRL, with no fixed time promised; 0% auto-exchange service fee for now, separate from the pool's mining fee; exchange and network fees deducted) are PearlHash's, as its guide stated them on 11 November 2026.
- Peryn: its 18 locations as peryn.ai lists them (ten more: Chicago, St Petersburg, Toronto, Buenos Aires, Santiago, Warsaw, Moscow, Tel Aviv, Johannesburg, Sydney), all on 3333 and TLS 3443. "US West" is Silicon Valley, as Peryn names it. Peryn Miner's 1% dev fee on other pools is noted.
- Pearl Fortune: its Japan server, for third-party miners (8888) and its own miner (443). PPS is the default and PPLNS is set by the pool's administrators, as its guide says; 1.0.5 said the mode was chosen on its site.
- Profit calculator: 40 cards instead of 13, with RTX 20, more RTX 30/40/50 models and data-centre cards. Figures are those Pearl Fortune measured with its own miner (v2.4.0, November 2026), and are said to be the best case of one miner.

Explore
- Pearl's own node releases, read from its GitHub repository: "Pearl node v1.5.7 released: security release" appears the day it is published, marked major when the release is a fork or a security fix. The link is built by Keshi from the version number.
- Exchanges where PEARL starts trading: when an exchange appears among those CoinGecko lists for PEARL, "PEARL now trades on ..." shows for 30 days. The first reading only takes note of the exchanges already there.
- A fork scheduled in Pearl's code: when the main network's parameters (node/chaincfg/params.go on Pearl's master branch) hold a fork height ahead of the network, Explore says which, at what block, how many blocks are left and about when. When none is ahead it says so; when the file or the network's height cannot be read it says nothing.
- These read public pages only (api.github.com, raw.githubusercontent.com, CoinGecko, Pearl's indexer); nothing about the wallet is sent. Each may fail without stopping the news.

Home
- The price curve ends on the live price, the one the balance above it is valued at: the two figures showed a cent apart when the last candle was a few minutes old.
- What the balance gained or lost over the chosen period has its own line, "Your PRL over this period", instead of sitting unlabelled next to the price's percentage.
- Bridge tracking: a crossing in the "attested" step, a normal one, and a return trip the bridge reports as "unlocked", its word for finished, were shown as "Held for review by the bridge". They now read "On its way" and "PRL released". Display only: no crossing was affected. Checked against the states PearlBridge lists in its developer documentation.

Terms and privacy
- "Before you use Keshi", once, before the wallet: five points in plain words (your keys are yours alone, no warranty, outside services have their own terms, fees are shown before you confirm, no advice), and one box to accept them. They can be read again in Settings.
- "Help us count Keshi wallets?", asked on a second screen as a question with two answers of the same size ("No thanks" / "Yes, count me") and none chosen in advance: Keshi works the same after a no. After a yes, Keshi sends one signal a day at most to Keshi's own counter (stats.keshiwallet.com), holding only: Keshi's version, the browser's name, whether it is the first signal of the week, of the month and ever, and three numbers (wallets held, created and restored on this device). No address, no balance, no identifier, no time; the counter keeps totals per day and does not store the IP address. Settings > Privacy turns it on or off at any time; turning it off also forgets the numbers waiting to be sent. The counter's code is in relay/stats-worker.js.
- Security review of this version (test/audit-106.test.ts): a hostile pool answer (negative or absurd figures, markup in names, thousands of sessions) is bounded before it reaches the screen or the alerts; only a well-formed Ethereum address is ever written after AE-; a signal is built from bounded numbers whatever sits in storage, and only an exact tick turns counting on; the counter refuses bodies over 1 kB before reading them.
- The Bridge explanation says that PearlBridge has its own terms and sees the addresses of a crossing.

Unchanged
- No new permission: the extension asks for exactly what 1.0.5 asked for. The new addresses it may contact are Keshi's counter (only for those who answered yes) and GitHub, for Pearl's public releases and parameters in Explore.
- Keys, addresses, recovery phrases, fees, swaps, the bridge and Buy with USDT are untouched.

Bridge
- After the check, when PearlBridge's minimum applies, the quote says what it weighs on this amount (for 100 PRL: 4 PRL, 4%). The figures come from PearlBridge's own quote. The explanation of fees under the button is the one of 1.0.6, unchanged.
- A crossing on its way shows where it stands: "4 of 6 confirmations · about 6 min left", with a bar. The confirmations are those of your payment on Pearl, read from Pearl's indexer; the number to reach is the one PearlBridge's quote asked for; the time left is an estimate at Pearl's usual pace. Once the confirmations are in, the line says that PearlBridge is issuing the wPRL, or that its safety delay is running. The bar never shows a crossing as finished: only PearlBridge's answer does. While the Bridge screen is open, a crossing on its way is read again every 30 seconds.
- Arrival alert, best effort: a notification when the wPRL is issued (or the PRL released, on the way back), even with Keshi closed or locked, while the browser is running. A refund, a failure or a hold for review is announced the same way. While a crossing is on its way, Keshi asks PearlBridge's public API about it once a minute, with its transaction number only. For that, the transaction number and the direction of the crossing (no amount, no address) are kept outside the encrypted storage until it arrives, three days at most. It is on by default; the Bridge screen says so in one line, and its switch, with this explanation, is in Settings, Privacy. Turning it off forgets them at once. Notifications carry no amount.
- Selling after a crossing, with nothing to tick: when the wPRL goes to your own Ethereum address, the quote has a line to unfold, "Planning to sell it for ETH afterwards?", with what that wPRL would fetch on Uniswap at this minute (Keshi's swap fee included), what the sale costs in Ethereum fees, and a warning if your Ethereum address does not hold that ETH yet. Nothing is sold in advance and nothing is signed for later: once the wPRL is there, the Bridge screen offers "Sell it for ETH on Uniswap", which opens the usual sale with today's price for you to check and confirm.

Swap
- A simpler Swap screen. The bridge is offered once instead of twice: put forward under the amount when you want to sell wPRL and have none (or not enough), and as a quiet button at the bottom otherwise. The choice of direction and the amount come first; the note on Ethereum fees is shorter; the details (WETH, the 20-minute limit, who sets the fees) are folded under "Good to know". The 1% price limit and "a confirmed swap cannot be reversed" stay visible. Nothing changes in how a swap is quoted, checked or sent.

Send
- Max shows the amount instead of the word "Everything": what you can send once the network fee at the chosen speed is taken out, worked out the way the payment itself will be, with the fee named underneath. The review screen shows the same figure. On the ETH and wPRL send screens, Max shows what you hold. Nothing changes in how a payment is built or sent.

Changes made after an external audit of the release candidate (16 November 2026)
- The sale offered when a crossing arrives is tied to that crossing: it appears only once Ethereum itself shows the wPRL issued to your address by the transaction PearlBridge names, and for no more than that amount, the quote's net amount, or what you hold. wPRL you already held is never offered as "arrived".
- A crossing held for review is announced once and stays watched, so that its later arrival is announced too. A state Keshi does not know is shown as "State not recognized", not as a hold, and is asked about again. On the Bridge screen such crossings keep being read.
- An answer from PearlBridge is limited to 64 kB counted in bytes while it is read, before anything is decoded, and to fifteen seconds, on the Bridge screen as in the background. One round of questions runs at a time.
- A quote whose confirmation count or delay is not a plain number within bounds is refused instead of shown.
- The bridge is asked once more at the moment a crossing is paid: paused, over today's limit, other figures or another deposit address than at the check, and nothing is sent. Nothing goes on either if the amount or the address was changed while the bridge was being asked.
- Payment alert: an empty or broken answer of the indexer that still says "OK" is no longer read as zero (the next good answer was then announced as a payment). What is remembered is saved before a notification is shown, for the payment alert as for the bridge alert.
- Explore: when the first reading of the exchanges fails or comes back empty, the exchanges already there are no longer announced as new on the next reading.
- "Hide amounts" now also hides the amounts of past crossings and the holdings line on the Bridge screen, and Settings says what it covers. Settings also says that opening Swap, Bridge, Buy with USDT or Receive ETH turns "Check Ethereum automatically" back on.
- The switches for direction (Swap, Bridge) and speed (Send) announce which option is chosen to screen readers, and each crossing's progress bar is named.
- Wording: PearlHash's 0% is its auto-exchange service fee, separate from the pool's mining fee, and no payout time is promised. The arrival alert is described as best effort, and its transaction number as public.

Second round of changes after the same audit
- Buy with USDT: a route that first swaps your USDT on the starting chain is no longer signed, because what such a swap hands to its exchange cannot be read. Only a route that bridges the USDT itself is accepted; when LI.FI offers no such route, the purchase is refused with a message, and another amount or chain can be tried.
- Buy with USDT, second step: the step now checks for itself that the purchase is recorded as arrived. When LI.FI reports it as done but its arrival cannot be matched to a transfer on Ethereum, the swap needs an explicit tick, and says that it may be USDT you already held.
- One Ethereum operation at a time: while a swap, a purchase, a return through the bridge, a send or a conversion is being signed and sent, another one from the same wallet is refused, in this window and in any other Keshi window, so that two transactions are never prepared with the same number.
- A lasting record: every transaction Keshi signs from your Ethereum address, permissions included, is written down (encrypted) with its purpose and number before it is sent. Settings lists them, with what the chain says of each; one that is "not confirmed yet" may still go through.
- First crossing to an Ethereum address: the deposit address is shown in full and the payment waits until you tick that you compared it with the one pearlbridge.xyz shows. From the second crossing on, Keshi keeps to the recorded address.
- Keyboard: in the groups of options (period in Mining, where to trade, how to pay), the arrow keys, Home and End move between options, and Tab leaves the group.
- A thin scrollbar shows on screens that scroll.
- Mining: the estimate of what a pool would pay says that, when a pool has two payout schemes, the lower fee is the one used.

Known limits, stated by that audit and still true in this version
- Buy with USDT: Keshi reads who receives, on which chain, how much at least and which token is taken, and refuses routes that swap first. The arguments that are particular to each bridge inside LI.FI's contract are still not decoded. This is a gap in what is checked before signing, not a known way to lose funds.
- A permission that was given stays if the step after it fails; the screen says so, and the record in Settings shows it. Keshi does not take it back for you.
- The record and the one-at-a-time rule do not replace what the chain says: after a lost connection, a transaction is shown as "not confirmed yet" until a node knows it.
- PearlBridge's deposit address can only be compared with PearlBridge's own site: both come from the same service. The comparison catches an answer altered on its way to Keshi, not a fault at PearlBridge itself.
- The popup keeps its fixed width of 380 pixels; narrower hosts were not tested.
- No independent company has audited Keshi. The reviews so far are source reviews; none exercised funded transactions.

## 1.0.5 - 6 November 2026

Peryn, PearlHash, Pearl Fortune and LuckyPool in the Mining tab, followed like the other pools, a dot next to each pool that answers, Connect details and the cost after luck of each pool, a hashrate alert, and an EIP-7702 warning on Ethereum. Nothing else changes: same keys, same addresses, same fees.

Mining
- Peryn can be followed like Kryptex and HeroMiners, from its documented API (docs.peryn.ai, app.peryn.ai/api/v1): every worker, who is online as Peryn counts it (an accepted share in the last few minutes), the balance owed, and a notification when a worker stops, even with Keshi closed or locked. Only the payout address is sent, no account. The pool line shows what Peryn reports: hashrate, miners, payouts every 2 hours from 1 PRL, and its fee (1% on PPS+, the default, and on PPLNS).
- PearlHash can be followed too, from the page its site reads for one address (pearlhash.xyz/api/account): the workers connected right now, the hashrate, the balance as the sum of its movements, and a notification when a worker leaves the list. Its line shows the pool's hashrate and accounts from pearlhash.xyz/api/stats; the fee is as PearlHash announces it (1%). "Open PearlHash" opens that address's own page on the pool.
- Pearl Fortune can be followed as well, from the pages its Address Lookup reads (pearlfortune.org/api/v1): the rolling hashrate, the workers connected, the balance from the ledger, and the fee of the address's own payment mode (2% PPLNS or 4% PPS, as the pool reports them). Its line shows the pool's hashrate and blocks found in 24 hours.
- LuckyPool can be followed as well, from the pages its "Your stats" reads (pearl.luckypool.io/api): hashrate, 24-hour average, workers, balance (unlocked and locked) and paid, with the pool's fee; its line shows its hashrate, miners and 2-hourly payouts from 1 PRL, and its last two days of blocks give the luck. Connect lists its 19 servers, the three ports by rig size, solo and Nockchain merge-mining formats.
- "My miner" also shows the 24-hour average hashrate (Peryn, HeroMiners, Pearl Fortune, LuckyPool) and what the pool has paid so far (Peryn, HeroMiners, LuckyPool, Kryptex, PearlHash), when the pool reports them. Peryn's line shows its Founding Miners rate as Peryn announces it.
- Pools guide corrected from the pools' own pages. AlphaPool is no longer listed. The pool chooser in "My miner" has six pools on two rows.
- Pool status: a green dot next to each of the six pools when the pool's page answered Keshi just now, a grey one when it did not (which can be the pool, the network or this computer, so it is not called "offline"). Asked when the Mining tab opens and once a minute while it stays open. 
- Connect, next to Follow on every pool that can be followed: the pool's addresses by region (with the TLS port), your username with the worker name filled in, the password the pool asks for, each with a Copy button, a dot for the pool and, at Peryn, a dot per server as the pool reports it. Only what a miner needs to start is shown (the four nearest servers); More unfolds the other servers, one command line for the miner the pool documents first, and the pool's options, and a button opens the pool's own setup guide. The addresses are as each pool's site lists them, not read from the network, so the pool's guide (linked) is the reference if one moves.
- "Cost after luck" per pool: the fee the pool reported just now, plus how the pool's luck ran for everyone (blocks found against blocks its hashrate should have found) for PPLNS and PROP pools that publish their blocks (HeroMiners from its own 7-day effort, Pearl Fortune over a week, LuckyPool from its own 7-day effort, or its last two days of blocks when that page is missing). PPS and PPS+ pools pay per share, so their cost is their fee. It is a past, pool-wide figure, not a charge and not a promise of your own yield; a pool that did not report its fee gets no figure (the guide's range is never used as a number). Shown as "—" when the pool's hashrate should have found fewer than 20 blocks over the window, because the figure would be noise.
- What your hashrate would earn per day at each pool, fee taken, once you follow a miner: the same network figures as the profit calculator, pool by pool.
- A hashrate alert next to the offline alert: when a worker still mines but sits under 60% of its usual hashrate on two checks in a row (a card dropped out, a rig throttled), one notification however many workers it concerns, and another only after they are back over 80%. The usual hashrate is learned over the first readings; a worker connected less than 30 minutes ago, or one climbing back after a restart, is never a drop.
- A worker that leaves a pool's list of connected workers (PearlHash and Pearl Fortune list only those) is announced after the chosen delay, like an idle one: a reconnection that straddles a check is not a stop. Every worker of a farm, however many, is watched by the alerts; the screen lists the first thousand. A pool's answer is cut off at 4 MB before it is parsed, and every amount, name and list in it is bounded before it is read: a hostile or runaway answer is dropped, not waited for. A worker list the pool failed to send is "unknown", never an empty list, so no worker is reported stopped from a failed request.
- HeroMiners hashrates are read in the pool's unit (2^32 hashes): a followed miner showed a few kH/s instead of its real TH/s or PH/s before. Its pool fee is read for the real-yield figure, its line shows its real hashrate, miners and hourly payout, and its own 7-day effort gives the luck behind the real cost. Kryptex's line shows its hashrate, miners and minimum payout as its pool page reports them.
- Kryptex workers are read as Kryptex really answers (avg_hashrate_30m, status, last_share in milliseconds): they showed 0 H/s and offline before. A farm's thousands of workers all count in the totals. Connect for Kryptex writes the username as the pool does, wallet/worker, and lists its Russia server. HeroMiners' 15 servers as its site lists them, its PROP scheme, hourly payouts from 1 PRL, and a 0% fee read as such when the pool states it.
- Kryptex's fee is read as the pool reports it (a fraction, "0.03" for 3%): it showed as 0.03% before. The same reading feeds the real-yield figure.
- After an independent review of the whole 1.0.5 candidate (6 November 2026), beyond the pool code: a LI.FI transaction that swaps on the source chain before bridging is now read in full at that level — the swaps must start from exactly the USDT entered, taken from the user, feed one another, end in the token the bridge sends, and never call the USDT contract itself; a plain bridge call must bridge that USDT; a function announcing a swap it does not carry (or the reverse) is refused. What Keshi still cannot read, and says so: the bytes each swap hands to its exchange, and the bridge's own arguments. The second step of a USDT purchase swaps only what Ethereum itself shows delivered to the buyer's address by the transaction LI.FI names (its Transfer event), never a server's figure; without that, the swap is capped at the quote and the screen says the amount is not verified. If the LI.FI step fails after the permission step, the message says that the permission (exact amount, LI.FI's contract only) stays until a purchase uses it. Before any Ethereum transaction, the server must answer `eth_chainId` with the chain being signed for, and an address that delegates to a contract (EIP-7702) is refused on every Ethereum action, not only warned about on one screen. A site's connection is good only for the wallet and network it was given on. A Flashbots send that got no answer is reported as not confirmed (its number kept), not as "nothing was swapped". Quotes and checks (swap, bridge, token mint, home balances) are dropped when the form or wallet changed before they came back, and the bridge's figures are read again right before going on. Pool and news answers are cut off at 4 MB / 2 MB before parsing; a worker list a pool failed to send is "unknown", never empty; a pool answer with nothing readable is not "live"; the miner-alert memory is tied to one pool and one address; a pool that did not report its fee gets no cost figure (the guide's range is never used as a number), and "Real cost" is now "Cost after luck", described as the past, pool-wide figure it is. A release stops on any KESHI_* build option and checks the built files point LI.FI at Keshi's relay with no key inside. Errors are announced to screen readers, storage failures at start-up and in settings are said with a way to retry, and the dark "erase" button meets 4.5:1.
- Numbers you can trust, after the standalone audit of 6 November: the home total now counts every asset that has a price (ETH and WETH through the PRL price) and says how many unpriced assets are left out; the Mining tab says when the network's index gave only the recent part of an address's history (so "All time" is not all time), what it counts as income (block rewards and payments to the payout address, less those matching your bridge returns), and how many older payouts had no price for their day; a followed miner whose payout address is another wallet's is shown as "Watched miner"; two rigs with the same name stay two; the calculator refuses a figure it cannot read instead of treating it as zero; the network card says "no answer" instead of "reading…" forever; the relay takes Keshi's fee on the purchase leg (USDT on Ethereum) as the screen says. Development dependency vite updated (advisory on its Windows editor path, never in the extension).
- Quicker to the point: the welcome screen's buttons appear in just over a second instead of three, the pearl opens in three quarters of a second after unlock instead of a second and a half, the two fonts are preloaded so text no longer shifts on open, and the Mining tab shows its last figures at once when you come back to it and refreshes behind.
- After a second review of the pool code: every figure a pool sends is capped before any unit is applied, so none can reach infinity on its way to the screen; a balance of more than 18 digits is not believed; long amounts are grouped in one pass; a worker missing from the pool's list for a week is forgotten rather than reported stopped forever; a worker that goes off while already low is not announced low again when it comes back; HeroMiners' luck is shown only while the pool really finds blocks; a LuckyPool candidate block counts as found; the Connect sheet's dot is grey, not red, when the pool did not answer.
- One Pools card, right under the network figures: six pools, each with its dot, Follow and Connect. It replaces the "Connect my pool" card and the folded list at the bottom, which showed pools in two places. Follow opens "My miner" with that pool chosen.
- Only public pool pages are read for this: no address, nothing about the user is sent.

Ethereum
- A warning on the Swap tab when the wallet's Ethereum address carries an EIP-7702 delegation. Keshi never signs one, so a delegation there was set elsewhere with the same key, and the contract it names can move whatever the address holds: Keshi says so and advises moving the funds to a new wallet. Read from the address's code on every visit, nothing is sent.

Settings
- The version shown in Settings now comes from the package itself; it read 1.0.4 before.

## 1.0.4 - 26 October 2026

Mining: the network at a glance, your miner followed at its pool, and earnings over any period. Safer Buy with USDT, and private swaps on Ethereum. Includes every fix of 1.0.3. Same keys, same addresses, same fees.

Mining
- Pearl network: hashrate, difficulty with its 7-day change, measured block time and the current block reward, read from the wallet's own indexer. The reward follows the node's emission (a slow decay, no halving).
- My miner: follow your payout address at Kryptex or HeroMiners. Hashrate, every worker with its state, unpaid balance at the pool. Only the payout address is sent, which the pool already knows; no account.
- Offline alert: a Chrome notification when a worker stops sending work for 5, 10 or 30 minutes, checked even with Keshi closed or locked, once per outage.
- Earnings by period: 7 days, 30 days, 90 days, 12 months or all time, with a bar per day, week or month; the total since the first payout; and, beyond 7 days, the value at today's price and at the price of each payout.
- Real yield: what you received over the last 7 days against what your hashrate should earn on today's network.
- Pearl mining pools: the main pools with their fee and payout scheme, and a link to each; Peryn (mine PEARL while serving AI requests) is listed as coming.
- Profit calculator: card (Blackwell, Hopper, RTX 50/40/30, reference figures; "estimate" when no public benchmark exists) or your own hashrate and power, every card side by side, electricity price and pool fee; PRL and dollars per day, net after electricity, and the next 30 days with the difficulty growing at its recent pace.
- Offline alerts keep working while Keshi is locked, as long as Chrome runs: the pool and the payout address are kept unencrypted for that, nothing else. The pool is asked every 2 minutes, the chosen delay (5, 10 or 30 min) is the one used, and a worker that disappears from the pool's list is announced too.
- Earnings count mining income only: block rewards and payments to the payout address, not the PRL coming back from the bridge. Real yield is shown only for the payout address of this wallet.
- A new miner can be followed before its first share. Pool requests give up after 15 seconds. The difficulty trend covers exactly 7 days, and the 30-day projection includes the shrinking block reward. "1,200 TH/s" is read as twelve hundred. The unpaid balance follows Hide amounts. On testnet, following a miner is not offered.

Buy with USDT, in two steps
- Your USDT now travels to your own Ethereum address first, then one tap swaps it for wPRL on Uniswap from that address. Keshi reads, inside every transaction it signs, who receives the money: a one-step route hid that in an instruction run on Ethereum after the bridge, which the wallet could not read. Such routes are now refused.
- The ETH for fees is bought with the USDT when your Ethereum address has none, since the swap needs a little.
- At the moment you tap, the swap's price is checked against Uniswap's quote and against Keshi's own PRL price. Keshi's 0.5% stays the only Keshi fee on the purchase; the swap step adds none.
- Keshi signs only LI.FI bridge functions it knows (their first argument is the transfer's description, read at the place the format puts it), never another function shaped to look like one.
- The swap uses only the USDT of this purchase: what LI.FI reports arrived, when it reports USDT on Ethereum, and never more than 3% above the quote. A swap already sent is not sent again while the network still has it.
- Purchases waiting to be swapped are followed for a week, so the "Swap to wPRL" button appears even if you come back the next day.

Ethereum
- Private swaps: swaps go through Flashbots Protect, so bots cannot see a swap coming and trade around it, and a swap that would fail is not included and costs nothing. On by default (Settings > Privacy). If Flashbots does not answer, the swap is not sent. Plain sends, permissions and bridge returns go out the usual way.

Bridge
- A bridge deposit pays exactly the amount the bridge checked: the amount can no longer be changed (or set to Max) on the payment screen.
- The bridge's limits must be read before a deposit; an empty answer is no longer taken as "no limit".

After an outside audit (October 2026)
- Speed up: a payment sent by an older Keshi, without the record of the coins it spent, is no longer sped up; the network's copy alone is never enough to rebuild a payment.
- Buy with USDT: a quote is signed only if the chain, the amount and the address on screen are still the ones it was asked for; an answer that arrives after the form changed is dropped. LI.FI's permission address must be present and be LI.FI's contract, the quote must name this wallet as the sender, and a negative or unreadable fee is refused.
- Buy with USDT: the purchase is written in the list before it is sent, so it is followed even if the network's answer is lost. A purchase LI.FI reports as finished in a way Keshi does not recognise is shown as "check what arrived", never as "arrived".
- Ethereum: the gas limit never goes above the wallet's ceiling, margin included.
- Release: the store package is built only after the type check and every test pass.

Last checks before release
- The password strength meter and the wallet list look exactly as in 1.0.3 again: two Mining styles had taken their names.
- Buy with USDT: if reading Ethereum failed when the screen opened, "Get a quote" reads it again instead of waiting forever.
- My miner: a malformed entry in the pool's workers list is skipped instead of breaking the whole list (and the alert). A worker with no time of last work is announced only after the chosen delay.
- Private swaps: a swap still waiting is remembered when Keshi is closed and reopened, so the next Ethereum transaction gets the right number; a swap Flashbots gave up on frees its number.
- Removing a wallet stops following a miner at one of its addresses.
- Buy with USDT: if the connection drops while the purchase is sent, it stays in the list and is followed, the quote is cleared so it cannot be signed twice, and the message says to wait before buying again.

Firefox
- Before anything is sent, Firefox shows a clear consent page right after install (and after updating, for anyone who has not accepted yet): what Keshi sends, to whom, and what is never sent. Until "Accept", Keshi sends nothing at all. "Decline" sends nothing and offers to remove Keshi. Firefox 140+ also shows its own built-in data consent. Chrome is unchanged.

Quantum-ready addresses
- Keshi no longer creates them. Pearl removed this address design from its own wallet in pearld 1.5.5, ahead of a different post-quantum address type (P2MR) with its own keys. An address made with an earlier Keshi keeps working: its PRL stay in the balance and are sent as usual, and Settings > Advanced finds it again after restoring the phrase on another device.

## 1.0.3 - 22 October 2026

Buy PRL with USDT from another chain, your PRL at a glance, and a clearer review before you confirm. Nothing from 1.0.2 changes: same keys, same addresses, same fees.

Buy with USDT
- Buy now has two tabs, "Buy with USDT" (Arbitrum, BNB Chain, Polygon) and "Exchange" (SafeTrade, BigONE, Uniswap). With USDT, your USDT on one of those chains becomes wPRL on your Ethereum address in Keshi, through LI.FI, in a few seconds and without an exchange account. Keshi never holds the money: you sign on the source chain, LI.FI's contracts bridge and swap, and the same address receives on Ethereum.
- A quote shows what you receive, the floor you accept, every fee (Keshi's 0.5% included) and your balances before and after. An optional second purchase buys a little ETH for the return to PRL through the bridge: it is a separate transaction (with its own permission and fee), sent once the first is confirmed.
- Each purchase is followed until LI.FI reports how it ended, and that outcome is kept (arrived, partly arrived, refunded or failed); then Bridge brings the wPRL home as PRL.
- Purchases and bridge crossings are listed per account: switching accounts no longer shows another account's records.
- A three-step "How it works" card the first time, a rough PRL figure under the amount, and a short note when the amount is small enough for the fixed costs of the trip to PRL (ETH for the bridge fee, LI.FI's route, PearlBridge's minimum of 4 PRL) to weigh more than 5%.

Home
- The Ethereum side (ETH, wPRL) shows on the home screen from the first open, also after restoring a phrase. This reads the wallet's Ethereum address from public Ethereum servers; Settings > Privacy > "Check Ethereum automatically" turns it off.

Safety
- Buy with USDT: the wallet reads the recipient and destination chain inside the transaction LI.FI prepares, and refuses anything that is not your own address on Ethereum, whatever the quote says.
- The two-step setup key is cleared from the clipboard 30 seconds after you copy it.
- Buy with USDT: the quote must spend exactly the USDT you typed, the amount written inside LI.FI's transaction may not exceed it, and the price is checked against Keshi's own price feed (no feed, no signature).
- Speed up: a waiting payment is rebuilt only from the coins this device approved, never from the network's copy of it.
- A connected site can ask to sign or pay only right after you click on it, and not again for a minute after a refusal.
- With the balance hidden, the "PRL received" notification no longer shows the amount.

PRL screen (tap PRL under Your assets)
- Your PRL over time: the value of what you held over 7, 30 or 90 days, at the price of each moment. Worked out from this wallet's own payments, so no new data leaves the wallet.
- Watched addresses: follow any Pearl address without its keys (a mining payout address, a cold wallet). Balance only, nothing can be spent, and watched addresses count as "known" for the look-alike warning.


Release
- The store zip is reproducible (fixed file dates and order), and GitHub rebuilds and verifies every push (Actions tab, "Rebuild and verify").

Before you confirm
- Every review now shows your balance before and after: PRL on Send, Combine payouts and Bridge; wPRL and ETH on Swap, Bridge back and Ethereum sends.

## 1.0.2 - 20 October 2026

Accounts, and safety work after an outside code review. This is the version in the Chrome Web Store.

Accounts
- A recovery phrase can now hold several accounts: Settings > Wallets > Add an account. Each account has its own addresses, history and Ethereum address.
- Restoring a phrase also brings back the accounts it already used on the network.
- A wallet can be removed from Keshi (Settings > Wallets > Remove), with your password.

Safety
- Testnet: Buy and Sell are off, like Swap, Bridge and Mint, and the network is named on every payment review.
- Exchanges: "Best price" walks each order book for your amount and says when a book is too thin. Keshi no longer places orders with an exchange API key: you trade on the exchange's own site.
- When the token index cannot be reached, coins already known to carry tokens stay protected, and sending asks for your explicit go-ahead.
- A figure Keshi could not read is shown as unknown, never as zero.
- A restored phrase is not looked up on Ethereum until you open Swap, Bridge or Receive ETH.
- Bridge: the review shows what you pay, what you receive and one Fees line, and warns when fees are a large share of a small crossing. The zero address and known contracts are refused; a smart-contract destination asks for your go-ahead.
- A new wallet made from Settings > Wallets is written down and checked before it is saved.
- Token and inscription sends get the same recipient notices as payments.

Other
- SafeTrade renamed the coin from PRL to PEARL: Keshi finds the pair under either name, on SafeTrade and BigONE.
- ETH is always listed once the Ethereum side is on, and a tiny balance shows its first digits instead of 0.00000.
- Clearer wording on what Two-step unlock protects.

## 1.0.1 - 14 October 2026

Security and polish update. This is the version in the Chrome Web Store.

- Speed up: Keshi now measures the payment itself to work out the higher fee, instead of trusting the size reported by the network server.
- "Show recovery phrase" and the settings that ask for your password: the same delay after wrong passwords as the unlock screen.
- Sign message: a warning when the text names a different website than the one asking, so a sign-in meant for another site is not signed by mistake.
- QR codes are drawn as images.
- New support address: contact@keshiwallet.com.

## 1.0.0 - 8 October 2026

First public release.

- Self-custody wallet for Pearl: create, restore (12 or 24 words, Pearl Research Labs wallet phrases included) or import from a private key.
- Send and receive PRL, speed up a pending payment, saved addresses.
- Buy and sell PRL with BigONE, SafeTrade or Uniswap, compared for your amount.
- Swap wPRL and ETH on Uniswap.
- Bridge PRL to Ethereum and back with PearlBridge.
- PRL-20 tokens: browse and mint.
- Mining rewards tracking and payout combining.
- Explore tab with Pearl and Ethereum news from the largest crypto newsrooms, each story once, marked bullish or bearish.
- Several named wallets, auto-lock, optional authenticator code, testnet mode.
