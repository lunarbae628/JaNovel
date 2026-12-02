package com.janovel;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class JanovelApplication {

    public static void main(String[] args) {
        SpringApplication.run(JanovelApplication.class, args);
    }
}
