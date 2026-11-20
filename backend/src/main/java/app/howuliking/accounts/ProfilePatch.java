package app.howuliking.accounts;

import java.util.UUID;

import app.howuliking.generated.model.ProfileInput;
import com.fasterxml.jackson.annotation.JsonSetter;
import org.springframework.lang.Nullable;

/** Records whether the request supplied the optional avatar field. */
public final class ProfilePatch extends ProfileInput {
    private boolean avatarSpecified;

    @Override
    @JsonSetter("avatarId")
    public void setAvatarId(@Nullable UUID avatarId) {
        super.setAvatarId(avatarId);
        avatarSpecified = true;
    }

    boolean avatarSpecified() {
        return avatarSpecified;
    }
}
