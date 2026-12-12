package io.fraudguard;

import java.io.*;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.stereotype.Component;

@Component
class Risk {
  record Context(
      int velocity,
      BigDecimal ratio,
      int declines,
      boolean beneficiary,
      boolean device,
      boolean region) {}

  record Signal(String id, String observed, String threshold, String explanation) {}

  record Sample(boolean positive, Context context) {}

  final List<Sample> samples = new ArrayList<>();
  static final Map<String, Integer> baseline =
      Map.of(
          "VELOCITY",
          30,
          "AMOUNT",
          35,
          "FAILURES",
          35,
          "BENEFICIARY",
          12,
          "DEVICE",
          15,
          "REGION",
          25);
  final int review;

  Risk() throws IOException {
    try (var r =
        new BufferedReader(
            new InputStreamReader(
                Objects.requireNonNull(getClass().getResourceAsStream("/benchmark.csv"))))) {
      r.readLine();
      String line;
      while ((line = r.readLine()) != null) {
        String[] v = line.split(",");
        samples.add(
            new Sample(
                v[1].equals("1"),
                new Context(
                    Integer.parseInt(v[2]),
                    new BigDecimal(v[3]),
                    Integer.parseInt(v[4]),
                    v[5].equals("1"),
                    v[6].equals("1"),
                    v[7].equals("1"))));
      }
    }
    var training = samples.subList(0, 560);
    double best = -1;
    int threshold = 40;
    for (int t = 15; t <= 70; t++) {
      double f = ((Number) metrics(training, t, baseline).get("f1")).doubleValue();
      if (f > best) {
        best = f;
        threshold = t;
      }
    }
    review = threshold;
  }

  static List<Signal> signals(Context c) {
    List<Signal> s = new ArrayList<>();
    if (c.velocity >= 4)
      s.add(
          new Signal(
              "VELOCITY",
              "" + c.velocity,
              ">=4 prior / 5 min",
              "Several recent attempts on this account"));
    if (c.ratio.compareTo(BigDecimal.valueOf(3)) >= 0)
      s.add(
          new Signal(
              "AMOUNT",
              c.ratio.toPlainString() + "x",
              ">=3x baseline",
              "Amount exceeds the same-currency account baseline"));
    if (c.declines >= 2)
      s.add(
          new Signal(
              "FAILURES",
              "" + c.declines,
              ">=2 / 10 min",
              "Recent simulated issuer declines on this account"));
    if (c.beneficiary)
      s.add(
          new Signal(
              "BENEFICIARY",
              "First seen",
              "No prior transfer",
              "First payment to this beneficiary from this account"));
    if (c.device)
      s.add(
          new Signal(
              "DEVICE",
              "Changed",
              "Different prior device",
              "Device differs from the last payment"));
    if (c.region)
      s.add(
          new Signal(
              "REGION",
              "Changed",
              "Different region / 30 min",
              "Coarse synthetic regions changed within thirty minutes"));
    return s;
  }

  static int score(Context c, Map<String, Integer> w) {
    return Math.min(100, signals(c).stream().mapToInt(s -> w.getOrDefault(s.id, 0)).sum());
  }

  static double fraction(int a, int b) {
    return b == 0 ? 0 : (double) a / b;
  }

  static Map<String, Object> metrics(List<Sample> data, int t, Map<String, Integer> w) {
    int tp = 0, fp = 0, tn = 0, fn = 0;
    for (var s : data) {
      boolean flagged = score(s.context, w) >= t;
      if (flagged) {
        if (s.positive) tp++;
        else fp++;
      } else if (s.positive) fn++;
      else tn++;
    }
    return Map.of(
        "tp",
        tp,
        "fp",
        fp,
        "tn",
        tn,
        "fn",
        fn,
        "precision",
        fraction(tp, tp + fp),
        "recall",
        fraction(tp, tp + fn),
        "f1",
        fraction(2 * tp, 2 * tp + fp + fn),
        "fpr",
        fraction(fp, fp + tn),
        "threshold",
        t);
  }

  Map<String, Object> evaluation(Map<String, Integer> w) {
    var held = samples.subList(560, 800);
    double ap = 0, last = 0;
    for (int i = 100; i >= 0; i--) {
      var m = metrics(held, i, w);
      double recall = (double) m.get("recall");
      ap += (recall - last) * (double) m.get("precision");
      last = recall;
    }
    return Map.of(
        "testSize",
        240,
        "calibrationSize",
        560,
        "averagePrecision",
        ap,
        "current",
        metrics(held, review, w),
        "tradeoffs",
        List.of(
            metrics(held, Math.max(1, review - 10), w),
            metrics(held, review, w),
            metrics(held, review + 10, w)));
  }
}
