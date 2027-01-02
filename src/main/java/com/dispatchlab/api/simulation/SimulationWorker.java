package com.dispatchlab.api.simulation;

import com.dispatchlab.api.experiment.ExperimentRepository;
import com.dispatchlab.api.experiment.ExperimentResponse;
import com.dispatchlab.api.experiment.ExperimentResultRequest;
import com.dispatchlab.api.experiment.ExperimentService;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.amqp.support.AmqpHeaders;
import com.rabbitmq.client.Channel;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.lang.NonNull;

import java.io.File;
import java.net.InetAddress;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

@Component
@ConditionalOnProperty(name = "dispatchlab.worker.enabled", havingValue = "true")
public class SimulationWorker {
    private static final Logger LOGGER = LoggerFactory.getLogger(SimulationWorker.class);
    private final SimulationJobRepository jobRepository;
    private final ExperimentRepository experimentRepository;
    private final ExperimentService experimentService;
    private final ObjectMapper objectMapper;
    private final Counter completedJobs;
    private final Counter failedJobs;
    private final String workerId;
    private final long timeoutSeconds;
    private final int maxAttempts;
    private final RabbitTemplate rabbitTemplate;
    private final TransactionTemplate transactionTemplate;

    public SimulationWorker(
        SimulationJobRepository jobRepository,
        ExperimentRepository experimentRepository,
        ExperimentService experimentService,
        ObjectMapper objectMapper,
        MeterRegistry meterRegistry,
        RabbitTemplate rabbitTemplate,
        @Value("${dispatchlab.simulation.timeout-seconds:300}") long timeoutSeconds,
        @Value("${dispatchlab.simulation.max-attempts:3}") int maxAttempts,
        @NonNull PlatformTransactionManager transactionManager
    ) throws Exception {
        this.jobRepository = jobRepository;
        this.experimentRepository = experimentRepository;
        this.experimentService = experimentService;
        this.objectMapper = objectMapper;
        this.completedJobs = meterRegistry.counter("dispatchlab.jobs.completed");
        this.failedJobs = meterRegistry.counter("dispatchlab.jobs.failed");
        this.workerId = InetAddress.getLocalHost().getHostName() + "-" + UUID.randomUUID();
        this.timeoutSeconds = timeoutSeconds;
        this.maxAttempts = maxAttempts;
        this.rabbitTemplate = rabbitTemplate;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    @RabbitListener(
        queues = SimulationRabbitConfig.QUEUE,
        ackMode = "MANUAL",
        concurrency = "1-2"
    )
    public void execute(
        String jobId,
        Channel channel,
        @Header(AmqpHeaders.DELIVERY_TAG) long deliveryTag
    ) throws Exception {
        UUID id = UUID.fromString(jobId);
        MDC.put("jobId", id.toString());
        MDC.put("workerId", workerId);

        if (!jobRepository.claim(id, workerId)) {
            channel.basicAck(deliveryTag, false);
            MDC.clear();
            return;
        }

        AtomicInteger leaseEpoch = new AtomicInteger(-1);
        try {
            var job = jobRepository.findById(id)
                .orElseThrow(() -> new IllegalStateException("Claimed simulation job was not found"));
            leaseEpoch.set(job.leaseEpoch());
            var request = objectMapper.readValue(job.requestJson(), SimulationJobRequest.class);
            var results = runNode(request);
            var experiment = new ExperimentResponse(
                UUID.randomUUID(),
                request.seed(),
                request.durationSeconds(),
                request.courierCount(),
                Instant.now(),
                results
            );
            experimentService.validateResults(experiment);
            transactionTemplate.executeWithoutResult(status -> {
                experimentRepository.save(experiment);
                if (!jobRepository.completeIfLease(id, experiment.id(), leaseEpoch.get())) {
                    status.setRollbackOnly();
                    throw new IllegalStateException("Simulation job lease changed before completion");
                }
            });
            completedJobs.increment();
            channel.basicAck(deliveryTag, false);
            LOGGER.info("Simulation job completed");
        } catch (Exception exception) {
            failedJobs.increment();
            var current = jobRepository.findById(id).orElse(null);
            if (current == null ||
                current.status().equals("COMPLETED") ||
                !current.status().equals("RUNNING") ||
                current.leaseEpoch() != leaseEpoch.get()) {
                try {
                    channel.basicAck(deliveryTag, false);
                } catch (Exception ackException) {
                    LOGGER.error("Could not acknowledge stale or completed simulation job", ackException);
                }
                LOGGER.warn("Simulation job no longer owned by this worker; stale processing acknowledged");
                return;
            }
            boolean terminal = jobRepository.retryOrFailIfLease(
                id,
                truncate(exception.getMessage()),
                maxAttempts,
                leaseEpoch.get()
            );
            if (terminal) {
                rabbitTemplate.convertAndSend(
                    SimulationRabbitConfig.DEAD_EXCHANGE,
                    SimulationRabbitConfig.DEAD_ROUTING_KEY,
                    id.toString()
                );
                channel.basicAck(deliveryTag, false);
                LOGGER.error("Simulation job failed permanently", exception);
            } else {
                channel.basicNack(deliveryTag, false, false);
                LOGGER.warn("Simulation job failed and was queued for retry");
            }
        } finally {
            MDC.clear();
        }
    }

    private List<ExperimentResultRequest> runNode(SimulationJobRequest request) throws Exception {
        var process = new ProcessBuilder("node", "scripts/run-simulation.mjs")
            .directory(new File(System.getProperty("user.dir")))
            .redirectErrorStream(false)
            .start();

        try (var input = process.getOutputStream()) {
            input.write(objectMapper.writeValueAsBytes(request));
        }

        if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            process.waitFor(5, TimeUnit.SECONDS);
            throw new IllegalStateException("Simulation exceeded the " + timeoutSeconds + "-second timeout");
        }
        try (var errorStream = process.getErrorStream();
             var outputStream = process.getInputStream()) {
            if (process.exitValue() != 0) {
                String error = new String(errorStream.readAllBytes());
                throw new IllegalStateException("Simulation worker failed: " + error);
            }

            return objectMapper.readValue(
                outputStream,
                new TypeReference<List<ExperimentResultRequest>>() {}
            );
        }
    }

    private String truncate(String message) {
        if (message == null) return "Simulation execution failed";
        return message.length() > 2000 ? message.substring(0, 2000) : message;
    }
}
