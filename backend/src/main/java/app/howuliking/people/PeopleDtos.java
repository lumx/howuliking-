package app.howuliking.people;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import app.howuliking.ApiFailure;
import org.springframework.http.HttpStatus;

record PersonView(UUID id, String username, String displayName, UUID avatarId) {}
record FriendRequestView(UUID id, PersonView sender, PersonView recipient, String state, OffsetDateTime createdAt) {}
record CreateFriendRequest(UUID recipientId) {}
record DecisionRequest(String decision) {}
record FriendLinkView(String token, String url, OffsetDateTime expiresAt) {}
record GroupView(UUID id, String name, List<UUID> memberIds) {}
record GroupRequest(String name, List<UUID> memberIds) {
    GroupRequest {
        validateMembers(memberIds);
    }

    static void validateMembers(List<UUID> memberIds) {
        if (memberIds == null || memberIds.stream().anyMatch(Objects::isNull)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST,
                    "INVALID_GROUP_MEMBERS", "Choose valid group members.");
        }
    }
}
record FriendLinkInfo(String token, PersonView creator, OffsetDateTime expiresAt, boolean accepted) {}
