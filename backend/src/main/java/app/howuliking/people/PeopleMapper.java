package app.howuliking.people;

import app.howuliking.generated.model.FriendDecision;
import app.howuliking.generated.model.FriendLinkPreview;
import app.howuliking.generated.model.FriendRequest;
import app.howuliking.generated.model.Group;
import app.howuliking.generated.model.GroupChanges;
import app.howuliking.generated.model.GroupInput;
import app.howuliking.generated.model.Person;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.ValueMapping;

@Mapper
interface PeopleMapper {
    // A link or request does not grant access to a private avatar or group membership.
    @Mapping(target = "avatarId", ignore = true)
    @Mapping(target = "groupMember", ignore = true)
    Person person(PersonView person);

    @Mapping(target = "id", source = "creator.id")
    @Mapping(target = "displayName", source = "creator.displayName")
    @Mapping(target = "username", source = "creator.username")
    @Mapping(target = "avatarId", ignore = true)
    @Mapping(target = "groupMember", ignore = true)
    FriendLinkPreview friendLinkPreview(FriendLinkInfo link);

    FriendRequest friendRequest(FriendRequestView request);
    FriendAction action(FriendDecision.DecisionEnum decision);

    // Keep a block private from the sender.
    @ValueMapping(source = "BLOCKED", target = "DECLINED")
    FriendRequest.StateEnum state(RequestState state);

    MemberChanges changes(GroupChanges changes);
    GroupRequest request(GroupInput input);
    Group group(GroupView group);
}
