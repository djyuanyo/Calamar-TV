# Calamar TV: VOD with a verified session (staging only)

Scope: existing and new movies, series and documentaries on web, Android and Android TV. Live channels and events are out of scope. Nothing in this draft deploys rules or modifies production data.

## Migration boundaries

- `calamarPrivateLibrary` is a parallel collection for the upgraded clients. Its index and parts require a verified non-anonymous account that is neither blocked nor deleted. The existing public collection is unchanged until cutover. At cutover, the public media fields cannot remain in legacy documents or other exported surfaces.
- Store only opaque playable item IDs in the client catalogue. Upstream addresses and Drive's internal bridge authorization stay in the server registry. Preserve stable catalogue/episode IDs, metadata, alternate source order, progress and favorites.
- The server must check a first-party authenticated playback session before it serves every manifest, segment, byte range or variant, including via cache. Put no credentials or bearer capabilities into public media URLs. The verified session, including its revocation and expiry behavior, must work on web and both Android form factors before closing legacy paths.
- Do not rely on hiding buttons, origin checks, HLS query parameters or authentication of the index alone. Treat old or CDN-cached first-party links as a separate surface: test denial without a session and invalidate old delivery routes/caches at cutover.
- For LuluStream/Vidara, protect what Calamar TV exposes. Links already known at a provider are controlled by that provider. If a provider only offers a public embed with an independently usable URL, classify this as an exception; do not imply that signing in to Calamar controls that external URL.
- Existing external IPTV VOD and casting may not provide the required session. Review them before cutover; do not export active private VOD URLs without an approved authenticated mechanism. Keep live IPTV unchanged.
- Privately preview the newly shared Drive folder using the existing service account. It is not a reason to grant Drive access to the browser or open the folder publicly. Publish only after the new private playback path passes the same tests.

## Required cutover tests

1. On a synthetic or authorized controlled asset, test first frame, seeking, resume, alternate sources and refresh in the supported web browsers, Android and Android TV.
2. With no session, test the new catalogue, a copied playback link, every gateway format including HLS, byte ranges, stale signed links and cached/CDN delivery. They must not deliver video.
3. Repeat with a verified unblocked member, an anonymous/unverified account, a blocked/deleted account, an expired session, logout and a different title ID. Test what happens when authorization is unavailable.
4. Confirm the deploy cannot serve raw sources through alternate exports or a legacy branch and that live streams, guide, and account history stay unchanged. Seed and verify a parallel staging catalogue first; do not use production files as fixtures.
