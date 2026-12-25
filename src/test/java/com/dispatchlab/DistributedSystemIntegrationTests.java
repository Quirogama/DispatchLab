package com.dispatchlab;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.RabbitMQContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Duration;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
class DistributedSystemIntegrationTests {
    @Container
    static PostgreSQLContainer<?> postgres =
        new PostgreSQLContainer<>("postgres:17-alpine")
            .withDatabaseName("dispatchlab")
            .withUsername("dispatchlab")
            .withPassword("dispatchlab-test");

    @Container
    static RabbitMQContainer rabbit =
        new RabbitMQContainer("rabbitmq:4-management-alpine");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
        registry.add("spring.rabbitmq.host", rabbit::getHost);
        registry.add("spring.rabbitmq.port", rabbit::getAmqpPort);
        registry.add("spring.rabbitmq.username", rabbit::getAdminUsername);
        registry.add("spring.rabbitmq.password", rabbit::getAdminPassword);
        registry.add("spring.flyway.enabled", () -> "true");
        registry.add("dispatchlab.worker.enabled", () -> "false");
        registry.add("dispatchlab.security.anonymous-rate-limit", () -> "100");
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void apiPersistsJobAndOutboxPublisherPublishesIt() throws Exception {
        mockMvc.perform(post("/api/v1/simulation-jobs")
                .header("Idempotency-Key", "integration-outbox")
                .contentType("application/json")
                .content("""
                    {
                      "seed": 90210,
                      "durationSeconds": 180,
                      "courierCount": 6,
                      "grid": {"columns": 15, "rows": 6},
                      "depots": [{"x": 1, "y": 1}],
                      "demandDelay": 34,
                      "algorithms": ["independent"],
                      "stepMilliseconds": 2000
                    }
                    """))
            .andExpect(status().isAccepted());

        assertPoll(Duration.ofSeconds(15), () ->
            Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) > 0 FROM simulation_outbox WHERE status = 'PUBLISHED'",
                Boolean.class
            ))
        );
    }

    private void assertPoll(Duration timeout, PollCondition condition) {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (System.nanoTime() < deadline) {
            if (condition.matches()) return;
            try {
                Thread.sleep(100);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Polling interrupted", exception);
            }
        }
        throw new AssertionError("Condition was not met within " + timeout);
    }

    @FunctionalInterface
    private interface PollCondition {
        boolean matches();
    }
}
