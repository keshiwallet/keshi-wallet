# Keshi 1.0.7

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

How to check this release
```
npm ci
npm run build
node verify.mjs
```
`All files match Keshi 1.0.7.` means this code makes the files of the package. The package is `keshi-chrome-1.0.7.zip`: attach it under that exact name.
SHA-256: `d8f72b067d281f05367648ace7fe6aed65d9d6a61fb7cb74ee95c424de52529c`
