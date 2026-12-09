package app.howuliking;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

@Component
class PrivacyMail {
    private final JavaMailSender sender;
    private final String from;

    PrivacyMail(ObjectProvider<JavaMailSender> sender,
            @Value("${rating.privacy-mail-from}") String from) {
        this.sender = sender.getIfAvailable();
        this.from = from.strip();
    }

    boolean configured() {
        return sender != null && !from.isEmpty();
    }

    void send(String recipient, String subject, String body) {
        var mail = new SimpleMailMessage();
        mail.setFrom(from);
        mail.setTo(recipient);
        mail.setSubject(subject);
        mail.setText(body);
        sender.send(mail);
    }
}
