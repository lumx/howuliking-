package app.howuliking;

import org.springframework.boot.builder.SpringApplicationBuilder;

public class PrivacyWorkerApplication {
    public static void main(String[] args) {
        new SpringApplicationBuilder(PrivacyWorkerConfiguration.class).profiles("privacy-worker").run(args);
    }
}
