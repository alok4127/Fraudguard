package io.fraudguard;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.stereotype.Component;

@Component
class Risk {
   final List<Sample> samples = new ArrayList<>();
   static final Map baseline = Map.of("VELOCITY", 30, "AMOUNT", 35, "FAILURES", 35, "BENEFICIARY", 12, "DEVICE", 15, "REGION", 25);
   final int review;

   Risk() throws IOException {
      BufferedReader r = new BufferedReader(new InputStreamReader((InputStream)Objects.requireNonNull(this.getClass().getResourceAsStream("/benchmark.csv"))));

      try {
         r.readLine();

         String line;
         while((line = r.readLine()) != null) {
            String[] v = line.split(",");
            this.samples.add(new Sample(v[1].equals("1"), new Context(Integer.parseInt(v[2]), new BigDecimal(v[3]), Integer.parseInt(v[4]), v[5].equals("1"), v[6].equals("1"), v[7].equals("1"))));
         }
      } catch (Throwable var9) {
         try {
            r.close();
         } catch (Throwable var8) {
            var9.addSuppressed(var8);
         }

         throw var9;
      }

      r.close();
      List training = this.samples.subList(0, 560);
      double best = (double)-1.0F;
      int threshold = 40;

      for(int t = 15; t <= 70; ++t) {
         double f = ((Number)metrics(training, t, baseline).get("f1")).doubleValue();
         if (f > best) {
            best = f;
            threshold = t;
         }
      }

      this.review = threshold;
   }

   static List<Signal> signals(Context c) {
      List<Signal> s = new ArrayList();
      if (c.velocity >= 4) {
         s.add(new Signal("VELOCITY", "" + c.velocity, ">=4 prior / 5 min", "Several recent attempts on this account"));
      }

      if (c.ratio.compareTo(BigDecimal.valueOf(3L)) >= 0) {
         s.add(new Signal("AMOUNT", c.ratio.toPlainString() + "x", ">=3x baseline", "Amount exceeds the same-currency account baseline"));
      }

      if (c.declines >= 2) {
         s.add(new Signal("FAILURES", "" + c.declines, ">=2 / 10 min", "Recent simulated issuer declines on this account"));
      }

      if (c.beneficiary) {
         s.add(new Signal("BENEFICIARY", "First seen", "No prior transfer", "First payment to this beneficiary from this account"));
      }

      if (c.device) {
         s.add(new Signal("DEVICE", "Changed", "Different prior device", "Device differs from the last payment"));
      }

      if (c.region) {
         s.add(new Signal("REGION", "Changed", "Different region / 30 min", "Coarse synthetic regions changed within thirty minutes"));
      }

      return s;
   }

   static int score(Context c, Map w) {
      return Math.min(100, signals(c).stream().mapToInt((s) -> (Integer)w.getOrDefault(s.id, 0)).sum());
   }

   static double fraction(int a, int b) {
      return b == 0 ? (double)0.0F : (double)a / (double)b;
   }

   static Map metrics(List<Sample> data, int t, Map w) {
      int tp = 0;
      int fp = 0;
      int tn = 0;
      int fn = 0;

      for(Sample s : data) {
         boolean flagged = score(s.context, w) >= t;
         if (flagged) {
            if (s.positive) {
               ++tp;
            } else {
               ++fp;
            }
         } else if (s.positive) {
            ++fn;
         } else {
            ++tn;
         }
      }

      return Map.of("tp", tp, "fp", fp, "tn", tn, "fn", fn, "precision", fraction(tp, tp + fp), "recall", fraction(tp, tp + fn), "f1", fraction(2 * tp, 2 * tp + fp + fn), "fpr", fraction(fp, fp + tn), "threshold", t);
   }

   Map evaluation(Map w) {
      List<Sample> held = this.samples.subList(560, 800);
      double ap = (double)0.0F;
      double last = (double)0.0F;

      for(int i = 100; i >= 0; --i) {
         Map<String, Object> m = metrics(held, i, w);
         double recall = (Double)m.get("recall");
         ap += (recall - last) * (Double)m.get("precision");
         last = recall;
      }

      return Map.of("testSize", 240, "calibrationSize", 560, "averagePrecision", ap, "current", metrics(held, this.review, w), "tradeoffs", List.of(metrics(held, Math.max(1, this.review - 10), w), metrics(held, this.review, w), metrics(held, this.review + 10, w)));
   }

   static record Context(int velocity, BigDecimal ratio, int declines, boolean beneficiary, boolean device, boolean region) {
   }

   static record Signal(String id, String observed, String threshold, String explanation) {
   }

   static record Sample(boolean positive, Context context) {
   }
}
