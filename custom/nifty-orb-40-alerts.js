// Companion to nifty-orb-40.js, for alerts. Same rules, but each signal is an output that is 1 on
// the signal bar and 0 otherwise, so an alert can watch it ("call greater than 0, once per bar close").
// Keep the inputs here the same as on the chart indicator.
export default {
  name: "NIFTY ORB 40 alerts",
  overlay: false,
  inputs: [
    { key: "start", label: "Range start (HHMM, IST)", type: "int", default: 915, min: 0, max: 2359 },
    { key: "end", label: "Range end (HHMM, IST)", type: "int", default: 945, min: 0, max: 2359 },
    { key: "offset", label: "Line distance (points)", type: "float", default: 40, min: 0 },
    { key: "mode", label: "Signals", type: "select", options: ["First per side each day", "Every new cross"], default: "First per side each day" },
    { key: "tz", label: "Time zone offset (minutes from UTC)", type: "int", default: 330 },
  ],
  outputs: [
    { key: "call", label: "CALL BUY", kind: "histogram", color: "#26a69a" },
    { key: "put", label: "PUT BUY", kind: "histogram", color: "#ef5350" },
  ],
  calc(bars, p) {
    const n = bars.length;
    const call = new Array(n).fill(0), put = new Array(n).fill(0);
    const hhmm = (v) => Math.floor(v / 100) * 60 + (v % 100);
    const startMin = hhmm(p.start), endMin = hhmm(p.end);
    const firstOnly = p.mode === "First per side each day";
    let day = null, hi = NaN, lo = NaN, calledToday = false, putToday = false, prevUp = false, prevDown = false;
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      const local = b.time + p.tz * 60;
      const d = Math.floor(local / 86400);
      const minute = Math.floor((local % 86400) / 60);
      if (d !== day) { day = d; hi = NaN; lo = NaN; calledToday = false; putToday = false; prevUp = false; prevDown = false; }
      if (minute >= startMin && minute < endMin) {
        hi = Number.isNaN(hi) ? b.high : Math.max(hi, b.high);
        lo = Number.isNaN(lo) ? b.low : Math.min(lo, b.low);
      } else if (minute >= endMin && !Number.isNaN(hi)) {
        const aboveNow = b.close > hi + p.offset, belowNow = b.close < lo - p.offset;
        if (aboveNow && (firstOnly ? !calledToday : !prevUp)) { call[i] = 1; calledToday = true; }
        if (belowNow && (firstOnly ? !putToday : !prevDown)) { put[i] = 1; putToday = true; }
        prevUp = aboveNow; prevDown = belowNow;
      }
    }
    return { call, put };
  },
};
