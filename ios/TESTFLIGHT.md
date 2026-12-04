# TestFlight: AI Freedom Guard

How to get the app onto testers' phones through TestFlight **internal
testing**: up to 100 people on the App Store Connect team, no App Review, and
builds available minutes after processing. External testing (anyone with a
link) needs Apple's beta review for each version and is not set up here.

No API key ships in the app. Each tester pastes their own capped OpenRouter
key in Settings, and the app keeps it in the iOS Keychain. The simulator-only
`AFB_OPENROUTER_KEY` preload is compiled into Debug builds only, and
`scripts/testflight.sh` refuses to upload a Release binary that still has it.

## What's set in the project

| Setting | Value | Where |
|---|---|---|
| Display name | AI Freedom Guard | `project.yml` |
| Bundle ID | `com.atlbitlab.aifreedomguard` (proposed, reverse of atlbitlab.com) | `project.yml` |
| Version | `MARKETING_VERSION` 0.1.0. Xcode raises the build number on each upload (`manageAppVersionAndBuildNumber`) | `project.yml`, `ExportOptions.plist` |
| Icon | `App/Resources/Assets.xcassets/AppIcon`. **Placeholder**: 1024 px, no alpha. Replace it with the real icon at the same path | |
| Encryption | `ITSAppUsesNonExemptEncryption = NO` (see below) | `project.yml` |
| Privacy manifest | `App/Resources/PrivacyInfo.xcprivacy`: no tracking; "Other user content" (the questions) sent off-device for app functionality, not linked to identity; UserDefaults reason CA92.1 | |
| Export | `app-store-connect`, `destination upload`, `testFlightInternalTestingOnly` | `ExportOptions.plist` |

The bundle ID is a proposal. If the owner prefers another, change
`PRODUCT_BUNDLE_IDENTIFIER` in `project.yml` **before** creating the App Store
Connect record, because the two must match and a record's bundle ID can't be
changed later.

### Encryption

The app's only encryption is HTTPS/TLS: URLSession, and rustls inside oi-kit
for its OpenRouter calls. Apple's export compliance questions treat
encryption used only for authentication or standard secure transport as
exempt, which is why the key is set to `NO`, so uploads don't stop for the
export-compliance question. This is our reading, not legal advice. The owner
confirms it in App Store Connect the first time Apple asks. If Apple
disagrees, set the key to `YES` and answer the questions there.

## One-time owner steps

1. **Apple Developer Program.** Use a paid membership, either an ATL BitLab
   organization account or the owner's individual one, at
   [developer.apple.com/programs](https://developer.apple.com/programs/).
   Note the **Team ID** (Membership details, 10 characters).
2. **App record.** In [App Store Connect](https://appstoreconnect.apple.com),
   go to Apps → + → New App. Platform iOS, name "AI Freedom Guard" (it must be
   unique on the App Store; add a suffix if it's taken), primary language
   English, bundle ID `com.atlbitlab.aifreedomguard` (register it first under
   Certificates, Identifiers & Profiles → Identifiers if it isn't in the list),
   SKU `aifreedomguard`.
3. **API key for uploads.** In App Store Connect, go to Users and Access →
   Integrations → App Store Connect API → Team Keys → +. Name it "AFB Mini
   uploads" and give it the **Admin** role. The first archive uses
   `-allowProvisioningUpdates` to create the distribution certificate and
   profile, and Apple limits certificate creation to Admin. Once a build has
   uploaded, you can replace it with an App Manager key, which is enough for
   uploads and TestFlight. Download
   the `AuthKey_<KEYID>.p8`. Apple only lets you download it once. Note the
   **Key ID** and the **Issuer ID** shown above the key list.
4. **Store it on the Mini.** This makes one keychain item, and the .p8 never
   enters the repo:

   ```bash
   ios/scripts/store-asc-key.sh ~/Downloads/AuthKey_XXXXXXXXXX.p8 KEY_ID ISSUER_ID TEAM_ID
   ```

   The script stores base64 of `{"key_id", "issuer_id", "team_id", "p8_base64"}`
   as keychain item `afb-asc-api-key`. The private key never appears in a
   process argument, because the keychain command reaches `security -i` on
   stdin. The script then reads the item back and compares it with the .p8
   byte for byte. It **does not delete** the .p8. When it prints `verified`,
   delete the file yourself, or keep it in your password manager: Apple won't
   let you download it again. After that, agents can upload without anyone
   signed in to Xcode.
5. **Internal testers.** In App Store Connect, go to Users and Access and
   invite each tester. They need a role on the team; the Marketing role is the
   smallest. Then go to the app → TestFlight → Internal Testing → +, create a
   group (for example "AFB team"), and add them. Each tester installs the
   TestFlight app and accepts the invite.

## Upload (from the Mini)

```bash
cd ios
scripts/testflight.sh               # builds oi-kit, archives Release, uploads
scripts/testflight.sh --no-upload   # same, but exports an .ipa to ios/build/export
```

Any other argument (a typo, `--help`) exits with usage before any credential is read.

Requirements: Xcode with its license accepted, Rust, `xcodegen`, and about 2 GB
of free disk for the three oi-kit targets. The script reads `afb-asc-api-key`,
writes the .p8 to a private temp directory that is deleted on exit, archives
with `-allowProvisioningUpdates` (Xcode creates the distribution certificate
and profile the first time), and runs `scripts/release-scan.sh` on the
Release binary. That check fails closed: it uploads only when the scan ran and
found no Debug key preload, and a missing binary or a failed `strings` also
stops it. The marker, the keychain item name and the OpenRouter API host are pinned in the scripts, so no environment variable can change them (tests: `scripts/test-release-scan.sh`, `scripts/test-credential-scripts.sh`). Then it exports with `ExportOptions.plist` (upload). The build shows up
under TestFlight after Apple processes it, usually in 5–30 minutes. Add it to
the internal group if "automatic distribution" isn't on.

## A capped OpenRouter key per tester

Each tester gets their own key with a spending limit, so a leaked key costs
little and can be revoked on its own.

1. Once, the owner creates an OpenRouter **management key**
   ([settings/management-keys](https://openrouter.ai/settings/management-keys),
   Read/write, with an expiry) and stores it on the Mini:
   `security add-generic-password -a "$USER" -s afb-openrouter-mgmt-key -w`
   (it prompts for the value).
2. For each tester:

   ```bash
   ios/scripts/tester-key.sh "Jane Doe" 2 2027-01-31   # name, USD limit (default 2), optional expiry
   ```

   This calls `POST https://openrouter.ai/api/v1/keys` with
   `{"name", "limit", "expires_at"}`. The management key goes to curl on stdin
   (`-H @-`), not on the command line. It prints the key **once**, plus its hash.
   Send the key to the tester privately, for example in a Buzz DM. Never post
   it in a channel or a PR.
3. The tester opens the app, then Settings (gear) → OpenRouter API key, and
   pastes it.
4. To revoke a key: `ios/scripts/tester-key.sh --revoke <hash>`, or delete it on [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).

Rough cost per turn (2026-12-04 prices): one web search about $0.007, plus the
chat model and a fraction of a cent of JEV. A $2 cap is on the order of a
hundred questions.

## Not done here

- No real archive has been signed or uploaded yet: that needs steps 1–4.
  `xcodebuild archive` for `generic/platform=iOS` in Release succeeds
  **unsigned** on the Mini, and the resulting Info.plist has the name, bundle
  ID, version, encryption key, icon and privacy manifest above.
- External TestFlight, App Store listing, screenshots, and the privacy
  nutrition label in App Store Connect. The label is required only for App
  Store release; the manifest above is the starting point for it.
