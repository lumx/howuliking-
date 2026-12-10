# Verify authentication email in Gmail for Android

Edit the shared code styles in [the Courier theme](../privacy-jobs/src/main/resources/courier/shared/email.body.theme.gotmpl). Keep the code in a single text node so users can select all six digits together. Match the label and expiry in the plain-text and HTML messages.

1. Deliver a synthetic sign-in message from local Kratos to Mailpit. Check that the six digits match in both message formats.
2. Open the delivered HTML in the Gmail Android app using a disposable test mailbox. Check the message once with Android in light mode and again in dark mode. Gmail can recolor an opaque yellow background to dark brown even when a browser displays the original color.
3. Inspect the code in each theme. The intended colors are yellow digits (`#FFE600`) on a dark badge (`#211D13`). Long-press the digits and check that Copy selects the complete code. Check automatic keyboard suggestions separately on the target device.
4. For privacy email, notification wording, cache behavior and release checks, use the [email and notification maintenance guide](runbooks/application-chart.md#changing-email-and-notification-copy).

On 10 December 2026 the Android Gmail emulator rendered the intended digit and badge colors in both themes and copied exactly six digits into a focused paste field. This check used a synthetic POP mailbox. Automatic suggestions depend on the receiving device and input method.
