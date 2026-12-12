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
    private static final String CONTACT_TODO = "TODO — Add a monitored public support email. Email support is unavailable during this beta.";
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
        this.email = publicMailbox(email) ? email : "";
        this.privacyDetails = privacyDetails.strip();
        this.operatorName = operatorName;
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
        return page("Rate things with friends",
                "Choose a photo, ask your friends a few questions and see how your private round scored.",
                "/support", "Get help or report a concern")
                .addObject("operatorName", operatorName);
    }

    @GetMapping("/child-safety")
    ModelAndView childSafety() {
        return page("Child safety standards", """
                How u liking? prohibits child sexual abuse and exploitation, including grooming, sextortion
                and sharing child sexual abuse material. You can report a round, account or public template
                using Report in the app. If you do not have an account, contact support with the link or
                username and a brief description. Do not attach or forward suspected abuse material.
                """, "/support", "Contact support")
                .addObject("sections", List.of(new Section("How reports are handled", """
                        The site operator reviews reports and can remove content or suspend an account.
                        If someone is in immediate danger, contact your local emergency services.
                        """)));
    }

    static boolean publicMailbox(String email) {
        String domain = email.substring(email.lastIndexOf('@') + 1).toLowerCase(Locale.ROOT);
        return email.indexOf('@') > 0 && domain.contains(".") && !domain.endsWith(".")
                && !domain.matches("(?:.*[.])?(?:test|invalid|example|localhost|local|example[.](?:com|org|net))")
                && !email.matches(".*[?#%&].*");
    }

    @GetMapping("/support")
    ModelAndView support() {
        return page("Support", """
                To report a round, account, or public template, use Report in the app. Blocking limits contact
                and sharing with an account.
                """ + (email.isBlank() ? CONTACT_TODO :
                "For help signing in or reporting outside the app, email support with a brief description."),
                email.isBlank() ? null : "mailto:" + email, "Email support");
    }

    @GetMapping("/terms")
    ModelAndView terms() {
        return page("Terms of use", """
                Version %d. Use how u liking? to rate things and experiences with friends. Rating people’s
                appearance, humiliating people, bullying, threats, hate, sexual content, and other abusive or
                illegal content are prohibited.
                Share only photos you have permission to use and share. Get permission from the people
                shown before uploading. Private rounds are available to the host and invited accounts.
                Signed-in people can open a shared template link. Listed templates can also be found by title, tags or author.
                Use Report to flag a round, account, or public template. See Support for contact options. You can block
                another account. We may remove content and suspend accounts that violate these terms.
                You can stop using the service and request deletion of your account at any time.
                """.formatted(AccountService.TERMS_VERSION), "/support", "Contact support");
    }

    @GetMapping("/delete-account")
    ModelAndView deleteAccount() {
        return page("Delete your how u liking? account", """
                In the app, open Profile, Settings and privacy, then Delete account. A fresh email code
                confirms your request. Never send a verification code.
                Saved copies can keep the questions after you unpublish or delete a template. Deletion removes your account, profile, hosted rounds, votes, templates and uploaded photos.
                Moderation reports expire 90 days after submission, and operational backups expire after 30 days.
                """ + (email.isBlank() ? CONTACT_TODO :
                "You can also request deletion by email. Support will verify account ownership."),
                email.isBlank() ? null : "mailto:" + email + "?subject=Delete%20my%20how%20u%20liking%20account",
                "Request account deletion by email");
    }

    @GetMapping("/privacy")
    ModelAndView privacy() {
        boolean named = !operatorName.isBlank() && !"how u liking?".equalsIgnoreCase(operatorName.strip());
        boolean ready = named && !email.isBlank() && !privacyDetails.isBlank()
                && !(operatorName + email + privacyDetails).toUpperCase(Locale.ROOT).contains("TODO");
        return page("Privacy", email.isBlank() ? CONTACT_TODO : null,
                email.isBlank() ? null : "mailto:" + email, "Contact support")
                .addObject("privacyReady", ready)
                .addObject("sections", List.of(
                        new Section("Who controls your data", named ? operatorName :
                                "TODO — Identify the data controller before public registration."),
                        new Section("Purposes, legal bases and international transfers", privacyDetails.isBlank()
                                ? "TODO — Confirm the legal basis for each purpose and any international transfers and safeguards."
                                : privacyDetails),
                        new Section("Your rights", """
                                Depending on where you live, you may ask to access, correct, erase, restrict or transfer
                                your data, object to processing and complain to a data protection authority. You may withdraw
                                optional consent at any time. This does not affect earlier processing under that consent.
                                """),
                        new Section("Moderation and appeals", """
                                Automated checks can flag text and images or restrict content. A reviewer can remove content.
                                Open Moderation decisions in Settings and privacy to see the reason and request human review
                                within 90 days of removal. We keep review evidence while an appeal is pending and schedule
                                its deletion 90 days after the decision or appeal outcome. A removal record can remain to
                                keep the restriction in effect.
                                """),
                        new Section("Information we collect", """
                                How u liking? uses your email for sign-in and stores the profile, friends, rounds, photos and ratings
                                you submit. We also process reports, terms acceptance, notification preferences and a device
                                push token if you enable notifications.
                                """),
                        new Section("Notifications", """
                                You can turn off push on one phone and choose categories across all your phones in
                                Notification settings. Eligible activity stays under the Home bell.
                                Deleting your account removes all its push registrations and queued notifications.
                                """),
                        new Section("Rounds and sharing", """
                                Round access is limited to the host and invited accounts. Hosts see who submitted each
                                ballot. Voters see their own scores and can see averages after three ballots count.
                                Shared template links require sign-in to view questions. Listed templates show the author, stars,
                                rating count, favourites and measured uses. Saving another author’s template records that you saved
                                that edition so you can rate it. Blocking removes votes between the two accounts.
                                """),
                        new Section("Account deletion and retention", """
                                You can delete your account from Settings or request deletion on this website. We use service
                                providers for hosting, email delivery, photo screening and push notifications. Moderation reports
                                are retained for 90 days after submission. Operational backups have a 30-day retention period.
                                """),
                        new Section("Access a copy of your data", """
                                In the app, open Profile, Settings and privacy, then Download my data to get a ZIP
                                with selected app records. The request receipt includes a reference you can give
                                support. After the ZIP is ready, you have 72 hours to download it. You can resend
                                the download email from the same screen. We record when our mail server accepts
                                each email, when you first open the download link in the signed-in app, and the ZIP
                                transfers our server completes so support can help with your request.
                                """, email.isBlank() ? CONTACT_TODO : """
                                Use Contact support on this page to exercise a privacy right, request additional
                                records, or ask for help if you cannot sign in or need a different way to receive
                                your data. Include the request reference if you have one. Share verification
                                information through the secure method support gives you.
                                """),
                        new Section("Product analytics", """
                                Where offered, optional beta product analytics helps us improve round creation, voting speed
                                and feature choices. After sign-in you can allow or decline it for your account. We use
                                self-hosted Umami to measure selected actions, platform, app version and completed rounds and
                                votes under a pseudonym shared across your phones.
                                """, """
                                For notifications we measure provider acceptance, which types you open, and whether a round invite
                                leads to a usable ballot and a vote. Linked events are retained for up to 90 days.
                                If you opt in to measuring template use, completed rounds can contribute to an edition’s use count.
                                Your contribution is removed when you withdraw consent or delete your account.
                                """, """
                                Turn off Product analytics in Settings and privacy to stop sharing and erase linked measurements
                                across your phones. An offline withdrawal takes effect on the server when your phone reconnects.
                                Account deletion also erases these measurements.
                                """),
                        new Section("Crash reports and diagnostics", """
                                The app offers separate, optional settings for crash reports and diagnostics. Crash reports
                                include a stack trace, app build, operating system and a technical correlation ID when available.
                                Diagnostics include the type, timing and outcome of app operations and technical correlation IDs.
                                """, """
                                Both settings are off until you opt in. Turn them off in Settings and privacy at any time.
                                Unsent reports are cleared from the app. We retain submitted reports for 14 days. When
                                diagnostics sharing is turned off, the account's stored diagnostics are removed once the app
                                reconnects.
                                """)));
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

    private record Section(String heading, String... paragraphs) {}
}
