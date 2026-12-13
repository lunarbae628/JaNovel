package com.janovel;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class JanovelApplication {

    public static void main(String[] args) {
        if (args.length == 1 && "--migrate".equals(args[0])) {
            Production.migrate();
            return;
        }
        if (args.length == 1 && "--verify-storage".equals(args[0])) {
            Production.verifyStorage();
            return;
        }
        var application = new SpringApplication(JanovelApplication.class);
        application.addInitializers(context -> Production.check(context.getEnvironment()));
        application.run(args);
    }
}
