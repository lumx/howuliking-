# Token handling plan

Kratos issues native sessions and short-lived JWTs. Expo stores the opaque session credential in SecureStore, keeps access tokens in memory, and obtains new JWTs from Kratos. Spring Security validates JWTs and the API checks account and resource authorization on each protected request.

## Local verification

- [x] Run Kratos and Mailpit on loopback with generated RS256 keys and synthetic identities. Verify registration, sign-in, token issuance, verified address change, provider session revocation, and fresh-code account deletion against the Spring API. Run `node scripts/test-local-auth.mjs` with the local stack running. [Local setup](README.md#run-locally)
- [x] Verify SecureStore session restoration and sign-out across relaunches on a locally signed iPhone 17 Pro simulator Release build.
- [x] Verify Mailpit sign-in, profile setup, SecureStore restoration, and sign-out across relaunches on an Android emulator with the local Release build.
- [x] Verify that the iPhone Simulator keeps the saved session when a newer local build is installed over it, renews a signed short-lived JWT after background expiry, and can restore the session after an auth outage. Revoking the Kratos session returned the app to sign-in. Signing out during an auth outage survived relaunch.
- [x] Uninstall and reinstall the same local iOS Release build. The iPhone Simulator retained the Keychain session after reinstall. A subsequent explicit sign-out cleared it across relaunches.
- [x] Leave the verification screen while a successful code response is delayed. The iPhone Simulator stayed signed out after the response arrived and after relaunch, then signed in to the second account. The fixture observed no JWT exchange for the abandoned attempt.
- [x] Verify concurrent unauthorized reads share one JWT renewal and retry once, preserving cancellation and conditional headers. The test also verifies that an unauthorized upload is returned to its caller without automatic replay.
- [x] Verify the V8-to-V9 Flyway upgrade and round photo retries against the live local API. Concurrent and sequential retries returned the original photo, the keys were isolated per account, and a publication retry returned the original round.
- [x] Drop successful upload and publication responses after the server commits, then retry from the iPhone round composer. The native app reused both keys and PostgreSQL held one photo, one round, and one recipient.
- [x] Verify that native profile and photo fetches reject cross-origin HTTP redirects. The second loopback server received zero requests. The transport tests also verified stale API responses cannot be delivered after switching accounts.
- [x] Verify local sign-out during a pending JWT renewal. A loopback fixture held the renewal response. Sign-out returned to sign-in within five seconds and the signed-out state survived relaunch.
- [ ] Verify sign-out while push cleanup is stalled in a Firebase-enabled test build. Local delivery uses the no-op configuration.
- [x] Exercise verified email change and fresh-code account deletion in the simulator. Verify immediate API denial for a deleted account with an otherwise valid JWT in the live local API. Backend integration also covers denial to suspended accounts.
- [x] Exercise a private round through local Activity with Firebase disabled. XCUITest opened the invited round with a Kratos session, fetched the protected photo, and submitted a zero-star ballot. The live API verified publication, invitation privacy and the saved zero-star ballot.
- [x] Use generated keys and a separate local issuer to verify wrong-issuer denial, overlap, and retirement after reloading the verifier. Verify the backend denies invalid credentials with `401` and preserves privacy responses for valid credentials without access.

The Android 17 Local handset stayed signed out across an offline relaunch and denied the previous account’s round and photos after account switch. In a separate emulator run, both endpoints were unreachable during sign-out. The app warned that revocation was unconfirmed, and the same Kratos session was still active 32 seconds after reconnect. [Identity and device observations](docs/archive/device-sessions.md#fedora-continuation--30-november-2026)

## Release verification

- [ ] Rehearse urgent revocation with the Hetzner cache and rollout settings.
- [ ] Record the HTTPS issuer, public JWKS URL, algorithm, token lifetime, and session lifetime for each Hetzner environment. Verify that the deployed app, Spring, and Kratos use the corresponding origins. The local reference uses RS256, 15-minute JWTs, and 30-day provider sessions.
- [ ] Run the critical auth and privacy checks on the distribution build. Check release signing, Keychain behavior, real email delivery, account deletion, verified email changes, and a moderator TOTP session.
- [ ] Verify signing-key rollover and incident procedures using the [runbook](docs/runbooks/releases.md#auth-policy-and-incident-runbook). Verify redaction at ingress, in application and device logs, and in crash reporting. Record only environment, public key IDs, timestamps, request IDs, and pass/fail results. Keep credentials, JWT claims, account identifiers, and raw provider responses out of the evidence.

Track release status in [TODO.md](TODO.md).
