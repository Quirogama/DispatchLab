package com.dispatchlab.api.simulation;

import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.DirectExchange;
import org.springframework.amqp.core.Queue;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.amqp.core.TopicExchange;

import java.util.HashMap;
import java.util.Map;

@Configuration
public class SimulationRabbitConfig {
    public static final String EXCHANGE = "dispatchlab.simulations.v2";
    public static final String QUEUE = "dispatchlab.simulations.queue.v2";
    public static final String ROUTING_KEY = "simulation.execute";
    public static final String RETRY_EXCHANGE = "dispatchlab.simulations.retry.v2";
    public static final String RETRY_QUEUE = "dispatchlab.simulations.retry.queue.v2";
    public static final String RETRY_ROUTING_KEY = "simulation.retry";
    public static final String DEAD_EXCHANGE = "dispatchlab.simulations.dead.v2";
    public static final String DEAD_QUEUE = "dispatchlab.simulations.dead.queue.v2";
    public static final String DEAD_ROUTING_KEY = "simulation.dead";

    @Bean
    DirectExchange simulationExchange() {
        return new DirectExchange(EXCHANGE, true, false);
    }

    @Bean
    Queue simulationQueue() {
        Map<String, Object> arguments = new HashMap<>();
        arguments.put("x-dead-letter-exchange", RETRY_EXCHANGE);
        arguments.put("x-dead-letter-routing-key", RETRY_ROUTING_KEY);
        return new Queue(QUEUE, true, false, false, arguments);
    }

    @Bean
    TopicExchange retryExchange() {
        return new TopicExchange(RETRY_EXCHANGE, true, false);
    }

    @Bean
    Queue retryQueue() {
        Map<String, Object> arguments = new HashMap<>();
        arguments.put("x-message-ttl", 5000);
        arguments.put("x-dead-letter-exchange", EXCHANGE);
        arguments.put("x-dead-letter-routing-key", ROUTING_KEY);
        return new Queue(RETRY_QUEUE, true, false, false, arguments);
    }

    @Bean
    Binding retryBinding() {
        return BindingBuilder.bind(retryQueue())
            .to(retryExchange())
            .with(RETRY_ROUTING_KEY);
    }

    @Bean
    TopicExchange deadExchange() {
        return new TopicExchange(DEAD_EXCHANGE, true, false);
    }

    @Bean
    Queue deadQueue() {
        return new Queue(DEAD_QUEUE, true);
    }

    @Bean
    Binding deadBinding() {
        return BindingBuilder.bind(deadQueue())
            .to(deadExchange())
            .with(DEAD_ROUTING_KEY);
    }

    @Bean
    Binding simulationBinding(Queue simulationQueue, DirectExchange simulationExchange) {
        return BindingBuilder.bind(simulationQueue)
            .to(simulationExchange)
            .with(ROUTING_KEY);
    }
}
