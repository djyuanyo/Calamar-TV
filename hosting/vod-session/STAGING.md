# Private Drive playback: isolated deployment checklist

Do not change the default catalogue or publish an APK from this checklist. The IONOS VPS runs Node 18 for existing services; this package requires Node >=20. Use a separate, supported Node runtime by absolute path in the new service. Do not upgrade the system Node, restart IPTV, or overwrite the live Drive PHP or its configuration. The PHP-FPM socket is FastCGI, not HTTP: never pass it to the Node relay's HTTP client.

## Stage the Drive target first

- Identify the actual FastCGI target and required per-location parameters for the existing Drive PHP from the effective Nginx config. A PHP-FPM socket visible in `/run/php` is not proof that the Drive route uses that pool.
- Give the canary a distinct private Drive entry point and private registry. Limit its authorized file to an owned test clip in a restricted shared Drive folder. Use a separate canary signing context, or prove that the private entry point cannot mint or expose any capability accepted by the public legacy route. Do not place the canary's Drive ID, generated capability, credentials or registry in this repository.
- Give the Node user read-only access to the private registry and the HTTP Unix socket. Use a root-owned socket directory mode 0750 with only the staging service group; check socket access as the service user. The example bridge is **not** a public Nginx include. Replace its two upstream placeholders only after the actual private Drive PHP target is verified. Don't point it at the production public PHP by default.
- Nginx must not log the bridge query (it contains a server-only capability), request Authorization or upstream URLs. Keep the public gateway's logs to status-only metrics. Public clients must never receive the raw Drive URL, token or registry.

## Deploy the gate in isolation

- Use a new unprivileged user and node binary, the locked package versions, and a dedicated supported server identity. Check that the identity can verify and check revocation of Firebase tokens and read the membership status; an FCM-only identity is not presumed to have these privileges. Set credentials via systemd credentials or a least-privilege preconfigured runtime identity, not a URL, a public directory or command history. Credential provisioning is not part of this checklist.
- Configure `CALAMAR_VOD_PORT=9108`, `CALAMAR_FIREBASE_PROJECT`, `CALAMAR_PRIVATE_VOD_REGISTRY` and `CALAMAR_INTERNAL_DRIVE_SOCKET`. Run the Node process in the foreground on loopback. Before any route is public, verify a known ID returns 401 without auth (including manifest, segment, HEAD and range) and a malformed path returns 404.
- Expose only the new exact route family through the existing TLS virtual host after a successful configuration check and a rollback backup. Take care that internal FastCGI handling or HLS conversion never jumps to the legacy public route; no redirects are accepted by the gateway. Do not enable the catalogue flag.

## Acceptance checks before enabling import

1. An allowed verified test account plays the owned synthetic clip in a browser and Android/TV, and can seek. A blocked or signed-out account gets no bytes; a copied URL opened in an independent browser session fails. Repeat for the manifest, a segment and a byte range. Confirm the player sends only the Calamar session token to the first-party gateway.
2. The staging endpoint reads the allowlisted restricted Drive root as administrator; forbidden roots, invalid sessions and nondownloadable files don't produce media URLs. The user can preview and commit an additive plan to the private catalogue only; confirm stable item/episode IDs, preservation of existing episodes and no public catalogue writes.
3. Independently validate the existing M3U/Wiseplay/Xtream lists, live HLS, old app and casting paths. Keep them unchanged until they have equivalent playback authorization or the owner chooses a different transition. Don't enable the session-only switch for the existing library while any active user path depends on the legacy catalogue. Third-party original URLs are outside Calamar's ability to revoke.
