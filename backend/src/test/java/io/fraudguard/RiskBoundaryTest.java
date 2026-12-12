package io.fraudguard;

import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.Test;

class RiskBoundaryTest {
  @Test
  void belowThresholds() {
    assertEquals(
        0,
        Risk.score(
            new Risk.Context(3, new BigDecimal("2.999"), 1, false, false, false), Risk.baseline));
  }

  @Test
  void boundarySignalsAndDisabledRules() {
    var c = new Risk.Context(4, new BigDecimal("3"), 2, true, true, true);
    assertEquals(6, Risk.signals(c).size());
    assertEquals(100, Risk.score(c, Risk.baseline));
    assertEquals(35, Risk.score(c, Map.of("AMOUNT", 35)));
    assertEquals(0, Risk.score(c, Map.of()));
  }

  @Test
  void reportUsesHeldOutRows() throws Exception {
    var risk = new Risk();
    var result = (Map<?, ?>) risk.evaluation(Risk.baseline).get("current");
    int total = 0;
    for (String k : new String[] {"tp", "fp", "tn", "fn"})
      total += ((Number) result.get(k)).intValue();
    assertEquals(240, total);
    assertEquals(risk.review, result.get("threshold"));
  }

  @Test
  void exactReviewThresholdIsInclusiveAndUndefinedRatesAreZero() {
    var context = new Risk.Context(4, BigDecimal.ONE, 0, false, false, false);
    var samples = java.util.List.of(new Risk.Sample(true, context));
    var atThreshold = Risk.metrics(samples, 30, Risk.baseline);
    assertEquals(1, atThreshold.get("tp"));
    assertEquals(0.0, atThreshold.get("fpr"));

    var aboveThreshold = Risk.metrics(samples, 31, Risk.baseline);
    assertEquals(1, aboveThreshold.get("fn"));
    assertEquals(0.0, aboveThreshold.get("precision"));
  }
}
