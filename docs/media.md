# Media and storage

## Photo uploads and storage

Drag a round photo to position it, pinch to resize it, or twist two fingers to rotate it. Zooming out leaves a black background around the photo. Use **Text**, **Emoji**, and **Layers** below the photo to add and edit overlays. Framing and overlays stay in the local draft. When you tap **Send round**, the app renders the main JPEG on the device and removes location metadata before upload. The app sends its thumbnail crop with the upload reservation. Small originals are accepted. The exported JPEG is at least 80 px per edge.

| Image | Maximum dimensions | Maximum size | Used for |
| --- | --- | --- | --- |
| Round detail | 1440 px per edge, selected frame aspect ratio | 600 KiB | Ballots and round details |
| Round thumbnail | 160 × 160 px | 32 KiB | Trailing 48 dp image centered in the Home row |
| Profile picture | 256 × 256 px | 96 KiB | The owner's profile and accepted friends' views |

The send screen shows **Prepare photo** and **Upload and send round**, with progress on the photo and recovery beside the steps. The app reserves an upload with the JPEG’s exact length and SHA-256 checksum, then transfers it directly to private staging with a signed PUT. iOS uses file-backed background transfers and Android uses WorkManager. Relaunch checks the original job and resumes missing transfers. The worker validates the upload, generates its thumbnail and publishes the round with invitations and Activity. Older clients complete their two-file transfer. The invited beta generates a center-cropped thumbnail for those uploads. The voting timer starts at publication. An exact closing date and time stays fixed and must still be in the future when the round publishes. [Upload API](../backend/openapi/openapi.yaml)

The backend stores approved detail images and thumbnails together for authenticated delivery. Older rounds with one stored image use that image for both views. Profile photo processing uses the same queue. The current avatar is replaced only when the user saves the profile with an approved photo.

The media endpoint checks access on every fetch and returns `Cache-Control: no-store, private`. The app clears its temporary display files when the screen loses focus or the app goes into the background. It fetches images again on focus or resume. Saving profile text alone preserves the current picture. An explicit removal clears it, and an expired upload can be retried with the selected photo.

Staging cleanup runs after the signed URLs expire. Failed publication attempts keep a cleanup record until their private objects can be deleted. A periodic sweep checks committed media and active cleanup records before removing orphaned approved objects. Unattached approved photos become eligible for cleanup after one day. Account deletion cancels pending uploads, revokes media access immediately, and schedules removal of existing photos.

### Hosted photo storage

Invited workstation photos use private SeaweedFS on the capped SSD. [Workstation media setup](runbooks/application-chart.md#invited-workstation-media) On Hetzner, use separate private Object Storage buckets and credentials for synthetic and live data. Match `RATING_STORAGE_ENDPOINT` and `RATING_STORAGE_REGION` to the bucket’s location (for example, `https://fsn1.your-objectstorage.com` and `fsn1`). Supply `RATING_STORAGE_BUCKET`, `RATING_STORAGE_ACCESS_KEY`, and `RATING_STORAGE_SECRET_KEY` through backend secrets. Uploads use the signed Hetzner host. Approved reads go through Spring with shared caching off. Verify the signer and bucket policy before enabling tester uploads. [ADR 0002](adr/done/0002-private-beta-photo-storage.md)

Host OpenModerate on the backend's private container network without publishing its port. Set `RATING_MODERATION_URL` to its private origin (for example `http://openmoderate:8000`) and set `RATING_MODERATION_API_KEY` to the secret supplied as `OPENMODERATE_API_KEY` on the model container. Use HTTPS if the request crosses hosts. Hosted profiles require these settings. In enforced mode a model outage leaves the upload pending for retry. The invited workstation publishes validated media and records the model outcome afterward. Measure the selected model's throughput and review its decisions on labeled examples before enabling public uploads.

The [moderation prototype runbook](research/moderation-prototype.md) covers shadow decisions and the opt-in publication check. The [image benchmark](research/moderation-stock-image-benchmarks.md) includes per-model results and commands for replaying them on a stock RTX 3090.

Hosted backend URLs for the public site, Kratos admin proxy, storage, JWT issuer, and JWKS must use HTTPS. The backend container requires exactly one hosted profile. Photo uploads share a PostgreSQL-backed limit of 10 attempts per account per minute. Clients that hit the limit receive HTTP 429 with a `Retry-After` header.

Roll out the new backend and mobile builds together. The mobile upload API now uses `/v1/media/uploads`. The authenticated photo download API continues to serve existing media.

Signed URLs expire 15 minutes after reservation. An unused URL creates no object. The worker gives in-flight transfers five extra minutes to finish before expiring incomplete jobs, then sweeps staging keys for expired, cancelled, failed, and completed jobs. Verify hosted signed PUTs with matching and mismatched lengths, content types, and checksums, plus staging reads and deletes, before enabling the beta deployment. Configure a lifecycle rule to expire keys under `staging/` after two days as a fallback. Keep approved media outside that rule. [Hetzner lifecycle policies](https://docs.hetzner.com/storage/object-storage/howto-protect-objects/manage-lifecycle/)

In EAS, set HTTPS URLs for `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_AUTH_URL` and a matching public `EXPO_PUBLIC_CRASH_DSN` separately for `preview` and `production`. Run `eas build --platform ios --profile dev` or `eas build --platform ios --profile prod` from `apps/mobile`. Use `workstation` and `live-store` for the configured beta site and its separate crash projects. Store only public client settings in Expo.

Use the `local` profile for day-to-day Xcode and Metro work. Release-profile commands skip local Expo dotenv files. Regenerate the iOS project after an Expo SDK upgrade or before switching profiles with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --clean --platform ios`. Substitute the target profile and set `EXPO_NO_DOTENV=1` for dev or prod. This replaces the generated iOS directory.

The invited workstation provisions private Grafana dashboards for the application, its dependencies and the telemetry services. [Dashboard access and automated checks](runbooks/workstation-observability.md)
