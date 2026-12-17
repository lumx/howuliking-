package app.howuliking.accounts;

import java.util.UUID;

record AccountProfile(UUID id, String username, String displayName, UUID avatarId, int acceptedTermsVersion) {}

record UpdateProfileRequest(String username, String displayName, UUID avatarId, boolean avatarSpecified) {}
