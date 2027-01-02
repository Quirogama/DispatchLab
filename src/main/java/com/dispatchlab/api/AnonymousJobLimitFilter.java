package com.dispatchlab.api;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@Component
public class AnonymousJobLimitFilter extends OncePerRequestFilter {
    private final Map<String, Deque<Instant>> submissions = new ConcurrentHashMap<>();
    private final AtomicInteger activeSubmissions = new AtomicInteger();
    private final int rateLimit;
    private final int windowSeconds;
    private final int maxConcurrent;

    public AnonymousJobLimitFilter(
        @Value("${dispatchlab.security.anonymous-rate-limit:10}") int rateLimit,
        @Value("${dispatchlab.security.anonymous-rate-window-seconds:60}") int windowSeconds,
        @Value("${dispatchlab.security.max-concurrent-submissions:20}") int maxConcurrent
    ) {
        this.rateLimit = rateLimit;
        this.windowSeconds = windowSeconds;
        this.maxConcurrent = maxConcurrent;
    }

    @Override
    protected void doFilterInternal(
        @NonNull HttpServletRequest request,
        @NonNull HttpServletResponse response,
        @NonNull FilterChain filterChain
    ) throws ServletException, IOException {
        if (!"POST".equalsIgnoreCase(request.getMethod())
            || !isJobSubmitPath(request.getRequestURI())) {
            filterChain.doFilter(request, response);
            return;
        }

        while (true) {
            int current = activeSubmissions.get();
            if (current >= maxConcurrent) {
                writeError(response, HttpStatus.SERVICE_UNAVAILABLE, "Too many concurrent submissions");
                return;
            }
            if (activeSubmissions.compareAndSet(current, current + 1)) {
                break;
            }
        }
        String client = request.getRemoteAddr();
        Deque<Instant> timestamps = submissions.computeIfAbsent(client, ignored -> new ArrayDeque<>());
        Instant cutoff = Instant.now().minusSeconds(windowSeconds);
        synchronized (timestamps) {
            while (!timestamps.isEmpty() && timestamps.peekFirst().isBefore(cutoff)) {
                timestamps.removeFirst();
            }
            if (timestamps.size() >= rateLimit) {
                activeSubmissions.decrementAndGet();
                writeError(response, HttpStatus.TOO_MANY_REQUESTS, "Submission rate limit exceeded");
                return;
            }
            timestamps.addLast(Instant.now());
        }
        try {
            filterChain.doFilter(request, response);
        } finally {
            activeSubmissions.decrementAndGet();
        }
    }

    private boolean isJobSubmitPath(String path) {
        return "/api/v1/simulation-jobs".equals(path)
            || "/api/experiments".equals(path);
    }

    private void writeError(
        HttpServletResponse response,
        HttpStatus status,
        String message
    ) throws IOException {
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write(
            "{\"timestamp\":\"" + Instant.now()
                + "\",\"status\":" + status.value()
                + ",\"error\":\"" + status.getReasonPhrase()
                + "\",\"message\":\"" + message
                + "\",\"details\":[]}"
        );
    }
}
