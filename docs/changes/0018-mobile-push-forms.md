# 0018 — The mobile app: notifications and native forms

- **Push notifications** (`client_devices`, migration `0031`; `POST`/`DELETE /me/app/devices`; Restate service `push`): they say
  that there is something, never what. Fake: `fake-services/expo-push`, with an emulator of phones for the web build.
- **Native forms**: forms the institution sends are filled in the app, with files; the same rules as the API. The portal can
  now send files in forms too.
- Legal notices are shown in the app; exports refuse `http://` addresses other than one's own computer; Android backups off.
- `bun e2e` has a third stage that exports the project, installs, compiles, **starts** and uses it (`--no-mobile` skips it).
- Tests: APP-14 (more), APP-15 native forms, APP-16 notifications.
