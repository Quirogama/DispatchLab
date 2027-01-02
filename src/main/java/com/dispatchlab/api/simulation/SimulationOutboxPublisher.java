package com.dispatchlab.api.simulation;

import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.concurrent.TimeUnit;
import java.util.UUID;
import java.util.Objects;

@Component
public class SimulationOutboxPublisher {
    private final SimulationJobRepository repository;
    private final RabbitTemplate rabbitTemplate;
    private final String publisherId = UUID.randomUUID().toString();

    public SimulationOutboxPublisher(
        SimulationJobRepository repository,
        RabbitTemplate rabbitTemplate
    ) {
        this.repository = repository;
        this.rabbitTemplate = rabbitTemplate;
    }

    @Scheduled(fixedDelay = 1000)
    public void publishPending() {
        repository.reclaimStaleOutbox(300);
        for (var event : repository.findPendingOutbox(20)) {
            if (!repository.claimOutbox(event.id(), publisherId)) continue;
            var correlation = new CorrelationData(
                Objects.requireNonNull(
                    Objects.requireNonNull(event.id(), "Outbox event id must not be null").toString(),
                    "Correlation id must not be null"
                )
            );
            try {
                rabbitTemplate.convertAndSend(
                    SimulationRabbitConfig.EXCHANGE,
                    Objects.requireNonNull(event.routingKey(), "Outbox routing key must not be null"),
                    Objects.requireNonNull(event.payload(), "Outbox payload must not be null"),
                    correlation
                );
                var confirm = Objects.requireNonNull(
                    correlation.getFuture().get(5, TimeUnit.SECONDS),
                    "Broker confirmation must not be null"
                );
                if (!confirm.isAck()) {
                    throw new IllegalStateException(
                        confirm.getReason() == null
                            ? "Broker rejected outbox publication"
                            : confirm.getReason()
                    );
                }
                repository.markOutboxPublished(event.id());
            } catch (Exception exception) {
                repository.markOutboxFailed(
                    event.id(),
                    exception.getMessage() == null
                        ? "Outbox publication failed"
                        : exception.getMessage()
                );
            }
        }
    }
}
