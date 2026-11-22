import { SECURITY_HEADERS } from '@hajj/contracts/constants/securityHeaders'

export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  // Every response (a route that needs its own, such as a passport image's sandbox policy, sets it over these).
  // API answers are personal data (guest lists, passport numbers, receipt tokens): no shared cache may keep them.
  routeRules: { '/**': { headers: { ...SECURITY_HEADERS } }, '/api/**': { headers: { 'cache-control': 'no-store' } } },
  // The API serves no pages, so Nuxt DevTools has nothing to inspect (the frontends turn it off too).
  devtools: { enabled: false },
  modules: ['@nuxt/eslint', 'nuxt-auth-utils'],
  // Nuxt's generated app-level tsconfig (.nuxt/tsconfig.json) does not
  // include `server/**/*` directly, but `nuxt typecheck` still pulls
  // individual server files into that same program (via nitro's
  // auto-import type generation and nuxt-auth-utils' own included route
  // handlers). Without `server/**/*` also listed here, those files get
  // checked without our `server/types/auth.d.ts` module augmentation for
  // '#auth-utils' in scope, so `UserSession.permissions/allHotels/hotelIds`
  // fall back to the library's `[key: string]: unknown` index signature.
  // Forcing the server folder into this config's `include` keeps the
  // augmentation visible everywhere the server files are type-checked.
  typescript: {
    tsConfig: {
      include: ['../server/**/*', '../worker/**/*'],
    },
  },
  // Session lifetime (A2 — ruled in scope during Phase 0, implemented here in Task 7). Identity
  // only: no permission/hotel-access snapshot is ever stored in the session cookie (server/security/
  // authContext.ts resolves authorization fresh from the database on every request instead).
  runtimeConfig: {
    session: {
      // Always overridden at runtime by NUXT_SESSION_PASSWORD (required, min 32 chars — see
      // server/utils/env.ts) — the empty string here only satisfies SessionConfig's type, it is
      // never the value actually used.
      password: '',
      maxAge: 60 * 60 * 8,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
      },
    },
  },
})
