package app.howuliking.people;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import app.howuliking.ApiFailure;
import org.springframework.http.HttpStatus;

enum FriendAction { ACCEPT, DECLINE, DECLINE_AND_BLOCK, CANCEL }
enum RequestState { PENDING, ACCEPTED, DECLINED, BLOCKED, CANCELLED }

record PersonView(UUID id, String username, String displayName) {}
record FriendRequestView(UUID id, PersonView sender, PersonView recipient, RequestState state, OffsetDateTime createdAt) {}
record FriendLinkView(String token, OffsetDateTime expiresAt) {}
record GroupView(UUID id, String name, List<UUID> memberIds) {}
record GroupRequest(String name, List<UUID> memberIds) {
    GroupRequest {
        memberIds = members(memberIds);
    }

    static List<UUID> members(List<UUID> memberIds) {
        if (memberIds == null || memberIds.stream().anyMatch(Objects::isNull)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST,
                    "INVALID_GROUP_MEMBERS", "Choose valid group members.");
        }
        return List.copyOf(memberIds);
    }
}

record MemberChanges(String name, List<UUID> add, List<UUID> remove) {
    MemberChanges {
        add = GroupRequest.members(add);
        remove = GroupRequest.members(remove);
    }
}

record FriendLinkInfo(PersonView creator, boolean accepted) {}
