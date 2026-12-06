# 0016 — The mobile app (first version)

Design, limits and what is next: [../plans/19-mobile-app.md](../plans/19-mobile-app.md).

- **Client app → Mobile app**: names and store identifiers, what the project will hold (and what has no native counterpart),
  *Download project (zip)*: an Expo / React Native codebase of the published app, with a README for people who do not write
  code and a GitHub workflow that builds it.
- `POST /client-apps/current/mobile/preview`, `POST /client-apps/current/mobile/export`; `mobile` in the app's definition.
- Tests: `apps/core/test/mobile-project.test.ts`, APP-13 (`tests/client-app/mobile-export.api.spec.ts`), APP-14
  (`bun e2e:mobile`: installs, compiles for both platforms and uses the app; since [0018](0018-mobile-push-forms.md) the last stage of `bun e2e`).
