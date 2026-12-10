package app.howuliking;

import java.text.MessageFormat;
import java.util.Locale;

enum PrivacyEmailTemplate {
    DOWNLOAD_RECEIPT("We received your how u liking? data download request",
            "We received a request to download your how u liking? data. "
            + "When your ZIP is ready, we’ll send a separate email with the download link.\n\n"
            + "If you didn’t request this, email support using the contact on {0} "
            + "and include this request reference: {1}."),
    DOWNLOAD_READY("Your how u liking? data download is ready",
            "Your requested data archive is ready. Open this link and sign in to the account that requested it. "
            + "Your download link expires on {1}.\n\n{0}\n\n"
            + "If you need help with your request, contact privacy support from the app or the privacy page."),
    DELETION_COMPLETE("Your how u liking? account deletion is complete",
            "Your account deletion is complete. Your account is closed and its data has been removed from the live app. "
            + "Limited records may be kept as described in our privacy policy, and backups expire on their normal schedule.\n\n"
            + "If you need help with your request, contact privacy support through the privacy page:\n{0}");

    private final String subject;
    private final MessageFormat body;

    PrivacyEmailTemplate(String subject, String body) {
        this.subject = subject;
        this.body = new MessageFormat(body, Locale.ENGLISH);
    }

    void send(PrivacyMail mail, String recipient, String... values) {
        // MessageFormat is mutable. Each delivery uses a copy of the parsed pattern.
        var formatter = (MessageFormat) body.clone();
        mail.send(recipient, subject, formatter.format((Object[]) values));
    }
}
