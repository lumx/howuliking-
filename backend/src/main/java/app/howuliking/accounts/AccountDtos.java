package app.howuliking.accounts;

import java.time.OffsetDateTime;
import java.util.UUID;

record AccountProfile(UUID id, String email, String username, String displayName,
                      UUID avatarId, OffsetDateTime createdAt, int acceptedTermsVersion) {}

record UpdateProfileRequest(String username, String displayName, UUID avatarId, boolean avatarSpecified) {}
