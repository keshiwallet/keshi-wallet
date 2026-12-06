# Keshi 1.0.8

Safer when the network's answer is lost, arrivals checked on the chain itself, each fee on its own line, and a cleaner release. Same keys, same addresses, same fees. It replaces the 1.0.8 test packages made before 5 December 2026, which were never published: only the package named below, with the hash below, is this release.

Never pay twice
- Every Pearl payment is now written down on the device before it leaves, not only bridge deposits. If the network's answer is lost, the next payment asks the network about the earlier one first. If the network has it, Keshi says it went out (it is in Activity) before paying again. If the network does not have it yet, Keshi waits a few minutes before treating it as not sent. If the network cannot be reached, nothing is sent. A payment that spends the same coins as the earlier one is never held up: both cannot be paid.
- The same for Ethereum. Before any Ethereum operation (send, swap, bridge back, buy with USDT), Keshi checks the transactions it recorded from that address on that chain. One still waiting for a block is waited for. One no server has seen is only treated as not sent after ten minutes, and its number is checked: "Did not go out", or "Did not go out: another transaction took its place". A server that cannot be reached settles nothing: Keshi says it cannot check, and sends nothing. The "send a new one anyway" link on the Ethereum send screen is gone.
- A refusal Keshi could not check against the network (the server refused, then no server answered) is no longer taken as final: what was written down stays.
- The records of payments, crossings, purchases and Ethereum transactions are now written one window at a time: two Keshi windows (or the background) can no longer overwrite each other's line.

Checked when it is signed
- An Ethereum send is prepared again at the moment it is signed: a fresh number, fresh fees and the balances as they are then. The recipient, the asset and the amount are exactly the ones reviewed. If the fee would now be above the ceiling shown on the review, or the balance no longer covers it, nothing is sent and the send is reviewed again.

What arrived, and who says so
- Bridge: "done" is PearlBridge's word. Keshi now checks it on the destination chain. To Ethereum: the WPEARL that the transaction PearlBridge names delivered to your address. Back to Pearl: the PRL that the Pearl transaction PearlBridge names paid to your return address. The list says which it is: "as PearlBridge reports it", "checked on Ethereum" or "checked on Pearl", then "final" once Ethereum counts the block as final, or after six Pearl confirmations. One transaction is never the proof of two crossings.
- The "sell it when it arrives" card uses that proof only.
- Arrival notifications now say "PearlBridge reports…": Keshi checks it when Bridge is opened.
- Buy with USDT: an arrival counts only if LI.FI's status is about this purchase's own transaction, the delivering transaction is not already the evidence of another purchase, and it is not older than the purchase. A purchase that ended without being matched on Ethereum is asked about again. The list says "Checked on Ethereum" or "As LI.FI reports it". The box for an unmatched arrival now says it makes a separate swap of USDT you already hold, and the button says so too.
- Bridge deposit address: the comparison with pearlbridge.xyz is now recorded for the pair of addresses (your Ethereum address and that deposit address). Earlier crossings are no longer taken as proof of it. A different deposit address, or another Ethereum address, is compared again.

Fees, each on its own line
- Bridge to Ethereum: PearlBridge's fee (taken from the amount), Keshi's fee (paid on top) and the Pearl network fee, on separate lines. The payment review also shows PearlBridge's fee and what arrives on Ethereum.
- Bridge back to Pearl: PearlBridge's fee, Keshi's fee (none on the way back) and the Ethereum fees, on separate lines.
- Swap: Keshi's fee (taken from what you receive), Uniswap's pool fee (in the price) and the Ethereum fee, on separate lines.
- The fees themselves do not change.

History and export
- Ethereum history: an answer from the explorer that is not a list, entries that cannot be read, a next page that cannot be read, or a later page that fails now make the history "incomplete", and what was read is kept. Before, some of these could still say "complete". If only one of the three lists fails, the others are still shown. The export says "complete, as the public explorer Blockscout lists it".
- Two tokens with the same name stay apart in Activity. The CSV file has two new columns at the end, `asset_contract` and `other_asset_contract`, with the token contract of each side; a look-alike keeps its question mark (`USDT?`) in the file. The eleven columns before them are unchanged.

Screens
- In a tab or a window (not the toolbar popup), Keshi follows the window's width: nothing is cut off on a narrow window or at a high zoom. The toolbar popup keeps its size.
- Chinese: the common Chinese system fonts are named, for computers where the default font has no Chinese characters.
- Swap with nothing on Ethereum: a wallet holding USDT but no ETH is told it needs a little ETH for fees, no longer "Nothing on Ethereum yet". PRL that is all still confirming is said to be not spendable yet.
- The counting question and Settings → Privacy now say that counting and showing your wallet are two separate things: to show balances, Keshi reads your public addresses from public servers (the Pearl indexer, Ethereum nodes, Blockscout), which see your IP address, whatever you answer to counting.
- A Pearl price alert reached twice within minutes (the browser stopped Keshi's background at the wrong moment) is announced once.

Release
- `RETIRED-FILES.txt` lists the files Keshi removed for good (NEAR Intents and the testnet swap, removed in 1.0.7). `npm run release` and the tests stop while one of them is still in the folder. A copy updated by unzipping a new version over an old folder kept them; that is what made the checks of the earlier 1.0.8 candidate fail.
- Pushing the tag `v1.0.8` makes GitHub build the Store package from that exact tag, run every check, and attach the ZIP and its SHA-256 to the release.
- Dependencies are installed with no install scripts, here and on GitHub.

Also in this version
- WPEARL: PearlBridge renamed its token on Ethereum from wPRL to WPEARL (December 2026). Same contract, `0x07696DcaB55E62cfef953666b29Fe1970518cB00`: nothing to do.
- A token is called WPEARL, WETH, USDT or USDC only when it is that contract; a look-alike is shown with a question mark and never priced or added up as the real one.
- Home: an empty wallet's card no longer repeats Receive and Buy. The total balance is shown as in 1.0.7.
- Swap: a wallet with no PRL is offered "Receive PRL first".
- Activity: the export card keeps its full height.
- Android: the same screens in the Android app (`android/README.md`), named "Keshi Wallet" under its icon, signed with a new key made on the owner's computer and applied by GitHub when the version is tagged. When a newer version is published on keshiwallet.com, a banner says so and opens the Android page; the app never downloads or installs anything itself. After a security review of the package, the app's page now refuses any script that is not its own, and the app asks only the servers the extension itself may ask.

Not changed
- Fees, fee addresses, permissions, the hosts Keshi talks to, the token contract.

How to check this release
```
npm ci --ignore-scripts
npm run build
node verify.mjs
```
`All files match Keshi 1.0.8.` means this code makes the files of the package. The package is `keshi-chrome-1.0.8.zip`: attach it under that exact name.
SHA-256: `27fa0b50f9ca6e884c8ae4b2f26d94c7d2ed1931fc9a16b45c01072719022afe`
