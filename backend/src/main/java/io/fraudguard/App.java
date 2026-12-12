package io.fraudguard;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@SpringBootApplication @Controller
public class App {
 public static void main(String[] args){SpringApplication.run(App.class,args);}
 @GetMapping({"/","/overview","/transactions","/transactions/{id}","/cases","/cases/{id}","/rules","/risk-monitor","/analytics","/settings","/simulator","/system-health"})
 public String console(){return "forward:/index.html";}
}
