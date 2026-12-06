# Keshi for Android

The Android app is the extension's own wallet (`src/core`, `src/ui`) shown inside a small Android shell.

```
npm ci
node build-android.mjs          # dist/android/keshi-<version>-unsigned.apk, and dist/android/SHA256SUMS
```

What is in the package
- `assets/www`: the wallet's screens, built from this repository (`src/android/main.tsx`). The few places where the phone differs from the extension are in `src/android/patches.mjs`; the extension's files are not changed.
- `classes.dex`, `resources.arsc`, `res/`, `AndroidManifest.xml`: the shell (`android/shell`). It is the one published in Keshi 1.0.5 for Android, byte for byte; only the version name and number of the manifest change (`android/pack.py`). Its Java source is not in this repository yet. `test/android-108.test.ts` pins its SHA-256.

What the shell gives the wallet
- Private files of the app for storage. The recovery phrase arrives there already encrypted with the password.
- The network, https only, asked of the phone itself (no cookies).
- Fingerprint or face unlock: the password is encrypted by a key of the phone's secure hardware.
- Permissions: Internet and biometrics. No backup of the app's data (`allowBackup="false"`).

What the phone app does not do
- No alerts while it is closed (worker stopped, payment arrived, bridge arrival, Pearl price): they need the extension's background.
- No connection to websites.
- A file cannot be saved: "Download the file" copies the CSV text to the clipboard and says so.
- Closing the app locks the wallet.

Signing
Android installs only a signed package, and an update only over a version signed with the same key.
```
npm install --no-save apk_sign_ts
node android/sign.mjs dist/android/keshi-<version>-unsigned.apk keshi-<version>.apk key.pem cert.pem
```
Keep the key secret and keep a copy offline: whoever has it can publish an update of Keshi for Android.
Signing (1.0.8)
The key that signs Keshi for Android is made on the owner's own computer with `android/keymaker/keshi-key-maker.html`
(open it in a browser; it works offline and cannot connect to anything). It is kept by the owner and in this
repository's GitHub secrets (`ANDROID_KEY_P12`, `ANDROID_KEY_PASSWORD`), never in the code. When a tag `v<version>` is
pushed, GitHub builds the app, signs it with Google's apksigner, refuses the result unless the certificate is the one in
`android/SIGNING-CERT-SHA256.txt`, and attaches `keshi-<version>.apk` and its SHA-256 to the release.
Its certificate SHA-256 is `18c2b562ba682255a778086ab8514c52baf42cd4fb2b97f81b914e762e89afb8`.
Every later version must be signed with this same key, or it will not install over the previous one.
A key made before (certificate `9305753d…`) was handled outside the owner's computer during the preparation of 1.0.8
and is not used: no published Keshi is signed with it.

Keshi 1.0.5 for Android was signed with an earlier key (certificate SHA-256
`c90ff9a3fa07a1198275578cb79ac1f0eaa0de8d57b393ae9408e23ce4cca00f`): 1.0.8 does not install over it. Users of 1.0.5
uninstall it and restore their wallet with their recovery phrase.

Update notice (1.0.8)
The app reads `https://keshiwallet.com/android-version.json` (`{"android":"1.0.8"}`) when it opens and every 12 hours.
When that number is newer than its own, a banner says "Keshi x.y.z is available" with a button that opens
`https://keshiwallet.com/android` in the phone's browser. The app downloads and installs nothing itself, and takes
nothing from that file but the version number. To announce a new version: upload the signed APK and the Android page
first, then change the number in `android-version.json`.

Security notes (review of 5 December 2026)
- Permissions: Internet and biometrics only. No backup of the app's files (cloud or device transfer), no plain http,
  no screenshots of the wallet (FLAG_SECURE), no web debugging, no third-party library in the native code.
- The web view loads only the files inside the package (`https://wallet.keshi.internal/`); every other request it
  makes is answered "Blocked", and any other link opens in the phone's browser.
- `android/app.html` carries a content security policy: no inline script, no code or connection from elsewhere.
- The network goes through the phone, https only, to the servers the extension itself may ask (its connect-src
  list, built into the app as `__KESHI_HOSTS__`), plus keshiwallet.com for the update notice.
- Fingerprint or face unlock: the wallet password is encrypted by a hardware-backed key (AES-256-GCM) that needs a
  strong biometric for each use and is destroyed when a fingerprint or face is added to the phone.
- Not covered by this app: a rooted phone, or malware with accessibility access, can read what any app shows or types.

