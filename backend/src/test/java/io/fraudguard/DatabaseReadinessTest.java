package io.fraudguard;

import static org.junit.jupiter.api.Assertions.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class DatabaseReadinessTest {
    @Test void requiresARealWriteAndRollsItBack() {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
        var db = new JdbcTemplate(source);
        var check = new DatabaseReadiness(db, new DataSourceTransactionManager(source));
        db.execute("create table readiness_probe(id int primary key, writes int check(writes<=10))");
        assertFalse(check.writable());
        db.update("insert into readiness_probe values (1, 9)");
        assertTrue(check.writable());
        assertTrue(check.writable());
        assertEquals(9, db.queryForObject("select writes from readiness_probe where id=1", Integer.class));
        db.update("update readiness_probe set writes=10 where id=1");
        assertFalse(check.writable());
        assertEquals(10, db.queryForObject("select writes from readiness_probe where id=1", Integer.class));
        db.execute("shutdown");
    }
}
