# 19 — The mobile app: a React Native project from the studio

Status: **first version** ([0016](../changes/0016-mobile-app.md)). The published client app (docs/plans/11) exported as an
Expo / React Native codebase the institution compiles and publishes in the stores under its own name. Different from the
SDK's WebView (`@lintelia/client-sdk/react-native`), which shows the web app inside an existing application.

## How it is made

`apps/core/src/mobile`:

| | |
| --- | --- |
| `template/` | the native runtime: session in the keychain, API client, uploads, theme, 28 widgets, 16 field types, journeys, requests, navigation. Plain files, compiled only in the exported project |
| `codegen.ts` | each page of the studio as a screen: real components with the designer's settings as props (`<Accounts source="records:accounts" … />`), conditions as `<When rule="…">` |
| `project.ts` | `app.json` (identifiers, permissions), `eas.json`, a GitHub workflow, the definition without what stays on the server, icons, README, `lintelia.json` (hash of every file) |
| `png.ts` | icon and splash in the institution's colour |

`POST /client-apps/current/mobile/export` (`experience:publish`, audited) answers the zip; `…/mobile/preview` says what it
holds. Names and identifiers (`mobile` in the app's definition) are edited in the studio, *Mobile app*. The same version
gives the same bytes.

## Decisions

- **Expo SDK 54 / React Native 0.81**: managed native projects (`expo prebuild`), builds in the cloud (EAS) or on GitHub's
  machines — nothing to install for the institution. Versions are the newest the offline registry serves completely.
- **Generated pages, hand-written runtime**: the pages are code a developer can read and change; the runtime is the same
  for every institution and tested once.
- **Following what is published** (`config.followPublished`): a newer published version is drawn from its definition with
  the same components, so content changes need no store release.
- **Nothing secret in the project**: no tenant ids, workflow ids, eligibility rules or identity settings; the API decides.
- **Text never becomes code**: everything a designer writes is emitted as a literal (tests with hostile input).

## What is checked

`apps/core/test/mobile-project.test.ts` (bytes, syntax, hostile input), `mobile-export.api.spec.ts` (APP-13), and
the last stage of every full `bun e2e` (APP-14; alone: `bun e2e:mobile`): export, `npm install`, strict type-check, Metro +
Hermes bundles of both platforms, `expo prebuild`, **`expo start`** — the development server answers phones (manifest and bundle
of both platforms) and browsers — and the app used by clients against the running stack through react-native-web: sign-up,
accounts, a transfer, what is published later, a form with a file, notifications.

**Not checked here**: compiling the native projects (Gradle needs Google's Maven repository, Xcode a Mac), and device-only
parts — camera scanning, photo capture, the date pickers, the drawn signature, the keychain, and notifications through Apple and Google.

## Notifications

`POST /me/app/devices` registers a phone's push token (sealed; found by a keyed hash), `DELETE` forgets it (signing out does).
A message (`client.notify`) or a request to the client is announced through the Expo push service by a durable sender
(`apps/core/src/push`): once per subject, receipts asked for later, phones without the app forgotten. **The notification says
that there is something, never what**; pressing it opens the app, which asks the institution. The app offers it once, in
*Waiting for you*, before the system asks. Locally `fake-services/expo-push` is the service and an emulator of phones for the
web build.

## Native forms

Forms the institution sends (`form.request`) are filled natively: pages, all field types, files (uploaded and scanned). The
rules are one file (`packages/lintelia/src/utilities/form-answers.ts`) used by the API — which had not checked answers until
now — and copied into the app.

## Next

Biometric unlock · deep links · related parties natively (they open the portal) · identity and signature SDKs · streaming live
updates (`expo/fetch`) · a build service that returns the signed binaries · the back office on tablets.
