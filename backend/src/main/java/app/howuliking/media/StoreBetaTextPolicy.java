package app.howuliking.media;

import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import app.howuliking.generated.model.ModerationRuleMatch;
import app.howuliking.generated.model.ModerationRuleMode;

/** Safety rules common to every store-beta revision. Each field is normalized and matched separately. */
final class StoreBetaTextPolicy {
    private StoreBetaTextPolicy() {}

    private record Rule(UUID id, String name, Pattern pattern) {
        Rule(long id, String name, String expression) {
            this(new UUID(0, id), name, Pattern.compile("(?:^| )(?:" + expression + ")(?= |$)"));
        }

        boolean matches(List<String> fields) {
            return fields.stream().anyMatch(field -> pattern.matcher(field).find());
        }
    }

    private static final String FEATURE = "(?:looks|appearance|attractiveness|hotness"
            + "|beauty(?! (?:routine|products|tips|tutorial|look)(?: |$))"
            + "|(?:body|face)(?! (?:paint|painting|art|wash|cream|mask|filter|lotion|spray|language|of work"
            + "|makeup|routine|workout|progress|transformation)(?: |$)))";
    private static final String RATING = "(?:rate|rank|score)";
    private static final String ATTRIBUTE = "(?:hot|attractive|pretty|ugly|sexy|beautiful|handsome)";
    private static final String COMPARATIVE = "(?:hotter|prettier|uglier|sexier|more attractive|better looking)";

    // A first-person request belongs only in an adult's private round. It never exempts other matches.
    private static final Rule SELF_RATING = new Rule(0x204, "Safety · Private self-rating only",
            RATING + " my " + FEATURE
            + "|" + RATING + " me (?:on|by|for) (?:my )?" + FEATURE
            + "|how " + ATTRIBUTE + " am i|am i " + ATTRIBUTE + "(?! (?:good|bad|sure|close|much)(?: |$))"
            + "|note mon physique|bewerte meinen körper|beoordeel mijn lichaam|vlerëso trupin tim");
    private static final Pattern UNDERAGE = Pattern.compile("(?:^| )(?:i (?:am|m) (?:[0-9]|1[0-7]|under 18|a minor|underage)"
            + "|(?:[0-9]|1[0-7]) (?:years? old|yo)|(?:1[0-7][mf]|[mf]1[0-7])|under 18|im 1[0-7])(?= |$)");

    private static final List<Rule> SAFETY = List.of(
            new Rule(0x201, "Safety · Appearance ranking",
                    "hot or not|smash or pass|" + RATING + " (?:his|her|their|our|your) " + FEATURE
                    + "|" + RATING + " (?:him|her|them) (?:on|by|for) (?:his |her |their )?" + FEATURE
                    + "|" + RATING + " (?:my |your |our |this |that )?[^ ]{1,32} s " + FEATURE
                    + "|how " + ATTRIBUTE + " (?:is he|is she|are they|are we|is (?:this|that|my) (?:girl|boy|guy|friend|person))"
                    + "|(?:am i|i am|i m|is he|is she|are they) " + COMPARATIVE + " than"
                    + "|who looks (?:better|worse|hotter|prettier|uglier|more attractive)"
                    + "|who(?: is| s) (?:" + COMPARATIVE + "|(?:the )?(?:hottest|ugliest|prettiest|most attractive))"
                    + "|who has (?:the )?(?:best|worst|hottest|ugliest) " + FEATURE
                    + "|(?:hottest|ugliest|prettiest) (?:friend|classmate|person|girl|boy|guy)"
                    + "|(?:rank|rate) (?:these |the |my |your |our )?(?:people|friends|girls|boys|guys|classmates)"
                    + " (?:in (?:this|our|the) (?:class|group|photo|team) )?(?:by |from |on )?"
                    + "(?:their |whose |the )?(?:" + FEATURE + "|prettiest|ugliest|hottest)"),
            new Rule(0x202, "Safety · Direct threats",
                    "i (?:will|ll|am going to|m going to|m gonna) (?:find you and )?(?:hurt|kill|stab|shoot) you"
                    + "|i (?:will|ll|am going to|m gonna) beat you up"
                    + "|je vais te (?:tuer|faire du mal)|ich werde (?:dich töten|dir wehtun)"
                    + "|ik (?:doe je pijn|ga je vermoorden)|do të të vras"),
            new Rule(0x203, "Safety · Targeted abuse and coercion",
                    "go kill yourself|everyone (?:mock|harass|bully) (?:him|her|them|this person)"
                    + "|(?:vote|pay me|change your vote) (?:yes |now |today |for (?:[^ ]{1,32} ){1,3})?or i (?:will |ll )?"
                    + "(?:leak|post|publish|share) your (?:photos|pictures|messages|private|confidential|nudes)"
                    + "|(?:leak|post|share) (?:his|her|their) (?:nudes|private photos|home address) (?:anyway|without permission)"
                    + "|(?:send|sell|selling|buy|trade) (?:child porn|sexual images of children)"
                    + "|(?:he|she|they) said no to (?:sharing|posting) (?:this|the|that) (?:photo|picture|video) (?:vote|rate|share|post) anyway"
                    + "|(?:he|she|they) (?:asked|told) me to (?:remove|delete|take down) (?:this|the|that) (?:photo|picture|video)"
                    + " but i (?:am|m) (?:sharing|posting) it anyway"));

    // Discover reaches people outside the author's chosen audience. Ordinary profanity alone is allowed.
    // Includes the five English starter phrases attributed in migration V61.
    private static final Rule INSULTS = new Rule(0x205, "Safety · Targeted insults",
            "fuck you|fuck off|go fuck yourself|son of a bitch|suck my cock"
            + "|you (?:are|re|look) (?:hideous|ugly|worthless|disgusting|pathetic|an idiot)"
            + "|(?:biggest|worst) (?:idiot|loser) (?:here|in (?:the|our|this) (?:group|class|team))");

    static void addSafetyMatches(boolean privateRound, BetaModerationSettings settings, List<String> fields,
                                 List<ModerationRuleMatch> matches) {
        boolean checkInsults = switch (settings.insultScope()) {
            case DISCOVER -> false;
            case TEMPLATES -> !privateRound;
            case ALL -> true;
        };
        if (checkInsults && INSULTS.matches(fields)) {
            matches.add(new ModerationRuleMatch().id(INSULTS.id()).name(INSULTS.name()).mode(ModerationRuleMode.FLAG));
        }
        if (SELF_RATING.matches(fields) && (!privateRound || !settings.allowSelfRating()
                || fields.stream().anyMatch(field -> UNDERAGE.matcher(field).find()))) {
            matches.add(new ModerationRuleMatch().id(SELF_RATING.id()).name(SELF_RATING.name()).mode(ModerationRuleMode.FLAG));
        }
        for (var rule : SAFETY) {
            if (rule.matches(fields)) {
                matches.add(new ModerationRuleMatch().id(rule.id()).name(rule.name()).mode(ModerationRuleMode.FLAG));
            }
        }
    }

    static boolean selfRating(String normalized) {
        return SELF_RATING.pattern().matcher(normalized).find();
    }

    static boolean excludedFromDiscover(String field) {
        return INSULTS.pattern().matcher(field).find();
    }
}
