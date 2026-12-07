// The Rialto house: 388 seats, copied from the Rialto's own Arts People chart.
// Each segment is row, first-last seat, and the x position of the first seat.
(function (root) {
  const ORCH = [
    'A19-22@558', 'B1-4@78 B18-22@538',
    'C1-6@78 C7-16@258 C17-22@518', 'D1-6@78 D7-16@258 D17-22@518', 'E1-6@78 E7-16@258 E17-22@518',
    'F2-6@98 F7-16@258 F17-21@518', 'G2-6@98 G7-16@258 G17-21@518', 'H1-6@78 H7-16@258 H17-21@518',
    'I1-6@78 I7-16@258 I17-22@518', 'J1-6@78 J7-16@258 J17-22@518', 'K1-6@78 K7-16@258 K17-22@518',
    'L1-6@78 L7-16@258 L17-22@518', 'M3-6@108 M7-16@258 M17-21@518', 'N17-20@518', 'O18-21@538',
  ];
  const BALC = [
    'AA1-3@138 AA4-13@258 AA14-17@538', 'BB1-3@138 BB4-13@258 BB14-17@538',
    'CC1-3@138 CC4-13@258 CC14-17@538', 'DD1-3@138 DD4-13@258 DD14-17@538',
    'EE1-3@138 EE4-14@248 EE15-18@538', 'FF1-3@138 FF4-14@248 FF15-18@538',
    'GG1-3@138 GG15-18@538', 'HH1-5@88 HH15-20@538', 'II1-4@88 II16-19@558', 'JJ1-3@88',
  ];
  const seats = [], labels = [];
  function build(rows, floor, top) {
    rows.forEach((line, i) => {
      const y = top + i * 20;
      for (const seg of line.split(' ')) {
        const [, row, a, b, x0] = seg.match(/^([A-Z]+)(\d+)-(\d+)@(\d+)$/);
        const side = +x0 < 220 ? 'L' : +x0 < 500 ? 'C' : 'R';
        // Close up the aisles a little so every seat can be drawn bigger.
        const dx = side === 'L' ? -54 : side === 'C' ? -88 : -124;
        for (let n = +a; n <= +b; n++) seats.push({ id: row + n, row, n, floor, side, x: +x0 + dx + (n - a) * 20, y });
        const last = +x0 + dx + (b - a) * 20;
        labels.push({ floor, side, row, y, x: side === 'L' ? 12 : side === 'C' ? +x0 + dx - 9 : floor === 'B' ? 549 : 527, alt: last });
      }
    });
  }
  build(ORCH, 'O', 44);
  build(BALC, 'B', 12);
  const floors = {
    O: { name: 'Orchestra', w: 540, h: 350 },
    B: { name: 'Balcony', w: 540, h: 218 },
  };
  const out = { seats, labels, floors, ids: seats.map((s) => s.id) };
  if (typeof module !== 'undefined') module.exports = out; else root.LAYOUT = out;
})(this);
