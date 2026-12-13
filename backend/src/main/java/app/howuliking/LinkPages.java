package app.howuliking;

import java.util.List;
import java.util.Locale;
import java.util.Map;

import app.howuliking.accounts.AccountService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.ModelAndView;

@Controller
class LinkPages {
    private final String installUrl;
    private final String email;
    private final String operatorName;
    private final String privacyDetails;
    @Value("${rating.moderation.pre-publish:false}")
    private boolean prePublish;
    @Value("${rating.gdpr.support-case-retention-days:90}")
    private int supportCaseDays = 90;
    private final String appId;
    private final String appScheme;
    private final String androidPackage;
    private final String androidCertificate;

    LinkPages(@Value("${rating.install-url}") String installUrl,
            @Value("${rating.support-email}") String email, @Value("${rating.ios-app-id}") String appId,
            @Value("${rating.app-scheme}") String appScheme,
            @Value("${rating.android-package-id}") String androidPackage,
            @Value("${rating.android-cert-sha256}") String androidCertificate,
            @Value("${rating.operator-name}") String operatorName,
            @Value("${rating.privacy-details:}") String privacyDetails) {
        this.installUrl = installUrl;
        this.email = publicMailbox(email.strip()) ? email.strip() : "";
        this.privacyDetails = reviewedValue(privacyDetails);
        this.operatorName = reviewedValue(operatorName);
        this.appId = appId;
        this.appScheme = appScheme;
        this.androidPackage = androidPackage;
        this.androidCertificate = androidCertificate.toUpperCase(Locale.ROOT);
    }

    @GetMapping(value = "/.well-known/assetlinks.json", produces = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<List<Map<String, Object>>> androidAssociation() {
        if (!androidPackage.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+")
                || !androidCertificate.matches("[0-9A-F]{2}(:[0-9A-F]{2}){31}")) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(List.of(Map.of(
                "relation", List.of("delegate_permission/common.handle_all_urls"),
                "target", Map.of("namespace", "android_app", "package_name", androidPackage,
                        "sha256_cert_fingerprints", List.of(androidCertificate)))));
    }

    @GetMapping(value = "/.well-known/apple-app-site-association", produces = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> siteAssociation() {
        if (appId.isBlank()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(Map.of("applinks", Map.of("details", List.of(
                Map.of("appIDs", List.of(appId), "components", List.of(
                        Map.of("/", "/f/*"), Map.of("/", "/r/*"), Map.of("/", "/t/*"),
                        Map.of("/", "/data-download")))))));
    }

    @GetMapping("/data-download")
    ModelAndView dataDownload(@RequestParam(name = "request", defaultValue = "") String request,
            jakarta.servlet.http.HttpServletResponse response) {
        privatePage(response);
        boolean validRequest = request.matches("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
        String path = validRequest ? "/data-download?request=" + request : "/data-download";
        response.setHeader("Content-Security-Policy",
                "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
        return page("Download my data", "Open the app and sign in to check your download.",
                appLink(path), "Open how u liking?").addObject("exportLink", validRequest);
    }

    @GetMapping("/f/{token:[a-zA-Z0-9_-]{8,128}}")
    ModelAndView friend(@PathVariable String token, jakarta.servlet.http.HttpServletResponse response) {
        privatePage(response);
        return page("A friend invitation", "Open the app to review the invitation.",
                appLink("/f/" + token), "Open invitation");
    }

    @GetMapping("/r/{id:[a-fA-F0-9-]{36}}")
    ModelAndView round(@PathVariable String id, jakarta.servlet.http.HttpServletResponse response) {
        privatePage(response);
        return page("You’re invited", "Open the app and sign in with the account your friend invited.",
                appLink("/r/" + id), "Open how u liking?");
    }

    @GetMapping("/t/{shareId:[a-zA-Z0-9_-]{8,128}}")
    ModelAndView template(@PathVariable String shareId, jakarta.servlet.http.HttpServletResponse response) {
        privatePage(response);
        return page("Shared template", "Sign in or create an account to open this template.",
                appLink("/t/" + shareId), "Open how u liking?");
    }

    @GetMapping("/")
    ModelAndView home() {
        return sitePage("/", "Rate things with friends", """
                Snap a photo of something you’re trying, ask a few questions and invite friends to vote.
                Only you and the people you invite can open the round. The private beta is for adults aged 18 and over.
                """, "/support", "Get help or report a concern")
                .addObject("operatorName", namedOperator() ? operatorName : null)
                .addObject("contactEmail", email.isBlank() ? null : email);
    }

    @GetMapping("/child-safety")
    ModelAndView childSafety() {
        return sitePage("/child-safety", "Child safety standards", """
                How u liking? is for adults aged 18 and over. We prohibit child sexual abuse and exploitation,
                including grooming, sextortion and sharing child sexual abuse material.
                If someone is in immediate danger, contact local emergency services.
                """, "/support", "Contact support")
                .addObject("sections", List.of(
                        new Section("report", "Report a child safety concern", """
                                Choose Report on the round, photo, account or public template. Select Child safety concern
                                and tap Send report. On older versions select Threat or immediate safety concern.
                                """, """
                                You can also contact support without an account. Mention child safety, the username or round
                                title if known, and where you saw the problem. Do not attach or forward suspected abuse material.
                                """),
                        new Section("review", "How reports are handled", """
                                Child safety reports go to the urgent review queue. The operator can remove content and
                                suspend accounts. We report suspected child sexual abuse material to the appropriate
                                authorities as required by law.
                                """)));
    }

    private static String reviewedValue(String value) {
        return value.toUpperCase(Locale.ROOT).contains("TODO") ? "" : value.strip();
    }

    private boolean namedOperator() {
        return !operatorName.isBlank() && !"how u liking?".equalsIgnoreCase(operatorName);
    }

    static boolean publicMailbox(String email) {
        if (!email.matches("[A-Za-z0-9_+.-]+@[A-Za-z0-9.-]+") || email.contains("..")
                || email.startsWith(".") || email.contains(".@") || email.contains("@.")) return false;
        String domain = email.substring(email.indexOf('@') + 1).toLowerCase(Locale.ROOT);
        return domain.contains(".") && !domain.endsWith(".")
                && !domain.matches("(?:.*[.])?(?:test|invalid|example|localhost|local|example[.](?:com|org|net))");
    }

    @GetMapping("/support")
    ModelAndView support() {
        return contactPage("/support", "Support", """
                Need help with how u liking? You can report a problem, ask for a photo to be removed or get
                help with your account even if you can’t sign in. Never email a sign-in code, a private photo,
                an invitation link or a data download link.
                """, "Email support", "")
                .addObject("sections", List.of(
                        new Section("report", "Report a concern", """
                                In the app, use Report on a round, photo, account or public template. Choose a reason
                                and tap Send report. You can also block an account to limit contact and sharing.
                                """, """
                                Without an account, email a brief description and the username or round title if known.
                                If a photo was shared without permission, tell us where you saw it. Do not send the image.
                                For a child safety concern, say so in the subject. If someone is in immediate danger,
                                contact local emergency services.
                                """),
                        new Section("sign-in", "Trouble signing in?", """
                                Check the email address you entered and look in your spam folder. If you request another
                                code, use the most recent one in the app. If that fails, tell support when you tried
                                and whether you use Android or iPhone.
                                """),
                        new Section("review", "Question a moderation decision", """
                                If a photo was blocked before sharing, tell us when it happened and which message
                                appeared. For a removed post, open Profile → Settings and privacy → Moderation decisions
                                to see any available appeal. You can also email support for a human review.
                                """),
                        new Section("data", "Privacy and account requests", """
                                You can request a copy of your information, ask us to correct it or request deletion
                                by email. Include a request reference if you have one. We may need to verify ownership.
                                """)));
    }

    @GetMapping("/terms")
    ModelAndView terms() {
        return sitePage("/terms", "Terms of use", """
                Version %d. The private beta is for adults aged 18 and over. Use how u liking? to rate
                things and experiences with friends.
                """.formatted(AccountService.TERMS_VERSION), "/support", "Contact support")
                .addObject("sections", List.of(
                        new Section("ratings", "Appearance ratings", """
                                When self-ratings are enabled, you may ask invited friends to score your own appearance
                                in a private round you host. Use a photo of yourself alone for that request.
                                Only give appearance feedback when the adult host asks for it.
                                """, """
                                Do not ask for appearance scores in online templates or profile photos. Never rate a minor’s
                                appearance, compare people’s looks, or run “hot or not” votes. Humiliation, bullying,
                                threats, hate, sexual content and other abusive or illegal content are prohibited.
                                """),
                        new Section("sharing", "Photos and sharing", """
                                Share only photos you have permission to use and share. Get permission from the people
                                shown before uploading. Private rounds are available to the host and invited accounts.
                                Signed-in people can open a shared template link. Listed templates can also be found
                                by title, tags or author.
                                """),
                        new Section("safety", "Reports and account access", """
                                Use Report to flag a round, photo, account or public template. You can block another
                                account. We may remove content and suspend accounts that violate these terms.
                                You can stop using the service and request deletion of your account at any time.
                                """)));
    }

    @GetMapping("/delete-account")
    ModelAndView deleteAccount() {
        return contactPage("/delete-account", "Delete your how u liking? account", """
                You can request deletion of your account and data without reinstalling the app or signing in.
                Email us from your account address if possible. If you’ve lost access, tell us.
                We’ll verify ownership first. Never email a verification code.
                """, "Request account deletion by email", "?subject=Delete%20my%20how%20u%20liking%20account"
                        + "&body=Please%20delete%20my%20how%20u%20liking%20account%20and%20associated%20data.")
                .addObject("sections", List.of(
                        new Section("in-app", "Delete in the app", """
                                Open Profile → Settings and privacy → Delete account. Tap Send deletion code,
                                enter the code in the app, then tap Delete account and confirm.
                                """, """
                                Deletion is permanent. If you want a copy first, use Download my data and save the ZIP
                                before confirming. Deletion cancels pending downloads and disables existing links.
                                """),
                        new Section("removed", "What gets deleted", """
                                Once deletion starts, access to the account and its photos ends immediately.
                                We clear your profile and remove your sign-in identity, hosted rounds, votes, friends,
                                groups, templates, notification registrations and linked measurements.
                                We queue uploaded photos for removal from private storage.
                                """),
                        new Section("retained", "What can remain", RETENTION, """
                                Copies of template questions that others saved can stay in their libraries.
                                You control any downloads you saved outside the app.
                                """)));
    }

    private static final String RETENTION = """
            We keep a limited account identifier and deletion record to prevent old sessions from reopening
            your account and to track cleanup. Safety reports expire 90 days after submission.
            Operational backups expire after 30 days.
            """;

    private ModelAndView contactPage(String path, String heading, String description, String label, String query) {
        return sitePage(path, heading, description, email.isBlank() ? null : "mailto:" + email + query, label)
                .addObject("contactEmail", email.isBlank() ? null : email)
                .addObject("contactUnavailable", email.isBlank());
    }

    @GetMapping("/privacy")
    ModelAndView privacy() {
        boolean ready = namedOperator() && !email.isBlank() && !privacyDetails.isBlank();
        return contactPage("/privacy", "Privacy", """
                This privacy policy covers how u liking? and its private beta. Learn who can see your photos,
                how we use your information and how to get a copy or request deletion.
                """, "Email about privacy", "?subject=Privacy%20request")
                .addObject("privacyReady", ready)
                .addObject("operatorName", namedOperator() ? operatorName : null)
                .addObject("sections", List.of(
                        new Section("operator", "Who uses your data and why", privacyDetails.isBlank()
                                ? new String[]{"The operator’s notice about legal bases and international transfers is pending."}
                                : privacyDetails.split("\\R\\s*\\R")),
                        new Section("information", "Information we collect", """
                                We use your email for sign-in and store your profile, terms acceptance, friends,
                                groups, rounds, templates, photos, votes, reports and preferences. We also receive
                                invitations, photos, ratings and reports that other people submit about you.
                                Support receives what you include in your messages.
                                """, """
                                Our services use encrypted connections. Network providers process connection details
                                such as IP addresses. To investigate errors and abuse, we keep service logs with
                                request identifiers, timings and outcomes for up to 90 days in the beta.
                                """),
                        new Section("photos", "Photos and safety checks", """
                                When you send a round or save a profile photo, the app uploads a prepared image.
                                The host and invited accounts can view the round photo. Your friends can see your
                                profile photo. Authorized reviewers can inspect content to investigate safety concerns.
                                """, prePublish ? """
                                We check uploaded photos in private storage before sharing them. Our server scans
                                each file for malware. Automated checks analyze images, text in photos and the
                                wording you submit. A flagged photo stays unpublished. Temporary uploads are queued
                                for cleanup after upload links expire. If you think a check was wrong, contact
                                support without sending the photo.
                                """ : """
                                Our automated checks analyze images, including text in photos, and wording you submit.
                                Content may be visible before checks finish. Checks can flag or restrict content.
                                A reviewer can remove content.
                                """),
                        new Section("sharing", "Rounds and sharing", """
                                Hosts see who submitted each ballot. Voters see their own scores and can see averages
                                after three ballots count. Blocking removes votes between the two accounts.
                                """, """
                                Shared template links require sign-in to view questions. Listed templates show
                                the author, stars, rating count, favourites and measured uses. Saving another
                                author’s template records the edition you saved so you can rate it.
                                """),
                        new Section("appeals", "Moderation and appeals", """
                                A reviewer can remove shared content. In Settings and privacy, open Moderation decisions
                                to see available reasons and request human review within 90 days of removal.
                                We keep review evidence while an appeal is pending and schedule its deletion 90 days
                                after the decision or appeal outcome. A removal record can remain to enforce the restriction.
                                """),
                        new Section("notifications", "Notifications", """
                                When you enable push, we store a device token and notification preferences.
                                You can turn off push on one phone and choose categories across your phones in
                                Notification settings. Eligible activity stays under the Home bell.
                                Deletion removes your push registrations and queued notifications.
                                """),
                        new Section("analytics", "Product analytics", """
                                If you opt in, self-hosted Umami measures selected actions, platform, app version,
                                completed rounds and votes under a pseudonym shared across your phones.
                                We measure notification delivery to the provider, opens and whether an invite leads
                                to a usable ballot and vote. We retain linked events for up to 90 days.
                                """, """
                                With your permission, completed rounds contribute to a template edition’s use count.
                                Turn off Product analytics in Settings and privacy to stop sharing and erase linked
                                measurements and contributions. Offline changes reach us when your phone reconnects.
                                Deleting your account also removes these measurements.
                                """),
                        new Section("diagnostics", "Crash reports and diagnostics", """
                                These are separate, optional choices under Settings and privacy → Diagnostic sharing.
                                Both start off. Crash reports include a stack trace, app build, operating system and
                                a technical identifier when available. Diagnostics include the type, timing and outcome
                                of app operations and technical identifiers.
                                """, """
                                We retain submitted reports for 14 days. Turning sharing off clears unsent reports.
                                Turning off diagnostics also removes your account’s stored diagnostics once the app reconnects.
                                """),
                        new Section("copy", "Access a copy of your data", """
                                Open Profile → Settings and privacy → Download my data. The ZIP contains selected
                                records and is available for 72 hours after it’s ready. You can resend the email from
                                that screen. We record when our mail server accepts each email, when you first open
                                the link in the signed-in app and which ZIP transfers our server completes.
                                """, """
                                Email the privacy contact for additional records, a different delivery method or help
                                if you cannot sign in. Include your request reference if available. Never email a
                                verification code or a download link.
                                """),
                        new Section("retention", "Account deletion and retention", """
                                We keep your profile and saved content while your account is active unless removed
                                earlier. Delete your account in Settings and privacy or request deletion by email.
                                Access ends when deletion starts. Photos and other records are removed in stages.
                                """, RETENTION, """
                                We retain privacy case references and status information while the case is open
                                and for %d days after closure. Support correspondence is separate from these records.
                                """.formatted(supportCaseDays)),
                        new Section("rights", "Your rights", """
                                Depending on where you live, you may ask to access, correct, erase, restrict or transfer
                                your data, object to processing and complain to a data protection authority. You may withdraw
                                optional consent at any time. This does not affect earlier processing under that consent.
                                Contact us by email to exercise these rights. We may need to verify your identity.
                                """)));
    }

    private ModelAndView sitePage(String path, String heading, String description, String action, String label) {
        return page(heading, description, action, label).addObject("sitePath", path);
    }

    private ModelAndView page(String heading, String description, String action, String actionLabel) {
        return new ModelAndView("link")
                .addObject("heading", heading).addObject("description", description)
                .addObject("action", action).addObject("actionLabel", actionLabel)
                .addObject("installUrl", action != null && action.startsWith(appScheme + ":") && !installUrl.isBlank()
                        ? installUrl : null);
    }

    private String appLink(String path) {
        return appScheme + "://" + path;
    }

    private static void privatePage(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", CacheControl.noStore().getHeaderValue());
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Robots-Tag", "noindex, nofollow");
    }

    private record Section(String id, String heading, String... paragraphs) {}
}
