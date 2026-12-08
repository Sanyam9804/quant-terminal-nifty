// NIFTY Opening Range Breakout (40 points) - made for 1-minute candles.
//
// Rules
// 1. Range = 9:15 to 9:45 (IST). Its high and low are tracked while it forms and frozen at 9:45.
// 2. From 9:45 on, an upper line sits `offset` points above the range high and a lower line
//    `offset` points below the range low (range low 25100 -> lower line 25060 with offset 40).
// 3. A candle that CLOSES above the upper line marks CALL BUY on that candle.
//    A candle that CLOSES below the lower line marks PUT BUY on that candle.
//
// Notes
// - Only the candle's close counts, so a wick through a line is ignored.
// - Uses only bars up to the one being computed (no look-ahead). The signal prints on the
//   bar that closed beyond the line.
// - The range "box" is drawn as the Range High / Range Low lines (indicators here can't draw
//   filled rectangles). Use the Rectangle drawing tool if you also want a shaded box.
// - Bar times are UTC seconds; IST is UTC+5:30 (330 minutes), set by `tz`.
export default {
  name: "NIFTY ORB 40",
  overlay: true,
  inputs: [
    { key: "start", label: "Range start (HHMM, IST)", type: "int", default: 915, min: 0, max: 2359 },
    { key: "end", label: "Range end (HHMM, IST)", type: "int", default: 945, min: 0, max: 2359 },
    { key: "offset", label: "Line distance (points)", type: "float", default: 40, min: 0 },
    {
      key: "mode",
      label: "Signals",
      type: "select",
      options: ["First per side each day", "Every new cross"],
      default: "First per side each day",
    },
    { key: "tz", label: "Time zone offset (minutes from UTC)", type: "int", default: 330 },
  ],
  outputs: [
    { key: "rangeHigh", label: "Range high", kind: "line", color: "#fdd835", lineWidth: 2 },
    { key: "rangeLow", label: "Range low", kind: "line", color: "#fdd835", lineWidth: 2 },
    { key: "upper", label: "Call line (high + offset)", kind: "line", color: "#26a69a", lineWidth: 2 },
    { key: "lower", label: "Put line (low - offset)", kind: "line", color: "#ef5350", lineWidth: 2 },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const rangeHigh = new Array(n).fill(NaN);
    const rangeLow = new Array(n).fill(NaN);
    const upper = new Array(n).fill(NaN);
    const lower = new Array(n).fill(NaN);
    const markers = [];

    const hhmm = (v) => Math.floor(v / 100) * 60 + (v % 100);
    const startMin = hhmm(p.start);
    const endMin = hhmm(p.end);
    const firstOnly = p.mode === "First per side each day";

    let day = null;
    let hi = NaN;
    let lo = NaN;
    let calledToday = false;
    let putToday = false;

    for (let i = 0; i < n; i++) {
      const b = bars[i];
      const local = b.time + p.tz * 60;
      const d = Math.floor(local / 86400);
      const minute = Math.floor((local % 86400) / 60);

      if (d !== day) {
        day = d;
        hi = NaN;
        lo = NaN;
        calledToday = false;
        putToday = false;
      }

      if (minute >= startMin && minute < endMin) {
        // Inside the range: track it as it forms.
        hi = Number.isNaN(hi) ? b.high : Math.max(hi, b.high);
        lo = Number.isNaN(lo) ? b.low : Math.min(lo, b.low);
        rangeHigh[i] = hi;
        rangeLow[i] = lo;
      } else if (minute >= endMin && !Number.isNaN(hi)) {
        // After the range: frozen levels, lines and signals.
        rangeHigh[i] = hi;
        rangeLow[i] = lo;
        upper[i] = hi + p.offset;
        lower[i] = lo - p.offset;

        const aboveNow = b.close > upper[i];
        const belowNow = b.close < lower[i];
        const prevUp = i > 0 && !Number.isNaN(upper[i - 1]) && bars[i - 1].close > upper[i - 1];
        const prevDown = i > 0 && !Number.isNaN(lower[i - 1]) && bars[i - 1].close < lower[i - 1];

        const callOk = aboveNow && (firstOnly ? !calledToday : !prevUp);
        const putOk = belowNow && (firstOnly ? !putToday : !prevDown);

        if (callOk) {
          calledToday = true;
          markers.push({ time: b.time, position: "belowBar", shape: "arrowUp", color: "#26a69a", text: "CALL BUY" });
        }
        if (putOk) {
          putToday = true;
          markers.push({ time: b.time, position: "aboveBar", shape: "arrowDown", color: "#ef5350", text: "PUT BUY" });
        }
      }
    }

    return { rangeHigh, rangeLow, upper, lower, markers };
  },
};
