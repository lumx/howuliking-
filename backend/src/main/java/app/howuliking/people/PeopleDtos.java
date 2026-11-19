package app.howuliking.people;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

record PersonView(UUID id, String username, String displayName, String avatarUrl) {}
record FriendRequestView(UUID id, PersonView sender, PersonView recipient, String state, OffsetDateTime createdAt) {}
record CreateFriendRequest(UUID recipientId) {}
record DecisionRequest(String decision) {}
record FriendLinkView(String token, String url, OffsetDateTime expiresAt) {}
record GroupView(UUID id, String name, List<UUID> memberIds) {}
record GroupRequest(String name, List<UUID> memberIds) {}
record FriendLinkInfo(String token, PersonView creator, OffsetDateTime expiresAt, boolean accepted) {}
