package io.fraudguard;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;

@Component
class Access extends OncePerRequestFilter {
 record Window(long start,int count){}
 private final Map<String,Window> windows=new HashMap<>();
 synchronized boolean limited(String key,int max){
  long now=System.currentTimeMillis();
  windows.entrySet().removeIf(e->now-e.getValue().start>=60000);
  Window w=windows.getOrDefault(key,new Window(now,0));
  if(w.count>=max || windows.size()>10000)return true;
  windows.put(key,new Window(w.start,w.count+1));return false;
 }
 static ResponseStatusException fail(int status,String msg){return new ResponseStatusException(HttpStatus.valueOf(status),msg);}
 static String actor(HttpServletRequest r){var s=r.getSession(false);return s==null?null:(String)s.getAttribute("actor");}
 static void admin(HttpServletRequest r){if(!"admin".equals(actor(r)))throw fail(403,"Administrator access required");}
 protected void doFilterInternal(HttpServletRequest r,HttpServletResponse p,FilterChain chain)throws IOException,ServletException{
  p.setHeader("X-Content-Type-Options","nosniff");p.setHeader("Referrer-Policy","same-origin");
  p.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
  String path=r.getRequestURI();
  if(path.startsWith("/api/")){
   p.setHeader("Cache-Control","no-store");
   if(!r.getMethod().equals("GET") && !"console".equals(r.getHeader("X-FraudGuard"))){p.sendError(403);return;}
   if(!path.equals("/api/login") && !path.equals("/api/ready") && actor(r)==null){p.sendError(401);return;}
   if(r.getMethod().equals("POST") && limited(path.equals("/api/login")?"login:"+r.getRemoteAddr():"write:"+actor(r),path.equals("/api/login")?15:120)){p.sendError(429);return;}
  }
  chain.doFilter(r,p);
 }
}
@RestController @RequestMapping("/api")
class Sessions {
 private final Map<String,String> users=new HashMap<>();
 private final boolean localDemoLogin;

 Sessions(@Value("${FG_LOCAL_DEMO_LOGIN:false}") boolean localDemoLogin,
          @Value("${server.address}") String bindAddress) {
  if (localDemoLogin && !"127.0.0.1".equals(bindAddress)) {
   throw new IllegalStateException("Local demo login requires binding to 127.0.0.1");
  }
  this.localDemoLogin = localDemoLogin;
  for (String user : List.of("admin", "analyst", "reviewer")) {
   boolean demoAdmin = localDemoLogin && "admin".equals(user);
   String password = demoAdmin ? "admin" : System.getenv("FG_" + user.toUpperCase(Locale.ROOT) + "_PASSWORD");
   if (password == null || (!demoAdmin && password.length() < 12)) {
    throw new IllegalStateException("Set a unique password of at least 12 characters for " + user);
   }
   if (users.containsValue(password)) throw new IllegalStateException("Passwords must be distinct");
   users.put(user, password);
  }
 }

 boolean localDemoLogin() {
  return localDemoLogin;
 }
 record Login(String username,String password){}
 @PostMapping("/login") Map<String,String> login(@RequestBody Login login,HttpServletRequest req){
 String expected=users.get(login.username);
 if(expected==null || login.password==null || !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),login.password.getBytes(StandardCharsets.UTF_8)))throw Access.fail(401,"Invalid credentials");
 var old=req.getSession(false);if(old!=null)old.invalidate();req.getSession(true).setAttribute("actor",login.username);return Map.of("username",login.username);}
 @GetMapping("/me") Map<String,String> me(HttpServletRequest req){return Map.of("username",Access.actor(req));}
 @PostMapping("/logout") void logout(HttpServletRequest r){r.getSession().invalidate();}
}
@RestControllerAdvice
class Errors {
 @ExceptionHandler(ResponseStatusException.class) org.springframework.http.ResponseEntity<?> error(ResponseStatusException e){
 return org.springframework.http.ResponseEntity.status(e.getStatusCode()).body(Map.of("message",Objects.toString(e.getReason(),"Request failed"))); }
}
