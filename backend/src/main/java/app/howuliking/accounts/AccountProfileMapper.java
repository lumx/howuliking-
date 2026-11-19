package app.howuliking.accounts;

import app.howuliking.generated.model.Profile;
import org.mapstruct.Mapper;

/** Maps the private database projection to the generated HTTP profile model. */
@Mapper(componentModel = "spring")
public interface AccountProfileMapper {
    Profile toProfile(AccountProfile profile);
}
