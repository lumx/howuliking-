package app.howuliking.rounds;

import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import app.howuliking.ApiFailure;
import org.springframework.http.HttpStatus;

public record RoundText(String title, List<String> questions) {
    private static final Pattern BLANK = Pattern.compile("[\\s\\uFEFF]*", Pattern.UNICODE_CHARACTER_CLASS);

    public RoundText {
        title = trim(title);
        if (isBlank(title) || title.length() > 80) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PROMPT", "Enter a title of 1 to 80 characters.");
        }
        if (questions == null || questions.isEmpty() || questions.size() > 10) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PROMPT", "Add between 1 and 10 questions.");
        }
        questions = questions.stream().map(RoundText::trim).toList();
        if (questions.stream().anyMatch(prompt -> isBlank(prompt) || prompt.length() > 120)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PROMPT", "Use 1 to 120 characters per question.");
        }
    }

    public Map<String, ?> moderationFields() {
        return Map.of("title", title, "questions", questions);
    }

    public static boolean isBlank(String value) {
        return value == null || BLANK.matcher(value).matches();
    }

    private static String trim(String value) {
        return value == null ? "" : value.strip();
    }
}
