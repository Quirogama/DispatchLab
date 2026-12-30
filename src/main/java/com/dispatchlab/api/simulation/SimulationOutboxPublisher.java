package com.dispatchlab.api.simulation;

import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.concurrent.TimeUnit;
import java.util.UUID;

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
            var correlation = new CorrelationData(event.id().toString());
            try {
                rabbitTemplate.convertAndSend(
                    SimulationRabbitConfig.EXCHANGE,
                    event.routingKey(),
                    event.payload(),
                    correlation
                );
                var confirm = correlation.getFuture().get(5, TimeUnit.SECONDS);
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
